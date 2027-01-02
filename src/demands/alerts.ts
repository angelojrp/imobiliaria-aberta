import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { CatalogActor } from "../catalog/access.js";
import { listPanelOffers, type PanelOffer } from "../catalog/catalog.js";
import type { Database } from "../db/client.js";
import { users } from "../db/schema.js";
import type { PushMessage, PushService } from "../push/service.js";
import { listAllActiveDemands, listResponsibleDemands } from "./demands.js";
import { matchingDemands } from "./matches.js";

/**
 * Aviso de imóvel compatível (#492, ADR-013 §6). Quem é avisado é o responsável
 * pela demanda: quem a cadastrou ou, na demanda sem autor, o dono. O texto leva
 * a contagem e o título público do anúncio, nunca um dado do cliente.
 *
 * Nada é guardado: o cartão do Início é calculado na leitura, então a demanda
 * encerrada e a oferta que saiu do ar somem sozinhas.
 */

/** Por quantos dias depois da publicação o imóvel conta como novo no Início. */
export const NEW_PROPERTY_DAYS = 7;

/** Página das demandas que combinam com um imóvel. */
export const demandMatchesPath = (propertyId: string): string =>
  `/painel/demandas/combinam/${propertyId}`;

/** "1 imóvel novo combina com 3 demandas". */
export function matchHeadline(demandCount: number): string {
  return `1 imóvel novo combina com ${demandCount === 1 ? "1 procura de cliente" : `${demandCount} procuras de clientes`}`;
}

/** Um imóvel novo e quantas demandas da pessoa ele atende. */
export interface NewPropertyMatch {
  propertyId: string;
  title: string;
  demandCount: number;
}

/** As ofertas de cada imóvel, na ordem das mais recentes. */
function byProperty(offers: readonly PanelOffer[]): PanelOffer[][] {
  const groups = new Map<string, PanelOffer[]>();
  for (const offer of offers) {
    const group = groups.get(offer.propertyId) ?? [];
    group.push(offer);
    groups.set(offer.propertyId, group);
  }
  return [...groups.values()];
}

/** Os imóveis publicados há pouco que atendem demandas pelas quais a pessoa responde. */
export async function listNewPropertyMatches(
  db: Database,
  actor: Pick<CatalogActor, "userId" | "role">,
  now = new Date(),
): Promise<NewPropertyMatch[]> {
  const demands = await listResponsibleDemands(db, actor, now);
  if (demands.length === 0) return [];
  const offers = await listPanelOffers(db, {
    publishedSince: new Date(now.getTime() - NEW_PROPERTY_DAYS * 86_400_000),
  });
  return byProperty(offers).flatMap((group) => {
    const demandCount = matchingDemands(demands, group).length;
    const [first] = group;
    if (!first || demandCount === 0) return [];
    return [{ propertyId: first.propertyId, title: first.property.title, demandCount }];
  });
}

/** A notificação do celular: aparece na tela bloqueada, sem nada do cliente. */
export function buildDemandMatchPush(match: NewPropertyMatch): PushMessage {
  return {
    title: matchHeadline(match.demandCount),
    body: match.title,
    path: demandMatchesPath(match.propertyId),
    tag: `demandas-${match.propertyId}`,
  };
}

export interface DemandAlertDeps {
  db: Database;
  push: Pick<PushService, "notifyUsers">;
  log: FastifyBaseLogger;
}

/**
 * Avisa no celular os responsáveis pelas demandas que a oferta recém-publicada
 * atende, cada um com a própria contagem. Roda por `app.backgroundTasks.run`,
 * depois da resposta: a oferta já está no ar, e uma falha não volta à tela.
 */
export async function sendDemandMatchAlert(
  { db, push, log }: DemandAlertDeps,
  offerId: string,
): Promise<void> {
  try {
    const offers = await listPanelOffers(db, { offerId });
    const [offer] = offers;
    if (!offer) return;
    const matches = matchingDemands(await listAllActiveDemands(db), offers);
    if (matches.length === 0) return;
    const owners = await db.select({ id: users.id }).from(users).where(eq(users.role, "owner"));
    const counts = new Map<string, number>();
    for (const { demand } of matches) {
      const responsible =
        demand.createdByUserId === null
          ? owners.map((owner) => owner.id)
          : [demand.createdByUserId];
      for (const userId of responsible) counts.set(userId, (counts.get(userId) ?? 0) + 1);
    }
    await Promise.all(
      [...counts].map(([userId, demandCount]) =>
        push.notifyUsers(
          [userId],
          buildDemandMatchPush({
            propertyId: offer.propertyId,
            title: offer.property.title,
            demandCount,
          }),
        ),
      ),
    );
  } catch (error) {
    const { code } = (error ?? {}) as { code?: unknown };
    log.warn(
      { code: typeof code === "string" ? code : "EUNKNOWN" },
      "aviso de imóvel compatível não enviado",
    );
  }
}
