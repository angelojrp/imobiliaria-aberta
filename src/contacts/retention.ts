import type { FastifyBaseLogger } from "fastify";
import { purgeExpiredVisits } from "../agenda/visits.js";
import { purgeExpiredAlerts } from "../alerts/alerts.js";
import { purgeExpiredCustomers } from "../customers/customers.js";
import type { Database } from "../db/client.js";
import { purgeExpiredDemands } from "../demands/retention.js";
import { RETENTION, RETENTION_CASES, type RetentionMonths } from "../retention/model.js";
import { syncRetention } from "../retention/settings.js";
import { TASKS } from "../tasks/model.js";
import { type TaskGuard, unguarded } from "../tasks/runs.js";
import { purgeExpiredContacts } from "./contacts.js";

/** Intervalo mínimo entre duas limpezas disparadas por requisição (ADR-011 §3). */
export const RETENTION_INTERVAL_MS = TASKS.retention.intervalMs;

export interface RetentionScheduler {
  /** Roda a limpeza agora, sem esperar o intervalo (inicialização e testes). */
  run(): Promise<void>;
  /** Roda em segundo plano se a última foi há mais de uma hora; não atrasa a resposta. */
  maybeRun(): void;
  /** Espera a limpeza em andamento, se houver. */
  idle(): Promise<void>;
}

/**
 * Confere os prazos configurados com os guardados (#483) e registra a mudança no
 * log. Roda na inicialização, antes de o site responder, e antes de cada limpeza,
 * que é quando a carência de uma redução termina.
 */
export async function applyRetentionSettings(
  db: Database,
  log: FastifyBaseLogger,
  settings: RetentionMonths,
  now: Date,
): Promise<void> {
  for (const kind of RETENTION_CASES) {
    const state = await syncRetention(db, kind, settings[kind], now);
    if (!state) continue;
    const { variable } = RETENTION[kind];
    const { applied, reduction } = state;
    if (reduction) {
      log.warn(
        { variable, applied, next: reduction.months, from: reduction.at },
        "Prazo de guarda reduzido: a limpeza só o aplica depois da carência (ADR-011).",
      );
    } else {
      log.info({ variable, applied }, "Prazo de guarda aplicado (ADR-011).");
    }
  }
}

/**
 * Limpeza dos dados de terceiros sem depender de cron (ADR-011 §3): roda na
 * inicialização e, depois, no máximo uma vez por hora, disparada por uma
 * requisição qualquer. Uma falha só registra o nome do erro, sem dados.
 */
export function createRetentionScheduler({
  db,
  log,
  settings,
  clock = () => new Date(),
  guard = unguarded,
}: {
  db: Database;
  log: FastifyBaseLogger;
  /** Prazos configurados (configuredRetention). */
  settings: RetentionMonths;
  clock?: () => Date;
  /** Trava e resultado da tarefa (#502). */
  guard?: TaskGuard;
}): RetentionScheduler {
  let nextRun = 0;
  let running: Promise<void> | null = null;

  const purge = async (now: Date): Promise<void> => {
    await applyRetentionSettings(db, log, settings, now);
    // A ficha vem antes: ela leva os contatos e as visitas ligados (#487).
    const customersErased = await purgeExpiredCustomers(db, now);
    if (customersErased > 0) {
      log.info({ customers: customersErased }, "Fichas de cliente vencidas apagadas (ADR-011).");
    }
    const erased = await purgeExpiredContacts(db, now);
    if (erased > 0) log.info({ erased }, "Contatos vencidos apagados (ADR-011).");
    const visitsErased = await purgeExpiredVisits(db, now);
    if (visitsErased > 0) {
      log.info({ visits: visitsErased }, "Nomes de visitas vencidas apagados (ADR-011).");
    }
    const demandsErased = await purgeExpiredDemands(db, now);
    if (demandsErased > 0) {
      log.info(
        { demands: demandsErased },
        "Dados de clientes em procuras vencidas apagados (ADR-011).",
      );
    }
    const alertsErased = await purgeExpiredAlerts(db, now);
    if (alertsErased > 0) {
      log.info({ alerts: alertsErased }, "Alertas não confirmados apagados (ADR-011).");
    }
  };

  const start = (force: boolean): Promise<void> => {
    if (running) return running;
    const now = clock();
    nextRun = now.getTime() + RETENTION_INTERVAL_MS;
    running = guard(now, () => purge(now), { force })
      .then((retryAt) => {
        if (retryAt) nextRun = retryAt.getTime();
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
    run: () => start(true),
    maybeRun() {
      if (clock().getTime() < nextRun) return;
      void start(false);
    },
    async idle() {
      await running;
    },
  };
}
