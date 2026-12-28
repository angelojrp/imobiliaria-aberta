import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";
import { addDays, localDay } from "../stats/model.js";

/**
 * Última cópia dos dados (#531): só o dia, no horário de Brasília, sem quem
 * baixou nem de onde. O Início lembra o dono quando ela passa do prazo.
 */

/** Idade, em dias, a partir da qual o Início lembra o dono (mais de 30). */
export const EXPORT_REMINDER_DAYS = 30;
/** Por quanto tempo o lembrete fica dispensado. */
export const EXPORT_SNOOZE_DAYS = 30;

export const LAST_EXPORT_KEY = "portability.last_export";
export const EXPORT_SNOOZE_KEY = "portability.reminder_snoozed_until";

async function readDay(db: Database, key: string): Promise<string | null> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .limit(1);
  return row?.value ?? null;
}

async function writeDay(db: Database, key: string, value: string): Promise<void> {
  await db.insert(appSettings).values({ key, value }).onDuplicateKeyUpdate({ set: { value } });
}

/** Dia (AAAA-MM-DD) da última exportação; null se nunca foi feita. */
export function readLastExport(db: Database): Promise<string | null> {
  return readDay(db, LAST_EXPORT_KEY);
}

export function recordExport(db: Database, now: Date): Promise<void> {
  return writeDay(db, LAST_EXPORT_KEY, localDay(now));
}

export function snoozeExportReminder(db: Database, now: Date): Promise<void> {
  return writeDay(db, EXPORT_SNOOZE_KEY, addDays(localDay(now), EXPORT_SNOOZE_DAYS));
}

export type ExportReminder = { lastExport: string | null };

/** O que o Início deve lembrar; null quando a cópia é recente ou o aviso foi dispensado. */
export async function loadExportReminder(db: Database, now: Date): Promise<ExportReminder | null> {
  const [lastExport, snoozedUntil] = await Promise.all([
    readLastExport(db),
    readDay(db, EXPORT_SNOOZE_KEY),
  ]);
  const today = localDay(now);
  if (snoozedUntil && today < snoozedUntil) return null;
  if (lastExport && today <= addDays(lastExport, EXPORT_REMINDER_DAYS)) return null;
  return { lastExport };
}
