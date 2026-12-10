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
  activateConnectionKey,
  createManualConnection,
  generateToken,
  hasActiveConnection,
  listConnections,
  MAX_CONNECTION_NAME_LENGTH,
  type MarketplaceConnection,
  originOf,
  revokeConnection,
} from "../../marketplace/credentials.js";
import { MAX_MARKETPLACE_CONNECTIONS } from "../../marketplace/protocol.js";
import {
  ageLabel,
  dismissEndedConnection,
  type EndedConnection,
  type FetchConnectionStatus,
  listEndedConnections,
  refreshConnectionStatus,
  refreshDueStatuses,
  STATUS_RETURN_INTERVAL_MS,
  safeActionUrl,
  statusFetcher,
} from "../../marketplace/status.js";
import { safeFetchJson } from "../../net/safe-fetch.js";
import type { SiteSettings } from "../../site/settings.js";
import { MARKETPLACE_REDIRECT, sendExternalRedirect } from "../../views/external-redirect.js";
import {
  CsrfField,
  err,
  FieldError,
  formatDate,
  invalidAttrs,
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

/** Endereços da tela, também usados pela tela Usuários. */
export const MARKETPLACE_PANEL_PATH = "/painel/marketplace";
/** Começa a conexão por redirecionamento (#206); o retorno é CONNECT_RETURN_PATH. */
export const MARKETPLACE_AUTHORIZE_PATH = `${MARKETPLACE_PANEL_PATH}/autorizar`;
/** Cria uma conexão manual: gera a chave para copiar. */
export const MARKETPLACE_MANUAL_PATH = `${MARKETPLACE_PANEL_PATH}/conectar`;

/** Confirmação (GET) e ação (POST) de desligar uma conexão. */
export const disconnectPath = (id: string) => `${MARKETPLACE_PANEL_PATH}/conexoes/${id}/desligar`;

/** "Verificar agora" (POST): consulta o status da conexão sem esperar o intervalo. */
export const verifyPath = (id: string) => `${MARKETPLACE_PANEL_PATH}/conexoes/${id}/verificar`;
/** "Remover da lista" (POST): tira da tela uma conexão recusada ou encerrada. */
const dismissPath = (id: string) => `${MARKETPLACE_PANEL_PATH}/conexoes/${id}/dispensar`;

const SHARING_PATH = `${MARKETPLACE_PANEL_PATH}/ofertas`;

/** Nome mostrado da conexão: o dado a ela, o host da origem ou, na chave antiga, um nome fixo. */
export function connectionLabel(connection: MarketplaceConnection): string {
  if (connection.name) return connection.name;
  if (connection.origin) return new URL(connection.origin).host;
  return "Chave copiada antes da atualização";
}

/** Também na lista de acessos (Usuários). */
export function disconnectConfirmation(connection: MarketplaceConnection): Confirmation {
  return {
    title: `Desligar a conexão com ${connectionLabel(connection)}?`,
    text: "A chave desta conexão deixa de valer na hora, e o marketplace retira as ofertas deste site na próxima consulta. As outras conexões continuam. Você pode conectar de novo depois.",
    confirmLabel: "Desligar",
    icon: "x-circle",
  };
}

const NOTICES: Record<string, NoticeMessage> = {
  desligada: ok("Conexão desligada. A chave dela deixou de valer, e as outras conexões continuam."),
  "nao-conectada": warn("Essa conexão já estava desligada."),
  limite: err(
    `Já há ${MAX_MARKETPLACE_CONNECTIONS} conexões ligadas. Desligue uma para conectar outra.`,
  ),
  // Status da aprovação (#332).
  verificada: ok("Status verificado no marketplace."),
  "verificada-revogada": warn(
    "O marketplace não aceita mais esta conexão. A chave foi revogada; veja o motivo abaixo.",
  ),
  "verificacao-falhou": warn(
    "Não foi possível verificar o status no marketplace agora. A conexão não mudou; tente de novo mais tarde.",
  ),
  "sem-status": warn("Esta conexão não informa o status da aprovação."),
  dispensada: ok("Conexão retirada da lista."),
  salva: ok("Escolha salva. Os marketplaces recebem a mudança na próxima leitura."),
  "salva-antes": ok("Escolha salva. Ela vale quando você conectar um marketplace."),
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
    "Este marketplace não aceita a conexão automática. Gere uma chave para copiar e informe-a no marketplace.",
  ),
};

const NAME_REQUIRED = "Dê um nome à conexão, por exemplo o nome do marketplace.";

const Query = Type.Object(
  {
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    // O marketplace leva o dono de volta com ?voltou=1 (#332): consulta o status de novo.
    voltou: Type.Optional(Type.String({ maxLength: 8 })),
  },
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
const ManualBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    nome: Type.Optional(Type.String({ maxLength: 400 })),
  },
  { additionalProperties: false },
);
const ConnectionParams = Type.Object(
  { id: Type.String({ pattern: "^[0-9a-f-]{36}$" }) },
  { additionalProperties: false },
);

/** Nome da conexão manual: sem caracteres de controle e espaços repetidos; null se vazio. */
export function parseConnectionName(value: string | undefined): string | null {
  const name = (value ?? "")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_CONNECTION_NAME_LENGTH)
    .trim();
  return name === "" ? null : name;
}

export interface MarketplacePanelOptions {
  db: Database;
  site: SiteSettings;
  baseUrl: string;
  /** Endereço do marketplace (MARKETPLACE_URL normalizado); null desliga o redirecionamento. */
  issuer: string | null;
  /** Cliente HTTP das chamadas ao marketplace; os testes passam um falso. */
  fetch?: typeof fetch;
  /** AUTH_SECRET, que decifra o connection_token da consulta de status (#332). */
  secret: string;
  /** Consulta do status da aprovação; por padrão, safeFetchJson. */
  fetchStatus?: FetchConnectionStatus;
}

/** Como a chave chegou ao marketplace, numa frase. */
function connectedHow(connection: MarketplaceConnection): string {
  if (connection.kind === "oauth") return "autorizado por você";
  // A chave entregue pelo redirecionamento (#206) nunca foi vista pelo dono: o final dela não ajuda.
  if (connection.kind === "migrated" && connection.origin) return "aprovado no marketplace";
  return `chave terminada em ${connection.tokenHint}`;
}

/**
 * Situação da conexão: o selo e o detalhe. A conexão manual e a migrada não têm
 * endpoint de status e ficam "Conectado". A por OAuth mostra o que o
 * marketplace informou na última consulta (#332) ou, se a última tentativa
 * falhou, "Não foi possível verificar" com a data da última leitura.
 */
function ConnectionState({
  connection,
  now,
}: {
  connection: MarketplaceConnection;
  now: Date;
}): JSX.Element {
  if (connection.kind !== "oauth") {
    return (
      <Chip tone="ok" icon="check-circle">
        Conectado
      </Chip>
    );
  }
  const { status, statusCheckedAt: checked, statusAttemptedAt: attempted } = connection;
  if (attempted !== null && (checked === null || attempted > checked)) {
    return (
      <Chip tone="warn" icon="alert">
        Não foi possível verificar
      </Chip>
    );
  }
  switch (status) {
    case "pending":
      return (
        <Chip tone="warn" icon="clock">
          Aguardando aprovação
        </Chip>
      );
    case "approved":
      return (
        <Chip tone="ok" icon="check-circle">
          {checked ? `Aprovado · lido ${ageLabel(checked, now)}` : "Aprovado"}
        </Chip>
      );
    case "suspended":
      return (
        <Chip tone="warn" icon="alert">
          Suspenso pelo marketplace
        </Chip>
      );
    default:
      return (
        <Chip tone="line" icon="info">
          Aguardando a primeira verificação
        </Chip>
      );
  }
}

/** Mensagem do marketplace (texto simples) e o link para concluir, se houver. */
function StatusDetail({ connection }: { connection: MarketplaceConnection }): JSX.Element {
  if (connection.kind !== "oauth") return "";
  const { status, statusCheckedAt: checked, statusAttemptedAt: attempted } = connection;
  if (attempted !== null && (checked === null || attempted > checked)) {
    return (
      <p class="small t2" data-status-failed>
        {checked
          ? `Última verificação em ${formatDate(checked)}. A conexão não mudou.`
          : "Nenhuma verificação foi concluída ainda. A conexão não mudou."}
      </p>
    );
  }
  const link = safeActionUrl(connection.statusActionUrl, connection.clientId);
  const linkLabel = status === "suspended" ? "Ver no marketplace" : "Concluir no marketplace";
  return (
    <>
      {connection.statusMessage ? (
        <p class="small" data-status-message safe>
          {connection.statusMessage}
        </p>
      ) : (
        ""
      )}
      {link && (status === "pending" || status === "suspended") ? (
        <a class="small" href={link} rel="noopener noreferrer" target="_blank" data-status-link>
          {linkLabel}
        </a>
      ) : (
        ""
      )}
    </>
  );
}

/**
 * Conexões ativas, uma por linha: nome, origem, situação (a aprovação do
 * marketplace, #332) e os botões. Também usada na tela Usuários.
 */
export function ConnectionList({
  connections,
  csrf,
  disconnectLabel = "Desligar",
  now = new Date(),
}: {
  connections: readonly MarketplaceConnection[];
  csrf: string;
  disconnectLabel?: string;
  now?: Date;
}): JSX.Element {
  if (connections.length === 0) {
    return (
      <p class="row">
        <Chip tone="line" icon="info">
          Desconectado
        </Chip>
        <span class="t2">Nenhum marketplace consegue buscar as ofertas deste site.</span>
      </p>
    );
  }
  return (
    <ul class="list" data-connections>
      {connections.map((connection) => {
        const used = connection.lastUsedAt
          ? `última leitura das ofertas em ${formatDate(connection.lastUsedAt)}`
          : "ofertas ainda não lidas";
        return (
          <li data-connection={connection.id}>
            <Icon name="store" />
            <span class="grow stack">
              <b safe>{connectionLabel(connection)}</b>
              {connection.origin ? (
                <span class="small t2" safe>
                  {connection.origin}
                </span>
              ) : (
                ""
              )}
              <span class="row" data-connection-state>
                <ConnectionState connection={connection} now={now} />
                <span class="small t2" safe>
                  {`Desde ${formatDate(connection.createdAt)} · ${connectedHow(connection)} · ${used}`}
                </span>
              </span>
              <StatusDetail connection={connection} />
              {connection.kind === "oauth" ? (
                <form method="post" action={verifyPath(connection.id)} class="inline">
                  <CsrfField token={csrf} />
                  <button type="submit" class="btn btn-secondary btn-sm">
                    Verificar agora
                  </button>
                </form>
              ) : (
                ""
              )}
            </span>
            <ConfirmLink
              {...disconnectConfirmation(connection)}
              href={disconnectPath(connection.id)}
              action={disconnectPath(connection.id)}
              csrf={csrf}
              label={disconnectLabel}
            />
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Conexões que o marketplace recusou ou encerrou (#332): a chave foi
 * revogada, e o dono vê o motivo até retirar da lista.
 */
function EndedList({
  ended,
  csrf,
}: {
  ended: readonly EndedConnection[];
  csrf: string;
}): JSX.Element {
  if (ended.length === 0) return "";
  return (
    <>
      <h3 class="small">Recusadas ou encerradas pelo marketplace</h3>
      <ul class="list" data-ended-connections>
        {ended.map((item) => (
          <li data-ended-connection={item.id}>
            <Icon name="x-circle" />
            <span class="grow stack">
              <b safe>{item.name ?? (item.origin ? new URL(item.origin).host : "Marketplace")}</b>
              {item.origin ? (
                <span class="small t2" safe>
                  {item.origin}
                </span>
              ) : (
                ""
              )}
              <span class="row">
                <Chip tone="err" icon="x-circle">
                  {item.status === "rejected" ? "Recusado" : "Encerrado"}
                </Chip>
                <span class="small t2" safe>
                  {`em ${formatDate(item.endedAt)} · a chave foi revogada e o marketplace não lê mais as ofertas`}
                </span>
              </span>
              {item.message ? (
                <p class="small" data-status-message safe>
                  {item.message}
                </p>
              ) : (
                ""
              )}
            </span>
            <form method="post" action={dismissPath(item.id)} class="inline">
              <CsrfField token={csrf} />
              <button type="submit" class="btn btn-secondary btn-sm">
                Remover da lista
              </button>
            </form>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Tela "Marketplace" (/painel/marketplace, ADR-004, #27; ADR-019, #331), só do
 * dono: as conexões ativas, cada uma com o botão de desligar; a conexão manual,
 * com nome (gera a chave de somente leitura, mostrada uma vez); e a escolha das
 * ofertas divulgadas, que vale para todos os marketplaces. O site funciona
 * completo sem ela.
 */
export const marketplacePanelRoutes: FastifyPluginAsyncTypebox<MarketplacePanelOptions> = async (
  app,
  {
    db,
    site,
    baseUrl,
    issuer,
    secret,
    fetch: fetchImpl = fetch,
    fetchStatus = statusFetcher(safeFetchJson, true),
  },
) => {
  app.addHook("onRequest", requireOwner);

  const statusDeps = { db, secret, fetchStatus, log: app.log };

  const feedUrl = new URL(FEED_PATH, baseUrl).href;
  const installation: InstallationUrls = { clientId: clientMetadataUrl(baseUrl), baseUrl };
  /** Origem da conexão por redirecionamento (#206): a de MARKETPLACE_URL. */
  const issuerOrigin = issuer ? originOf(issuer) : null;

  async function render(
    request: FastifyRequest,
    reply: FastifyReply,
    state: {
      notice?: NoticeMessage | undefined;
      token?: string;
      tokenName?: string;
      name?: string;
      nameError?: string;
    },
  ) {
    const [identity, connections, ended, properties] = await Promise.all([
      site.identity(),
      listConnections(db),
      listEndedConnections(db),
      listProperties(db),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const atLimit = connections.length >= MAX_MARKETPLACE_CONNECTIONS;
    const issuerConnected =
      issuerOrigin !== null && connections.some((item) => item.origin === issuerOrigin);
    const manualForm = (
      <form method="post" action={MARKETPLACE_MANUAL_PATH} class="stack">
        <CsrfField token={shell.csrf} />
        <div class="field">
          <label class="label" for="nome-conexao">
            Nome da conexão
          </label>
          <input
            id="nome-conexao"
            class="input"
            name="nome"
            value={state.name ?? ""}
            maxlength={String(MAX_CONNECTION_NAME_LENGTH)}
            placeholder="Portal Exemplo"
            required
            {...invalidAttrs("nome-conexao-erro", state.nameError)}
          />
          <FieldError id="nome-conexao-erro" message={state.nameError} />
          <span class="hint">Para você reconhecer a conexão na lista.</span>
        </div>
        <p>
          <button
            type="submit"
            class={
              connections.length > 0 || issuer ? "btn btn-secondary btn-sm" : "btn btn-primary"
            }
          >
            Gerar chave para copiar
          </button>
        </p>
      </form>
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
                <b>Copie a chave agora.</b> Ela não aparece de novo. Se perder, desligue a conexão e
                crie outra.
              </span>
            </div>
            <p safe>
              {`Conexão "${state.tokenName ?? ""}" criada. No marketplace, escolha conectar um site e informe o endereço das ofertas e esta chave. Ela só permite ler as ofertas marcadas abaixo.`}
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
        <Section title="Conexões">
          <p class="small t2">
            Os marketplaces mostram seus imóveis também fora do seu site, que funciona completo sem
            eles. Vai só o que o anúncio mostra; nada do proprietário nem das observações. Cada
            conexão tem a própria chave, e desligar uma não afeta as outras.
          </p>
          <ConnectionList connections={connections} csrf={shell.csrf} />
          <EndedList ended={ended} csrf={shell.csrf} />
          <p class="hint" data-connection-count safe>
            {`${connections.length} de ${MAX_MARKETPLACE_CONNECTIONS} conexões.`}
          </p>
          {atLimit ? (
            <div class="alert alert-warn" role="status">
              <Icon name="alert" />
              <span>
                {`Limite de ${MAX_MARKETPLACE_CONNECTIONS} conexões atingido. Desligue uma para conectar outra.`}
              </span>
            </div>
          ) : (
            ""
          )}
          {/* No limite, a conexão que já existe ainda troca a chave: o botão dela continua. */}
          {issuer && (!atLimit || issuerConnected) ? (
            <>
              {issuerConnected ? (
                ""
              ) : (
                <p class="small t2">
                  Ao conectar, você entra no marketplace, vê como as ofertas vão aparecer e aprova.
                  A conexão só permite ler as ofertas; quando e como elas aparecem é decisão do
                  marketplace.
                </p>
              )}
              <form method="post" action={MARKETPLACE_AUTHORIZE_PATH} class="inline">
                <CsrfField token={shell.csrf} />
                <button
                  type="submit"
                  class={issuerConnected ? "btn btn-secondary btn-sm" : "btn btn-primary"}
                >
                  {issuerConnected ? "Conectar de novo" : "Conectar ao marketplace"}
                </button>
              </form>
              {issuerConnected ? (
                <p class="hint">
                  Conectar de novo troca a chave desta conexão: a atual deixa de valer.
                </p>
              ) : (
                ""
              )}
              {atLimit ? (
                ""
              ) : (
                <details open={state.nameError !== undefined}>
                  <summary class="small">O marketplace pede uma chave?</summary>
                  <p class="small t2">
                    Se o marketplace não oferecer a conexão automática, crie uma conexão manual: dê
                    um nome, gere a chave, copie e informe-a lá. Ela aparece uma vez só.
                  </p>
                  {manualForm}
                </details>
              )}
            </>
          ) : atLimit ? (
            ""
          ) : (
            <>
              <p class="small t2">
                Para conectar um marketplace, dê um nome à conexão e gere a chave. Copie a chave e
                informe-a no marketplace, com o endereço das ofertas. Ela aparece uma vez só.
              </p>
              {manualForm}
            </>
          )}
        </Section>
        {connections.length > 0 ? (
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

  const back = (aviso: string) => `${MARKETPLACE_PANEL_PATH}?aviso=${aviso}`;

  app.get("/", { schema: { querystring: Query } }, async (request, reply) => {
    const { aviso, voltou } = request.query;
    // Consulta o status das conexões por OAuth: no máximo a cada 5 minutos por
    // conexão, ou a cada 30 segundos quando o dono volta do marketplace (#332).
    await refreshDueStatuses(statusDeps, await listConnections(db), {
      ...(voltou === "1" ? { minAgeMs: STATUS_RETURN_INTERVAL_MS } : {}),
    });
    const notice = noticeFor(NOTICES, aviso);
    return reply.type("text/html; charset=utf-8").send(await render(request, reply, { notice }));
  });

  // Conexão manual. A chave sai só nesta resposta (o painel manda no-store),
  // nunca na URL nem no log.
  app.post("/conectar", { schema: { body: ManualBody } }, async (request, reply) => {
    const name = parseConnectionName(request.body.nome);
    if (!name) {
      const html = await render(request, reply, {
        notice: err("A chave não foi gerada. Confira o nome da conexão."),
        name: request.body.nome ?? "",
        nameError: NAME_REQUIRED,
      });
      return reply.code(422).type("text/html; charset=utf-8").send(html);
    }
    const created = await createManualConnection(db, panelOf(request).user.id, name);
    if (created === "limit") return reply.redirect(back("limite"), 303);
    request.log.info("marketplace: conexão manual criada");
    return reply
      .type("text/html; charset=utf-8")
      .send(await render(request, reply, { token: created.token, tokenName: name }));
  });

  // ── Conexão por redirecionamento (#206), só com MARKETPLACE_URL ─────────────
  if (issuer && issuerOrigin) {
    /** Sem vaga, a não ser que a origem já tenha conexão (que só troca de chave). */
    async function hasRoom(): Promise<boolean> {
      const connections = await listConnections(db);
      return (
        connections.length < MAX_MARKETPLACE_CONNECTIONS ||
        connections.some((item) => item.origin === issuerOrigin)
      );
    }

    // Leva o dono à aprovação no marketplace, pela página de passagem: o
    // form-action da CSP conferiria cada salto de um redirecionamento.
    app.post("/autorizar", { schema: { body: CsrfBody } }, async (request, reply) => {
      if (!(await hasRoom())) return reply.redirect(back("limite"), 303);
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
        // Sem vaga, a chave nem sai: o marketplace ficaria com uma chave que não vale.
        if (!(await hasRoom())) return reply.redirect(back("limite"), 303);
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
        const activated = await activateConnectionKey(
          db,
          token,
          { kind: "migrated", origin: issuerOrigin },
          userId,
        );
        if (activated === "limit") {
          request.log.warn("marketplace: chave entregue sem vaga para a conexão");
          return reply.redirect(back("limite"), 303);
        }
        request.log.info("marketplace: conexão ligada por redirecionamento");
        return reply.redirect(back("conectada"), 303);
      },
    );
  }

  /** A conexão ativa do id, ou undefined. */
  async function findActive(id: string): Promise<MarketplaceConnection | undefined> {
    return (await listConnections(db)).find((item) => item.id === id);
  }

  app.get(
    "/conexoes/:id/desligar",
    { schema: { params: ConnectionParams } },
    async (request, reply) => {
      const connection = await findActive(request.params.id);
      if (!connection) return reply.redirect(back("nao-conectada"), 303);
      const identity = await site.identity();
      const shell = panelShell(request, reply, identity.name);
      const html = (
        <PanelPage shell={shell} title="Desligar conexão" current="marketplace">
          <ConfirmContent
            {...disconnectConfirmation(connection)}
            action={disconnectPath(connection.id)}
            csrf={shell.csrf}
            cancelHref={MARKETPLACE_PANEL_PATH}
          />
        </PanelPage>
      );
      return reply.type("text/html; charset=utf-8").send(await html);
    },
  );

  app.post(
    "/conexoes/:id/desligar",
    { schema: { params: ConnectionParams, body: CsrfBody } },
    async (request, reply) => {
      const revoked = await revokeConnection(db, request.params.id);
      if (revoked) request.log.info("marketplace: conexão desligada");
      return reply.redirect(back(revoked ? "desligada" : "nao-conectada"), 303);
    },
  );

  // "Verificar agora" (#332): consulta o status sem esperar o intervalo.
  app.post(
    "/conexoes/:id/verificar",
    { schema: { params: ConnectionParams, body: CsrfBody } },
    async (request, reply) => {
      const connection = await findActive(request.params.id);
      if (!connection) return reply.redirect(back("nao-conectada"), 303);
      if (connection.kind !== "oauth") return reply.redirect(back("sem-status"), 303);
      const outcome = await refreshConnectionStatus(statusDeps, connection.id, { minAgeMs: 0 });
      const aviso = {
        checked: "verificada",
        revoked: "verificada-revogada",
        failed: "verificacao-falhou",
        skipped: "verificada",
      }[outcome];
      return reply.redirect(back(aviso), 303);
    },
  );

  // Tira da lista uma conexão recusada ou encerrada (a chave já foi revogada).
  app.post(
    "/conexoes/:id/dispensar",
    { schema: { params: ConnectionParams, body: CsrfBody } },
    async (request, reply) => {
      await dismissEndedConnection(db, request.params.id);
      return reply.redirect(back("dispensada"), 303);
    },
  );

  app.post("/ofertas", { schema: { body: SharingBody } }, async (request, reply) => {
    const { oferta, enviar = [] } = request.body;
    await saveSharing(db, "shareOnMarketplace", oferta, enviar);
    const aviso = (await hasActiveConnection(db)) ? "salva" : "salva-antes";
    return reply.redirect(back(aviso), 303);
  });
};
