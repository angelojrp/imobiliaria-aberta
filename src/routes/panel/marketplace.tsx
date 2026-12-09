import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { clientMetadataUrl } from "../../auth/identity-provider.js";
import { listProperties } from "../../catalog/catalog.js";
import type { Database } from "../../db/client.js";
import {
  CONNECT_RETURN_PATH,
  consumeConnectionRequest,
  deliverCredential,
  discoverConnectEndpoints,
  type InstallationUrls,
  startConnectionRequest,
} from "../../marketplace/connect.js";
import { FEED_PATH } from "../../marketplace/contract.js";
import {
  activateToken,
  activeConnection,
  createConnection,
  generateToken,
  type MarketplaceConnection,
  revokeConnection,
} from "../../marketplace/credentials.js";
import type { SiteSettings } from "../../site/settings.js";
import { MARKETPLACE_REDIRECT, sendExternalRedirect } from "../../views/external-redirect.js";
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
  type Confirmation,
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
} from "../../views/panel.js";
import { SharingForm, sharingRows } from "../../views/sharing.js";
import { assetUrl } from "../assets.js";
import { panelOf, requireOwner } from "./context.js";
import { COPY_SCRIPT } from "./google.js";
import { SharingBody, saveSharing } from "./sharing.js";

/** Também na lista de acessos (Usuários). */
export const MARKETPLACE_DISCONNECT: Confirmation = {
  title: "Desligar a conexão com o marketplace?",
  text: "A chave deixa de valer na hora, e o marketplace retira as ofertas deste site na próxima consulta. Você pode conectar de novo depois.",
  confirmLabel: "Desligar",
  icon: "x-circle",
};

/** Endereços da tela, também usados pela tela Usuários. */
export const MARKETPLACE_PANEL_PATH = "/painel/marketplace";
export const MARKETPLACE_DISCONNECT_PATH = `${MARKETPLACE_PANEL_PATH}/desligar`;
/** Começa a conexão por redirecionamento (#206); o retorno é CONNECT_RETURN_PATH. */
export const MARKETPLACE_AUTHORIZE_PATH = `${MARKETPLACE_PANEL_PATH}/autorizar`;

const SHARING_PATH = `${MARKETPLACE_PANEL_PATH}/ofertas`;

const NOTICES: Record<string, NoticeMessage> = {
  desligada: ok(
    "Conexão desligada. A chave deixou de valer e o marketplace vai retirar as ofertas.",
  ),
  "nao-conectada": warn("O marketplace já estava desconectado."),
  salva: ok("Escolha salva. O marketplace recebe a mudança na próxima leitura."),
  "salva-antes": ok("Escolha salva. Ela vale quando você conectar o marketplace."),
  // Conexão por redirecionamento (#206).
  conectada: ok(
    "Conexão ligada. O marketplace recebeu a chave direto do site e já pode buscar as ofertas divulgadas.",
  ),
  "conexao-cancelada": warn("A conexão não foi aprovada no marketplace. Nada mudou."),
  "conexao-recusada": err(
    "O marketplace recusou o pedido: o código venceu ou já foi usado. Conecte de novo.",
  ),
  "conexao-vencida": err("O pedido de conexão venceu. Conecte de novo."),
  "conexao-invalida": err(
    "Este retorno do marketplace não corresponde a um pedido seu em andamento. Nada mudou.",
  ),
  "marketplace-indisponivel": err(
    "O marketplace não respondeu. Nada mudou; tente de novo mais tarde.",
  ),
  "sem-redirecionamento": err(
    "Este marketplace não aceita a conexão automática. Gere a chave para copiar e informe-a no marketplace.",
  ),
};

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const ReturnQuery = Type.Object(
  {
    code: Type.Optional(Type.String({ maxLength: 512 })),
    state: Type.Optional(Type.String({ maxLength: 128 })),
    iss: Type.Optional(Type.String({ maxLength: 512 })),
    error: Type.Optional(Type.String({ maxLength: 64 })),
    error_description: Type.Optional(Type.String({ maxLength: 512 })),
  },
  // O marketplace pode acrescentar parâmetros: o retorno não recusa o que não usa.
  { additionalProperties: true },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

export interface MarketplacePanelOptions {
  db: Database;
  site: SiteSettings;
  baseUrl: string;
  /** Endereço do marketplace (MARKETPLACE_URL normalizado); null desliga o redirecionamento. */
  issuer: string | null;
  /** Cliente HTTP das chamadas ao marketplace; os testes passam um falso. */
  fetch?: typeof fetch;
}

/** Situação da conexão em uma linha, também usada na tela Usuários. */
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
    ? `última leitura das ofertas em ${formatDate(connection.lastUsedAt)}`
    : "ofertas ainda não lidas";
  // A chave entregue pelo redirecionamento nunca foi vista pelo dono: o final dela não ajuda.
  const how =
    connection.connectedVia === "redirect"
      ? "aprovado no marketplace"
      : `chave terminada em ${connection.tokenHint}`;
  return (
    <p class="row">
      <Chip tone="ok" icon="check-circle">
        Conectado
      </Chip>
      <span class="t2" safe>
        {`Desde ${formatDate(connection.createdAt)} · ${how} · ${used}`}
      </span>
    </p>
  );
}

/**
 * Tela "Marketplace" (/painel/marketplace, ADR-004, #27), só do dono: ligar a
 * conexão (gera a chave de somente leitura, mostrada uma vez), desligar, e
 * escolher as ofertas divulgadas. O site funciona completo sem ela.
 */
export const marketplacePanelRoutes: FastifyPluginAsyncTypebox<MarketplacePanelOptions> = async (
  app,
  { db, site, baseUrl, issuer, fetch: fetchImpl = fetch },
) => {
  app.addHook("onRequest", requireOwner);

  const feedUrl = new URL(FEED_PATH, baseUrl).href;
  const installation: InstallationUrls = { clientId: clientMetadataUrl(baseUrl), baseUrl };

  async function render(
    request: FastifyRequest,
    reply: FastifyReply,
    state: { notice?: NoticeMessage | undefined; token?: string },
  ) {
    const [identity, connection, properties] = await Promise.all([
      site.identity(),
      activeConnection(db),
      listProperties(db),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const disconnect = connection ? (
      <ConfirmLink
        {...MARKETPLACE_DISCONNECT}
        href={MARKETPLACE_DISCONNECT_PATH}
        action={MARKETPLACE_DISCONNECT_PATH}
        csrf={shell.csrf}
        label="Desligar conexão"
      />
    ) : (
      ""
    );
    return (
      <PanelPage
        shell={shell}
        title="Marketplace"
        current="marketplace"
        scripts={[assetUrl(COPY_SCRIPT)]}
      >
        <PanelHead title="Marketplace" />
        <Notice notice={state.notice} />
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
              Ela só permite ler as ofertas marcadas abaixo.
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
                aria-label="Endereço das ofertas"
                size="60"
              />
            </p>
          </Section>
        ) : (
          ""
        )}
        <Section title="Conexão">
          <p class="small t2">
            O marketplace mostra seus imóveis também fora do seu site, que funciona completo sem
            ele. Vai só o que o anúncio mostra; nada do proprietário nem das observações.
          </p>
          <ConnectionStatus connection={connection} />
          {issuer ? (
            <>
              {connection ? (
                ""
              ) : (
                <p class="small t2">
                  Ao conectar, você entra no marketplace, vê como as ofertas vão aparecer e aprova.
                  A conexão só permite ler as ofertas; quando e como elas aparecem é decisão do
                  marketplace.
                </p>
              )}
              <div class="row">
                <form method="post" action={MARKETPLACE_AUTHORIZE_PATH} class="inline">
                  <CsrfField token={shell.csrf} />
                  <button
                    type="submit"
                    class={connection ? "btn btn-secondary btn-sm" : "btn btn-primary"}
                  >
                    {connection ? "Conectar de novo" : "Conectar ao marketplace"}
                  </button>
                </form>
                {disconnect}
              </div>
              {connection ? (
                <p class="hint">Conectar de novo troca a chave: a atual deixa de valer.</p>
              ) : (
                ""
              )}
              <details>
                <summary class="small">O marketplace pede uma chave?</summary>
                <p class="small t2">
                  Se o marketplace não oferecer a conexão automática, gere uma chave, copie e
                  informe-a lá. Ela aparece uma vez só e substitui a chave atual.
                </p>
                <form method="post" action={`${MARKETPLACE_PANEL_PATH}/conectar`} class="inline">
                  <CsrfField token={shell.csrf} />
                  <button type="submit" class="btn btn-secondary btn-sm">
                    Gerar chave para copiar
                  </button>
                </form>
              </details>
            </>
          ) : (
            <>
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
                {disconnect}
              </div>
              {connection ? (
                <p class="hint">Trocar a chave desliga a atual: informe a nova no marketplace.</p>
              ) : (
                ""
              )}
            </>
          )}
        </Section>
        {connection ? (
          <Section title="Ofertas" id="ofertas">
            <SharingForm
              action={SHARING_PATH}
              csrf={shell.csrf}
              rows={sharingRows(properties, "shareOnMarketplace")}
            />
          </Section>
        ) : properties.some((property) => property.offers.length > 0) ? (
          <Section title="Ofertas" id="ofertas">
            <p class="small t2">
              Ao conectar, o marketplace recebe as ofertas marcadas que estiverem no site.
            </p>
            <details data-choose-before>
              <summary class="small">Escolher antes de conectar</summary>
              <SharingForm
                action={SHARING_PATH}
                csrf={shell.csrf}
                rows={sharingRows(properties, "shareOnMarketplace")}
              />
            </details>
          </Section>
        ) : (
          ""
        )}
      </PanelPage>
    );
  }

  app.get("/", { schema: { querystring: Query } }, async (request, reply) => {
    const { aviso } = request.query;
    const notice = noticeFor(NOTICES, aviso);
    return reply.type("text/html; charset=utf-8").send(await render(request, reply, { notice }));
  });

  // A chave sai só nesta resposta (o painel manda no-store), nunca na URL nem no log.
  app.post("/conectar", { schema: { body: CsrfBody } }, async (request, reply) => {
    const token = await createConnection(db, panelOf(request).user.id);
    request.log.info("marketplace: chave do feed gerada");
    return reply.type("text/html; charset=utf-8").send(await render(request, reply, { token }));
  });

  // ── Conexão por redirecionamento (#206), só com MARKETPLACE_URL ─────────────
  if (issuer) {
    const back = (aviso: string) => `${MARKETPLACE_PANEL_PATH}?aviso=${aviso}`;

    // Leva o dono à aprovação no marketplace, pela página de passagem: o
    // form-action da CSP conferiria cada salto de um redirecionamento.
    app.post("/autorizar", { schema: { body: CsrfBody } }, async (request, reply) => {
      const endpoints = await discoverConnectEndpoints(issuer, fetchImpl);
      if (endpoints === "unavailable") return reply.redirect(back("marketplace-indisponivel"), 303);
      if (endpoints === "unsupported") return reply.redirect(back("sem-redirecionamento"), 303);
      const url = await startConnectionRequest(
        db,
        panelOf(request).user.id,
        endpoints,
        installation,
      );
      return sendExternalRedirect(reply, url, MARKETPLACE_REDIRECT);
    });

    // Retorno do marketplace. O state é consumido antes de tudo (uso único),
    // e a chave só vale depois que o marketplace confirma o recebimento. Nem o
    // código, nem o state, nem a chave vão para o log.
    app.get(
      CONNECT_RETURN_PATH.slice(MARKETPLACE_PANEL_PATH.length),
      { schema: { querystring: ReturnQuery } },
      async (request, reply) => {
        const { code, state, iss, error } = request.query;
        const userId = panelOf(request).user.id;
        const pending = state ? await consumeConnectionRequest(db, userId, state) : "invalid";
        if (pending === "invalid" || pending === "expired") {
          request.log.warn(`marketplace: retorno da conexão recusado (${pending})`);
          return reply.redirect(
            back(pending === "expired" ? "conexao-vencida" : "conexao-invalida"),
            303,
          );
        }
        if (error) return reply.redirect(back("conexao-cancelada"), 303);
        // RFC 9207: quando o marketplace informa o emissor, ele tem de ser o configurado.
        // O emissor configurado vem sem a barra do fim (marketplaceIssuer); o iss também.
        if (!code || (iss !== undefined && iss.replace(/\/+$/, "") !== issuer)) {
          request.log.warn("marketplace: retorno da conexão recusado (código ou emissor)");
          return reply.redirect(back("conexao-invalida"), 303);
        }
        const endpoints = await discoverConnectEndpoints(issuer, fetchImpl);
        if (typeof endpoints === "string") {
          return reply.redirect(back("marketplace-indisponivel"), 303);
        }
        const token = generateToken();
        const delivered = await deliverCredential(
          endpoints.credential,
          { code, codeVerifier: pending.codeVerifier, token, installation },
          fetchImpl,
        );
        if (delivered !== "ok") {
          request.log.warn(`marketplace: entrega da chave não concluída (${delivered})`);
          return reply.redirect(
            back(delivered === "refused" ? "conexao-recusada" : "marketplace-indisponivel"),
            303,
          );
        }
        await activateToken(db, token, userId, "redirect");
        request.log.info("marketplace: conexão ligada por redirecionamento");
        return reply.redirect(back("conectada"), 303);
      },
    );
  }

  app.get("/desligar", async (request, reply) => {
    const identity = await site.identity();
    const shell = panelShell(request, reply, identity.name);
    const html = (
      <PanelPage shell={shell} title="Desligar conexão" current="marketplace">
        <ConfirmContent
          {...MARKETPLACE_DISCONNECT}
          action={MARKETPLACE_DISCONNECT_PATH}
          csrf={shell.csrf}
          cancelHref={MARKETPLACE_PANEL_PATH}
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

  app.post("/ofertas", { schema: { body: SharingBody } }, async (request, reply) => {
    const { oferta, enviar = [] } = request.body;
    await saveSharing(db, "shareOnMarketplace", oferta, enviar);
    const aviso = (await activeConnection(db)) ? "salva" : "salva-antes";
    return reply.redirect(`${MARKETPLACE_PANEL_PATH}?aviso=${aviso}`, 303);
  });
};
