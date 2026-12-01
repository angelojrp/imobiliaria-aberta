// @ts-check
// Versões publicadas e o caminho de uma atualização (#133). A lista vem do
// release.json gravado na publicação do wizard (campo `releases`, #132), com as
// marcas que dizem se as notas de cada versão têm as seções Migrações,
// Configuração e Segurança. O modo automático de atualização só aceita um
// intervalo de versões sem migração nem configuração.

/**
 * Uma versão publicada, com as marcas das notas.
 * @typedef {{ tag: string, migrations: boolean, config: boolean, security: boolean }} Release
 *
 * Resultado da revisão de uma atualização.
 * - `status`:
 *   - `ok`: o modo automático pode atualizar;
 *   - `blocked`: alguma versão do intervalo muda o banco ou a configuração;
 *   - `unknown`: a lista de versões não permite conferir o intervalo;
 *   - `current`: a versão instalada já é a nova;
 *   - `ahead`: a versão instalada é mais nova que a publicada.
 * - `versions`: as versões depois da instalada, até a nova, da mais antiga
 *   para a mais nova.
 * - `blockers`: as versões do intervalo com migração ou configuração.
 * - `security`: alguma versão do intervalo corrige uma falha de segurança.
 * @typedef {{
 *   status: "ok" | "blocked" | "unknown" | "current" | "ahead",
 *   versions: Release[],
 *   blockers: Release[],
 *   security: boolean,
 * }} UpdateReview
 */

const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/**
 * Versão digitada pelo corretor ("0.3.1" ou "v0.3.1") no formato da tag.
 * Vazio quando não é uma versão.
 * @param {string} input
 */
export function normalizeTag(input) {
  const value = input.trim().replace(/^v/i, "");
  return TAG.test(`v${value}`) ? `v${value}` : "";
}

/** @param {string} tag */
function parts(tag) {
  const match = tag.match(TAG);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/**
 * Compara duas tags vX.Y.Z: negativo se `a` vem antes, positivo se depois.
 * @param {string} a
 * @param {string} b
 */
export function compareTags(a, b) {
  const x = parts(a);
  const y = parts(b);
  if (!x || !y) throw new Error(`Versão inválida: ${x ? b : a}`);
  for (let i = 0; i < 3; i++) {
    const diff = /** @type {number} */ (x[i]) - /** @type {number} */ (y[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Lista de versões do release.json, só com as entradas válidas. Uma marca que
 * não é booleana conta como verdadeira: na dúvida, o modo automático não
 * atualiza.
 * @param {unknown} value
 * @returns {Release[]}
 */
export function parseReleases(value) {
  if (!Array.isArray(value)) return [];
  /** @type {Map<string, Release>} */
  const found = new Map();
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const tag = /** @type {Record<string, unknown>} */ (item).tag;
    if (typeof tag !== "string" || !TAG.test(tag) || found.has(tag)) continue;
    /** @param {string} key */
    const mark = (key) => /** @type {Record<string, unknown>} */ (item)[key] !== false;
    found.set(tag, {
      tag,
      migrations: mark("migrations"),
      config: mark("config"),
      security: /** @type {Record<string, unknown>} */ (item).security === true,
    });
  }
  return [...found.values()].sort((a, b) => compareTags(b.tag, a.tag));
}

/**
 * Revisa a passagem de `from` (instalada) para `to` (nova).
 * @param {Release[]} releases lista de parseReleases
 * @param {string} from
 * @param {string} to
 * @returns {UpdateReview}
 */
export function reviewUpdate(releases, from, to) {
  /** @type {UpdateReview} */
  const empty = { status: "unknown", versions: [], blockers: [], security: false };
  if (!parts(from) || !parts(to)) return empty;
  const order = compareTags(from, to);
  if (order === 0) return { ...empty, status: "current" };
  if (order > 0) return { ...empty, status: "ahead" };
  const versions = releases
    .filter((item) => compareTags(item.tag, from) > 0 && compareTags(item.tag, to) <= 0)
    .sort((a, b) => compareTags(a.tag, b.tag));
  const security = versions.some((item) => item.security);
  // Sem a versão nova na lista, as marcas do intervalo não são conhecidas.
  if (!versions.some((item) => item.tag === to)) return { ...empty, versions, security };
  const blockers = versions.filter((item) => item.migrations || item.config);
  return { status: blockers.length > 0 ? "blocked" : "ok", versions, blockers, security };
}

/**
 * Revisa a volta de `live` (no ar) para `target` (a anterior, #135). Voltar só
 * é seguro quando nenhuma versão desfeita mudou o banco: o banco migrado pode
 * não servir à versão anterior. A configuração nova não impede a volta, porque
 * a versão anterior ignora a variável a mais.
 * - `ok`: nenhuma versão do intervalo tem migração;
 * - `blocked`: alguma tem (`blockers`); a volta passa pelo roteiro, com a
 *   restauração do backup do banco;
 * - `unknown`: a lista de versões não permite conferir o intervalo.
 * @param {Release[]} releases lista de parseReleases
 * @param {string} target versão para a qual voltar
 * @param {string} live versão no ar
 * @returns {{ status: "ok" | "blocked" | "unknown", versions: Release[], blockers: Release[] }}
 */
export function reviewRollback(releases, target, live) {
  const unknown = { status: /** @type {const} */ ("unknown"), versions: [], blockers: [] };
  if (!parts(target) || !parts(live) || compareTags(target, live) >= 0) return unknown;
  const versions = releases
    .filter((item) => compareTags(item.tag, target) > 0 && compareTags(item.tag, live) <= 0)
    .sort((a, b) => compareTags(a.tag, b.tag));
  // Sem a versão no ar na lista, as marcas do intervalo não são conhecidas.
  if (!versions.some((item) => item.tag === live)) return { ...unknown, versions };
  const blockers = versions.filter((item) => item.migrations);
  return { status: blockers.length > 0 ? "blocked" : "ok", versions, blockers };
}

/**
 * Página com as notas da versão.
 * @param {string} repository dono/nome
 * @param {string} tag
 */
export function notesUrl(repository, tag) {
  return `https://github.com/${repository}/releases/tag/${tag}`;
}

/** Domínio de um site: rótulos de letras, números e hífen, com ao menos um ponto. */
const SITE_DOMAIN =
  /^(?=.{4,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * Lê o link do aviso de versão nova do painel (`?atualizar&dominio=…&de=vX.Y.Z`).
 * Devolve null quando a URL não pede a atualização; `site` fica null quando o
 * domínio ou a versão não são válidos, e então o assistente só abre o modo
 * Atualizar, sem pré-preencher nada. Qualquer outro parâmetro é ignorado.
 * @param {string} search
 * @returns {{ site: { domain: string, from: string } | null } | null}
 */
export function parseUpdateLink(search) {
  let params;
  try {
    params = new URLSearchParams(search);
  } catch {
    return null;
  }
  if (!params.has("atualizar")) return null;
  const domain = (params.get("dominio") ?? "").trim().toLowerCase();
  const from = normalizeTag(params.get("de") ?? "");
  return { site: SITE_DOMAIN.test(domain) && from ? { domain, from } : null };
}
