import { and, eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings, offers } from "../db/schema.js";

/**
 * Pendência "site sem CRECI" (#576): o número deve constar de toda propaganda
 * (Decreto 81.871/1978, art. 4º). Só avisa, nunca impede a publicação. O dono
 * pode dispensar o aviso ("Não se aplica", por exemplo nos imóveis próprios) e
 * voltar atrás; a dispensa não muda nada no site público.
 */

/** Chave da dispensa em app_settings; sem a linha, o aviso vale. */
export const CRECI_DISMISSED_KEY = "pending.creci_dismissed";

/** O campo do CRECI na página Sobre do painel. */
export const CRECI_FIELD_ID = "campo-creci";
export const CRECI_FIELD_PATH = `/painel/site/sobre#${CRECI_FIELD_ID}`;

export async function readCreciDismissed(db: Database): Promise<boolean> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, CRECI_DISMISSED_KEY))
    .limit(1);
  return row !== undefined;
}

export async function writeCreciDismissed(db: Database, dismissed: boolean): Promise<void> {
  if (!dismissed) {
    await db.delete(appSettings).where(eq(appSettings.key, CRECI_DISMISSED_KEY));
    return;
  }
  await db
    .insert(appSettings)
    .values({ key: CRECI_DISMISSED_KEY, value: "1" })
    .onDuplicateKeyUpdate({ set: { value: "1" } });
}

/** O dono ainda precisa ouvir falar do CRECI: o campo está vazio e não houve dispensa. */
export async function creciMissing(db: Database, creci: string | undefined): Promise<boolean> {
  return !creci && !(await readCreciDismissed(db));
}

/** A pendência do Início e do resumo: falta o CRECI e há anúncio no ar. */
export async function creciPending(db: Database, creci: string | undefined): Promise<boolean> {
  if (!(await creciMissing(db, creci))) return false;
  const [onAir] = await db
    .select({ id: offers.id })
    .from(offers)
    .where(and(eq(offers.status, "published"), eq(offers.available, true)))
    .limit(1);
  return onAir !== undefined;
}
