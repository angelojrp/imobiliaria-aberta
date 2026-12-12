import { inArray } from "drizzle-orm";
import { Type } from "typebox";
import type { Database } from "../../db/client.js";
import { offers } from "../../db/schema.js";
import {
  chooseForAll,
  type DestinationType,
  lockDestinations,
} from "../../destinations/selection.js";
import { markNoticePending } from "../../marketplace/notice-marks.js";
import type { SharingChannel } from "../../views/sharing.js";

/**
 * Corpo do formulário de Portais, Marketplace e Agentes de IA: `oferta` traz as ofertas que a
 * tela mostrava e `enviar`, as marcadas. Um campo só chega como texto e vira
 * lista na validação.
 */
export const SharingBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    oferta: Type.Array(Type.String({ format: "uuid" }), { minItems: 1, maxItems: 10_000 }),
    enviar: Type.Optional(
      Type.Array(Type.String({ format: "uuid" }), { minItems: 0, maxItems: 10_000 }),
    ),
  },
  { additionalProperties: false },
);

/** Destinos que cada canal escolhe; os agentes de IA não são destinos (ADR-024). */
const DESTINATIONS = {
  shareOnMarketplace: "marketplace",
  shareOnPortals: "portal",
  shareWithAgents: null,
} as const satisfies Record<SharingChannel, DestinationType | null>;

/**
 * Grava a escolha das ofertas que estavam na tela; a oferta criada depois que
 * a página abriu não muda. Sem tocar updated_at: enviar é uma escolha do dono,
 * não uma mudança do anúncio.
 *
 * Enquanto a tela tem uma escolha por tipo, ela vale para todos os destinos do
 * tipo e para o ponto de partida dos novos (chooseForAll, #398). Só a conexão
 * em que a escolha mudou fica com o aviso de mudança pendente.
 */
export async function saveSharing(
  db: Database,
  channel: SharingChannel,
  shown: string[],
  marked: string[],
): Promise<void> {
  const chosen = new Set(marked);
  const choices = [
    { shared: true, offerIds: shown.filter((id) => chosen.has(id)) },
    { shared: false, offerIds: shown.filter((id) => !chosen.has(id)) },
  ];
  const type = DESTINATIONS[channel];
  await db.transaction(async (tx) => {
    if (type) {
      await lockDestinations(tx);
      // Depois da trava: a data não fica antes de uma leitura que esperou por ela.
      const now = new Date();
      const changed = await chooseForAll(tx, type, choices, now);
      if (type === "marketplace") await markNoticePending(tx, now, changed);
      return;
    }
    for (const { shared, offerIds } of choices) {
      if (offerIds.length === 0) continue;
      await tx.update(offers).set({ shareWithAgents: shared }).where(inArray(offers.id, offerIds));
    }
  });
}
