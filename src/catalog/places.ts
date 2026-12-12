import { and, desc, eq, isNull, ne, type SQL } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { cities, properties, states } from "../db/schema.js";
import { recordPropertyChanges } from "../marketplace/notice-marks.js";
import { type CatalogActor, managedPropertiesFilter } from "./access.js";
import { normalizeSearchText } from "./model.js";

/**
 * UFs e municípios do IBGE (#163), carregados por migração (data/ibge/). O
 * imóvel guarda o código do município; o nome e a UF exibidos vêm daqui.
 */

export interface State {
  /** Sigla, como "BA". */
  code: string;
  ibgeCode: number;
  name: string;
}

export interface City {
  /** Código do IBGE, 7 dígitos. */
  ibgeCode: number;
  name: string;
  /** Sigla da UF. */
  stateCode: string;
}

const collator = new Intl.Collator("pt-BR");
const byName = (a: { name: string }, b: { name: string }) => collator.compare(a.name, b.name);

/** Sigla de UF no formato certo ("BA"); confira na lista com findState. */
export function isStateCodeFormat(value: string): boolean {
  return /^[A-Z]{2}$/.test(value);
}

/** Código de município do IBGE no formato certo (7 dígitos), ou null. */
export function parseCityCode(raw: string | undefined): number | null {
  const value = (raw ?? "").trim();
  return /^[1-5]\d{6}$/.test(value) ? Number(value) : null;
}

// As UFs só mudam por migração: uma leitura por processo basta.
const stateCache = new WeakMap<Database, Promise<State[]>>();

/** As 27 UFs, em ordem alfabética do nome. */
export function listStates(db: Database): Promise<State[]> {
  let cached = stateCache.get(db);
  if (!cached) {
    cached = db
      .select({ code: states.code, ibgeCode: states.ibgeCode, name: states.name })
      .from(states)
      .then((rows) => rows.sort(byName));
    // Uma falha (banco fora do ar) não fica guardada.
    cached.catch(() => stateCache.delete(db));
    stateCache.set(db, cached);
  }
  return cached;
}

export async function findState(db: Database, code: string): Promise<State | undefined> {
  if (!isStateCodeFormat(code)) return undefined;
  return (await listStates(db)).find((state) => state.code === code);
}

/** Municípios de uma UF, em ordem alfabética; vazio para uma sigla desconhecida. */
export async function listCities(db: Database, stateCode: string): Promise<City[]> {
  if (!isStateCodeFormat(stateCode)) return [];
  const rows = await db
    .select({ ibgeCode: cities.ibgeCode, name: cities.name, stateCode: cities.stateCode })
    .from(cities)
    .where(eq(cities.stateCode, stateCode));
  return rows.sort(byName);
}

export async function findCity(db: Database, ibgeCode: number | null): Promise<City | undefined> {
  if (ibgeCode === null) return undefined;
  const [row] = await db
    .select({ ibgeCode: cities.ibgeCode, name: cities.name, stateCode: cities.stateCode })
    .from(cities)
    .where(eq(cities.ibgeCode, ibgeCode))
    .limit(1);
  return row;
}

/** "Porto Seguro – BA": como o site e o painel mostram o município. */
export function cityLabel(city: { name: string; stateCode: string }): string {
  return `${city.name} – ${city.stateCode}`;
}

/**
 * Imóveis cujo município falta confirmar (#163): cadastrados antes da lista do
 * IBGE e sem casamento com ela. O painel os marca com "Confirme o município" na
 * lista de imóveis; ainda não entram nas pendências do início (#156), que hoje
 * tratam só de ofertas.
 */
export const pendingCityFilter: SQL = isNull(properties.cityCode);

/**
 * Separa a UF do fim do texto, se houver: "Porto Seguro - BA", "Porto Seguro/BA",
 * "Porto Seguro (BA)" e "Porto Seguro, BA" viram o nome e a sigla.
 */
function splitStateSuffix(text: string): { name: string; state?: string } {
  const match = text.match(/^(.+?)\s*(?:[-–—/,]\s*|\(\s*)([A-Za-z]{2})\s*\)?$/u);
  if (!match?.[1] || !match[2]) return { name: text };
  return { name: match[1], state: match[2].toUpperCase() };
}

/**
 * Município da lista para um texto digitado antes da #163: o nome igual, sem
 * diferença de acento, caixa ou espaços. Com o mesmo nome em mais de uma UF,
 * vale a UF escrita no texto ("Bom Jesus - PI") ou, sem ela, a UF padrão do
 * site; sem nenhuma das duas, fica para o corretor confirmar.
 */
export function matchLegacyCity(
  text: string,
  index: ReadonlyMap<string, readonly City[]>,
  defaultState: string | undefined,
): City | undefined {
  const exact = index.get(normalizeSearchText(text)) ?? [];
  const suffix = splitStateSuffix(text.trim());
  const candidates =
    exact.length > 0
      ? exact
      : suffix.state
        ? (index.get(normalizeSearchText(suffix.name)) ?? []).filter(
            (city) => city.stateCode === suffix.state,
          )
        : [];
  if (candidates.length === 1) return candidates[0];
  const inState = candidates.filter((city) => city.stateCode === defaultState);
  return inState.length === 1 ? inState[0] : undefined;
}

async function loadCityIndex(db: Database): Promise<Map<string, City[]>> {
  const all = await db
    .select({ ibgeCode: cities.ibgeCode, name: cities.name, stateCode: cities.stateCode })
    .from(cities);
  const index = new Map<string, City[]>();
  for (const city of all) {
    const key = normalizeSearchText(city.name);
    index.set(key, [...(index.get(key) ?? []), city]);
  }
  return index;
}

// Os municípios só mudam por migração, como as UFs: uma leitura por processo.
const cityIndexCache = new WeakMap<Database, Promise<Map<string, City[]>>>();

/** Municípios do IBGE pelo nome normalizado, para matchLegacyCity. */
export function cityIndex(db: Database): Promise<ReadonlyMap<string, readonly City[]>> {
  let cached = cityIndexCache.get(db);
  if (!cached) {
    cached = loadCityIndex(db);
    cached.catch(() => cityIndexCache.delete(db));
    cityIndexCache.set(db, cached);
  }
  return cached;
}

/**
 * Liga ao município da lista os imóveis que ainda têm só o texto antigo
 * (city_code nulo). Roda depois das migrações e quando o dono escolhe a UF
 * padrão; só mexe no que está pendente, então rodar de novo não muda nada.
 * Não altera a data de alteração do imóvel; por isso registra as ofertas dos
 * imóveis ligados para o aviso de mudança ao marketplace (#375), já que o
 * município do feed muda. Retorna quantos foram ligados.
 */
export async function linkLegacyCities(
  db: Database,
  defaultState: string | undefined,
): Promise<number> {
  const pending = await db
    .select({ id: properties.id, city: properties.city })
    .from(properties)
    .where(and(pendingCityFilter, ne(properties.city, "")));
  if (pending.length === 0) return 0;
  const index = await loadCityIndex(db);
  const linked: string[] = [];
  for (const property of pending) {
    const city = matchLegacyCity(property.city, index, defaultState);
    if (!city) continue;
    const [result] = await db
      .update(properties)
      .set({ cityCode: city.ibgeCode })
      .where(and(eq(properties.id, property.id), pendingCityFilter));
    if (result.affectedRows > 0) linked.push(property.id);
  }
  await recordPropertyChanges(db, linked);
  return linked.length;
}

/**
 * UF e município com que um formulário novo do painel começa (#274), como
 * valores de `state` e `cityCode`. Vale o município do último imóvel que a
 * pessoa cadastrou ou, sem ele, do último que ela mantém; depois, a primeira
 * cidade de atuação da Identidade que estiver na lista da UF padrão; por fim,
 * só a UF padrão.
 */
export async function initialPlace(
  db: Database,
  actor: CatalogActor,
  identity: { cities: readonly string[]; defaultState: string | undefined },
): Promise<{ state?: string; cityCode?: string }> {
  const [last] = await db
    .select({ code: cities.ibgeCode, state: cities.stateCode })
    .from(properties)
    .innerJoin(cities, eq(properties.cityCode, cities.ibgeCode))
    .where(managedPropertiesFilter(actor))
    .orderBy(desc(eq(properties.createdByUserId, actor.userId)), desc(properties.createdAt))
    .limit(1);
  if (last) return { state: last.state, cityCode: String(last.code) };
  const { defaultState } = identity;
  if (!defaultState) return {};
  const index = new Map(
    (await listCities(db, defaultState)).map((city) => [normalizeSearchText(city.name), [city]]),
  );
  for (const text of identity.cities) {
    const city = matchLegacyCity(text, index, defaultState);
    if (city) return { state: defaultState, cityCode: String(city.ibgeCode) };
  }
  return { state: defaultState };
}
