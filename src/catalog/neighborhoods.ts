import { randomUUID } from "node:crypto";
import { and, asc, count, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { countNeighborhoodAlerts, moveNeighborhoodAlerts } from "../alerts/alerts.js";
import type { Database } from "../db/client.js";
import {
  cities,
  demands,
  neighborhoodSlugs,
  neighborhoods,
  offers,
  properties,
} from "../db/schema.js";
import { recordPropertyChanges } from "../marketplace/notice-marks.js";
import {
  NEIGHBORHOOD_PRECISIONS,
  NEIGHBORHOOD_SLUG_MAX,
  NEIGHBORHOOD_SLUG_PATTERN,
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

type Writer = Pick<Database, "select" | "insert" | "update" | "delete">;

/**
 * Trava os bairros do município e devolve os nomes em uso, normalizados: dois
 * cadastros iguais ao mesmo tempo não passam.
 */
async function lockCity(tx: Writer, cityCode: number, exceptId?: string): Promise<Set<string>> {
  const rows = await tx
    .select({ id: neighborhoods.id, name: neighborhoods.name })
    .from(neighborhoods)
    .where(eq(neighborhoods.cityCode, cityCode))
    .for("update");
  return new Set(
    rows.filter((row) => row.id !== exceptId).map((row) => normalizeSearchText(row.name)),
  );
}

/** Endereços em uso por outros bairros. Os antigos não contam: quem chega com o nome fica com ele. */
async function takenSlugs(db: Executor, exceptId?: string): Promise<Set<string>> {
  const rows = await db
    .select({ slug: neighborhoods.slug })
    .from(neighborhoods)
    .where(exceptId ? ne(neighborhoods.id, exceptId) : undefined);
  return new Set(rows.map((row) => row.slug));
}

/**
 * Endereço livre para o bairro: o nome ("centro"); se ele já for de outro
 * bairro, o nome com o município ("centro-porto-seguro"); se ainda assim
 * repetir, um número no fim.
 */
function freeSlug(taken: ReadonlySet<string>, name: string, city: { name: string }): string {
  const base = slugify(name) || "bairro";
  const withCity = slugify(`${name} ${city.name}`) || base;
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

/** Guarda o endereço que o bairro deixou de usar; a página redireciona para o atual. */
async function keepOldSlug(tx: Writer, slug: string, neighborhoodId: string): Promise<void> {
  const createdAt = new Date();
  await tx
    .insert(neighborhoodSlugs)
    .values({ slug, neighborhoodId, createdAt })
    .onDuplicateKeyUpdate({ set: { neighborhoodId, createdAt } });
}

function isDuplicateKey(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause ?? error;
  return (cause as { code?: string }).code === "ER_DUP_ENTRY";
}

/**
 * Acrescenta bairros ao município, sem texto. Os nomes que já estão na lista
 * (ou se repetem no envio) são pulados. Retorna os ids criados e quantos já
 * existiam.
 */
export async function createNeighborhoods(
  db: Database,
  city: City,
  names: readonly string[],
): Promise<{ ids: string[]; existing: number }> {
  return insertNeighborhoods(
    db,
    city,
    names.map((name) => ({ name, description: "" })),
  );
}

async function insertNeighborhoods(
  db: Database,
  city: City,
  inputs: readonly NeighborhoodInput[],
): Promise<{ ids: string[]; existing: number }> {
  try {
    return await db.transaction(async (tx) => {
      const names = await lockCity(tx, city.ibgeCode);
      const slugs = await takenSlugs(tx);
      const now = new Date();
      const rows: (typeof neighborhoods.$inferInsert)[] = [];
      for (const input of inputs) {
        const key = normalizeSearchText(input.name);
        if (names.has(key)) continue;
        names.add(key);
        const slug = freeSlug(slugs, input.name, city);
        slugs.add(slug);
        rows.push({
          id: randomUUID(),
          cityCode: city.ibgeCode,
          ...input,
          slug,
          createdAt: now,
          updatedAt: now,
        });
      }
      if (rows.length > 0) {
        await tx.insert(neighborhoods).values(rows);
        await tx.delete(neighborhoodSlugs).where(
          inArray(
            neighborhoodSlugs.slug,
            rows.map((row) => row.slug),
          ),
        );
      }
      return { ids: rows.map((row) => row.id), existing: inputs.length - rows.length };
    });
  } catch (error) {
    // Endereço tomado por outro cadastro simultâneo: o dono tenta de novo.
    if (isDuplicateKey(error)) throw new DuplicateNeighborhoodError();
    throw error;
  }
}

/** Acrescenta um bairro ao município. Retorna o id. */
export async function createNeighborhood(
  db: Database,
  city: City,
  input: NeighborhoodInput,
): Promise<string> {
  const { ids } = await insertNeighborhoods(db, city, [input]);
  if (!ids[0]) throw new DuplicateNeighborhoodError();
  return ids[0];
}

/**
 * Muda o nome e o texto do bairro; o município não muda. O endereço da página
 * acompanha o nome, e o anterior passa a redirecionar para ele (#274). O nome
 * é dado do imóvel no feed: com ele, a data de alteração dos imóveis do
 * bairro acompanha (#375). Retorna false se o bairro não existir.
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
      const names = await lockCity(tx, current.cityCode, id);
      if (names.has(normalizeSearchText(input.name))) throw new DuplicateNeighborhoodError();
      const slug =
        input.name === current.name
          ? current.slug
          : freeSlug(await takenSlugs(tx, id), input.name, current.city);
      const now = new Date();
      const [result] = await tx
        .update(neighborhoods)
        .set({ name: input.name, description: input.description, slug, updatedAt: now })
        .where(eq(neighborhoods.id, id));
      if (result.affectedRows === 0) return false;
      if (input.name !== current.name) {
        await tx
          .update(properties)
          .set({ updatedAt: now })
          .where(eq(properties.neighborhoodId, id));
      }
      if (slug !== current.slug) {
        await keepOldSlug(tx, current.slug, id);
        await tx.delete(neighborhoodSlugs).where(eq(neighborhoodSlugs.slug, slug));
      }
      return true;
    });
  } catch (error) {
    if (isDuplicateKey(error)) throw new DuplicateNeighborhoodError();
    throw error;
  }
}

/** Endereço atual do bairro que já usou `slug`; undefined se ninguém o usou. */
export async function currentNeighborhoodSlug(
  db: Database,
  slug: string,
): Promise<string | undefined> {
  const [row] = await db
    .select({ slug: neighborhoods.slug })
    .from(neighborhoodSlugs)
    .innerJoin(neighborhoods, eq(neighborhoodSlugs.neighborhoodId, neighborhoods.id))
    .where(eq(neighborhoodSlugs.slug, slug))
    .limit(1);
  return row?.slug;
}

/**
 * Endereços que o bairro teve no site de origem (importação): passam a levar a
 * ele, menos os que já são de outro bairro, atuais ou antigos.
 */
export async function addOldSlugs(
  db: Database,
  neighborhoodId: string,
  slugs: readonly string[],
): Promise<void> {
  const pattern = new RegExp(NEIGHBORHOOD_SLUG_PATTERN);
  const valid = slugs.filter((slug) => slug.length <= NEIGHBORHOOD_SLUG_MAX && pattern.test(slug));
  if (valid.length === 0) return;
  const taken = await takenSlugs(db);
  const free = valid.filter((slug) => !taken.has(slug));
  if (free.length === 0) return;
  const createdAt = new Date();
  await db
    .insert(neighborhoodSlugs)
    .ignore()
    .values(free.map((slug) => ({ slug, neighborhoodId, createdAt })));
}

/** O que está ligado a um bairro e muda quando ele é unido ou excluído. */
export interface NeighborhoodLinks {
  properties: { id: string; title: string }[];
  demands: number;
  /** Alertas de imóvel confirmados por visitantes (#175). */
  alerts: number;
}

export async function neighborhoodLinks(db: Database, id: string): Promise<NeighborhoodLinks> {
  const [list, [demandCount], alerts] = await Promise.all([
    db
      .select({ id: properties.id, title: properties.title })
      .from(properties)
      .where(eq(properties.neighborhoodId, id))
      .orderBy(asc(properties.title), asc(properties.id)),
    db.select({ total: count() }).from(demands).where(eq(demands.neighborhoodId, id)),
    countNeighborhoodAlerts(db, id),
  ]);
  return { properties: list, demands: demandCount?.total ?? 0, alerts };
}

/**
 * Une `sourceId` a `targetId`, do mesmo município (#274): imóveis, demandas e
 * alertas passam para o destino, os endereços da origem levam a ele e a origem
 * sai da lista. O texto da origem só vale se o destino não tiver um. Tudo numa
 * transação. Retorna false se um dos dois não existir, se forem o mesmo ou de
 * municípios diferentes.
 */
export async function mergeNeighborhoods(
  db: Database,
  sourceId: string,
  targetId: string,
): Promise<boolean> {
  if (sourceId === targetId) return false;
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(neighborhoods)
      .where(inArray(neighborhoods.id, [sourceId, targetId]))
      .for("update");
    const source = rows.find((row) => row.id === sourceId);
    const target = rows.find((row) => row.id === targetId);
    if (!source || !target || source.cityCode !== target.cityCode) return false;
    const now = new Date();
    // O bairro é dado do imóvel no feed: a data de alteração acompanha.
    await tx
      .update(properties)
      .set({ neighborhoodId: targetId, updatedAt: now })
      .where(eq(properties.neighborhoodId, sourceId));
    await tx
      .update(demands)
      .set({ neighborhoodId: targetId })
      .where(eq(demands.neighborhoodId, sourceId));
    await moveNeighborhoodAlerts(tx, sourceId, targetId);
    await tx
      .update(neighborhoodSlugs)
      .set({ neighborhoodId: targetId })
      .where(eq(neighborhoodSlugs.neighborhoodId, sourceId));
    await keepOldSlug(tx, source.slug, targetId);
    await tx
      .update(neighborhoods)
      .set({ description: target.description || source.description, updatedAt: now })
      .where(eq(neighborhoods.id, targetId));
    await tx.delete(neighborhoods).where(eq(neighborhoods.id, sourceId));
    return true;
  });
}

/** Abreviações comuns em nome de bairro, já sem acento, ponto e maiúscula. */
const ABBREVIATIONS: Record<string, string> = {
  ...Object.fromEntries(["sao", "santo", "santa", "sto", "sta"].map((word) => [word, "s"])),
  jd: "jardim",
  jard: "jardim",
  vl: "vila",
  pq: "parque",
  pque: "parque",
  prq: "parque",
  res: "residencial",
  resid: "residencial",
  cj: "conjunto",
  conj: "conjunto",
  cond: "condominio",
  lot: "loteamento",
  ch: "chacara",
  pca: "praca",
  ii: "2",
  iii: "3",
  iv: "4",
  vi: "6",
  vii: "7",
  viii: "8",
  ix: "9",
};
const PARTICLES = new Set(["de", "da", "do", "das", "dos", "d", "e", "bairro"]);

/**
 * Chave para achar nomes parecidos: "S. José" e "São José", "Jd. América" e
 * "Jardim América" têm a mesma. O numeral conta: "Jardim X" e "Jardim X II" são
 * bairros diferentes. Serve só para sugerir; a pessoa decide se são o mesmo.
 */
export function similarityKey(name: string): string {
  const words = slugify(name).split("-");
  const kept = words.filter((word) => !PARTICLES.has(word));
  return (kept.length > 0 ? kept : words)
    .map((word, index) => (word === "v" && index === 0 ? "vila" : (ABBREVIATIONS[word] ?? word)))
    .join("");
}

/**
 * Bairro da lista para um nome escrito por outra pessoa: o igual ou, sem ele, o
 * único parecido. Só sugere; quem cadastra confere.
 */
export function suggestNeighborhood<T extends Pick<Neighborhood, "name">>(
  list: readonly T[],
  name: string,
): T | undefined {
  const wanted = normalizeSearchText(name);
  const same = list.find((item) => normalizeSearchText(item.name) === wanted);
  if (same) return same;
  const similar = list.filter((item) => similarityKey(item.name) === similarityKey(name));
  return similar.length === 1 ? similar[0] : undefined;
}

/** Bairros do mesmo município com nome parecido, por id; só entram os que têm algum. */
export function similarNeighborhoods<T extends Pick<Neighborhood, "id" | "cityCode" | "name">>(
  list: readonly T[],
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of list) {
    const key = `${item.cityCode}:${similarityKey(item.name)}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return new Map(
    [...groups.values()]
      .filter((group) => group.length > 1)
      .flatMap((group) =>
        group.map((item) => [item.id, group.filter((other) => other !== item)] as const),
      ),
  );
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
 * rodar de novo não muda nada. Não altera a data de alteração do imóvel; por
 * isso registra as ofertas dos imóveis ligados para o aviso de mudança ao
 * marketplace (#375). Retorna quantos imóveis foram ligados.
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
  const linked: string[] = [];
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
    if (result.affectedRows > 0) linked.push(property.id);
  }
  await recordPropertyChanges(db, linked);
  return linked.length;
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
