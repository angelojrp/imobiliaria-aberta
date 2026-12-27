import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { partnerships } from "../db/schema.js";
import { lockRecord } from "../service-tasks/tasks.js";
import type { PartnerData, PartnerTarget } from "./model.js";

/**
 * Parceria de um imóvel, de um contato ou de uma ficha de cliente (#528, ADR-011). Quem
 * chama carrega antes o registro pela matriz de acesso dele: aqui não há ator. Só o
 * painel usa, e nenhuma consulta pública lê a tabela.
 */

const ownerColumns = {
  property: "propertyId",
  contact: "contactId",
  customer: "customerId",
} as const;

const belongsTo = ({ kind, id }: PartnerTarget) => eq(partnerships[ownerColumns[kind]], id);

export async function findPartner(
  db: Database,
  target: PartnerTarget,
): Promise<PartnerData | null> {
  const [row] = await db
    .select({
      name: partnerships.name,
      creci: partnerships.creci,
      phone: partnerships.phone,
      shareBp: partnerships.shareBp,
      notes: partnerships.notes,
    })
    .from(partnerships)
    .where(belongsTo(target))
    .limit(1);
  return row ?? null;
}

/**
 * Grava ou substitui a parceria. False se o registro saiu ou venceu nesse meio-tempo: a
 * trava impede que ela sobreviva à exclusão. Não conta como atendimento, então o prazo de
 * guarda não muda.
 */
export async function savePartner(
  db: Database,
  target: PartnerTarget,
  data: PartnerData,
  now: Date = new Date(),
): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (!(await lockRecord(tx, target, now))) return false;
    const values = { ...data, updatedAt: now };
    await tx
      .insert(partnerships)
      .values({
        id: randomUUID(),
        [ownerColumns[target.kind]]: target.id,
        ...values,
        createdAt: now,
      })
      .onDuplicateKeyUpdate({ set: values });
    return true;
  });
}

/** "Apagar parceria": o registro continua. */
export async function erasePartner(db: Database, target: PartnerTarget): Promise<void> {
  await db.delete(partnerships).where(belongsTo(target));
}
