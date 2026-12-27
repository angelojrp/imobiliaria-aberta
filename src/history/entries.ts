import { randomUUID } from "node:crypto";
import { and, eq, inArray, max, min, type SQL, sql } from "drizzle-orm";
import type { ContactStatus, LostReason } from "../contacts/model.js";
import { contacts, serviceHistory } from "../db/schema.js";
import type { Transaction } from "../site/team.js";
import { type HistoryKind, PERSON_KINDS, RETURN_KINDS } from "./model.js";

/**
 * Linhas do histórico do atendimento (#498, ADR-011), na transação de quem muda o
 * registro. A leitura e as ações das telas ficam em history.ts; aqui só o que os
 * contatos, as fichas e a agenda usam, sem depender deles.
 */

/** O registro a que a linha pertence: ela sai junto com ele. */
export type HistoryTarget = { contactId: string } | { customerId: string };

export interface NewEntry {
  kind: HistoryKind;
  note?: string;
  /** Etapa e motivo (códigos), com `stage`. */
  stage?: ContactStatus;
  lostReason?: LostReason | null;
  /** Novo responsável, com `assigned`. */
  memberId?: string;
}

export async function insertEntry(
  tx: Transaction,
  target: HistoryTarget,
  entry: NewEntry,
  authorUserId: string | null,
  now: Date,
): Promise<void> {
  await tx
    .insert(serviceHistory)
    .values({ id: randomUUID(), ...target, ...entry, authorUserId, createdAt: now });
}

/** Apaga o histórico de contatos que perdem a identificação (ADR-011 §5). */
export async function eraseContactEntries(tx: Transaction, contactIds: string[]): Promise<void> {
  if (contactIds.length === 0) return;
  await tx.delete(serviceHistory).where(inArray(serviceHistory.contactId, contactIds));
}

/** Última nota ou retorno de um contato: a interação que a ficha guarda ao apagá-lo. */
export async function lastPersonEntry(tx: Transaction, contactId: string): Promise<Date | null> {
  const [row] = await tx
    .select({ last: max(serviceHistory.createdAt) })
    .from(serviceHistory)
    .where(
      and(eq(serviceHistory.contactId, contactId), inArray(serviceHistory.kind, [...PERSON_KINDS])),
    );
  return row?.last ?? null;
}

/** Primeiro retorno ainda registrado num contato. */
export async function firstReturn(tx: Transaction, contactId: string): Promise<Date | null> {
  const [row] = await tx
    .select({ first: min(serviceHistory.createdAt) })
    .from(serviceHistory)
    .where(
      and(eq(serviceHistory.contactId, contactId), inArray(serviceHistory.kind, [...RETURN_KINDS])),
    );
  return row?.first ?? null;
}

/** Último retorno do contato da consulta, que já lê `contacts`; null sem nenhum. */
export function lastReturnAt(): SQL<Date | null> {
  const kinds = sql.join(
    RETURN_KINDS.map((kind) => sql`${kind}`),
    sql`, `,
  );
  // O sql de fora mantém o nome da tabela nas colunas, também numa consulta de uma tabela só.
  return sql`${sql`(select max(${serviceHistory.createdAt}) from ${serviceHistory}
    where ${serviceHistory.contactId} = ${contacts.id} and ${serviceHistory.kind} in (${kinds}))`}`.mapWith(
    serviceHistory.createdAt,
  ) as SQL<Date | null>;
}
