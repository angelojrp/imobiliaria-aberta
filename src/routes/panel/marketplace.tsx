import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { listProperties, type PropertyWithOffers } from "../../catalog/catalog.js";
import { OFFER_PURPOSE_LABELS } from "../../catalog/model.js";
import type { Database } from "../../db/client.js";
import { FEED_PATH } from "../../marketplace/contract.js";
import {
  activeConnection,
  createConnection,
  type MarketplaceConnection,
  revokeConnection,
  setOfferSharing,
} from "../../marketplace/credentials.js";
import type { SiteSettings } from "../../site/settings.js";
import { CsrfField, formatDate, Notice, Section } from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import {
  Chip,
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
} from "../../views/panel.js";
import { assetUrl } from "../assets.js";
import { panelOf, requireOwner } from "./context.js";
import { COPY_SCRIPT } from "./google.js";

/** Endereços da tela, também usados pela tela de Segurança. */
export const MARKETPLACE_PANEL_PATH = "/painel/marketplace";
export const MARKETPLACE_DISCONNECT_PATH = `${MARKETPLACE_PANEL_PATH}/desligar`;

const NOTICES: Record<string, string> = {
  desligada: "Conexão desligada. A chave deixou de valer e o marketplace vai retirar as ofertas.",
  "nao-conectada": "O marketplace já estava desconectado.",
  divulgada: "A oferta vai para o marketplace enquanto estiver publicada e disponível.",
  "fora-do-feed": "A oferta não vai mais para o marketplace.",
  "nao-encontrada": "Oferta não encontrada.",
};

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);
const OfferParams = Type.Object(
  { offerId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const SharingBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    divulgar: Type.Union([Type.Literal("1"), Type.Literal("0")]),
  },
  { additionalProperties: false },
);

export interface MarketplacePanelOptions {
  db: Database;
  site: SiteSettings;
  baseUrl: string;
}

/** Situação da conexão em uma linha, também usada na tela de Segurança. */
export function ConnectionStatus({
  connection,
}: {
  connection: MarketplaceConnection | null;
}): JSX.Element {
  if (!connection) {
    return (
      <p class="row">
        <Chip tone="line" icon="info">
          Desconectado
        </Chip>
        <span class="t2">O marketplace não consegue buscar as ofertas deste site.</span>
      </p>
    );
  }
  const used = connection.lastUsedAt
    ? `última consulta em ${formatDate(connection.lastUsedAt)}`
    : "ainda sem consulta";
  return (
    <p class="row">
      <Chip tone="ok" icon="check-circle">
        Conectado
      </Chip>
      <span class="t2" safe>
        {`Desde ${formatDate(connection.createdAt)} · chave terminada em ${connection.tokenHint} · ${used}`}
      </span>
    </p>
  );
}

/** Uma oferta da lista, com a situação no site e no feed. */
interface OfferRow {
  id: string;
  propertyId: string;
  title: string;
  purpose: keyof typeof OFFER_PURPOSE_LABELS;
  /** Vai para o feed agora: publicada, disponível e marcada. */
  inFeed: boolean;
  shared: boolean;
  /** Por que, mesmo marcada, a oferta não vai: rascunho, retirada ou indisponível. */
  blocked: string | undefined;
}

function offerRows(properties: PropertyWithOffers[]): OfferRow[] {
  return properties.flatMap((property) =>
    property.offers.map((offer) => {
      const blocked =
        offer.status === "draft"
          ? "Rascunho"
          : offer.status === "withdrawn"
            ? "Retirada do site"
            : !offer.available
              ? "Indisponível"
              : undefined;
      return {
        id: offer.id,
        propertyId: property.id,
        title: property.title,
        purpose: offer.purpose,
        inFeed: offer.shareOnMarketplace && blocked === undefined,
        shared: offer.shareOnMarketplace,
        blocked,
      };
    }),
  );
}

function OfferList({ rows, csrf }: { rows: OfferRow[]; csrf: string }): JSX.Element {
  if (rows.length === 0) {
    return <p class="t2">Nenhuma oferta cadastrada ainda.</p>;
  }
  return (
    <ul class="list">
      {rows.map((row) => (
        <li data-offer={row.id}>
          <Icon name={row.inFeed ? "share" : "eye-off"} />
          <span class="grow">
            <a href={`/painel/imoveis/${row.propertyId}`} safe>
              {row.title}
            </a>
            <span class="small t2" safe>
              {` · ${OFFER_PURPOSE_LABELS[row.purpose]}`}
            </span>{" "}
            {row.inFeed ? (
              <Chip tone="ok" icon="check-circle">
                No feed
              </Chip>
            ) : row.shared ? (
              <Chip tone="line" icon="clock">
                <span safe>{`${row.blocked ?? ""}: entra ao ser publicada e disponível`}</span>
              </Chip>
            ) : (
              <Chip tone="neutral" icon="eye-off">
                Não divulgada
              </Chip>
            )}
          </span>
          <form method="post" action={`${MARKETPLACE_PANEL_PATH}/ofertas/${row.id}`} class="inline">
            <CsrfField token={csrf} />
            <input type="hidden" name="divulgar" value={row.shared ? "0" : "1"} />
            <button type="submit" class="btn btn-secondary btn-sm">
              {row.shared ? "Não divulgar" : "Divulgar"}
            </button>
          </form>
        </li>
      ))}
    </ul>
  );
}

/**
 * Tela "Marketplace" (/painel/marketplace, ADR-004, #27), só do dono: ligar a
 * conexão (gera a chave de somente leitura, mostrada uma vez), desligar, e
 * escolher as ofertas divulgadas. O site funciona completo sem ela.
 */
export const marketplacePanelRoutes: FastifyPluginAsyncTypebox<MarketplacePanelOptions> = async (
  app,
  { db, site, baseUrl },
) => {
  app.addHook("onRequest", requireOwner);

  const feedUrl = new URL(FEED_PATH, baseUrl).href;

  async function render(
    request: FastifyRequest,
    reply: FastifyReply,
    state: { notice?: string | undefined; token?: string },
  ) {
    const [identity, connection, properties] = await Promise.all([
      site.identity(),
      activeConnection(db),
      listProperties(db),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const rows = offerRows(properties);
    const inFeed = rows.filter((row) => row.inFeed).length;
    return (
      <PanelPage
        shell={shell}
        title="Marketplace"
        current="marketplace"
        scripts={[assetUrl(COPY_SCRIPT)]}
      >
        <PanelHead title="Marketplace" />
        <Notice message={state.notice} />
        {state.token ? (
          <Section title="Chave do marketplace">
            <div class="alert alert-warn" role="status">
              <Icon name="alert" />
              <span>
                <b>Copie a chave agora.</b> Ela não aparece de novo. Se perder, gere outra.
              </span>
            </div>
            <p>
              No marketplace, escolha conectar um site e informe o endereço do site e esta chave.
              Ela só permite ler as ofertas divulgadas abaixo.
            </p>
            <p class="row" data-copy>
              <input
                id="chave-marketplace"
                class="input"
                readonly
                value={state.token}
                aria-label="Chave do marketplace"
                size="60"
                autocomplete="off"
                spellcheck="false"
              />
            </p>
            <p class="row" data-copy>
              <input
                id="endereco-feed"
                class="input"
                readonly
                value={feedUrl}
                aria-label="Endereço do feed"
                size="60"
              />
            </p>
          </Section>
        ) : (
          ""
        )}
        <Section title="Conexão">
          <p class="small t2">
            O site funciona completo sem o marketplace. Conectado, o marketplace busca aqui as
            ofertas publicadas, disponíveis e marcadas para divulgação, sem o proprietário, sem as
            observações e só com a localização que o anúncio mostra.
          </p>
          <ConnectionStatus connection={connection} />
          <div class="row">
            <form method="post" action={`${MARKETPLACE_PANEL_PATH}/conectar`} class="inline">
              <CsrfField token={shell.csrf} />
              <button
                type="submit"
                class={connection ? "btn btn-secondary btn-sm" : "btn btn-primary"}
              >
                {connection ? "Trocar a chave" : "Conectar ao marketplace"}
              </button>
            </form>
            {connection ? (
              <ConfirmLink
                href={MARKETPLACE_DISCONNECT_PATH}
                action={MARKETPLACE_DISCONNECT_PATH}
                csrf={shell.csrf}
                message="Desligar a conexão com o marketplace? A chave deixa de valer na hora."
                label="Desligar conexão"
                confirmLabel="Desligar"
              />
            ) : (
              ""
            )}
          </div>
          {connection ? (
            <p class="hint">Trocar a chave desliga a atual: informe a nova no marketplace.</p>
          ) : (
            ""
          )}
        </Section>
        <Section title="Ofertas divulgadas" id="ofertas">
          <p class="small t2" safe>
            {`Toda oferta nova é divulgada. ${inFeed} ${inFeed === 1 ? "oferta vai" : "ofertas vão"} para o feed agora.`}
          </p>
          <OfferList rows={rows} csrf={shell.csrf} />
        </Section>
      </PanelPage>
    );
  }

  app.get("/", { schema: { querystring: Query } }, async (request, reply) => {
    const { aviso } = request.query;
    const notice = aviso && Object.hasOwn(NOTICES, aviso) ? NOTICES[aviso] : undefined;
    return reply.type("text/html; charset=utf-8").send(await render(request, reply, { notice }));
  });

  // A chave sai só nesta resposta (o painel manda no-store), nunca na URL nem no log.
  app.post("/conectar", { schema: { body: CsrfBody } }, async (request, reply) => {
    const token = await createConnection(db, panelOf(request).user.id);
    request.log.info("marketplace: chave do feed gerada");
    return reply.type("text/html; charset=utf-8").send(await render(request, reply, { token }));
  });

  app.get("/desligar", async (request, reply) => {
    const identity = await site.identity();
    const shell = panelShell(request, reply, identity.name);
    const html = (
      <PanelPage shell={shell} title="Desligar conexão" current="marketplace">
        <ConfirmContent
          title="Desligar a conexão com o marketplace?"
          text="A chave deixa de valer na hora, e o marketplace retira as ofertas deste site na próxima consulta."
          action={MARKETPLACE_DISCONNECT_PATH}
          csrf={shell.csrf}
          cancelHref={MARKETPLACE_PANEL_PATH}
          confirmLabel="Desligar"
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(await html);
  });

  app.post("/desligar", { schema: { body: CsrfBody } }, async (request, reply) => {
    const revoked = await revokeConnection(db);
    if (revoked) request.log.info("marketplace: conexão desligada");
    return reply.redirect(
      `${MARKETPLACE_PANEL_PATH}?aviso=${revoked ? "desligada" : "nao-conectada"}`,
      303,
    );
  });

  app.post(
    "/ofertas/:offerId",
    { schema: { params: OfferParams, body: SharingBody } },
    async (request, reply) => {
      const share = request.body.divulgar === "1";
      const found = await setOfferSharing(db, request.params.offerId, share);
      const aviso = !found ? "nao-encontrada" : share ? "divulgada" : "fora-do-feed";
      return reply.redirect(`${MARKETPLACE_PANEL_PATH}?aviso=${aviso}#ofertas`, 303);
    },
  );
};
