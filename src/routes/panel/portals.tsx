import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { listPortalOffers, listProperties } from "../../catalog/catalog.js";
import type { Database } from "../../db/client.js";
import type { PortalFeed, PortalKeys } from "../../portals/keys.js";
import { offerIssues, type PortalIssue, siteIssues } from "../../portals/vrsync.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  CsrfField,
  formatDate,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  okKeep,
  Section,
  warn,
} from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import {
  Chip,
  type Confirmation,
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
} from "../../views/panel.js";
import { type PropertyTab, propertyTabUrl } from "../../views/property-tabs.js";
import { SharingForm, sharingRows } from "../../views/sharing.js";
import { assetUrl } from "../assets.js";
import { panelOf, requireOwner } from "./context.js";
import { COPY_SCRIPT } from "./google.js";
import { SharingBody, saveSharing } from "./sharing.js";

const DISABLE_FEED: Confirmation = {
  title: "Desligar o envio aos portais?",
  text: "O endereço deixa de funcionar na hora, e os portais param de receber as ofertas deste site. Você pode ligar de novo depois, com outro endereço.",
  confirmLabel: "Desligar",
  icon: "x-circle",
};

/** Endereços da tela. */
export const PORTALS_PANEL_PATH = "/painel/portais";
const KEY_PATH = `${PORTALS_PANEL_PATH}/chave`;
const DISABLE_PATH = `${PORTALS_PANEL_PATH}/desligar`;
const SHARING_PATH = `${PORTALS_PANEL_PATH}/ofertas`;

const NOTICES: Record<string, NoticeMessage> = {
  ligado: okKeep("Envio ligado. Copie o endereço e cole na área de integração de cada portal."),
  "chave-trocada": okKeep(
    "Endereço trocado. O endereço antigo deixou de funcionar: informe o novo em cada portal.",
  ),
  desligado: ok("Envio desligado. O endereço deixou de funcionar e os portais vão parar de ler."),
  "nao-ligado": warn("O envio já estava desligado."),
  salva: ok("Escolha salva. Os portais recebem a mudança na próxima leitura."),
};

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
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

/** Aba do imóvel que resolve cada pendência. */
const ISSUE_TABS: Record<PortalIssue["code"], PropertyTab> = {
  city: "localizacao",
  neighborhood: "localizacao",
  "postal-code": "localizacao",
  subtype: "dados",
  title: "dados",
  description: "dados",
  "living-area": "dados",
  "lot-area": "dados",
  bedrooms: "dados",
  bathrooms: "dados",
  photos: "fotos",
  "photo-size": "fotos",
};

function FeedSection({ feed, csrf }: { feed: PortalFeed; csrf: string }): JSX.Element {
  return (
    <Section title="Envio aos portais">
      <p class="row">
        <Chip tone="ok" icon="check-circle">
          <span safe>{`Ligado · ${readAgo(feed.lastReadAt)}`}</span>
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
          aria-label="Endereço para os portais"
          size="60"
          autocomplete="off"
          spellcheck="false"
        />
      </p>
      <p class="hint">
        Cole este endereço na área de integração de cada portal. Se ele perguntar o formato, é
        VRSync.
      </p>
      <div class="row">
        <a class="btn btn-secondary btn-sm" href={KEY_PATH}>
          Trocar o endereço
        </a>
        <ConfirmLink
          {...DISABLE_FEED}
          href={DISABLE_PATH}
          action={DISABLE_PATH}
          csrf={csrf}
          label="Desligar"
        />
      </div>
    </Section>
  );
}

/** Envio desligado: só como ligar. Nada é dito sobre ofertas, porque nenhuma sai do site. */
function TurnOnSection({ csrf }: { csrf: string }): JSX.Element {
  return (
    <Section title="Como ligar">
      <ol class="how-to">
        <li>Ligue o envio. O painel mostra um endereço.</li>
        <li>Cole o endereço na área de integração do portal em que você anuncia.</li>
        <li>O portal passa a ler seus anúncios e a atualizar sozinho.</li>
      </ol>
      <form method="post" action={KEY_PATH} class="inline">
        <CsrfField token={csrf} />
        <button type="submit" class="btn btn-primary">
          Ligar o envio
        </button>
      </form>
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
    const issues = new Map(
      published.map((offer) => [
        offer.id,
        offerIssues(offer).map((issue) => ({
          message: issue.message,
          href: propertyTabUrl(offer.propertyId, ISSUE_TABS[issue.code]),
        })),
      ]),
    );
    const rows = sharingRows(properties, "shareOnPortals", issues);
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
          Cadastre uma vez aqui e os portais copiam os anúncios. Vai só o que o site mostra, mais o
          CEP; nada do proprietário nem dos interessados.
        </p>
        {siteIssues(identity).map((message) => (
          <div class="alert alert-warn" role="status">
            <Icon name="alert" />
            <span>
              <span safe>{message}</span>. Sem ele, nenhum anúncio vai.{" "}
              <a href="/painel/site/canais">Informar o e-mail</a>
            </span>
          </div>
        ))}
        {feed ? (
          <>
            <FeedSection feed={feed} csrf={shell.csrf} />
            <Section title="Ofertas" id="ofertas">
              <SharingForm action={SHARING_PATH} csrf={shell.csrf} rows={rows} />
            </Section>
          </>
        ) : (
          <TurnOnSection csrf={shell.csrf} />
        )}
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
      <PanelPage shell={shell} title="Trocar o endereço" current="google">
        <ConfirmContent
          title="Trocar o endereço?"
          text="O endereço atual deixa de funcionar na hora. Depois, informe o novo em cada portal."
          action={KEY_PATH}
          csrf={shell.csrf}
          cancelHref={PORTALS_PANEL_PATH}
          confirmLabel="Trocar o endereço"
          icon="refresh"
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
      <PanelPage shell={shell} title="Desligar o envio" current="google">
        <ConfirmContent
          {...DISABLE_FEED}
          action={DISABLE_PATH}
          csrf={shell.csrf}
          cancelHref={PORTALS_PANEL_PATH}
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

  app.post("/ofertas", { schema: { body: SharingBody } }, async (request, reply) => {
    const { oferta, enviar = [] } = request.body;
    await saveSharing(db, "shareOnPortals", oferta, enviar);
    return reply.redirect(`${PORTALS_PANEL_PATH}?aviso=salva`, 303);
  });
};
