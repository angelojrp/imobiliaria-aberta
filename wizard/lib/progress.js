// @ts-check
// Progresso salvo no navegador para o corretor continuar depois (ADR-009).
// Só os campos das listas abaixo são gravados: senhas, token e as chaves
// geradas (AUTH_SECRET, INSTALL_CODE) nunca entram. Ao retomar, o wizard pede
// as senhas e o token de novo e gera chaves novas.

export const STORAGE_KEY = "imobiliaria-aberta:wizard:v1";

/** Progresso do caminho automático, separado do guiado. */
export const AUTO_STORAGE_KEY = "imobiliaria-aberta:wizard:auto:v1";

/**
 * Chaves usadas antes da troca do nome (#327, ADR-015), para cada chave atual.
 * Um progresso salvo nelas é lido uma vez, passado para a chave atual e apagado.
 */
export const LEGACY_STORAGE_KEYS = /** @type {Readonly<Record<string, string>>} */ ({
  [STORAGE_KEY]: "open-real-estate:wizard:v1",
  [AUTO_STORAGE_KEY]: "open-real-estate:wizard:auto:v1",
});

/** Campos não secretos que podem ser salvos, com o tipo de cada um. */
export const SAVED_FIELDS = /** @type {const} */ ({
  provider: "string",
  step: "string",
  baseUrl: "string",
  hostingDone: "boolean",
  dbHost: "string",
  dbPort: "string",
  dbName: "string",
  dbUser: "string",
  mediaDir: "string",
  themesDir: "string",
  emailSkipped: "boolean",
  smtpHost: "string",
  smtpPort: "string",
  smtpUser: "string",
  smtpFrom: "string",
  secretsShown: "boolean",
});

/**
 * Campos não secretos do caminho automático: o que o wizard criou na conta e
 * as etapas concluídas, para retomar e para desfazer só o que é dele.
 */
export const AUTO_SAVED_FIELDS = /** @type {const} */ ({
  provider: "string",
  mode: "string",
  phase: "string",
  orderId: "number",
  planLabel: "string",
  domainMode: "string",
  domain: "string",
  siteName: "string",
  tag: "string",
  zip: "string",
  dist: "string",
  repository: "string",
  username: "string",
  rootDir: "string",
  siteRequested: "boolean",
  siteVhost: "string",
  dbName: "string",
  dbRequested: "boolean",
  mailOrderId: "string",
  mailAddress: "string",
  mailboxId: "string",
  mailRequested: "boolean",
  mailSkip: "string",
  mailLimit: "string",
  buildUuid: "string",
  checkAfter: "string",
  fromTag: "string",
  fromArchive: "string",
  toArchive: "string",
  guided: "boolean",
  backupConfirmed: "boolean",
  done: "string",
  failed: "string",
});

/**
 * @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void, removeItem(key: string): void }} StorageLike
 * @typedef {Record<string, string | boolean | number>} Progress
 * @typedef {Readonly<Record<string, "string" | "boolean" | "number">>} FieldTypes
 */

/**
 * Copia do estado só os campos da lista, com o tipo certo.
 * @param {Record<string, unknown>} state
 * @param {FieldTypes} [fields]
 * @returns {Progress}
 */
export function pickProgress(state, fields = SAVED_FIELDS) {
  /** @type {Progress} */
  const progress = {};
  for (const [key, type] of Object.entries(fields)) {
    const value = state[key];
    if (typeof value === type) progress[key] = /** @type {string | boolean | number} */ (value);
  }
  return progress;
}

/**
 * Grava o progresso. Falhas do armazenamento (modo privado, cota) são
 * ignoradas: o wizard funciona sem salvar.
 * @param {StorageLike | null} storage
 * @param {Record<string, unknown>} state
 * @param {string} [key]
 * @param {FieldTypes} [fields]
 */
export function saveProgress(storage, state, key = STORAGE_KEY, fields = SAVED_FIELDS) {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(pickProgress(state, fields)));
  } catch {
    // Sem armazenamento, o progresso só não fica salvo.
  }
}

/**
 * Lê o progresso. Sem nada na chave atual, lê o da chave anterior à #327 e o
 * passa para a atual, apagando o antigo.
 * @param {StorageLike | null} storage
 * @param {string} [key]
 * @param {FieldTypes} [fields]
 * @returns {Progress | null}
 */
export function loadProgress(storage, key = STORAGE_KEY, fields = SAVED_FIELDS) {
  if (!storage) return null;
  try {
    let raw = storage.getItem(key);
    const legacy = LEGACY_STORAGE_KEYS[key];
    if (!raw && legacy) {
      raw = storage.getItem(legacy);
      if (raw) {
        storage.setItem(key, raw);
        storage.removeItem(legacy);
      }
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    return pickProgress(parsed, fields);
  } catch {
    return null;
  }
}

/**
 * @param {StorageLike | null} storage
 * @param {string} [key]
 */
export function clearProgress(storage, key = STORAGE_KEY) {
  if (!storage) return;
  try {
    storage.removeItem(key);
    const legacy = LEGACY_STORAGE_KEYS[key];
    if (legacy) storage.removeItem(legacy);
  } catch {
    // Nada a apagar.
  }
}
