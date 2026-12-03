import type { FastifyBaseLogger } from "fastify";
import { purgeExpiredVisits } from "../agenda/visits.js";
import { purgeExpiredAlerts } from "../alerts/alerts.js";
import type { Database } from "../db/client.js";
import { purgeExpiredContacts } from "./contacts.js";

/** Intervalo mínimo entre duas limpezas disparadas por requisição (ADR-011 §3). */
export const RETENTION_INTERVAL_MS = 60 * 60 * 1000;

export interface RetentionScheduler {
  /** Roda a limpeza agora (inicialização, testes e, no futuro, a tarefa agendada da #156). */
  run(): Promise<void>;
  /** Roda em segundo plano se a última foi há mais de uma hora; não atrasa a resposta. */
  maybeRun(): void;
}

/**
 * Limpeza dos dados de terceiros sem depender de cron (ADR-011 §3): roda na
 * inicialização e, depois, no máximo uma vez por hora, disparada por uma
 * requisição qualquer. Uma falha só registra o nome do erro, sem dados.
 */
export function createRetentionScheduler({
  db,
  log,
  clock = () => new Date(),
}: {
  db: Database;
  log: FastifyBaseLogger;
  clock?: () => Date;
}): RetentionScheduler {
  let lastRun = 0;
  let running: Promise<void> | null = null;

  const run = (): Promise<void> => {
    if (running) return running;
    const now = clock();
    lastRun = now.getTime();
    running = purgeExpiredContacts(db, now)
      .then(async (erased) => {
        if (erased > 0) log.info({ erased }, "Contatos vencidos apagados (ADR-011).");
        const visitsErased = await purgeExpiredVisits(db, now);
        if (visitsErased > 0) {
          log.info({ visits: visitsErased }, "Nomes de visitas vencidas apagados (ADR-011).");
        }
        const alertsErased = await purgeExpiredAlerts(db, now);
        if (alertsErased > 0) {
          log.info({ alerts: alertsErased }, "Alertas não confirmados apagados (ADR-011).");
        }
      })
      .catch((error: unknown) => {
        log.error(
          { error: error instanceof Error ? error.name : "unknown" },
          "Falha na limpeza dos contatos vencidos.",
        );
      })
      .finally(() => {
        running = null;
      });
    return running;
  };

  return {
    run,
    maybeRun() {
      if (clock().getTime() - lastRun < RETENTION_INTERVAL_MS) return;
      void run();
    },
  };
}
