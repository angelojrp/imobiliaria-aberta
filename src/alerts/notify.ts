import type { FastifyBaseLogger } from "fastify";
import type { Mailer } from "../auth/mailer.js";
import { groupListings, listPublishedOffers, type PublicOfferFilters } from "../catalog/catalog.js";
import { signLinkToken } from "../contacts/link-token.js";
import type { Database } from "../db/client.js";
import type { SiteSettings } from "../site/settings.js";
import { TASKS } from "../tasks/model.js";
import { type TaskGuard, unguarded } from "../tasks/runs.js";
import {
  claimNotification,
  listConfirmedAlerts,
  notifiedOffers,
  releaseAlertConfirmation,
  releaseNotifications,
} from "./alerts.js";
import { buildAlertConfirmationEmail, buildAlertMatchEmail } from "./emails.js";
import { criteriaLabels, MAX_OFFERS_PER_EMAIL } from "./model.js";

/** Página que confirma o alerta (GET mostra, POST confirma). */
export const ALERT_CONFIRM_PATH = "/alertas/confirmar";
/** Página que cancela o alerta (GET mostra, POST apaga; também o descadastro de um clique). */
export const ALERT_CANCEL_PATH = "/alertas/cancelar";

/** Link do e-mail com o id do alerta e o token da finalidade (ADR-011 §4), na querystring. */
function alertLink(
  baseUrl: string,
  secret: string,
  path: string,
  purpose: "alert-confirm" | "alert-cancel",
  alertId: string,
): string {
  const url = new URL(path, baseUrl);
  url.searchParams.set("a", alertId);
  url.searchParams.set("t", signLinkToken(secret, purpose, alertId));
  return url.href;
}

export const confirmLink = (baseUrl: string, secret: string, alertId: string) =>
  alertLink(baseUrl, secret, ALERT_CONFIRM_PATH, "alert-confirm", alertId);

export const cancelLink = (baseUrl: string, secret: string, alertId: string) =>
  alertLink(baseUrl, secret, ALERT_CANCEL_PATH, "alert-cancel", alertId);

export interface AlertMailDeps {
  db: Database;
  mailer: Mailer;
  site: SiteSettings;
  log: FastifyBaseLogger;
  /** AUTH_SECRET: assina os links. */
  secret: string;
  baseUrl: string;
}

/** Só o código do erro vai para o log: nunca o destinatário, os critérios nem o texto (ADR-011 §8). */
function errorCode(error: unknown): string {
  const { code } = (error ?? {}) as { code?: unknown };
  return typeof code === "string" ? code : "EUNKNOWN";
}

/**
 * Envia a confirmação da inscrição. Falha devolve a reserva do envio, para a
 * próxima tentativa sair, e registra só o código.
 */
export async function sendAlertConfirmation(
  deps: AlertMailDeps,
  { alertId, email, criteria }: { alertId: string; email: string; criteria: string[] },
): Promise<void> {
  try {
    const message = await buildAlertConfirmationEmail({
      identity: await deps.site.identity(),
      baseUrl: deps.baseUrl,
      criteria,
      confirmUrl: confirmLink(deps.baseUrl, deps.secret, alertId),
      cancelUrl: cancelLink(deps.baseUrl, deps.secret, alertId),
    });
    await deps.mailer.send({ to: email, ...message });
  } catch (error) {
    deps.log.warn({ code: errorCode(error) }, "confirmação do alerta não enviada");
    await releaseAlertConfirmation(deps.db, alertId).catch(() => undefined);
  }
}

/**
 * Avisa cada alerta confirmado das ofertas compatíveis publicadas depois da
 * confirmação e ainda não avisadas. Compatível é o que a busca mostraria com
 * os critérios do alerta (listPublishedOffers, só campos públicos). Cada par
 * (alerta, oferta) é reivindicado antes do envio, então dois processos ou duas
 * rodadas nunca repetem a mesma oferta. Um e-mail por inscrito a cada rodada;
 * falha de envio devolve as reservas. Sem e-mail de envio, nada acontece.
 * Devolve quantos e-mails saíram; `onFailure` recebe o erro de cada um que não saiu.
 */
export async function dispatchAlerts(
  deps: AlertMailDeps,
  now: Date,
  onFailure: (error: unknown) => void = () => undefined,
): Promise<number> {
  const { db, mailer, log } = deps;
  if (!mailer.isConfigured()) return 0;
  const alerts = await listConfirmedAlerts(db);
  if (alerts.length === 0) return 0;
  const identity = await deps.site.identity();
  let sent = 0;
  for (const alert of alerts) {
    if (!alert.confirmedAt) continue;
    // Bairro excluído: a linha sai em cascata; sem o endereço, o alerta não roda.
    if (alert.neighborhoodId && !alert.neighborhoodSlug) continue;
    const filters: PublicOfferFilters = { publishedSince: alert.confirmedAt };
    if (alert.purpose) filters.purpose = alert.purpose;
    if (alert.propertyType) filters.type = alert.propertyType;
    if (alert.locality) filters.locality = alert.locality;
    if (alert.neighborhoodSlug) filters.neighborhoodSlug = alert.neighborhoodSlug;
    if (alert.maxPriceCents !== null) filters.maxPriceCents = alert.maxPriceCents;
    const known = await notifiedOffers(db, alert.id);
    const fresh = (await listPublishedOffers(db, filters))
      .filter((offer) => !known.has(offer.id))
      .slice(0, MAX_OFFERS_PER_EMAIL);
    if (fresh.length === 0) continue;
    const claimed = [];
    for (const offer of fresh) {
      if (await claimNotification(db, alert.id, offer.id, now)) claimed.push(offer);
    }
    if (claimed.length === 0) continue;
    const claimedIds = claimed.map((offer) => offer.id);
    try {
      const listings = groupListings(claimed, alert.purpose ?? undefined);
      const criteria = criteriaLabels(
        {
          purpose: alert.purpose,
          propertyType: alert.propertyType,
          locality: alert.locality,
          neighborhoodId: alert.neighborhoodId,
          maxPriceCents: alert.maxPriceCents,
        },
        alert.neighborhoodName ?? undefined,
      );
      const message = await buildAlertMatchEmail({
        identity,
        baseUrl: deps.baseUrl,
        criteria,
        listings,
        cancelUrl: cancelLink(deps.baseUrl, deps.secret, alert.id),
      });
      await mailer.send({ to: alert.email, ...message });
      sent += 1;
    } catch (error) {
      log.warn({ code: errorCode(error) }, "aviso do alerta não enviado");
      onFailure(error);
      await releaseNotifications(db, alert.id, claimedIds).catch(() => undefined);
    }
  }
  return sent;
}

/** Intervalo da rodada sem nada novo no painel. */
export const ALERT_DISPATCH_INTERVAL_MS = TASKS.alerts.intervalMs;

/**
 * Disparo dos avisos sem fila (#175), na estratégia da #156 (handbook de
 * infra, "Tarefas periódicas"): um hook onResponse chama `trigger`
 * depois de cada resposta. Uma mudança no painel (`touch`, a cada POST) faz a
 * próxima rodada sair já; sem ela, a rodada sai no máximo a cada 15 minutos.
 * Uma rodada por vez no processo; a reivindicação no banco evita a repetição
 * entre processos.
 */
export class AlertDispatcher {
  private nextRun = 0;
  /** Outro processo está com a rodada: a mudança do painel espera até aqui. */
  private blockedUntil = 0;
  private dirty = false;
  private running: Promise<void> | null = null;

  constructor(
    private readonly deps: AlertMailDeps,
    private readonly clock: () => Date = () => new Date(),
    private readonly guard: TaskGuard = unguarded,
  ) {}

  /** Algo mudou no catálogo: a próxima rodada sai sem esperar o intervalo. */
  touch(): void {
    this.dirty = true;
  }

  trigger(): void {
    if (this.running) return;
    const now = this.clock();
    if (now.getTime() < (this.dirty ? this.blockedUntil : this.nextRun)) return;
    const force = this.dirty;
    this.dirty = false;
    this.nextRun = now.getTime() + ALERT_DISPATCH_INTERVAL_MS;
    this.running = this.guard(
      now,
      async (run) => {
        await dispatchAlerts(this.deps, now, run.fail);
      },
      { force },
    )
      .then((retryAt) => {
        if (!retryAt) return;
        this.nextRun = retryAt.getTime();
        if (!force) return;
        this.dirty = true;
        this.blockedUntil = retryAt.getTime();
      })
      .catch((error: unknown) => {
        const { name } = error as { name?: string };
        this.deps.log.warn({ error: name }, "alertas: falha ao preparar os avisos");
      })
      .finally(() => {
        this.running = null;
        // Mudança no painel durante a rodada: outra rodada logo em seguida.
        if (this.dirty) this.trigger();
      });
  }

  /** Espera as rodadas em andamento, se houver (fechamento da aplicação e testes). */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }
}
