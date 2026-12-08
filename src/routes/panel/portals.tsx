import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import {
  listPortalOffers,
  listProperties,
  type PropertyWithOffers,
  setPortalSharing,
} from "../../catalog/catalog.js";
import { OFFER_PURPOSE_LABELS, type OfferPurpose } from "../../catalog/model.js";
import type { Database } from "../../db/client.js";
import type { PortalFeed, PortalKeys } from "../../portals/keys.js";
import { offerIssues, siteIssues } from "../../portals/vrsync.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  CsrfField,
  err,
  formatDate,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  Section,
  warn,
} from "../../views/forms.js";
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

/** Endereços da tela. */
export const PORTALS_PANEL_PATH = "/painel/portais";
const KEY_PATH = `${PORTALS_PANEL_PATH}/chave`;
const DISABLE_PATH = `${PORTALS_PANEL_PATH}/desligar`;

const NOTICES: Record<string, NoticeMessage> = {
  ligado: ok("Feed ligado. Copie o endereço e cole na área de integração de cada portal."),
  "chave-trocada": ok(
    "Chave trocada. O endereço antigo deixou de funcionar: informe o novo em cada portal.",
  ),
  desligado: ok("Feed desligado. O endereço deixou de funcionar e os portais vão parar de ler."),
  "nao-ligado": warn("O feed já estava desligado."),
  enviada: ok(
    "A oferta vai para os portais enquanto estiver publicada, disponível e sem pendência.",
  ),
  "fora-do-feed": ok("A oferta não vai mais para os portais."),
  "nao-encontrada": err("Oferta não encontrada."),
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
    enviar: Type.Union([Type.Literal("1"), Type.Literal("0")]),
  },
  { additionalProperties: false },
);

export interface PortalPanelOptions {
  db: Database;
  site: SiteSettings;
  portals: PortalKeys;
}

/** "lido há 3 h": quanto tempo faz a última leitura do portal. */
export function readAgo(lastReadAt: Date | null, now = new Date()): string {
  if (!lastReadAt) return "ainda não lido";
  const minutes = Math.max(0, Math.floor((now.getTime() - lastReadAt.getTime()) / 60_000));
  if (minutes < 10) return "lido há poucos minutos";
  if (minutes < 60) return `lido há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `lido há ${hours} h`;
  const days = Math.floor(hours / 24);
  return `lido há ${days} ${days === 1 ? "dia" : "dias"}`;
}

/** Situação de uma oferta na lista. */
type RowState =
  | { kind: "in-feed" }
  | { kind: "off" }
  | { kind: "blocked"; label: string }
  | { kind: "issues"; messages: string[] };

interface OfferRow {
  id: string;
  propertyId: string;
  title: string;
  purpose: OfferPurpose;
  shared: boolean;
  state: RowState;
}

function offerRows(
  properties: PropertyWithOffers[],
  issues: Map<string, string[]>,
  siteBlocked: boolean,
): OfferRow[] {
  return properties.flatMap((property) =>
    property.offers.map((offer): OfferRow => {
      let state: RowState;
      if (offer.status === "draft") {
        state = { kind: "blocked", label: "Rascunho: entra ao ser publicada" };
      } else if (offer.status === "withdrawn") {
        state = { kind: "blocked", label: "Retirada do site" };
      } else if (!offer.available) {
        state = { kind: "blocked", label: "Indisponível: sai do feed sozinha" };
      } else if (!offer.shareOnPortals) {
        state = { kind: "off" };
      } else {
        const messages = issues.get(offer.id) ?? [];
        state =
          messages.length > 0
            ? { kind: "issues", messages }
            : siteBlocked
              ? { kind: "blocked", label: "Aguarda o e-mail do site" }
              : { kind: "in-feed" };
      }
      return {
        id: offer.id,
        propertyId: property.id,
        title: property.title,
        purpose: offer.purpose,
        shared: offer.shareOnPortals,
        state,
      };
    }),
  );
}

function RowStatus({ state }: { state: RowState }): JSX.Element {
  switch (state.kind) {
    case "in-feed":
      return (
        <Chip tone="ok" icon="check-circle">
          No feed
        </Chip>
      );
    case "off":
      return (
        <Chip tone="neutral" icon="eye-off">
          Fora do feed
        </Chip>
      );
    case "blocked":
      return (
        <Chip tone="line" icon="clock">
          <span safe>{state.label}</span>
        </Chip>
      );
    case "issues":
      return (
        <div class="stack">
          <Chip tone="warn" icon="alert">
            Pendente: os portais recusam
          </Chip>
          <ul class="small">
            {state.messages.map((message) => (
              <li safe>{message}</li>
            ))}
          </ul>
        </div>
      );
  }
}

function OfferTable({ rows, csrf }: { rows: OfferRow[]; csrf: string }): JSX.Element {
  if (rows.length === 0) {
    return <p class="t2">Nenhuma oferta cadastrada ainda.</p>;
  }
  return (
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th scope="col">Oferta</th>
            <th scope="col">Situação</th>
            <th scope="col">Enviar</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr data-offer={row.id}>
              <th scope="row">
                <a href={`/painel/imoveis/${row.propertyId}`} safe>
                  {row.title}
                </a>
                <span class="small t2" safe>
                  {` · ${OFFER_PURPOSE_LABELS[row.purpose]}`}
                </span>
              </th>
              <td>
                <RowStatus state={row.state} />
              </td>
              <td>
                <form
                  method="post"
                  action={`${PORTALS_PANEL_PATH}/ofertas/${row.id}`}
                  class="inline"
                >
                  <CsrfField token={csrf} />
                  <input type="hidden" name="enviar" value={row.shared ? "0" : "1"} />
                  <button type="submit" class="btn btn-secondary btn-sm">
                    {row.shared ? "Não enviar" : "Enviar"}
                  </button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FeedSection({ feed, csrf }: { feed: PortalFeed | null; csrf: string }): JSX.Element {
  if (!feed) {
    return (
      <Section title="Endereço do feed">
        <p class="row">
          <Chip tone="line" icon="info">
            Desligado
          </Chip>
          <span class="t2">Nenhum portal consegue ler as ofertas deste site.</span>
        </p>
        <form method="post" action={KEY_PATH} class="inline">
          <CsrfField token={csrf} />
          <button type="submit" class="btn btn-primary">
            Gerar o endereço do feed
          </button>
        </form>
      </Section>
    );
  }
  return (
    <Section title="Endereço do feed">
      <p class="row">
        <Chip tone="ok" icon="check-circle">
          <span safe>{`Ativo · ${readAgo(feed.lastReadAt)}`}</span>
        </Chip>
        <span class="small t2" safe>
          {feed.lastReadAt
            ? `Última leitura em ${formatDate(feed.lastReadAt)}`
            : `Endereço gerado em ${formatDate(feed.createdAt)}`}
        </span>
      </p>
      <p class="row" data-copy>
        <input
          id="endereco-portais"
          class="input"
          readonly
          value={feed.url}
          aria-label="Endereço do feed para os portais"
          size="60"
          autocomplete="off"
          spellcheck="false"
        />
      </p>
      <p class="hint">
        Cole este endereço na área de integração do portal (formato VRSync). Trocar a chave corta o
        acesso de quem tem o endereço antigo.
      </p>
      <div class="row">
        <ConfirmLink
          href={KEY_PATH}
          action={KEY_PATH}
          csrf={csrf}
          message="Trocar a chave? O endereço atual deixa de funcionar na hora, e cada portal precisa receber o novo."
          label="Trocar a chave"
          confirmLabel="Trocar a chave"
        />
        <ConfirmLink
          href={DISABLE_PATH}
          action={DISABLE_PATH}
          csrf={csrf}
          message="Desligar o feed? O endereço deixa de funcionar na hora."
          label="Desligar o feed"
          confirmLabel="Desligar"
        />
      </div>
    </Section>
  );
}

/**
 * Tela "Publicar em portais" (/painel/portais, #174), só do dono: o endereço do
 * feed VRSync com a chave (ligar, copiar, trocar, desligar) e a escolha das
 * ofertas enviadas, com a situação e as pendências de cada uma.
 */
export const portalPanelRoutes: FastifyPluginAsyncTypebox<PortalPanelOptions> = async (
  app,
  { db, site, portals },
) => {
  app.addHook("onRequest", requireOwner);

  async function render(request: FastifyRequest, reply: FastifyReply, notice?: NoticeMessage) {
    const [identity, feed, properties, published] = await Promise.all([
      site.identity(),
      portals.active(db),
      listProperties(db),
      listPortalOffers(db),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const general = siteIssues(identity);
    const issues = new Map(
      published.map((offer) => [offer.id, offerIssues(offer).map((issue) => issue.message)]),
    );
    const rows = offerRows(properties, issues, general.length > 0);
    const inFeed = rows.filter((row) => row.state.kind === "in-feed").length;
    return (
      <PanelPage
        shell={shell}
        title="Publicar em portais"
        current="google"
        scripts={[assetUrl(COPY_SCRIPT)]}
      >
        <PanelHead title="Publicar em portais" back={{ href: "/painel/google", label: "Google" }} />
        <Notice notice={notice} />
        <p class="t2">
          Cadastre uma vez aqui. Os portais que aceitam o padrão VRSync leem este feed e atualizam
          os anúncios sozinhos. O feed leva só o que o anúncio do site mostra, sem proprietário nem
          interessados; o CEP vai junto do bairro, e os portais mostram só o bairro.
        </p>
        {general.map((message) => (
          <div class="alert alert-warn" role="status">
            <Icon name="alert" />
            <span>
              <span safe>{message}</span>. <a href="/painel/site">Informe em Identidade do site</a>.
            </span>
          </div>
        ))}
        <FeedSection feed={feed} csrf={shell.csrf} />
        <Section title="Ofertas no feed" id="ofertas">
          <p class="small t2" safe>
            {`Toda oferta nova é enviada. ${inFeed} ${inFeed === 1 ? "oferta vai" : "ofertas vão"} para os portais agora.`}
          </p>
          <OfferTable rows={rows} csrf={shell.csrf} />
        </Section>
      </PanelPage>
    );
  }

  app.get("/", { schema: { querystring: Query } }, async (request, reply) => {
    const { aviso } = request.query;
    const notice = noticeFor(NOTICES, aviso);
    return reply.type("text/html; charset=utf-8").send(await render(request, reply, notice));
  });

  app.get("/chave", async (request, reply) => {
    const identity = await site.identity();
    const shell = panelShell(request, reply, identity.name);
    const html = (
      <PanelPage shell={shell} title="Trocar a chave" current="google">
        <ConfirmContent
          title="Trocar a chave do feed?"
          text="O endereço atual deixa de funcionar na hora. Depois, informe o endereço novo em cada portal."
          action={KEY_PATH}
          csrf={shell.csrf}
          cancelHref={PORTALS_PANEL_PATH}
          confirmLabel="Trocar a chave"
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(await html);
  });

  // Liga o feed ou troca a chave: a anterior deixa de valer na mesma transação.
  app.post("/chave", { schema: { body: CsrfBody } }, async (request, reply) => {
    const had = (await portals.active(db)) !== null;
    await portals.rotate(db, panelOf(request).user.id);
    request.log.info(had ? "portais: chave do feed trocada" : "portais: feed ligado");
    return reply.redirect(`${PORTALS_PANEL_PATH}?aviso=${had ? "chave-trocada" : "ligado"}`, 303);
  });

  app.get("/desligar", async (request, reply) => {
    const identity = await site.identity();
    const shell = panelShell(request, reply, identity.name);
    const html = (
      <PanelPage shell={shell} title="Desligar o feed" current="google">
        <ConfirmContent
          title="Desligar o feed dos portais?"
          text="O endereço deixa de funcionar na hora, e os portais param de receber as ofertas deste site."
          action={DISABLE_PATH}
          csrf={shell.csrf}
          cancelHref={PORTALS_PANEL_PATH}
          confirmLabel="Desligar"
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(await html);
  });

  app.post("/desligar", { schema: { body: CsrfBody } }, async (request, reply) => {
    const disabled = await portals.disable(db);
    if (disabled) request.log.info("portais: feed desligado");
    return reply.redirect(
      `${PORTALS_PANEL_PATH}?aviso=${disabled ? "desligado" : "nao-ligado"}`,
      303,
    );
  });

  app.post(
    "/ofertas/:offerId",
    { schema: { params: OfferParams, body: SharingBody } },
    async (request, reply) => {
      const share = request.body.enviar === "1";
      const found = await setPortalSharing(db, request.params.offerId, share);
      const aviso = !found ? "nao-encontrada" : share ? "enviada" : "fora-do-feed";
      return reply.redirect(`${PORTALS_PANEL_PATH}?aviso=${aviso}#ofertas`, 303);
    },
  );
};
