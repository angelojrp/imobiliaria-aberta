import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { listPortalOffers, listProperties } from "../../catalog/catalog.js";
import { listDestinations } from "../../destinations/overview.js";
import { listConnections } from "../../marketplace/credentials.js";
import {
  listEndedConnections,
  refreshDueStatuses,
  STATUS_RETURN_INTERVAL_MS,
  statusFetcher,
} from "../../marketplace/status.js";
import { safeFetchJson } from "../../net/safe-fetch.js";
import { offerIssues, siteIssues } from "../../portals/vrsync.js";
import { Notice, type NoticeMessage, noticeFor, Section } from "../../views/forms.js";
import { PanelHead, PanelPage, panelShell } from "../../views/panel.js";
import { propertyTabUrl } from "../../views/property-tabs.js";
import { SharingForm, sharingRows } from "../../views/sharing.js";
import { assetUrl } from "../assets.js";
import { requireOwner } from "./context.js";
import { COPY_SCRIPT } from "./google.js";
import {
  connectionLabel,
  MARKETPLACE_NOTICES,
  MARKETPLACE_SHARING_PATH,
  type MarketplacePanelOptions,
  MarketplaceSection,
  MarketplaceToken,
  marketplacePanelRoutes,
} from "./marketplace.js";
import {
  ISSUE_TABS,
  PORTAL_NOTICES,
  PORTAL_SHARING_PATH,
  type PortalPanelOptions,
  PortalSection,
  portalPanelRoutes,
} from "./portals.js";

/** O que uma ação devolve à tela quando não redireciona. */
export interface DestinationsState {
  notice?: NoticeMessage | undefined;
  /** Chave da conexão manual recém-criada, só nesta resposta. */
  token?: string;
  tokenName?: string;
  /** Formulário da conexão manual. */
  name?: string;
  nameError?: string;
  /** Formulário do endereço do marketplace. */
  address?: string;
  addressError?: string;
  /** Formulário do portal novo. */
  portalName?: string;
  portalNameError?: string;
}

export type RenderDestinations = (
  request: FastifyRequest,
  reply: FastifyReply,
  state?: DestinationsState,
) => Promise<string>;

export type DestinationPanelOptions = MarketplacePanelOptions & PortalPanelOptions;

const NOTICES = { ...MARKETPLACE_NOTICES, ...PORTAL_NOTICES };

const Query = Type.Object(
  {
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    voltou: Type.Optional(Type.String({ maxLength: 8 })),
  },
  { additionalProperties: false },
);

/**
 * Tela "Portais e marketplaces" (/painel/destinos; ADR-024, #321), só do dono:
 * todos os destinos, com o estado, a última leitura e a quantidade enviada, e a
 * escolha das ofertas por tipo de destino, até cada destino ter a própria tela
 * (#400). As ações ficam em /painel/marketplace e /painel/portais. O site
 * funciona completo sem nenhum destino.
 */
export const destinationPanelRoutes: FastifyPluginAsyncTypebox<DestinationPanelOptions> = async (
  app,
  options,
) => {
  const {
    db,
    site,
    portals,
    baseUrl,
    secret,
    fetchStatus = statusFetcher(safeFetchJson, true),
  } = options;
  app.addHook("onRequest", requireOwner);

  const render: RenderDestinations = async (request, reply, state = {}) => {
    const [identity, connections, ended, connected, properties, published] = await Promise.all([
      site.identity(),
      listConnections(db),
      listEndedConnections(db),
      portals.list(db),
      listProperties(db),
      listPortalOffers(db),
    ]);
    const destinations = new Map(
      (
        await listDestinations(
          db,
          {
            marketplaces: connections.map((connection) => ({
              id: connection.id,
              name: connectionLabel(connection),
              lastReadAt: connection.lastUsedAt,
            })),
            portals: connected,
          },
          { offers: published, identity, baseUrl },
        )
      ).map((destination) => [destination.id, destination]),
    );
    const issues = new Map(
      published.map((offer) => [
        offer.id,
        offerIssues(offer).map((issue) => ({
          message: issue.message,
          href: propertyTabUrl(offer.propertyId, ISSUE_TABS[issue.code]),
        })),
      ]),
    );
    const shell = panelShell(request, reply, identity.name);
    const marketplaceForm = (
      <SharingForm
        action={MARKETPLACE_SHARING_PATH}
        csrf={shell.csrf}
        rows={sharingRows(properties, "shareOnMarketplace")}
        submitLabel="Salvar escolha dos marketplaces"
      />
    );
    return await (
      <PanelPage
        shell={shell}
        title="Portais e marketplaces"
        current="destinos"
        scripts={[assetUrl(COPY_SCRIPT)]}
      >
        <PanelHead title="Portais e marketplaces" />
        <Notice notice={state.notice} />
        {state.token ? (
          <MarketplaceToken token={state.token} name={state.tokenName ?? ""} baseUrl={baseUrl} />
        ) : (
          ""
        )}
        <p class="t2">
          Os lugares que mostram seus imóveis fora do seu site, que funciona completo sem eles. Vai
          só o que o anúncio mostra; nada do proprietário, dos interessados nem das observações.
          Desligar um não afeta os outros.
        </p>
        <MarketplaceSection
          connections={connections}
          ended={ended}
          destinations={destinations}
          csrf={shell.csrf}
          name={state.name}
          nameError={state.nameError}
          address={state.address}
          addressError={state.addressError}
        />
        <PortalSection
          portals={connected}
          destinations={destinations}
          siteWarnings={siteIssues(identity)}
          csrf={shell.csrf}
          name={state.portalName}
          nameError={state.portalNameError}
        />
        {connections.length > 0 ? (
          <Section title="Ofertas nos marketplaces" id="ofertas-marketplaces">
            <p class="small t2">A escolha vale para todos os marketplaces.</p>
            {marketplaceForm}
          </Section>
        ) : properties.some((property) => property.offers.length > 0) ? (
          <Section title="Ofertas nos marketplaces" id="ofertas-marketplaces">
            <p class="small t2">
              Ao conectar, o marketplace recebe as ofertas marcadas que estiverem no site.
            </p>
            <details data-choose-before>
              <summary class="small">Escolher antes de conectar</summary>
              {marketplaceForm}
            </details>
          </Section>
        ) : (
          ""
        )}
        {connected.length > 0 ? (
          <Section title="Ofertas nos portais" id="ofertas-portais">
            <p class="small t2">A escolha vale para todos os portais.</p>
            <SharingForm
              action={PORTAL_SHARING_PATH}
              csrf={shell.csrf}
              rows={sharingRows(properties, "shareOnPortals", issues)}
              submitLabel="Salvar escolha dos portais"
            />
          </Section>
        ) : (
          ""
        )}
      </PanelPage>
    );
  };

  app.get("/destinos", { schema: { querystring: Query } }, async (request, reply) => {
    const { aviso, voltou } = request.query;
    // Consulta o status das conexões por OAuth: no máximo a cada 5 minutos por
    // conexão, ou a cada 30 segundos quando o dono volta do marketplace (#332).
    await refreshDueStatuses({ db, secret, fetchStatus, log: app.log }, await listConnections(db), {
      ...(voltou === "1" ? { minAgeMs: STATUS_RETURN_INTERVAL_MS } : {}),
    });
    const notice = noticeFor(NOTICES, aviso);
    return reply.type("text/html; charset=utf-8").send(await render(request, reply, { notice }));
  });

  await app.register(marketplacePanelRoutes, { ...options, render, prefix: "/marketplace" });
  await app.register(portalPanelRoutes, { ...options, render, prefix: "/portais" });
};
