import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";
import { TASK_STATE_KEYS, TASKS, type TaskId } from "./model.js";

/**
 * Trava e resultado de cada tarefa periódica (#502), numa linha de app_settings
 * por tarefa, fora da exportação. A linha só muda por troca condicional: dois
 * processos, ou um disparo externo junto com um acesso, disputam o mesmo valor
 * e só um começa a rodada.
 */

/** Um processo encerrado no meio da rodada prende a tarefa por este tempo, no máximo. */
export const TASK_LEASE_MS = 5 * 60 * 1000;
/** Nova tentativa quando outro processo está com a tarefa. */
export const TASK_BUSY_RETRY_MS = 60 * 1000;

/** O que a rodada informa a quem guarda o resultado. */
export interface TaskRun {
  /** Uma parte da rodada falhou sem interrompê-la (um e-mail recusado, por exemplo). */
  fail(reason: unknown): void;
}

/**
 * Executa a rodada se a tarefa estiver livre e guarda o resultado. Devolve null
 * se ela rodou, ou o momento de tentar de novo. Um erro da rodada é registrado e
 * segue para quem chamou. `force` dispensa o intervalo, nunca a trava: é para
 * quando há algo novo a fazer.
 */
export type TaskGuard = (
  at: Date,
  work: (run: TaskRun) => Promise<void>,
  options?: { force?: boolean },
) => Promise<Date | null>;

/** Sem registro: a rodada sempre acontece (testes de cada tarefa). */
export const unguarded: TaskGuard = async (_at, work) => {
  await work({ fail: () => undefined });
  return null;
};

/** Última rodada de uma tarefa. */
export interface TaskState {
  startedAt: string;
  /** Rodada em andamento: quem a tem e até quando. */
  claim: string | null;
  leaseUntil: string | null;
  finishedAt: string | null;
  ok: boolean | null;
  /** Última falha, mantida depois de uma rodada que deu certo. */
  failedAt: string | null;
  /** Código curto da última falha, nunca a mensagem do erro. */
  failure: string | null;
}

function parseState(value: string | undefined): TaskState | null {
  if (value === undefined) return null;
  try {
    const parsed = JSON.parse(value) as Partial<TaskState> | null;
    if (typeof parsed?.startedAt !== "string") return null;
    return {
      startedAt: parsed.startedAt,
      claim: typeof parsed.claim === "string" ? parsed.claim : null,
      leaseUntil: typeof parsed.leaseUntil === "string" ? parsed.leaseUntil : null,
      finishedAt: typeof parsed.finishedAt === "string" ? parsed.finishedAt : null,
      ok: typeof parsed.ok === "boolean" ? parsed.ok : null,
      failedAt: typeof parsed.failedAt === "string" ? parsed.failedAt : null,
      failure: typeof parsed.failure === "string" ? parsed.failure : null,
    };
  } catch {
    return null;
  }
}

/** Código ou nome do erro. A mensagem pode levar destinatário, SQL ou endereço: não sai daqui. */
export function failureCode(reason: unknown): string {
  const { code, name } = (reason ?? {}) as { code?: unknown; name?: unknown };
  const text = [reason, code, name].find((value) => typeof value === "string" && value !== "");
  return typeof text === "string" && /^[\w.-]{1,60}$/.test(text) ? text : "erro";
}

/** Falta `ms` para o momento? Uma data inválida ou muito à frente (relógio mudou) não segura nada. */
function pendingUntil(value: string | null, at: Date, ms: number): Date | null {
  const time = value === null ? Number.NaN : Date.parse(value);
  return time > at.getTime() && time <= at.getTime() + ms ? new Date(time) : null;
}

export function createTaskGuard({
  db,
  log,
  id,
}: {
  db: Database;
  log: FastifyBaseLogger;
  id: TaskId;
}): TaskGuard {
  const key = TASK_STATE_KEYS[id];
  const { intervalMs, claim: claimedBy } = TASKS[id];

  async function read(): Promise<string | undefined> {
    const [row] = await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, key));
    return row?.value;
  }

  /** Grava só se o valor ainda for o lido. */
  async function swap(old: string | undefined, state: TaskState): Promise<boolean> {
    const value = JSON.stringify(state);
    const [result] =
      old === undefined
        ? await db.insert(appSettings).ignore().values({ key, value })
        : await db
            .update(appSettings)
            .set({ value })
            .where(and(eq(appSettings.key, key), eq(appSettings.value, old)));
    return result.affectedRows === 1;
  }

  /** Reserva a rodada; devolve a linha gravada, ou o momento de tentar de novo. */
  async function claim(at: Date, force: boolean): Promise<TaskState | Date> {
    const old = await read();
    const state = parseState(old);
    if (state) {
      const busy = pendingUntil(state.leaseUntil, at, TASK_LEASE_MS);
      if (busy) return new Date(Math.min(busy.getTime(), at.getTime() + TASK_BUSY_RETRY_MS));
      const next = new Date(Date.parse(state.startedAt) + intervalMs);
      // A folga da trava cobre dois processos que leram o relógio em ordem trocada.
      const early = Number.isNaN(next.getTime())
        ? null
        : pendingUntil(next.toISOString(), at, intervalMs + TASK_LEASE_MS);
      if (early && !force) return early;
    }
    const claimed: TaskState = {
      startedAt: at.toISOString(),
      claim: randomUUID(),
      leaseUntil: new Date(at.getTime() + TASK_LEASE_MS).toISOString(),
      // A tela mostra o resultado anterior até esta rodada terminar.
      finishedAt: state?.finishedAt ?? null,
      ok: state?.ok ?? null,
      failedAt: state?.failedAt ?? null,
      failure: state?.failure ?? null,
    };
    return (await swap(old, claimed)) ? claimed : new Date(at.getTime() + TASK_BUSY_RETRY_MS);
  }

  /** Guarda o resultado. Não falha: a rodada já aconteceu. */
  async function finish(claimed: TaskState | null, at: Date, startedMs: number, failure: unknown) {
    const finishedAt = new Date(at.getTime() + Date.now() - startedMs).toISOString();
    try {
      const previous = claimed ?? parseState(await read());
      const state: TaskState = {
        startedAt: at.toISOString(),
        claim: null,
        leaseUntil: null,
        finishedAt,
        ok: failure === undefined,
        failedAt: failure === undefined ? (previous?.failedAt ?? null) : finishedAt,
        failure: failure === undefined ? (previous?.failure ?? null) : failureCode(failure),
      };
      // Se a trava venceu e outro processo assumiu a tarefa, o resultado é o dele.
      if (claimed) await swap(JSON.stringify(claimed), state);
      else {
        const value = JSON.stringify(state);
        await db
          .insert(appSettings)
          .values({ key, value })
          .onDuplicateKeyUpdate({ set: { value } });
      }
    } catch (error) {
      log.warn({ task: id, error: failureCode(error) }, "tarefas: resultado não gravado");
    }
  }

  return async (at, work, { force = false } = {}) => {
    let claimed: TaskState | null = null;
    if (claimedBy === "task") {
      const result = await claim(at, force);
      if (result instanceof Date) return result;
      claimed = result;
    }
    const startedMs = Date.now();
    let failure: unknown;
    try {
      await work({
        fail(reason) {
          failure ??= reason ?? "erro";
        },
      });
    } catch (error) {
      failure = error ?? "erro";
      throw error;
    } finally {
      await finish(claimed, at, startedMs, failure);
    }
    return null;
  };
}

/** Última rodada das tarefas pedidas, para a tela. */
export async function readTaskStates(
  db: Database,
  ids: readonly TaskId[],
): Promise<Map<TaskId, TaskState>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ key: appSettings.key, value: appSettings.value })
    .from(appSettings)
    .where(
      inArray(
        appSettings.key,
        ids.map((id) => TASK_STATE_KEYS[id]),
      ),
    );
  const values = new Map(rows.map((row) => [row.key, row.value]));
  return new Map(
    ids.flatMap((id) => {
      const state = parseState(values.get(TASK_STATE_KEYS[id]));
      return state ? [[id, state] as const] : [];
    }),
  );
}
