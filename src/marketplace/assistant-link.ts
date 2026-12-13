import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings, marketplaceConnections } from "../db/schema.js";
import { answersAgents } from "./capabilities.js";

/**
 * Link, no site público, para o assistente de busca de um marketplace conectado
 * (ADR-026 §8, #302). Começa desligado: o dono escolhe na tela Portais e
 * marketplaces de qual conexão é. A escolha é o id da conexão, em app_settings,
 * fora da exportação (o site que recebe uma importação não tem a conexão).
 *
 * O link só aparece enquanto a conexão escolhida está ligada, aprovada pelo
 * marketplace, autorizada para agentes e com o endereço declarado. Nada precisa
 * ser desfeito pelo dono: a conexão desligada, recusada ou encerrada deixa de
 * valer, e reconectar depois disso cria outra, que ele escolhe de novo.
 *
 * O endereço só vira link: a instalação não o busca, não manda nada a ele e a
 * página não carrega nada de fora.
 */

export const ASSISTANT_LINK_KEY = "site.assistant_link";

/** Intervalo mínimo da consulta disparada por quem visita o site. */
export const ASSISTANT_REFRESH_INTERVAL_MS = 60 * 60 * 1000;

/** Conexão escolhida pelo dono, ou null (link desligado). */
export async function chosenAssistantConnection(db: Database): Promise<string | null> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, ASSISTANT_LINK_KEY));
  return row?.value ?? null;
}

/** Grava a escolha; null desliga o link. */
export async function chooseAssistantConnection(db: Database, id: string | null): Promise<void> {
  if (id === null) {
    await db.delete(appSettings).where(eq(appSettings.key, ASSISTANT_LINK_KEY));
    return;
  }
  await db
    .insert(appSettings)
    .values({ key: ASSISTANT_LINK_KEY, value: id })
    .onDuplicateKeyUpdate({ set: { value: id } });
}

export interface AssistantLink {
  /** Nome do marketplace, informado por ele. Mostre sempre com escape. */
  name: string;
  /** Endereço https declarado pelo marketplace. */
  url: string;
}

export interface SiteAssistant {
  /** O link a mostrar, ou null. */
  link: AssistantLink | null;
  /** Conexão escolhida cujo status já pode ser consultado de novo, ou null. */
  refreshId: string | null;
}

const NOTHING: SiteAssistant = { link: null, refreshId: null };

/** O que a página inicial mostra, lido a cada acesso, sem cache. */
export async function siteAssistant(db: Database, now = new Date()): Promise<SiteAssistant> {
  const id = await chosenAssistantConnection(db);
  if (id === null) return NOTHING;
  const [row] = await db
    .select({
      name: marketplaceConnections.name,
      origin: marketplaceConnections.origin,
      connectedVia: marketplaceConnections.connectedVia,
      capabilities: marketplaceConnections.capabilities,
      status: marketplaceConnections.status,
      assistantUri: marketplaceConnections.assistantUri,
      statusAttemptedAt: marketplaceConnections.statusAttemptedAt,
    })
    .from(marketplaceConnections)
    .where(and(eq(marketplaceConnections.id, id), isNull(marketplaceConnections.revokedAt)))
    .limit(1);
  if (row?.connectedVia !== "oauth" || !row.origin) return NOTHING;
  const attempted = row.statusAttemptedAt?.getTime();
  const due = attempted === undefined || attempted <= now.getTime() - ASSISTANT_REFRESH_INTERVAL_MS;
  const shown = row.status === "approved" && answersAgents(row) && row.assistantUri !== null;
  const name = (row.name ?? "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  return {
    link: shown
      ? { name: name || new URL(row.origin).host, url: row.assistantUri as string }
      : null,
    refreshId: due ? id : null,
  };
}
