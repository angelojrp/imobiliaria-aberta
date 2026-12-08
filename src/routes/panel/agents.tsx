import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { AGENT_PATH } from "../../agents/contract.js";
import { agentAccessEnabled, setAgentAccess } from "../../agents/settings.js";
import { listProperties, setAgentSharing } from "../../catalog/catalog.js";
import { OFFER_PURPOSE_LABELS } from "../../catalog/model.js";
import type { Database } from "../../db/client.js";
import type { SiteSettings } from "../../site/settings.js";
import { CsrfField, Notice, Section } from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { Chip, PanelHead, PanelPage, panelShell } from "../../views/panel.js";
import { assetUrl } from "../assets.js";
import { requireOwner } from "./context.js";
import { COPY_SCRIPT } from "./google.js";

export const AGENTS_PANEL_PATH = "/painel/agentes";

const NOTICES: Record<string, string> = {
  ligado: "Acesso ligado. Agentes de IA já podem consultar as ofertas liberadas.",
  desligado: "Acesso desligado. O endereço deixou de responder.",
  liberada: "A oferta pode ser consultada por agentes enquanto estiver publicada e disponível.",
  oculta: "A oferta não aparece mais para agentes.",
  "nao-encontrada": "Oferta não encontrada.",
};

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const OfferParams = Type.Object(
  { offerId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const ToggleBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    liberar: Type.Union([Type.Literal("1"), Type.Literal("0")]),
  },
  { additionalProperties: false },
);

interface OfferRow {
  id: string;
  propertyId: string;
  title: string;
  purpose: keyof typeof OFFER_PURPOSE_LABELS;
  shared: boolean;
  /** Publicada e disponível: aparece no site. */
  online: boolean;
}

function OfferList({
  rows,
  enabled,
  csrf,
}: {
  rows: OfferRow[];
  enabled: boolean;
  csrf: string;
}): JSX.Element {
  if (rows.length === 0) return <p class="t2">Nenhuma oferta cadastrada ainda.</p>;
  return (
    <ul class="list">
      {rows.map((row) => (
        <li data-offer={row.id}>
          <Icon name={row.shared ? "eye" : "eye-off"} />
          <span class="grow">
            <a href={`/painel/imoveis/${row.propertyId}`} safe>
              {row.title}
            </a>
            <span class="small t2" safe>
              {` · ${OFFER_PURPOSE_LABELS[row.purpose]}`}
            </span>{" "}
            {!row.shared ? (
              <Chip tone="neutral" icon="eye-off">
                Oculta para agentes
              </Chip>
            ) : !row.online ? (
              <Chip tone="line" icon="clock">
                Fora do site: entra ao ser publicada e disponível
              </Chip>
            ) : enabled ? (
              <Chip tone="ok" icon="check-circle">
                Visível para agentes
              </Chip>
            ) : (
              <Chip tone="line" icon="info">
                Liberada: aparece ao ligar o acesso
              </Chip>
            )}
          </span>
          <form method="post" action={`${AGENTS_PANEL_PATH}/ofertas/${row.id}`} class="inline">
            <CsrfField token={csrf} />
            <input type="hidden" name="liberar" value={row.shared ? "0" : "1"} />
            <button type="submit" class="btn btn-secondary btn-sm">
              {row.shared ? "Ocultar" : "Liberar"}
            </button>
          </form>
        </li>
      ))}
    </ul>
  );
}

/**
 * Tela "Agentes de IA" (/painel/agentes, ADR-018, #30), só do dono: liga e
 * desliga as consultas por MCP e escolhe as ofertas que ficam de fora.
 */
export const agentPanelRoutes: FastifyPluginAsyncTypebox<{
  db: Database;
  site: SiteSettings;
  baseUrl: string;
}> = async (app, { db, site, baseUrl }) => {
  app.addHook("onRequest", requireOwner);
  const address = new URL(AGENT_PATH, baseUrl).href;

  app.get("/", { schema: { querystring: Query } }, async (request, reply) => {
    const { aviso } = request.query;
    const notice = aviso && Object.hasOwn(NOTICES, aviso) ? NOTICES[aviso] : undefined;
    const [identity, enabled, properties] = await Promise.all([
      site.identity(),
      agentAccessEnabled(db),
      listProperties(db),
    ]);
    const rows = properties.flatMap((property) =>
      property.offers.map(
        (offer): OfferRow => ({
          id: offer.id,
          propertyId: property.id,
          title: property.title,
          purpose: offer.purpose,
          shared: offer.shareWithAgents,
          online: offer.status === "published" && offer.available,
        }),
      ),
    );
    const shell = panelShell(request, reply, identity.name);
    const html = await (
      <PanelPage
        shell={shell}
        title="Agentes de IA"
        current="google"
        scripts={[assetUrl(COPY_SCRIPT)]}
      >
        <PanelHead
          title="Agentes de IA"
          back={{ href: "/painel/google", label: "Google e portais" }}
        />
        <Notice message={notice} />
        <Section title="Acesso">
          <p>
            Com o acesso ligado, assistentes e outros agentes de IA compatíveis com MCP podem buscar
            os seus imóveis e responder com o link do anúncio.
          </p>
          <p class="row">
            {enabled ? (
              <Chip tone="ok" icon="check-circle">
                Ligado
              </Chip>
            ) : (
              <Chip tone="line" icon="info">
                Desligado
              </Chip>
            )}
            <span class="t2">
              {enabled
                ? "Qualquer agente que conheça o endereço pode consultar."
                : "Nenhum agente consulta os imóveis por este endereço."}
            </span>
          </p>
          <p class="small t2">
            O acesso é público, sem senha, e só de leitura. Os agentes veem o que o site já mostra:
            as ofertas publicadas, disponíveis e liberadas abaixo, e os contatos do site. Nunca veem
            interessados, visitas, proprietários, observações nem o endereço oculto.
          </p>
          {enabled ? (
            <p class="row" data-copy>
              <input
                id="endereco-mcp"
                class="input"
                readonly
                value={address}
                aria-label="Endereço para agentes (MCP)"
                size="60"
              />
            </p>
          ) : (
            ""
          )}
          <form method="post" action={`${AGENTS_PANEL_PATH}/acesso`} class="inline">
            <CsrfField token={shell.csrf} />
            <input type="hidden" name="liberar" value={enabled ? "0" : "1"} />
            <button type="submit" class={enabled ? "btn btn-secondary btn-sm" : "btn btn-primary"}>
              {enabled ? "Desligar acesso" : "Ligar acesso"}
            </button>
          </form>
        </Section>
        <Section title="Ofertas" id="ofertas">
          <p class="small t2">
            Toda oferta nova já vem liberada. Ocultar aqui vale só para esta consulta: o anúncio
            continua no site, onde buscadores e agentes podem ler a página.
          </p>
          <OfferList rows={rows} enabled={enabled} csrf={shell.csrf} />
        </Section>
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.post("/acesso", { schema: { body: ToggleBody } }, async (request, reply) => {
    const enabled = request.body.liberar === "1";
    await setAgentAccess(db, enabled);
    request.log.info(`agentes: acesso ${enabled ? "ligado" : "desligado"}`);
    return reply.redirect(`${AGENTS_PANEL_PATH}?aviso=${enabled ? "ligado" : "desligado"}`, 303);
  });

  app.post(
    "/ofertas/:offerId",
    { schema: { params: OfferParams, body: ToggleBody } },
    async (request, reply) => {
      const share = request.body.liberar === "1";
      const found = await setAgentSharing(db, request.params.offerId, share);
      const aviso = !found ? "nao-encontrada" : share ? "liberada" : "oculta";
      return reply.redirect(`${AGENTS_PANEL_PATH}?aviso=${aviso}#ofertas`, 303);
    },
  );
};
