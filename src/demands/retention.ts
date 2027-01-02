import {
  and,
  count,
  eq,
  gt,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  not,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { dayOf } from "../contacts/contacts.js";
import type { Database } from "../db/client.js";
import { demands } from "../db/schema.js";
import { GRACE_DAYS, type RetentionState } from "../retention/model.js";
import {
  readRetention,
  recordMonths,
  retentionCutoff,
  retentionInForce,
} from "../retention/settings.js";

/**
 * Prazo de guarda dos dados do cliente na demanda sem ficha (#574, ADR-011): o nome, o
 * contato e as observações saem CONTACT_RETENTION_MONTHS depois do encerramento ou, na
 * ativa, da última alteração. A demanda ligada a uma ficha segue a ficha, e a que só tem
 * os critérios não tem dado pessoal nem prazo. As consultas e a limpeza usam a mesma
 * condição, então a vencida já aparece sem os dados e encerrada antes de a limpeza rodar.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Antecedência da pendência "Ainda procura" (ADR-011). */
const EXPIRY_NOTICE_DAYS = 30;

/** Fim da carência de uma demanda importada com os dados do cliente. */
export const graceFrom = (now: Date): Date => new Date(now.getTime() + GRACE_DAYS * DAY_MS);

/** A demanda guarda algum dado do cliente. */
const hasClientData = sql`(${ne(demands.clientName, "")} or ${ne(demands.clientContact, "")} or ${ne(demands.notes, "")})`;

/** De quando o prazo conta: o encerramento ou, na ativa, a última alteração. */
const termStart = sql`if(${demands.status} = 'closed', coalesce(${demands.closedAt}, ${demands.updatedAt}), ${demands.updatedAt})`;

const demandMonths = (applied?: number): SQL<number> =>
  recordMonths("contact", demands.retentionMonths, applied);

/** O prazo já passou pelas datas, com ou sem dados do cliente. */
const pastDates = (now: Date, applied?: number): SQL =>
  sql`(${termStart} < ${retentionCutoff(now, demandMonths(applied))} and ${or(isNull(demands.graceUntil), lte(demands.graceUntil, now))})`;

/** O prazo próprio já passou, sem olhar se há uma ficha. */
function pastOwnTerm(now: Date, applied?: number): SQL {
  return sql`(${hasClientData} and ${pastDates(now, applied)})`;
}

/**
 * Demanda sem ficha encerrada há mais tempo que o prazo. Só com os critérios ela não
 * vence, mas um dado do cliente gravado nela venceria na mesma hora.
 */
export const closedPastTerm = (now: Date): SQL =>
  sql`(${isNull(demands.customerId)} and ${eq(demands.status, "closed")} and ${pastDates(now)})`;

/**
 * Demanda sem ficha com o prazo vencido e ainda com os dados do cliente. `applied` simula
 * outro prazo aplicado, para contar o que uma redução vai apagar.
 */
export function expiredDemand(now: Date, applied?: number): SQL {
  return sql`(${isNull(demands.customerId)} and ${isNull(demands.anonymizedAt)} and ${pastOwnTerm(now, applied)})`;
}

/** Demanda ativa: a vencida já conta como encerrada. */
export const activeDemand = (now: Date): SQL | undefined =>
  and(eq(demands.status, "active"), not(expiredDemand(now)));

/** Demanda que ainda pode mudar: com os dados do cliente, ou só com os critérios. */
export const openToChange = (now: Date): SQL | undefined =>
  and(isNull(demands.anonymizedAt), not(expiredDemand(now)));

/**
 * O que sobra da demanda quando os dados do cliente saem, a pedido, no prazo ou com a
 * ficha (ADR-011): encerrada, só com os critérios e só para consulta.
 */
export function erasedDemand(now: Date) {
  return {
    customerId: null,
    clientName: "",
    clientContact: "",
    notes: "",
    status: "closed" as const,
    anonymizedAt: dayOf(now),
    closedAt: sql`coalesce(${demands.closedAt}, ${sql.param(now, demands.closedAt)})`,
    updatedAt: now,
  };
}

/** Aplica o prazo (ADR-011 §3), idempotente. Devolve quantas demandas perderam os dados. */
export async function purgeExpiredDemands(db: Database, now: Date): Promise<number> {
  const [result] = await db.update(demands).set(erasedDemand(now)).where(expiredDemand(now));
  return result.affectedRows;
}

/** Sem a ficha, a demanda já teria passado do prazo: a limpeza seguinte leva as observações. */
export async function pastDemandTerm(db: Database, id: string, now: Date): Promise<boolean> {
  const [row] = await db
    .select({ id: demands.id })
    .from(demands)
    .where(and(eq(demands.id, id), isNull(demands.anonymizedAt), pastOwnTerm(now)))
    .limit(1);
  return row !== undefined;
}

// ── Quando vence ────────────────────────────────────────────────────────────

/** Fim do prazo, nunca antes da carência. */
const expiry = (applied?: number): SQL<Date> =>
  sql`${sql`greatest(date_add(${termStart}, interval ${demandMonths(applied)} month), coalesce(${demands.graceUntil}, ${termStart}))`}`.mapWith(
    demands.updatedAt,
  ) as SQL<Date>;

/** Como contar o que vence nos próximos 30 dias, com a redução do prazo que entra nessa janela. */
export interface ExpiryWindow {
  columns: { current: SQL<Date>; reduced: SQL<Date> };
  /** Ainda no prazo hoje, e fora dele no fim da janela. */
  expiring: SQL | undefined;
  /** A data em que os dados saem, a partir das duas colunas. */
  date: (row: { current: Date; reduced: Date }) => Date;
}

export async function expiryWindow(db: Database, now: Date): Promise<ExpiryWindow> {
  const horizon = new Date(now.getTime() + EXPIRY_NOTICE_DAYS * DAY_MS);
  const { reduction } = await readRetention(db, "contact");
  const next: RetentionState["reduction"] = reduction && reduction.at <= horizon ? reduction : null;
  return {
    columns: { current: expiry(), reduced: expiry(next?.months) },
    expiring: and(not(expiredDemand(now)), expiredDemand(horizon, next?.months)),
    date: ({ current, reduced }) => {
      // A redução só apaga a partir do dia dela, e nunca depois do prazo de hoje.
      const applied = Math.max(reduced.getTime(), next?.at.getTime() ?? 0);
      return new Date(Math.min(applied, current.getTime()));
    },
  };
}

/**
 * Prazo em meses para mostrar no formulário: o em vigor ou, na edição, o do cadastro da
 * demanda, se for menor. Um aumento do prazo não vale para a demanda que já existia.
 */
export async function demandFormMonths(db: Database, id?: string): Promise<number> {
  const inForce = await retentionInForce(db, "contact");
  if (id === undefined) return inForce;
  const [row] = await db
    .select({ months: demands.retentionMonths })
    .from(demands)
    .where(eq(demands.id, id))
    .limit(1);
  return Math.min(inForce, row?.months ?? inForce);
}

/** Quando os dados do cliente saem da demanda; null sem dados, sem prazo próprio ou já vencida. */
export async function demandExpiry(
  db: Database,
  id: string,
  now: Date,
): Promise<{ at: Date; soon: boolean } | null> {
  const window = await expiryWindow(db, now);
  const [row] = await db
    .select({ ...window.columns, soon: sql<boolean>`${window.expiring}`.mapWith(Boolean) })
    .from(demands)
    .where(and(eq(demands.id, id), isNull(demands.customerId), hasClientData, openToChange(now)))
    .limit(1);
  return row ? { at: window.date(row), soon: row.soon } : null;
}

// ── O que o dono vê ─────────────────────────────────────────────────────────

/** Demandas que saem em `at` só porque o prazo aplicado passou a `months` (fim da carência). */
export async function countDemandsErasedByReduction(
  db: Database,
  months: number,
  at: Date,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(demands)
    .where(and(not(expiredDemand(at)), expiredDemand(at, months)));
  return row?.total ?? 0;
}

/**
 * Demandas que só a carência ainda segura, por data: as que já existiam quando o prazo
 * passou a valer e as importadas com os dados do cliente.
 */
export async function countDemandsInGrace(
  db: Database,
  now: Date,
): Promise<{ at: Date; total: number }[]> {
  const rows = await db
    .select({ at: demands.graceUntil, total: count() })
    .from(demands)
    .where(
      and(
        isNull(demands.customerId),
        isNull(demands.anonymizedAt),
        hasClientData,
        isNotNull(demands.graceUntil),
        gt(demands.graceUntil, now),
        lt(sql`date_add(${termStart}, interval ${demandMonths()} month)`, demands.graceUntil),
      ),
    )
    .groupBy(demands.graceUntil)
    .orderBy(demands.graceUntil);
  return rows.flatMap(({ at, total }) => (at ? [{ at, total }] : []));
}
