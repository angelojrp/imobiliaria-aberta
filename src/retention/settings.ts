import { type AnyColumn, inArray, type SQL, sql } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";
import {
  monthsInForce,
  nextRetentionState,
  RETENTION,
  type RetentionCase,
  type RetentionState,
} from "./model.js";

/**
 * Prazo de guarda no banco (#483, ADR-011, emenda da #481 §5): o prazo que a
 * limpeza aplica e a redução em carência, em app_settings. É a única fonte do
 * prazo para a limpeza, as consultas, os termos e as telas: a variável de
 * ambiente só entra por syncRetention.
 */

type Reader = Pick<Database, "select">;

const appliedKey = (kind: RetentionCase) => `retention.${kind}.applied`;
const reductionKey = (kind: RetentionCase) => `retention.${kind}.reduction`;
/** Linha que só serve de trava: duas inicializações ao mesmo tempo esperam uma pela outra. */
const LOCK_KEY = "retention_lock";

/** Redução guardada; ilegível, vale nenhuma, e a próxima conferência recomeça a carência. */
function parseReduction(value: string | undefined): RetentionState["reduction"] {
  if (value === undefined) return null;
  try {
    const { months, at } = JSON.parse(value) as { months?: unknown; at?: unknown };
    const date = new Date(typeof at === "string" ? at : Number.NaN);
    if (!Number.isInteger(months) || Number.isNaN(date.getTime())) return null;
    return { months: months as number, at: date };
  } catch {
    return null;
  }
}

/**
 * Prazo aplicado e redução em carência. Sem nada gravado, vale o padrão: é o
 * prazo que todas as versões anteriores à variável aplicaram.
 */
export async function readRetention(db: Reader, kind: RetentionCase): Promise<RetentionState> {
  const rows = await db
    .select({ key: appSettings.key, value: appSettings.value })
    .from(appSettings)
    .where(inArray(appSettings.key, [appliedKey(kind), reductionKey(kind)]));
  const values = new Map(rows.map((row) => [row.key, row.value]));
  const stored = values.get(appliedKey(kind));
  const { min, default: fallback } = RETENTION[kind];
  // A mesma leitura de appliedMonths, em SQL: um valor ilegível vale o mínimo.
  const applied = stored === undefined ? fallback : Math.max(min, Number.parseInt(stored, 10) || 0);
  return { applied, reduction: parseReduction(values.get(reductionKey(kind))) };
}

/** Prazo em vigor, em meses: o dos termos e o dos registros novos. */
export async function retentionInForce(db: Reader, kind: RetentionCase): Promise<number> {
  return monthsInForce(await readRetention(db, kind));
}

/**
 * Confere o prazo configurado com o guardado e grava a mudança: o aumento, o
 * começo ou o cancelamento de uma carência e o fim dela. Roda na inicialização e
 * antes de cada limpeza. Devolve o estado novo, ou null se nada mudou (e aí nada
 * é gravado).
 */
export async function syncRetention(
  db: Database,
  kind: RetentionCase,
  months: number,
  now: Date,
): Promise<RetentionState | null> {
  const stored = await readRetention(db, kind);
  if (nextRetentionState(stored, months, now) === stored) return null;
  return db.transaction(async (tx) => {
    await tx
      .insert(appSettings)
      .values({ key: LOCK_KEY, value: "1" })
      .onDuplicateKeyUpdate({ set: { value: "1" } });
    const current = await readRetention(tx, kind);
    const next = nextRetentionState(current, months, now);
    if (next === current) return null;
    const applied = String(next.applied);
    await tx
      .insert(appSettings)
      .values({ key: appliedKey(kind), value: applied })
      .onDuplicateKeyUpdate({ set: { value: applied } });
    if (next.reduction) {
      const reduction = JSON.stringify(next.reduction);
      await tx
        .insert(appSettings)
        .values({ key: reductionKey(kind), value: reduction })
        .onDuplicateKeyUpdate({ set: { value: reduction } });
    } else {
      await tx.delete(appSettings).where(inArray(appSettings.key, [reductionKey(kind)]));
    }
    return next;
  });
}

/** Prazo aplicado, lido na própria consulta. Nunca fica abaixo do mínimo do caso. */
function appliedMonths(kind: RetentionCase): SQL {
  const { min, default: fallback } = RETENTION[kind];
  return sql`greatest(${min}, coalesce((select cast(${appSettings.value} as unsigned) from ${appSettings} where ${appSettings.key} = ${appliedKey(kind)}), ${fallback}))`;
}

/**
 * Prazo de um registro, em meses: o menor entre o que valia quando o dado entrou
 * (`column`) e o aplicado. `applied` simula outro prazo aplicado, para contar o
 * que uma redução vai apagar.
 */
export function recordMonths(
  kind: RetentionCase,
  column: AnyColumn,
  applied?: number,
): SQL<number> {
  return sql`least(${column}, ${applied ?? appliedMonths(kind)})`.mapWith(Number);
}

/**
 * Data-limite de um registro: o que é anterior a ela venceu. Conta os meses no
 * calendário; num mês mais curto, o dia fica no último do mês (31/08 → 28/02 ou
 * 29/02), para o prazo nunca encurtar.
 */
export function retentionCutoff(now: Date, months: SQL): SQL {
  const at = now.toISOString().slice(0, 23).replace("T", " ");
  return sql`date_sub(cast(${at} as datetime(3)), interval ${months} month)`;
}
