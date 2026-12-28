import { inArray } from "drizzle-orm";
import { partnerships } from "../db/schema.js";
import type { Transaction } from "../site/team.js";

/**
 * O que os contatos usam das parcerias (#528, ADR-011), na transação de quem os apaga. A
 * leitura e as ações das telas ficam em partners.ts, que depende dos contatos.
 */

/** Apaga as parcerias de contatos que perdem a identificação (ADR-011 §5). */
export async function eraseContactPartners(tx: Transaction, contactIds: string[]): Promise<void> {
  if (contactIds.length === 0) return;
  await tx.delete(partnerships).where(inArray(partnerships.contactId, contactIds));
}
