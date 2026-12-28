import { eq, inArray, max } from "drizzle-orm";
import { serviceTasks } from "../db/schema.js";
import type { Transaction } from "../site/team.js";

/**
 * O que os contatos usam das tarefas (#499, ADR-011), na transação de quem os apaga. A
 * leitura e as ações das telas ficam em tasks.ts, que depende dos contatos.
 */

/** Apaga as tarefas de contatos que perdem a identificação (ADR-011 §5). */
export async function eraseContactTasks(tx: Transaction, contactIds: string[]): Promise<void> {
  if (contactIds.length === 0) return;
  await tx.delete(serviceTasks).where(inArray(serviceTasks.contactId, contactIds));
}

/** Última criação ou conclusão de tarefa do contato: a interação que a ficha guarda ao apagá-lo. */
export async function lastTaskFact(tx: Transaction, contactId: string): Promise<Date | null> {
  const [row] = await tx
    .select({
      created: max(serviceTasks.createdAt),
      completed: max(serviceTasks.completedAt),
    })
    .from(serviceTasks)
    .where(eq(serviceTasks.contactId, contactId));
  const times = [row?.created, row?.completed].flatMap((date) => (date ? [date.getTime()] : []));
  return times.length > 0 ? new Date(Math.max(...times)) : null;
}
