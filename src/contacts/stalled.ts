import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";
import { daysSince } from "../pending/model.js";
import { type ContactStatus, ENDED_CONTACT_STATUSES } from "./model.js";

/**
 * Contato parado (#490): atendimento aberto sem retorno há N dias. A data de
 * referência é a do último retorno registrado (#498) e, no contato que ainda não tem
 * nenhum, a da última alteração (contacts.updated_at).
 * Fechado, perdido e apagado nunca são parados.
 */

/** Chave do prazo em app_settings, alterado só pelo dono. */
export const STALLED_DAYS_KEY = "contacts.stalled_days";

export const DEFAULT_STALLED_DAYS = 2;
export const MIN_STALLED_DAYS = 1;
export const MAX_STALLED_DAYS = 365;

/** Prazo válido a partir de um texto (formulário ou app_settings); undefined se não for. */
export function parseStalledDays(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^\d{1,3}$/.test(value.trim())) return undefined;
  const days = Number(value.trim());
  return days >= MIN_STALLED_DAYS && days <= MAX_STALLED_DAYS ? days : undefined;
}

/** Há quantos dias o contato está parado; null se ainda não passou do prazo ou já encerrou. */
export function stalledFor(
  contact: { status: ContactStatus; updatedAt: Date; lastReturnAt: Date | null },
  now: Date,
  threshold: number,
): number | null {
  if (ENDED_CONTACT_STATUSES.includes(contact.status)) return null;
  const days = daysSince(contact.lastReturnAt ?? contact.updatedAt, now);
  return days >= threshold ? days : null;
}

export async function readStalledDays(db: Database): Promise<number> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, STALLED_DAYS_KEY))
    .limit(1);
  return parseStalledDays(row?.value) ?? DEFAULT_STALLED_DAYS;
}

export async function writeStalledDays(db: Database, days: number): Promise<void> {
  const value = String(days);
  await db
    .insert(appSettings)
    .values({ key: STALLED_DAYS_KEY, value })
    .onDuplicateKeyUpdate({ set: { value } });
}
