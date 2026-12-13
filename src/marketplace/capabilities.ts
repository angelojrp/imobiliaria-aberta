import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { marketplaceConnections } from "../db/schema.js";
import { AGENTS_SEARCH_CAPABILITY } from "./protocol.js";

/**
 * Capacidades guardadas na conexão, no último consentimento (ADR-019, ADR-026).
 * Só a conexão por OAuth tem: a manual e a migrada não passam pela tela em que
 * o dono lê o que está autorizando.
 */

/**
 * O dono autorizou este marketplace a entregar ofertas a agentes de IA: o
 * último consentimento trouxe agents.search, e por isso mostrou o aviso.
 */
export function answersAgents(connection: {
  connectedVia: string;
  /** Coluna capabilities: JSON com a lista de nomes, ou null. */
  capabilities: string | null;
}): boolean {
  if (connection.connectedVia !== "oauth" || connection.capabilities === null) return false;
  const names: unknown = JSON.parse(connection.capabilities);
  return Array.isArray(names) && names.includes(AGENTS_SEARCH_CAPABILITY);
}

/** answersAgents da conexão dona da chave: é o que põe shareWithAgents no feed dela. */
export async function connectionAnswersAgents(
  db: Database,
  connectionId: string,
): Promise<boolean> {
  const [row] = await db
    .select({
      connectedVia: marketplaceConnections.connectedVia,
      capabilities: marketplaceConnections.capabilities,
    })
    .from(marketplaceConnections)
    .where(eq(marketplaceConnections.id, connectionId))
    .limit(1);
  return row !== undefined && answersAgents(row);
}
