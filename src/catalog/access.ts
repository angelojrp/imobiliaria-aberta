import { eq, or, type SQL, sql } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { properties, type Role } from "../db/schema.js";

/**
 * Quem mexe no catálogo pelo painel (#139). O dono e o assistente mantêm todos
 * os imóveis; o corretor, só os que cadastrou ou dos quais a pessoa da Equipe
 * ligada a ele (memberId) é a responsável.
 */
export interface CatalogActor {
  userId: string;
  role: Role;
  /** Pessoa da Equipe ligada ao acesso (team_members.user_id); null sem ligação. */
  memberId: string | null;
}

/** Campos do imóvel que decidem quem o mantém. */
export type PropertyOwnership = {
  createdByUserId: string | null;
  responsibleMemberId: string | null;
};

/**
 * Quem cria um bairro ao escrevê-lo no formulário do imóvel (#274). Ponto único
 * da regra: hoje, só o dono, como na tela Bairros.
 */
export function canCreateNeighborhoods(role: Role): boolean {
  return role === "owner";
}

/** O papel só enxerga parte do catálogo? Hoje, só o corretor. */
export function isScoped(actor: Pick<CatalogActor, "role">): boolean {
  return actor.role === "broker";
}

/**
 * Checagem única de acesso a um imóvel e a tudo o que é dele (ofertas, fotos,
 * campos adicionais, localização e disponibilidade). As rotas do catálogo, das
 * ofertas e das fotos passam por aqui antes de ler ou gravar; a lista e os
 * contadores usam a mesma regra em SQL (managedPropertiesFilter).
 */
export function canManageProperty(actor: CatalogActor, property: PropertyOwnership): boolean {
  if (!isScoped(actor)) return true;
  if (property.createdByUserId === actor.userId) return true;
  return actor.memberId !== null && property.responsibleMemberId === actor.memberId;
}

/**
 * Condição SQL da mesma regra de canManageProperty, para listar só os imóveis
 * que o ator mantém. Undefined: sem restrição (dono e assistente).
 */
export function managedPropertiesFilter(actor: CatalogActor): SQL | undefined {
  if (!isScoped(actor)) return undefined;
  const byAuthor = eq(properties.createdByUserId, actor.userId);
  if (actor.memberId === null) return byAuthor;
  return or(byAuthor, eq(properties.responsibleMemberId, actor.memberId)) ?? sql`false`;
}

/** Autor e responsável de um imóvel, ou null se ele não existir. */
export async function findPropertyOwnership(
  db: Database,
  propertyId: string,
): Promise<PropertyOwnership | null> {
  const [row] = await db
    .select({
      createdByUserId: properties.createdByUserId,
      responsibleMemberId: properties.responsibleMemberId,
    })
    .from(properties)
    .where(eq(properties.id, propertyId))
    .limit(1);
  return row ?? null;
}
