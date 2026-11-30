// @ts-check
// Progresso salvo no navegador para o corretor continuar depois (ADR-009).
// Só os campos desta lista são gravados: senhas, token e as chaves geradas
// (AUTH_SECRET, INSTALL_CODE) nunca entram. Ao retomar, o wizard pede as
// senhas de novo e gera chaves novas.

export const STORAGE_KEY = "open-real-estate:wizard:v1";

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
  emailSkipped: "boolean",
  smtpHost: "string",
  smtpPort: "string",
  smtpUser: "string",
  smtpFrom: "string",
  secretsShown: "boolean",
});

/**
 * @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void, removeItem(key: string): void }} StorageLike
 * @typedef {Record<string, string | boolean>} Progress
 */

/**
 * Copia do estado só os campos da lista, com o tipo certo.
 * @param {Record<string, unknown>} state
 * @returns {Progress}
 */
export function pickProgress(state) {
  /** @type {Progress} */
  const progress = {};
  for (const [key, type] of Object.entries(SAVED_FIELDS)) {
    const value = state[key];
    if (typeof value === type) progress[key] = /** @type {string | boolean} */ (value);
  }
  return progress;
}

/**
 * Grava o progresso. Falhas do armazenamento (modo privado, cota) são
 * ignoradas: o wizard funciona sem salvar.
 * @param {StorageLike | null} storage
 * @param {Record<string, unknown>} state
 */
export function saveProgress(storage, state) {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(pickProgress(state)));
  } catch {
    // Sem armazenamento, o progresso só não fica salvo.
  }
}

/**
 * @param {StorageLike | null} storage
 * @returns {Progress | null}
 */
export function loadProgress(storage) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    return pickProgress(parsed);
  } catch {
    return null;
  }
}

/** @param {StorageLike | null} storage */
export function clearProgress(storage) {
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Nada a apagar.
  }
}
