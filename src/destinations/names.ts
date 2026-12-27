import { asc, eq, isNull } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { marketplaceConnections, portalFeedKeys } from "../db/schema.js";
import { connectionLabel } from "../marketplace/credentials.js";
import type { Transaction } from "../site/team.js";

/**
 * Só o nome dos destinos de divulgação (ADR-024), para o contato registrado no
 * painel dizer de qual portal veio (#488). Todos os papéis leem: nada aqui leva
 * chave, endereço, seleção nem estado do destino, que são só do dono.
 */

export interface DestinationName {
  id: string;
  name: string;
}

/** Os destinos ligados: os portais e, depois, as conexões de marketplace. */
export async function listDestinationNames(db: Database): Promise<DestinationName[]> {
  const [portals, connections] = await Promise.all([
    db
      .select({ id: portalFeedKeys.id, name: portalFeedKeys.name })
      .from(portalFeedKeys)
      .where(isNull(portalFeedKeys.revokedAt))
      .orderBy(asc(portalFeedKeys.createdAt), asc(portalFeedKeys.id)),
    db
      .select({
        id: marketplaceConnections.id,
        name: marketplaceConnections.name,
        origin: marketplaceConnections.origin,
      })
      .from(marketplaceConnections)
      .where(isNull(marketplaceConnections.revokedAt))
      .orderBy(asc(marketplaceConnections.createdAt), asc(marketplaceConnections.id)),
  ]);
  return [...portals, ...connections.map((row) => ({ id: row.id, name: connectionLabel(row) }))];
}

/** O nome de um destino, ligado ou não: desligar não apaga a linha. */
export async function destinationName(
  db: Database | Transaction,
  id: string,
): Promise<string | null> {
  const [portal] = await db
    .select({ name: portalFeedKeys.name })
    .from(portalFeedKeys)
    .where(eq(portalFeedKeys.id, id))
    .limit(1);
  if (portal) return portal.name;
  const [connection] = await db
    .select({ name: marketplaceConnections.name, origin: marketplaceConnections.origin })
    .from(marketplaceConnections)
    .where(eq(marketplaceConnections.id, id))
    .limit(1);
  return connection ? connectionLabel(connection) : null;
}
