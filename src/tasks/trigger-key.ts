import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";
import { TASKS_LAST_CALL_SETTING } from "./model.js";

/**
 * Chave do disparo externo das tarefas (#502). Fica em app_settings, fora da
 * exportação: só o SHA-256, porque a chave tem 256 bits aleatórios. O texto dela
 * existe uma única vez, na resposta que a gerou.
 */
export const TASKS_KEY_SETTING = "tasks.key";

/** Prefixo que permite reconhecer a chave num vazamento. */
const KEY_PREFIX = "imobiliaria_aberta_tarefas_";
const KEY_PATTERN = /^imobiliaria_aberta_tarefas_[A-Za-z0-9_-]{43}$/;

interface StoredKey {
  id: string;
  hash: string;
  createdAt: string;
}

/** O que a tela mostra; nem a chave nem o hash saem daqui. */
export interface TriggerView {
  id: string;
  createdAt: Date;
  lastCallAt: Date | null;
}

const hashKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

function parseKey(value: string | undefined): StoredKey | null {
  if (value === undefined) return null;
  try {
    const { id, hash, createdAt } = JSON.parse(value) as Partial<StoredKey>;
    if (typeof id !== "string" || typeof hash !== "string" || typeof createdAt !== "string") {
      return null;
    }
    return { id, hash, createdAt };
  } catch {
    return null;
  }
}

function parseLastCall(value: string | undefined, keyId: string): Date | null {
  if (value === undefined) return null;
  try {
    const { key, at } = JSON.parse(value) as { key?: unknown; at?: unknown };
    const date = new Date(typeof at === "string" ? at : Number.NaN);
    return key === keyId && !Number.isNaN(date.getTime()) ? date : null;
  } catch {
    return null;
  }
}

async function readRaw(db: Database): Promise<string | undefined> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, TASKS_KEY_SETTING));
  return row?.value;
}

/** Situação do disparo externo; null sem chave gerada. */
export async function readTrigger(db: Database): Promise<TriggerView | null> {
  const rows = await db
    .select({ key: appSettings.key, value: appSettings.value })
    .from(appSettings)
    .where(inArray(appSettings.key, [TASKS_KEY_SETTING, TASKS_LAST_CALL_SETTING]));
  const values = new Map(rows.map((row) => [row.key, row.value]));
  const stored = parseKey(values.get(TASKS_KEY_SETTING));
  if (!stored) return null;
  return {
    id: stored.id,
    createdAt: new Date(stored.createdAt),
    lastCallAt: parseLastCall(values.get(TASKS_LAST_CALL_SETTING), stored.id),
  };
}

/**
 * Gera a chave e devolve o texto dela, que não é guardado. `replaces` é o id da
 * chave que a tela mostrava, ou null para a primeira. Se a situação já mudou (outra
 * aba, ou o formulário reenviado ao recarregar), devolve null e nada muda.
 */
export async function generateTriggerKey(
  db: Database,
  replaces: string | null,
  now = new Date(),
): Promise<string | null> {
  const key = `${KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  const value = JSON.stringify({
    id: randomUUID(),
    hash: hashKey(key),
    createdAt: now.toISOString(),
  } satisfies StoredKey);
  if (replaces === null) {
    const [result] = await db
      .insert(appSettings)
      .ignore()
      .values({ key: TASKS_KEY_SETTING, value });
    return result.affectedRows === 1 ? key : null;
  }
  const old = await readRaw(db);
  if (old === undefined || parseKey(old)?.id !== replaces) return null;
  const [result] = await db
    .update(appSettings)
    .set({ value })
    .where(and(eq(appSettings.key, TASKS_KEY_SETTING), eq(appSettings.value, old)));
  return result.affectedRows === 1 ? key : null;
}

/** Apaga a chave: o endereço volta a responder 404. */
export async function removeTriggerKey(db: Database): Promise<void> {
  await db
    .delete(appSettings)
    .where(inArray(appSettings.key, [TASKS_KEY_SETTING, TASKS_LAST_CALL_SETTING]));
}

/** Confere a chave recebida; devolve o id dela, ou null (errada, malformada ou nenhuma gerada). */
export async function verifyTriggerKey(
  db: Database,
  key: string | undefined,
): Promise<string | null> {
  if (key === undefined || !KEY_PATTERN.test(key)) return null;
  const stored = parseKey(await readRaw(db));
  if (!stored) return null;
  const expected = Buffer.from(stored.hash, "hex");
  const given = Buffer.from(hashKey(key), "hex");
  return expected.length === given.length && timingSafeEqual(expected, given) ? stored.id : null;
}

/** Registra a chegada de um disparo com a chave certa. */
export async function recordCall(db: Database, keyId: string, now = new Date()): Promise<void> {
  const value = JSON.stringify({ key: keyId, at: now.toISOString() });
  await db
    .insert(appSettings)
    .values({ key: TASKS_LAST_CALL_SETTING, value })
    .onDuplicateKeyUpdate({ set: { value } });
}
