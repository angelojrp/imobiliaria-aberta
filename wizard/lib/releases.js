// @ts-check
// Versões publicadas e o caminho de uma atualização (#133). A lista vem do
// release.json gravado na publicação do wizard (campo `releases`, #132), com as
// marcas que dizem se as notas de cada versão têm as seções Migrações,
// Configuração e Segurança. O modo automático de atualização só aceita um
// intervalo de versões sem migração nem configuração.

/**
 * Uma versão publicada, com as marcas das notas e o texto das seções
 * Migrações e Configuração (`notes`, linhas em Markdown com **negrito** e
 * `código`; vazias num release.json anterior à #136). `zip` é o nome do ZIP
 * anexado à release (vazio num release.json anterior à #327).
 * @typedef {{ migrations: string[], config: string[] }} ReleaseNotes
 * @typedef {{
 *   tag: string,
 *   migrations: boolean,
 *   config: boolean,
 *   security: boolean,
 *   notes: ReleaseNotes,
 *   zip: string,
 * }} Release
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
 * Prefixos do ZIP da release: o atual e o anterior à troca do nome (#327,
 * ADR-015). As versões publicadas antes da #327 continuam com o nome antigo.
 */
export const ZIP_PREFIX = "imobiliaria-aberta";
export const LEGACY_ZIP_PREFIX = "open-real-estate";

/** Nome do ZIP de uma versão com o nome antigo (as publicadas antes da #327). */
export const legacyZipName = (/** @type {string} */ tag) => `${LEGACY_ZIP_PREFIX}-${tag}.zip`;

/**
 * O nome do ZIP, se for o de uma release dessa versão, com um dos dois prefixos.
 * @param {unknown} value
 * @param {string} tag
 */
function zipOf(value, tag) {
  if (typeof value !== "string") return "";
  return [ZIP_PREFIX, LEGACY_ZIP_PREFIX].some((prefix) => value === `${prefix}-${tag}.zip`)
    ? value
    : "";
}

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

/** Linhas aceitas de cada seção das notas, e o tamanho de cada uma (scripts/release/marks.ts). */
const NOTE_LINES = 30;
const NOTE_LENGTH = 500;

/**
 * Linhas de uma seção das notas: só textos, com o limite de linhas e de
 * tamanho. Qualquer outra coisa vira lista vazia.
 * @param {unknown} value
 * @returns {string[]}
 */
function noteLines(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((line) => typeof line === "string" && line.trim() !== "")
    .slice(0, NOTE_LINES)
    .map((line) => line.trim().slice(0, NOTE_LENGTH));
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
    const notes = /** @type {Record<string, unknown>} */ (item).notes;
    /** @param {string} key */
    const lines = (key) =>
      noteLines(
        typeof notes === "object" && notes !== null
          ? /** @type {Record<string, unknown>} */ (notes)[key]
          : undefined,
      );
    found.set(tag, {
      tag,
      migrations: mark("migrations"),
      config: mark("config"),
      security: /** @type {Record<string, unknown>} */ (item).security === true,
      notes: { migrations: lines("migrations"), config: lines("config") },
      zip: zipOf(/** @type {Record<string, unknown>} */ (item).zip, tag),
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
 * Explicação de uma variável de ambiente (`variables` do release.json, #435):
 * para que serve, se é obrigatória, o padrão ("" é vazio; null, sem padrão), os
 * valores aceitos, um exemplo e o que acontece sem ela.
 * @typedef {{
 *   name: string,
 *   required: boolean,
 *   purpose: string,
 *   default: string | null,
 *   values: string,
 *   example: string,
 *   without: string,
 * }} VariableInfo
 *
 * Uma variável nova ou alterada no intervalo. Sem `info`, o release.json não a
 * explica, e o assistente a trata como obrigatória.
 * @typedef {{ name: string, kind: "added" | "changed", info: VariableInfo | null }} PlannedVariable
 */

/**
 * Explicações do release.json, pelo nome da variável. Uma entrada incompleta é
 * ignorada: na dúvida, o assistente pede a confirmação. Um release.json sem a
 * lista (versões até a v0.12.0) dá um mapa vazio.
 * @param {unknown} value
 * @returns {Map<string, VariableInfo>}
 */
export function parseVariables(value) {
  /** @type {Map<string, VariableInfo>} */
  const found = new Map();
  if (!Array.isArray(value)) return found;
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const raw = /** @type {Record<string, unknown>} */ (item);
    const { name, required, purpose, values, example, without } = raw;
    if (typeof name !== "string" || !/^[A-Z][A-Z0-9_]*$/.test(name)) continue;
    if (typeof required !== "boolean") continue;
    if (raw.default !== null && typeof raw.default !== "string") continue;
    const texts = [purpose, values, example, without];
    if (!texts.every((text) => typeof text === "string" && text.trim() !== "")) continue;
    const [p, v, e, w] = /** @type {string[]} */ (texts).map((text) => text.slice(0, NOTE_LENGTH));
    found.set(name, {
      name,
      required,
      purpose: p ?? "",
      default: raw.default,
      values: v ?? "",
      example: e ?? "",
      without: w ?? "",
    });
  }
  return found;
}

/** Nome de variável de ambiente entre crases, nas linhas da seção Configuração. */
const ENV_NAME = /`([A-Z][A-Z0-9_]*)`/g;

/** Um ou mais nomes entre crases, separados por vírgula ou "e". */
const NAMES = "(`[A-Z][A-Z0-9_]*`(?:(?:\\s*,\\s*|\\s+e\\s+)`[A-Z][A-Z0-9_]*`)*)";
/** "Variável nova: `X`", no começo da linha. */
const DECLARED = new RegExp(
  `^vari[aá]ve(?:l|is)\\s+(nova|alterada|removida)s?\\s*:\\s*${NAMES}`,
  "i",
);
/** "`X` muda o formato": a linha que começa pelo nome fala de uma alteração dele. */
const SUBJECT = new RegExp(`^${NAMES}`);

/**
 * As variáveis que uma linha da seção Configuração declara. Um nome citado no
 * meio da explicação não conta (#435). Null quando a linha não declara nada.
 * @param {string} line
 * @returns {{ kind: "added" | "changed" | "removed", names: string[] } | null}
 */
function declaration(line) {
  const text = line.replace(/^[-*+]\s+/, "").replace(/^\*\*Incompatível:\*\*\s*/i, "");
  const declared = text.match(DECLARED);
  const list = declared ? declared[2] : text.match(SUBJECT)?.[1];
  if (!list) return null;
  const word = declared?.[1]?.toLowerCase();
  return {
    kind: word === "nova" ? "added" : word === "removida" ? "removed" : "changed",
    names: [...list.matchAll(ENV_NAME)].map(([, name]) => /** @type {string} */ (name)),
  };
}

/**
 * Variáveis que as versões do intervalo criam, alteram ou removem, lidas da
 * seção Configuração das notas (#136). As linhas dizem "Variável nova: `X`",
 * "Variável alterada: `X`" ou "Variável removida: `X`"; uma linha que começa
 * por `X` também conta como alteração. Um nome citado no resto do texto não
 * conta. As versões são lidas da mais antiga para a mais nova: vale o que a última versão diz de cada variável, mas uma variável
 * nova continua nova se uma versão seguinte a alterar.
 * @param {Release[]} versions as versões do intervalo, da mais antiga para a mais nova
 * @returns {{ added: string[], changed: string[], removed: string[] }}
 */
export function configChanges(versions) {
  /** @type {Map<string, "added" | "changed" | "removed">} */
  const state = new Map();
  for (const version of versions) {
    for (const line of version.notes?.config ?? []) {
      const found = declaration(line);
      if (!found) continue;
      const { kind } = found;
      for (const key of found.names) {
        // Uma variável nova continua nova mesmo se uma versão seguinte a alterar.
        if (kind === "changed" && state.get(key) === "added") continue;
        state.delete(key);
        state.set(key, kind);
      }
    }
  }
  /** @param {string} kind */
  const of = (kind) => [...state].filter(([, value]) => value === kind).map(([name]) => name);
  return { added: of("added"), changed: of("changed"), removed: of("removed") };
}

/**
 * O que fazer com as variáveis do intervalo:
 * - `required`: as obrigatórias, e as que o release.json não explica;
 * - `optional`: as opcionais, que ninguém precisa criar;
 * - `unclear`: versões que pedem configuração sem dizer qual, porque o texto não
 *   veio ou porque um item cita uma variável que nenhuma linha declara. O
 *   corretor confere nas notas.
 * @param {Release[]} versions as versões do intervalo, da mais antiga para a mais nova
 * @param {Map<string, VariableInfo>} variables explicações de parseVariables
 * @returns {{ required: PlannedVariable[], optional: PlannedVariable[], unclear: Release[] }}
 */
export function configPlan(versions, variables) {
  const { added, changed, removed } = configChanges(versions);
  /** @param {"added" | "changed"} kind */
  const planned = (kind) => (/** @type {string} */ name) => ({
    name,
    kind,
    info: variables.get(name) ?? null,
  });
  const items = [...added.map(planned("added")), ...changed.map(planned("changed"))];
  const known = new Set([...added, ...changed, ...removed]);
  const unclear = versions.filter(
    (item) =>
      item.config &&
      (item.notes.config.length === 0 ||
        item.notes.config.some(
          (line) =>
            !declaration(line) &&
            [...line.matchAll(ENV_NAME)].some(([, name]) => !known.has(name ?? "")),
        )),
  );
  return {
    required: items.filter((item) => item.info?.required !== false),
    optional: items.filter((item) => item.info?.required === false),
    unclear,
  };
}

/**
 * Nome do ZIP de uma versão: o da lista de versões (release.json) ou, sem ele,
 * o nome antigo, porque só um release.json anterior à #327 não traz o nome e,
 * nele, todas as versões usavam o nome antigo.
 * @param {Release[]} releases lista de parseReleases
 * @param {string} tag
 */
export function zipName(releases, tag) {
  return releases.find((item) => item.tag === tag)?.zip || legacyZipName(tag);
}

/**
 * Link direto do ZIP de uma versão (o arquivo anexado à release).
 * @param {string} repository dono/nome
 * @param {string} tag
 * @param {Release[]} releases lista de parseReleases, para o nome do ZIP
 */
export function zipUrl(repository, tag, releases) {
  return `https://github.com/${repository}/releases/download/${tag}/${zipName(releases, tag)}`;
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
