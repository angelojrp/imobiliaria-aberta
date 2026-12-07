import { randomUUID } from "node:crypto";
import { and, count, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { cities, neighborhoods, offers, properties } from "../db/schema.js";
import {
  NEIGHBORHOOD_PRECISIONS,
  NEIGHBORHOOD_SLUG_MAX,
  normalizeSearchText,
  slugify,
} from "./model.js";
import { type City, cityLabel } from "./places.js";

/**
 * Bairros e localidades (#176): a lista que o dono mantém, por município. O
 * imóvel escolhe um bairro da lista; o texto livre anterior (properties.neighborhood)
 * só resta enquanto linkLegacyNeighborhoods não o ligou. As consultas do site
 * público (páginas de bairro, menu e mapa) ficam em catalog.ts, junto das
 * outras consultas públicas.
 */

export interface Neighborhood {
  id: string;
  cityCode: number;
  name: string;
  slug: string;
  description: string;
}

/** Bairro com o município, para as listas do painel e do formulário do imóvel. */
export interface NeighborhoodWithCity extends Neighborhood {
  city: City;
}

/** Maior nome de bairro (coluna neighborhoods.name). */
export const NEIGHBORHOOD_NAME_MAX = 100;
/** Maior texto do bairro (coluna neighborhoods.description). */
export const NEIGHBORHOOD_DESCRIPTION_MAX = 600;

const collator = new Intl.Collator("pt-BR");

const selection = {
  id: neighborhoods.id,
  cityCode: neighborhoods.cityCode,
  name: neighborhoods.name,
  slug: neighborhoods.slug,
  description: neighborhoods.description,
  cityName: cities.name,
  stateCode: cities.stateCode,
};

type Row = {
  id: string;
  cityCode: number;
  name: string;
  slug: string;
  description: string;
  cityName: string;
  stateCode: string;
};

const withCity = ({ cityName, stateCode, ...neighborhood }: Row): NeighborhoodWithCity => ({
  ...neighborhood,
  city: { ibgeCode: neighborhood.cityCode, name: cityName, stateCode },
});

/** Ordem das listas: município ("Porto Seguro – BA") e nome do bairro. */
function byCityAndName(a: NeighborhoodWithCity, b: NeighborhoodWithCity): number {
  return collator.compare(cityLabel(a.city), cityLabel(b.city)) || collator.compare(a.name, b.name);
}

/** Todos os bairros da lista, por município e nome. */
export async function listNeighborhoods(db: Database): Promise<NeighborhoodWithCity[]> {
  const rows = await db
    .select(selection)
    .from(neighborhoods)
    .innerJoin(cities, eq(neighborhoods.cityCode, cities.ibgeCode));
  return rows.map(withCity).sort(byCityAndName);
}

export async function findNeighborhood(
  db: Database,
  id: string | null | undefined,
): Promise<NeighborhoodWithCity | undefined> {
  if (!id) return undefined;
  const [row] = await db
    .select(selection)
    .from(neighborhoods)
    .innerJoin(cities, eq(neighborhoods.cityCode, cities.ibgeCode))
    .where(eq(neighborhoods.id, id))
    .limit(1);
  return row ? withCity(row) : undefined;
}

/** Bairro da lista com esse nome no município, sem diferença de acento ou caixa (#210). */
export async function findNeighborhoodByName(
  db: Executor,
  cityCode: number,
  name: string,
): Promise<{ id: string } | undefined> {
  const rows = await db
    .select({ id: neighborhoods.id, name: neighborhoods.name })
    .from(neighborhoods)
    .where(eq(neighborhoods.cityCode, cityCode));
  const wanted = normalizeSearchText(name);
  return rows.find((row) => normalizeSearchText(row.name) === wanted);
}

/** Bairros pelo id, para montar os imóveis do painel. */
export async function neighborhoodsById(
  db: Database,
  ids: (string | null)[],
): Promise<Map<string, Neighborhood>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (wanted.length === 0) return new Map();
  const rows = await db
    .select({
      id: neighborhoods.id,
      cityCode: neighborhoods.cityCode,
      name: neighborhoods.name,
      slug: neighborhoods.slug,
      description: neighborhoods.description,
    })
    .from(neighborhoods)
    .where(inArray(neighborhoods.id, wanted));
  return new Map(rows.map((row) => [row.id, row]));
}

/** Quantos imóveis usam cada bairro: só bairro sem imóveis pode ser excluído. */
export async function countNeighborhoodUsage(db: Database): Promise<Map<string, number>> {
  const rows = await db
    .select({ id: properties.neighborhoodId, total: count() })
    .from(properties)
    .where(isNotNull(properties.neighborhoodId))
    .groupBy(properties.neighborhoodId);
  return new Map(rows.flatMap((row) => (row.id ? [[row.id, row.total] as const] : [])));
}

export class DuplicateNeighborhoodError extends Error {
  constructor() {
    super("Esse bairro já está na lista deste município.");
  }
}

/** Dados do bairro como o formulário do dono grava. */
export interface NeighborhoodInput {
  name: string;
  description: string;
}

type Executor = Pick<Database, "select">;

/** O município já tem um bairro com esse nome (sem diferença de acento ou caixa)? */
async function nameTaken(
  db: Executor,
  cityCode: number,
  name: string,
  exceptId?: string,
): Promise<boolean> {
  const rows = await db
    .select({ name: neighborhoods.name })
    .from(neighborhoods)
    .where(
      and(
        eq(neighborhoods.cityCode, cityCode),
        exceptId ? ne(neighborhoods.id, exceptId) : undefined,
      ),
    );
  const wanted = normalizeSearchText(name);
  return rows.some((row) => normalizeSearchText(row.name) === wanted);
}

/**
 * Endereço livre para o bairro: o nome ("centro"); se ele já for de outro
 * bairro, o nome com o município ("centro-porto-seguro"); se ainda assim
 * repetir, um número no fim.
 */
async function freeSlug(
  db: Executor,
  name: string,
  city: { name: string },
  exceptId?: string,
): Promise<string> {
  const base = slugify(name) || "bairro";
  const withCity = slugify(`${name} ${city.name}`) || base;
  const taken = new Set(
    (
      await db
        .select({ slug: neighborhoods.slug })
        .from(neighborhoods)
        .where(exceptId ? ne(neighborhoods.id, exceptId) : undefined)
    ).map((row) => row.slug),
  );
  for (const candidate of [base, withCity]) {
    if (!taken.has(candidate)) return candidate;
  }
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const stem = withCity.slice(0, NEIGHBORHOOD_SLUG_MAX - suffix.length).replace(/-+$/, "");
    const candidate = `${stem}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function isDuplicateKey(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause ?? error;
  return (cause as { code?: string }).code === "ER_DUP_ENTRY";
}

/** Acrescenta um bairro ao município. Retorna o id. */
export async function createNeighborhood(
  db: Database,
  city: City,
  input: NeighborhoodInput,
): Promise<string> {
  const id = randomUUID();
  const now = new Date();
  try {
    await db.transaction(async (tx) => {
      // Trava os bairros do município: dois cadastros iguais ao mesmo tempo não passam.
      await tx
        .select({ id: neighborhoods.id })
        .from(neighborhoods)
        .where(eq(neighborhoods.cityCode, city.ibgeCode))
        .for("update");
      if (await nameTaken(tx, city.ibgeCode, input.name)) throw new DuplicateNeighborhoodError();
      await tx.insert(neighborhoods).values({
        id,
        cityCode: city.ibgeCode,
        name: input.name,
        slug: await freeSlug(tx, input.name, city),
        description: input.description,
        createdAt: now,
        updatedAt: now,
      });
    });
  } catch (error) {
    // Endereço tomado por outro cadastro simultâneo: o dono tenta de novo.
    if (isDuplicateKey(error)) throw new DuplicateNeighborhoodError();
    throw error;
  }
  return id;
}

/**
 * Muda o nome e o texto do bairro; o município não muda. O endereço da página
 * acompanha o nome. Retorna false se o bairro não existir.
 */
export async function updateNeighborhood(
  db: Database,
  id: string,
  input: NeighborhoodInput,
): Promise<boolean> {
  const current = await findNeighborhood(db, id);
  if (!current) return false;
  try {
    return await db.transaction(async (tx) => {
      await tx
        .select({ id: neighborhoods.id })
        .from(neighborhoods)
        .where(eq(neighborhoods.cityCode, current.cityCode))
        .for("update");
      if (await nameTaken(tx, current.cityCode, input.name, id)) {
        throw new DuplicateNeighborhoodError();
      }
      const slug =
        input.name === current.name
          ? current.slug
          : await freeSlug(tx, input.name, current.city, id);
      const [result] = await tx
        .update(neighborhoods)
        .set({ name: input.name, description: input.description, slug, updatedAt: new Date() })
        .where(eq(neighborhoods.id, id));
      return result.affectedRows > 0;
    });
  } catch (error) {
    if (isDuplicateKey(error)) throw new DuplicateNeighborhoodError();
    throw error;
  }
}

function isReferenced(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause ?? error;
  const code = (cause as { code?: string }).code;
  return code === "ER_ROW_IS_REFERENCED_2" || code === "ER_ROW_IS_REFERENCED";
}

/**
 * Exclui um bairro sem imóveis. A chave estrangeira sem cascata garante que um
 * imóvel ligado ao mesmo tempo impeça a exclusão.
 */
export async function deleteNeighborhood(
  db: Database,
  id: string,
): Promise<"deleted" | "in-use" | "not-found"> {
  try {
    const [result] = await db.delete(neighborhoods).where(eq(neighborhoods.id, id));
    return result.affectedRows > 0 ? "deleted" : "not-found";
  } catch (error) {
    if (isReferenced(error)) return "in-use";
    throw error;
  }
}

/**
 * Imóveis com o bairro ainda em texto livre (#176): digitado antes da lista e
 * não ligado, porque o município ainda não foi confirmado (#163).
 */
const pendingNeighborhood = and(isNull(properties.neighborhoodId), ne(properties.neighborhood, ""));

/**
 * Bairro digitado antes da #176 que o imóvel ainda guarda sem ligação com a
 * lista; vazio se não houver.
 */
export async function legacyNeighborhoodOf(db: Database, propertyId: string): Promise<string> {
  const [row] = await db
    .select({ text: properties.neighborhood })
    .from(properties)
    .where(and(eq(properties.id, propertyId), isNull(properties.neighborhoodId)))
    .limit(1);
  return row?.text ?? "";
}

/**
 * Leva para a lista os bairros digitados antes da #176. Para cada imóvel com o
 * município confirmado e o bairro só em texto, usa o bairro da lista do mesmo
 * município com o mesmo nome (sem diferença de acento, caixa ou espaços) ou,
 * sem ele, cria o bairro (sem texto) com o nome digitado; depois liga o imóvel
 * e apaga o texto. O imóvel sem município confirmado espera a confirmação.
 *
 * Roda depois das migrações, quando o dono escolhe a UF padrão (que liga
 * municípios) e depois de salvar um imóvel. Só mexe no que está pendente, então
 * rodar de novo não muda nada. Não altera a data de alteração do imóvel.
 * Retorna quantos imóveis foram ligados.
 */
export async function linkLegacyNeighborhoods(db: Database): Promise<number> {
  const pending = await db
    .select({
      id: properties.id,
      text: properties.neighborhood,
      cityCode: cities.ibgeCode,
      cityName: cities.name,
      stateCode: cities.stateCode,
    })
    .from(properties)
    .innerJoin(cities, eq(properties.cityCode, cities.ibgeCode))
    .where(pendingNeighborhood)
    .orderBy(properties.createdAt, properties.id);
  if (pending.length === 0) return 0;
  // Bairros já existentes de cada município, pelo nome normalizado.
  const known = new Map<string, string>();
  const key = (cityCode: number, name: string) => `${cityCode}:${normalizeSearchText(name)}`;
  for (const row of await db
    .select({ id: neighborhoods.id, cityCode: neighborhoods.cityCode, name: neighborhoods.name })
    .from(neighborhoods)) {
    known.set(key(row.cityCode, row.name), row.id);
  }
  let linked = 0;
  for (const property of pending) {
    const name = property.text.trim().replace(/\s+/g, " ").slice(0, NEIGHBORHOOD_NAME_MAX);
    if (!normalizeSearchText(name)) continue;
    const city = {
      ibgeCode: property.cityCode,
      name: property.cityName,
      stateCode: property.stateCode,
    };
    const wanted = key(city.ibgeCode, name);
    let neighborhoodId = known.get(wanted);
    if (!neighborhoodId) {
      try {
        neighborhoodId = await createNeighborhood(db, city, { name, description: "" });
      } catch (error) {
        // Criado por outra execução ao mesmo tempo: a próxima ligação o encontra.
        if (error instanceof DuplicateNeighborhoodError) continue;
        throw error;
      }
      known.set(wanted, neighborhoodId);
    }
    const [result] = await db
      .update(properties)
      .set({ neighborhoodId, neighborhood: "" })
      .where(and(eq(properties.id, property.id), pendingNeighborhood));
    linked += result.affectedRows;
  }
  return linked;
}

/**
 * Ofertas que contam para as páginas de bairro: publicadas, disponíveis, de um
 * imóvel ligado a um bairro da lista e com a precisão que mostra o bairro no
 * anúncio (NEIGHBORHOOD_PRECISIONS). Um imóvel com "só o município" não entra:
 * listá-lo no bairro revelaria o que o corretor escondeu. Vale para consultas
 * com offers ligada a properties.
 */
export const neighborhoodOfferFilter = and(
  eq(offers.status, "published"),
  eq(offers.available, true),
  isNotNull(properties.neighborhoodId),
  inArray(properties.locationPrecision, [...NEIGHBORHOOD_PRECISIONS]),
);

/**
 * Algum bairro tem página pública? Decide se "Bairros" entra no menu do site
 * (loadSiteIdentity); as páginas usam listPublicNeighborhoods (catalog.ts).
 */
export async function hasPublicNeighborhoods(db: Database): Promise<boolean> {
  const [row] = await db
    .select({ id: offers.id })
    .from(offers)
    .innerJoin(properties, eq(offers.propertyId, properties.id))
    .where(neighborhoodOfferFilter)
    .limit(1);
  return row !== undefined;
}
