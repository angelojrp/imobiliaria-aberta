import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";

/**
 * Segunda forma de entrada (#530, ADR-003): quem só tem uma perde o painel
 * junto com o celular. Aqui nada abre sessão nem cria caminho de recuperação;
 * o Início só conta as formas que já existem e avisa.
 */

/** Por quanto tempo o aviso fica adiado. */
export const SECOND_ENTRY_SNOOZE_DAYS = 30;

export interface EntryForms {
  /** Passkeys da pessoa; uma passkey sincronizada conta como uma. */
  passkeys: number;
  /** E-mail de envio configurado: o link de acesso chega a quem tem acesso. */
  emailConfigured: boolean;
  /** Conta do provedor de identidade vinculada, com o provedor ligado. */
  providerLinked: boolean;
}

export function countEntryForms({ passkeys, emailConfigured, providerLinked }: EntryForms): number {
  return passkeys + Number(emailConfigured) + Number(providerLinked);
}

/** Chave em app_settings da data até quando a pessoa adiou o aviso. */
export function secondEntrySnoozeKey(userId: string): string {
  return `second_entry.snooze:${userId}`;
}

export async function isSecondEntrySnoozed(
  db: Database,
  userId: string,
  now: Date,
): Promise<boolean> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, secondEntrySnoozeKey(userId)))
    .limit(1);
  return Date.parse(row?.value ?? "") > now.getTime();
}

export async function snoozeSecondEntry(db: Database, userId: string, now: Date): Promise<void> {
  const until = new Date(now.getTime() + SECOND_ENTRY_SNOOZE_DAYS * 86_400_000);
  const value = until.toISOString();
  await db
    .insert(appSettings)
    .values({ key: secondEntrySnoozeKey(userId), value })
    .onDuplicateKeyUpdate({ set: { value } });
}
