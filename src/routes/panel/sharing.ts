import { and, inArray, ne } from "drizzle-orm";
import { Type } from "typebox";
import type { Database } from "../../db/client.js";
import { offers } from "../../db/schema.js";
import { recordOfferChanges } from "../../marketplace/notice-marks.js";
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

/**
 * Grava a escolha das ofertas que estavam na tela; a oferta criada depois que
 * a página abriu não muda. Sem tocar updated_at: enviar é uma escolha do dono,
 * não uma mudança do anúncio. Por isso, no marketplace, as ofertas que
 * entraram ou saíram do feed vão para o aviso de mudança por
 * recordOfferChanges (#375).
 */
export async function saveSharing(
  db: Database,
  channel: SharingChannel,
  shown: string[],
  marked: string[],
): Promise<void> {
  const chosen = new Set(marked);
  const groups = [
    { share: true, ids: shown.filter((id) => chosen.has(id)) },
    { share: false, ids: shown.filter((id) => !chosen.has(id)) },
  ];
  await db.transaction(async (tx) => {
    const changed: string[] = [];
    for (const { share, ids } of groups) {
      if (ids.length === 0) continue;
      if (channel === "shareOnMarketplace") {
        const rows = await tx
          .select({ id: offers.id })
          .from(offers)
          .where(and(inArray(offers.id, ids), ne(offers.shareOnMarketplace, share)));
        changed.push(...rows.map((row) => row.id));
      }
      await tx
        .update(offers)
        .set({ [channel]: share })
        .where(inArray(offers.id, ids));
    }
    await recordOfferChanges(tx, changed);
  });
}
