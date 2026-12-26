import { randomUUID } from "node:crypto";
import { and, count, eq, gt, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  appSettings,
  neighborhoods,
  searchAlertNotifications,
  searchAlerts,
} from "../db/schema.js";
import type { Acceptance } from "../terms/terms.js";
import { type AlertCriteria, CONFIRMATION_INTERVAL_MS, unconfirmedCutoff } from "./model.js";

/**
 * Alertas no banco (#175, ADR-011). Só este módulo e o disparo (notify.ts)
 * leem `search_alerts`; nenhuma consulta pública junta essa tabela.
 */

/** Bairro da lista pelo endereço da busca (#176): id para o alerta e nome para os critérios. */
export async function alertNeighborhoodBySlug(
  db: Database,
  slug: string,
): Promise<{ id: string; name: string } | undefined> {
  const [row] = await db
    .select({ id: neighborhoods.id, name: neighborhoods.name })
    .from(neighborhoods)
    .where(eq(neighborhoods.slug, slug))
    .limit(1);
  return row;
}

/** Alertas confirmados de um bairro: quantos, sem ler quem. */
export async function countNeighborhoodAlerts(
  db: Pick<Database, "select">,
  neighborhoodId: string,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(searchAlerts)
    .where(
      and(eq(searchAlerts.neighborhoodId, neighborhoodId), isNotNull(searchAlerts.confirmedAt)),
    );
  return row?.total ?? 0;
}

/**
 * Passa os alertas de um bairro para outro, na união dos dois (#274). Cada
 * inscrição continua sendo a mesma linha, para o link de descadastro já enviado
 * seguir valendo.
 */
export async function moveNeighborhoodAlerts(
  db: Pick<Database, "update">,
  fromId: string,
  toId: string,
): Promise<void> {
  await db
    .update(searchAlerts)
    .set({ neighborhoodId: toId })
    .where(eq(searchAlerts.neighborhoodId, fromId));
}

/** O alerta ainda vale: confirmado, ou não confirmado dentro dos 7 dias. */
const alive = (now: Date) =>
  or(isNotNull(searchAlerts.confirmedAt), gt(searchAlerts.createdAt, unconfirmedCutoff(now)));

/** Alertas guardados que aceitaram uma versão do termo (#484): quantos, sem ler quem. */
export async function countAcceptedAlerts(
  db: Database,
  version: string,
  now: Date,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(searchAlerts)
    .where(and(eq(searchAlerts.consentVersion, version), alive(now)));
  return row?.total ?? 0;
}

/** Mesmos critérios (null casa com null). */
function sameCriteria(criteria: AlertCriteria) {
  const match = <T>(column: Parameters<typeof eq>[0], value: T | null) =>
    value === null ? isNull(column) : eq(column, value);
  return and(
    match(searchAlerts.purpose, criteria.purpose),
    match(searchAlerts.propertyType, criteria.propertyType),
    match(searchAlerts.locality, criteria.locality),
    match(searchAlerts.neighborhoodId, criteria.neighborhoodId),
    match(searchAlerts.maxPriceCents, criteria.maxPriceCents),
  );
}

export interface CreatedAlert {
  id: string;
  /**
   * Reservou o envio da confirmação: o alerta ainda não está confirmado e o
   * endereço não recebeu confirmação nas últimas 24 horas. false = nada a enviar.
   */
  sendConfirmation: boolean;
}

/** Linha de app_settings que só serve de trava: serializa as inscrições (createAlert). */
export const ALERT_INTAKE_LOCK_KEY = "alerts.intake_lock";

/**
 * Grava a inscrição (sem confirmação) e reserva o envio da confirmação. O mesmo
 * e-mail com os mesmos critérios reaproveita a linha: um alerta confirmado não
 * recebe outra confirmação, e um pendente renova o consentimento. A confirmação
 * sai no máximo uma vez por endereço a cada 24 horas, para que o site não sirva
 * para encher a caixa de outra pessoa (ADR-011 §7).
 *
 * Tudo numa transação que começa gravando a linha de trava, como a entrada dos
 * pedidos (lockIntake): duas inscrições ao mesmo tempo esperam uma pela outra,
 * então não nascem dois alertas iguais (que repetiriam os avisos) nem saem duas
 * confirmações. A trava vem antes de qualquer leitura, para não haver deadlock.
 */
export async function createAlert(
  db: Database,
  email: string,
  criteria: AlertCriteria,
  { consentVersion, consentAt }: Acceptance,
  now: Date,
): Promise<CreatedAlert> {
  const acceptance = { consentVersion, consentAt };
  return db.transaction(async (tx) => {
    await tx
      .insert(appSettings)
      .values({ key: ALERT_INTAKE_LOCK_KEY, value: "1" })
      .onDuplicateKeyUpdate({ set: { value: "1" } });
    const [existing] = await tx
      .select({ id: searchAlerts.id, confirmedAt: searchAlerts.confirmedAt })
      .from(searchAlerts)
      .where(and(eq(searchAlerts.email, email), sameCriteria(criteria), alive(now)))
      .limit(1);
    let id: string;
    if (existing) {
      id = existing.id;
      if (existing.confirmedAt) return { id, sendConfirmation: false };
      await tx.update(searchAlerts).set(acceptance).where(eq(searchAlerts.id, id));
    } else {
      id = randomUUID();
      await tx.insert(searchAlerts).values({
        id,
        email,
        ...criteria,
        ...acceptance,
        createdAt: now,
      });
    }
    const [recent] = await tx
      .select({ id: searchAlerts.id })
      .from(searchAlerts)
      .where(
        and(
          eq(searchAlerts.email, email),
          gt(searchAlerts.confirmationSentAt, new Date(now.getTime() - CONFIRMATION_INTERVAL_MS)),
        ),
      )
      .limit(1);
    if (recent) return { id, sendConfirmation: false };
    await tx.update(searchAlerts).set({ confirmationSentAt: now }).where(eq(searchAlerts.id, id));
    return { id, sendConfirmation: true };
  });
}

/** Falha no envio da confirmação: devolve a reserva, para a próxima tentativa sair. */
export async function releaseAlertConfirmation(db: Database, id: string): Promise<void> {
  await db.update(searchAlerts).set({ confirmationSentAt: null }).where(eq(searchAlerts.id, id));
}

/** Alerta do link por e-mail: o que ainda vale (o vencido responde como o inexistente). */
export async function findAlert(
  db: Database,
  id: string,
  now: Date,
): Promise<{ id: string; confirmed: boolean } | null> {
  const [row] = await db
    .select({ id: searchAlerts.id, confirmedAt: searchAlerts.confirmedAt })
    .from(searchAlerts)
    .where(and(eq(searchAlerts.id, id), alive(now)))
    .limit(1);
  return row ? { id: row.id, confirmed: row.confirmedAt !== null } : null;
}

/** Confirma o alerta (dupla adesão). Confirmar de novo não muda o momento. */
export async function confirmAlert(db: Database, id: string, now: Date): Promise<boolean> {
  const [result] = await db
    .update(searchAlerts)
    .set({ confirmedAt: now })
    .where(and(eq(searchAlerts.id, id), isNull(searchAlerts.confirmedAt), alive(now)));
  return result.affectedRows > 0;
}

/** Descadastro: apaga a linha e, em cascata, as ofertas já avisadas (ADR-011 §3). */
export async function cancelAlert(db: Database, id: string): Promise<boolean> {
  const [result] = await db.delete(searchAlerts).where(eq(searchAlerts.id, id));
  return result.affectedRows > 0;
}

/** Limpeza do prazo: apaga os alertas não confirmados há mais de 7 dias. Idempotente. */
export async function purgeExpiredAlerts(db: Database, now: Date): Promise<number> {
  const [result] = await db
    .delete(searchAlerts)
    .where(
      and(isNull(searchAlerts.confirmedAt), lt(searchAlerts.createdAt, unconfirmedCutoff(now))),
    );
  return result.affectedRows;
}

/** Alertas confirmados, com o endereço do bairro da lista para a consulta pública. */
export async function listConfirmedAlerts(db: Database) {
  return db
    .select({
      id: searchAlerts.id,
      email: searchAlerts.email,
      purpose: searchAlerts.purpose,
      propertyType: searchAlerts.propertyType,
      locality: searchAlerts.locality,
      neighborhoodId: searchAlerts.neighborhoodId,
      neighborhoodSlug: neighborhoods.slug,
      neighborhoodName: neighborhoods.name,
      maxPriceCents: searchAlerts.maxPriceCents,
      confirmedAt: searchAlerts.confirmedAt,
    })
    .from(searchAlerts)
    .leftJoin(neighborhoods, eq(searchAlerts.neighborhoodId, neighborhoods.id))
    .where(isNotNull(searchAlerts.confirmedAt));
}

/** Ofertas já avisadas ao alerta. */
export async function notifiedOffers(db: Database, alertId: string): Promise<Set<string>> {
  const rows = await db
    .select({ offerId: searchAlertNotifications.offerId })
    .from(searchAlertNotifications)
    .where(eq(searchAlertNotifications.alertId, alertId));
  return new Set(rows.map((row) => row.offerId));
}

/**
 * Reivindica o aviso da oferta ao alerta antes do envio. A chave (alerta,
 * oferta) é única: entre dois processos ou duas rodadas, só um consegue, então
 * a oferta nunca vai duas vezes ao mesmo inscrito.
 */
export async function claimNotification(
  db: Database,
  alertId: string,
  offerId: string,
  now: Date,
): Promise<boolean> {
  const [result] = await db
    .insert(searchAlertNotifications)
    .ignore()
    .values({ alertId, offerId, notifiedAt: now });
  return result.affectedRows > 0;
}

/** Envio falhou: devolve as reservas, para as ofertas irem na próxima rodada. */
export async function releaseNotifications(
  db: Database,
  alertId: string,
  offerIds: string[],
): Promise<void> {
  for (const offerId of offerIds) {
    await db
      .delete(searchAlertNotifications)
      .where(
        and(
          eq(searchAlertNotifications.alertId, alertId),
          eq(searchAlertNotifications.offerId, offerId),
        ),
      );
  }
}

/** Apaga todos os alertas, com os avisos registrados: só na restauração da demonstração (ADR-017). */
export async function deleteAllAlerts(db: Pick<Database, "delete">): Promise<void> {
  await db.delete(searchAlerts);
}
