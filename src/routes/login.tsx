import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { APIError } from "better-auth/api";
import { Type } from "typebox";
import { ACCESS_CODE_LENGTH, AUTH_BASE_PATH, type Auth } from "../auth/auth.js";
import { authHeaders, forwardSetCookies, loadPanelContext } from "../auth/fastify.js";
import {
  CLIENT_METADATA_PATH,
  clientMetadata,
  IDENTITY_PROVIDER_ID,
  type IdentityProviderSetting,
} from "../auth/identity-provider.js";
import { INVITE_PATH } from "../auth/invite.js";
import { findInvite, type PendingInvite } from "../auth/invite-link.js";
import { sendAccessLink } from "../auth/links.js";
import type { Mailer } from "../auth/mailer.js";
import {
  LOGIN_PATH,
  loginUrl,
  MAX_AUTHORIZE_RETURN_LENGTH,
  PANEL_PATH,
  RETURN_PARAM,
  safeReturnTo,
} from "../auth/return-to.js";
import { isInstalled, normalizeEmail } from "../auth/users.js";
import type { Database } from "../db/client.js";
import type { SiteSettings } from "../site/settings.js";
import { identityProviderRedirect, sendExternalRedirect } from "../views/external-redirect.js";
import { CsrfField, err, Notice, type NoticeMessage, ok } from "../views/forms.js";
import { Icon } from "../views/icons.js";
import { Layout } from "../views/layout.js";
import { PasskeyLoginHelp } from "../views/passkey-help.js";
import { LOST_PHONE_GUIDE_URL } from "../views/second-entry.js";
import { PASSKEY_SCRIPTS } from "./assets.js";

/** Destino depois do login (#274): lido só por safeReturnTo, que limita o tamanho por destino. */
const ReturnTo = Type.Optional(Type.String({ maxLength: MAX_AUTHORIZE_RETURN_LENGTH }));

const LoginQuery = Type.Object(
  {
    error: Type.Optional(Type.String({ maxLength: 100 })),
    error_description: Type.Optional(Type.String({ maxLength: 500 })),
    saiu: Type.Optional(Type.String({ maxLength: 10 })),
    voltar: ReturnTo,
  },
  { additionalProperties: false },
);

const LinkBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    email: Type.String({ format: "email", maxLength: 255 }),
    voltar: ReturnTo,
  },
  { additionalProperties: false },
);

/** Entrada com Google (#37); o caminho antigo, /entrar/marketplace, redireciona (#330). */
const GOOGLE_LOGIN_PATH = "/entrar/google";
const LEGACY_GOOGLE_LOGIN_PATH = "/entrar/marketplace";

const GoogleBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })), voltar: ReturnTo },
  { additionalProperties: false },
);

/** Token do convite aceito com a conta do provedor (#414). */
const InviteToken = Type.String({ pattern: "^[A-Za-z0-9_-]{16,128}$" });
const InviteQuery = Type.Object({ token: InviteToken }, { additionalProperties: false });
const InviteBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })), token: InviteToken },
  { additionalProperties: false },
);

/** Rotas que continuam na entrada só pelo provedor (#414); as outras são recusadas. */
const PROVIDER_ONLY_ROUTES = new Set([
  LOGIN_PATH,
  GOOGLE_LOGIN_PATH,
  LEGACY_GOOGLE_LOGIN_PATH,
  INVITE_PATH,
  CLIENT_METADATA_PATH,
]);

/** Seção do link por e-mail, apontada pela ajuda da passkey (#580). */
const EMAIL_SECTION_ID = "entrar-por-email";

/** Entrada com o código do e-mail (#233), para o painel instalado no iPhone. */
const CODE_PATH = "/entrar/codigo";

const CodeQuery = Type.Object({ voltar: ReturnTo }, { additionalProperties: false });

const CodeBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    email: Type.String({ format: "email", maxLength: 255 }),
    // Aceita os grupos separados por espaço ou hífen, como no e-mail.
    codigo: Type.String({ maxLength: 20 }),
    voltar: ReturnTo,
  },
  { additionalProperties: false },
);

/** Só algarismos, sem os separadores; null se não for um código possível. */
export function parseAccessCode(typed: string): string | null {
  const digits = typed.replace(/[\s.-]/g, "");
  return new RegExp(`^[0-9]{${ACCESS_CODE_LENGTH}}$`).test(digits) ? digits : null;
}

/** Mesma mensagem para código errado, vencido, usado ou de e-mail sem acesso. */
const CODE_REFUSED = err(
  "Código inválido ou vencido. Confira os números ou peça um novo e-mail. Depois de três erros, o código deixa de valer.",
);

const ConfirmQuery = Type.Object(
  { token: Type.String({ pattern: "^[A-Za-z0-9_-]{16,128}$" }), voltar: ReturnTo },
  { additionalProperties: false },
);

export interface LoginOptions {
  db: Database;
  auth: Auth;
  site: SiteSettings;
  /** Sem e-mail de envio, a tela avisa que o link não chega. */
  mailer: Mailer;
  /** Endereço público do site, para o documento de metadados do cliente OIDC. */
  baseUrl: string;
  /** "Entrar com Google" pelo provedor de identidade (#37, #330), ou só por ele (#414). */
  identityProvider: IdentityProviderSetting;
}

const INVITE_REFUSED = err(
  "Este convite venceu, já foi usado ou foi trocado por um mais novo. Peça outro ao dono do site.",
);

function providerUnavailable({
  name,
  only,
}: Pick<IdentityProviderSetting, "name" | "only">): NoticeMessage {
  return err(
    only
      ? `A entrada com ${name} não respondeu. Tente de novo em alguns minutos. Quem já está no painel continua conectado.`
      : `A entrada com ${name} não respondeu. Entre com a digital ou o rosto, ou com o link por e-mail.`,
  );
}

/** Mensagens fixas para os erros que o Better Auth devolve na URL. */
function loginError(
  code: string | undefined,
  { name, only }: IdentityProviderSetting,
): NoticeMessage | undefined {
  if (!code) return undefined;
  if (code === "INVALID_TOKEN" || code === "EXPIRED_TOKEN") {
    return err("Este link de acesso expirou ou já foi usado. Peça um novo.");
  }
  if (code === "new_user_signup_disabled") return err("Este e-mail não tem acesso ao painel.");
  // Convite aceito com a conta do provedor (#414): vencido ou gasto no meio do caminho.
  if (code === "unable_to_link_account") return INVITE_REFUSED;
  if (code === "account_already_linked_to_different_user") {
    return err(`Esta conta ${name} já está vinculada a outro acesso do painel.`);
  }
  // Conta Google sem vínculo com um acesso do painel (#37).
  if (code === "account_not_linked" || code === "signup_disabled") {
    return err(
      only
        ? `Esta conta ${name} não está vinculada a um acesso do painel. Peça um convite ao dono do site.`
        : `Esta conta ${name} não está vinculada a um acesso do painel. Entre com a digital ou o rosto, ou com o link por e-mail, e vincule a conta em Minha conta.`,
    );
  }
  // marketplace_unavailable é o código antigo (#330), de uma tela aberta antes da atualização.
  if (code === "google_unavailable" || code === "marketplace_unavailable") {
    return providerUnavailable({ name, only });
  }
  return err("Não foi possível entrar. Tente de novo.");
}

/** Caminho da entrada com o destino depois do login, se houver. */
function withReturn(path: string, target: string | undefined): string {
  return target ? `${path}?${new URLSearchParams({ [RETURN_PARAM]: target })}` : path;
}

/** Leva o destino adiante nos formulários da entrada. */
function ReturnField({ target }: { target: string | undefined }): JSX.Element {
  return target ? <input type="hidden" name={RETURN_PARAM} value={target} /> : "";
}

/** Ajuda fixa da entrada (#530): a mesma para todos, sem depender do e-mail digitado. */
function LostPhoneLink(): JSX.Element {
  return (
    <p class="small">
      <a href={LOST_PHONE_GUIDE_URL} rel="noopener noreferrer" target="_blank">
        Perdi meu celular
      </a>
    </p>
  );
}

/** Entrada no painel: passkey, link de acesso por e-mail e provedor de identidade, ou só ele. */
export const loginRoutes: FastifyPluginAsyncTypebox<LoginOptions> = async (
  app,
  { db, auth, site, mailer, baseUrl, identityProvider },
) => {
  const { name: providerName, only: providerOnly } = identityProvider;
  const providerEnabled = identityProvider.issuer !== null;
  const redirectTexts = identityProviderRedirect(providerName);

  // Entrada só pelo provedor (#414): recusa por padrão, antes do CSRF e de ler o corpo.
  if (providerOnly) {
    app.addHook("onRequest", async (request, reply) => {
      if (PROVIDER_ONLY_ROUTES.has(request.routeOptions.url ?? "")) return;
      return reply.errorPage("provider-only");
    });
  }

  /** O que falta na configuração da entrada só pelo provedor, ou undefined. */
  const providerOnlyProblem = async (): Promise<NoticeMessage | undefined> => {
    if (!providerEnabled) {
      return err(
        "A entrada deste painel está incompleta: falta o endereço do provedor de identidade. Quem hospeda o site precisa definir IDENTITY_PROVIDER_URL e reiniciar a aplicação.",
      );
    }
    if (!(await isInstalled(db))) {
      return err(
        "O acesso de dono ainda não foi criado. Quem hospeda o site precisa definir IDENTITY_PROVIDER_OWNER_EMAIL e IDENTITY_PROVIDER_OWNER_SUB e reiniciar a aplicação.",
      );
    }
    return undefined;
  };

  /** Moldura das telas da entrada só pelo provedor. */
  const providerPage = async (
    title: string,
    notice: NoticeMessage | undefined,
    body: JSX.Element,
  ) => {
    const siteName = (await site.identity()).name;
    return (
      <Layout title={`${title} · ${siteName}`} appName={siteName}>
        <main class="auth">
          <div class="box auth-card">
            <div class="stack auth-head">
              <p class="eyebrow">Painel</p>
              <h1 safe>{siteName}</h1>
            </div>
            <Notice notice={notice} />
            {body}
          </div>
        </main>
      </Layout>
    );
  };

  /** Tela de entrada só com o provedor; com a configuração incompleta, só o aviso. */
  const providerOnlyPage = (
    csrf: string,
    target: string | undefined,
    notice: NoticeMessage | undefined,
    ready: boolean,
  ) =>
    providerPage(
      "Entrar",
      notice,
      ready ? (
        <section class="stack" data-provider-login>
          <h2 safe>{`Entrar com ${providerName}`}</h2>
          <p class="small t2" safe>
            {`Este painel usa a sua conta ${providerName}.`}
          </p>
          <form method="post" action={GOOGLE_LOGIN_PATH}>
            <CsrfField token={csrf} />
            <ReturnField target={target} />
            <button type="submit" class="btn btn-primary btn-block">
              <Icon name="external" />
              <span safe>{`Entrar com ${providerName}`}</span>
            </button>
          </form>
          <LostPhoneLink />
        </section>
      ) : (
        ""
      ),
    );

  /** Tela do convite (#414): o botão leva ao provedor, e só a volta gasta o convite. */
  const invitePage = (csrf: string, token: string, invite: PendingInvite, notice?: NoticeMessage) =>
    providerPage(
      "Aceitar convite",
      notice,
      <section class="stack" data-invite>
        <h2>Aceitar o convite</h2>
        <p safe>
          {`Olá, ${invite.name}. Entre com a sua conta ${providerName}: é com ela que você vai abrir este painel daqui em diante.`}
        </p>
        <form method="post" action={INVITE_PATH}>
          <CsrfField token={csrf} />
          <input type="hidden" name="token" value={token} />
          <button type="submit" class="btn btn-primary btn-block">
            <Icon name="external" />
            <span safe>{`Entrar com ${providerName}`}</span>
          </button>
        </form>
      </section>,
    );

  const page = async (csrf: string, target: string | undefined, notice?: NoticeMessage) => {
    const siteName = (await site.identity()).name;
    return (
      <Layout title={`Entrar · ${siteName}`} scripts={PASSKEY_SCRIPTS} appName={siteName}>
        <main class="auth">
          <div class="box auth-card">
            <div class="stack auth-head">
              <p class="eyebrow">Painel</p>
              <h1 safe>{siteName}</h1>
            </div>
            <Notice notice={notice} />
            <section class="stack">
              <h2>Entrar com a digital ou o rosto (passkey)</h2>
              <p class="small t2">Use a digital, o rosto ou o PIN deste aparelho.</p>
              <button
                type="button"
                class="btn btn-primary btn-block"
                data-passkey-login
                data-passkey-next={target}
              >
                <Icon name="shield" />
                Entrar com a digital ou o rosto
              </button>
              <p data-passkey-status role="status"></p>
              <PasskeyLoginHelp
                emailConfigured={mailer.isConfigured()}
                emailAnchor={EMAIL_SECTION_ID}
              />
              <noscript>
                Para entrar com a digital ou o rosto, ative o JavaScript ou use o link por e-mail.
              </noscript>
            </section>
            {providerEnabled ? (
              <>
                <p class="auth-sep">ou</p>
                <section class="stack" data-google-login>
                  <h2 safe>{`Entrar com ${providerName}`}</h2>
                  <p class="small t2" safe>
                    {`Se você já vinculou sua conta ${providerName} em Minha conta.`}
                  </p>
                  <form method="post" action={GOOGLE_LOGIN_PATH}>
                    <CsrfField token={csrf} />
                    <ReturnField target={target} />
                    <button type="submit" class="btn btn-secondary btn-block">
                      <Icon name="external" />
                      <span safe>{`Entrar com ${providerName}`}</span>
                    </button>
                  </form>
                </section>
              </>
            ) : (
              ""
            )}
            <p class="auth-sep">ou</p>
            <section class="stack" id={EMAIL_SECTION_ID}>
              <h2>Receber link por e-mail</h2>
              {mailer.isConfigured() ? (
                <p class="small t2">Para um aparelho novo ou se você perdeu o seu.</p>
              ) : (
                <p class="small t2" data-email-missing>
                  O e-mail de envio deste site não está configurado: o link não chega. Entre com a
                  digital ou o rosto.
                </p>
              )}
              <form method="post" action="/entrar/link" class="stack">
                <CsrfField token={csrf} />
                <ReturnField target={target} />
                <label>
                  E-mail <input name="email" type="email" required maxlength="255" />
                </label>
                <button type="submit" class="btn btn-secondary btn-block">
                  <Icon name="mail" />
                  Enviar link
                </button>
              </form>
              <p class="small">
                <a href={withReturn(CODE_PATH, target)}>Já recebi o e-mail: digitar o código</a>
              </p>
            </section>
            <LostPhoneLink />
          </div>
        </main>
      </Layout>
    );
  };

  /**
   * Tela do código (#233): o e-mail traz o link e um código. No iPhone, o painel
   * instalado não recebe a sessão aberta pelo link (ele abre no Safari), então a
   * pessoa digita o código aqui. `email` vem do pedido do link, já validado.
   */
  const codePage = async (
    csrf: string,
    target: string | undefined,
    { email, notice }: { email?: string | undefined; notice?: NoticeMessage | undefined } = {},
  ) => {
    const siteName = (await site.identity()).name;
    return (
      <Layout title={`Digitar o código · ${siteName}`} appName={siteName}>
        <main class="auth">
          <div class="box auth-card">
            <div class="stack auth-head">
              <p class="eyebrow">Painel</p>
              <h1 safe>{siteName}</h1>
            </div>
            <Notice notice={notice} />
            <section class="stack" data-access-code>
              <h2>Digitar o código</h2>
              <p class="small t2">
                O e-mail traz um link e um código de 8 números. No painel instalado no celular,
                digite o código aqui. No navegador, você também pode abrir o link.
              </p>
              <form method="post" action={CODE_PATH} class="stack">
                <CsrfField token={csrf} />
                <ReturnField target={target} />
                <label>
                  E-mail{" "}
                  <input
                    name="email"
                    type="email"
                    required
                    maxlength="255"
                    autocomplete="email"
                    value={email}
                  />
                </label>
                <label>
                  Código{" "}
                  <input
                    name="codigo"
                    type="text"
                    required
                    maxlength="20"
                    inputmode="numeric"
                    autocomplete="one-time-code"
                    autofocus={email ? true : undefined}
                  />
                </label>
                <button type="submit" class="btn btn-primary btn-block">
                  Entrar no painel
                </button>
              </form>
              <p class="small">
                <a href={loginUrl(target)}>Pedir outro e-mail ou usar a digital ou o rosto</a>
              </p>
            </section>
          </div>
        </main>
      </Layout>
    );
  };

  app.get("/entrar", { schema: { querystring: LoginQuery } }, async (request, reply) => {
    const target = safeReturnTo(request.query.voltar);
    if (await loadPanelContext(auth, request, reply))
      return reply.redirect(target ?? PANEL_PATH, 303);
    const message = request.query.saiu
      ? ok("Você saiu do painel.")
      : loginError(request.query.error, identityProvider);
    if (providerOnly) {
      const problem = await providerOnlyProblem();
      const html = await providerOnlyPage(
        reply.generateCsrf(),
        target,
        problem ?? message,
        !problem,
      );
      return reply
        .code(problem ? 503 : 200)
        .type("text/html; charset=utf-8")
        .send(html);
    }
    return reply
      .type("text/html; charset=utf-8")
      .send(await page(reply.generateCsrf(), target, message));
  });

  app.post(
    "/entrar/link",
    {
      schema: { body: LinkBody },
      attachValidation: true,
      preValidation: app.csrfProtection,
      config: { rateLimit: { max: 5, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      reply.type("text/html; charset=utf-8");
      const csrf = reply.generateCsrf();
      // Com o formulário recusado, o corpo não foi conferido: safeReturnTo aceita qualquer valor.
      const target = safeReturnTo((request.body as { voltar?: unknown } | null)?.voltar);
      if (request.validationError) {
        return reply.code(400).send(await page(csrf, target, err("Informe um e-mail válido.")));
      }
      await sendAccessLink(auth, request, request.body.email, target);
      // Mesma resposta exista ou não o e-mail: não revela quem tem acesso.
      if (!mailer.isConfigured()) {
        const message = err(
          "O e-mail de envio deste site não está configurado: nenhum link foi enviado. Entre com a digital ou o rosto.",
        );
        return reply.send(await page(csrf, target, message));
      }
      const message = ok(
        "Se este e-mail tiver acesso ao painel, enviamos um link e um código. Eles valem por 15 minutos.",
      );
      return reply.send(
        await codePage(csrf, target, {
          email: normalizeEmail(request.body.email),
          notice: message,
        }),
      );
    },
  );

  app.get(CODE_PATH, { schema: { querystring: CodeQuery } }, async (request, reply) => {
    const target = safeReturnTo(request.query.voltar);
    if (await loadPanelContext(auth, request, reply))
      return reply.redirect(target ?? PANEL_PATH, 303);
    return reply
      .type("text/html; charset=utf-8")
      .send(await codePage(reply.generateCsrf(), target));
  });

  app.post(
    CODE_PATH,
    {
      schema: { body: CodeBody },
      attachValidation: true,
      preValidation: app.csrfProtection,
      config: { rateLimit: { max: 10, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      reply.type("text/html; charset=utf-8");
      const csrf = reply.generateCsrf();
      const body = request.body as Partial<Record<"email" | "codigo" | "voltar", unknown>> | null;
      const target = safeReturnTo(body?.voltar);
      const code = request.validationError ? null : parseAccessCode(request.body.codigo);
      if (request.validationError || code === null) {
        // O e-mail só volta ao campo se for um e-mail válido.
        const email = request.validationError ? undefined : normalizeEmail(request.body.email);
        return reply.code(400).send(await codePage(csrf, target, { email, notice: CODE_REFUSED }));
      }
      const email = normalizeEmail(request.body.email);
      try {
        const result = await auth.api.signInEmailOTP({
          body: { email, otp: code },
          headers: authHeaders(request),
          returnHeaders: true,
        });
        forwardSetCookies(reply, result.headers);
      } catch (error) {
        if (!(error instanceof APIError)) throw error;
        // Sem o e-mail nem o código no log.
        request.log.info({ status: error.status }, "entrada pelo código recusada");
        return reply.code(400).send(await codePage(csrf, target, { email, notice: CODE_REFUSED }));
      }
      return reply.redirect(target ?? PANEL_PATH, 303);
    },
  );

  if (providerEnabled) {
    // Documento de metadados do cliente: a URL dele é o client_id no provedor de identidade.
    app.get(CLIENT_METADATA_PATH, async (_request, reply) => {
      const siteName = (await site.identity()).name;
      return reply
        .header("cache-control", "public, max-age=3600")
        .type("application/json; charset=utf-8")
        .send(
          clientMetadata({
            baseUrl,
            authBasePath: AUTH_BASE_PATH,
            siteName,
            identityProvider: providerEnabled,
          }),
        );
    });
  }

  if (providerEnabled) {
    // Começa a entrada com Google. O Better Auth gera state, PKCE e nonce e devolve
    // o endereço de autorização; o retorno vai para /api/auth/callback/marketplace.
    app.post(
      GOOGLE_LOGIN_PATH,
      {
        schema: { body: GoogleBody },
        preValidation: app.csrfProtection,
        // Como única entrada (#414), o mesmo limite da passkey: sem TRUST_PROXY, o IP é um só
        // para todos, e a equipe inteira dividiria as 10 tentativas.
        config: {
          rateLimit: providerOnly
            ? { max: 30, timeWindow: "1 minute" }
            : { max: 10, timeWindow: "15 minutes" },
        },
      },
      async (request, reply) => {
        const target = safeReturnTo(request.body.voltar);
        try {
          const result = await auth.api.signInSocial({
            headers: authHeaders(request),
            body: {
              provider: IDENTITY_PROVIDER_ID,
              callbackURL: target ?? PANEL_PATH,
              errorCallbackURL: loginUrl(target),
              disableRedirect: true,
            },
            returnHeaders: true,
          });
          forwardSetCookies(reply, result.headers);
          if (result.response.url) {
            return sendExternalRedirect(reply, result.response.url, redirectTexts);
          }
        } catch (error) {
          request.log.warn({ err: error }, "entrada pelo provedor de identidade indisponível");
        }
        return reply.redirect("/entrar?error=google_unavailable", 303);
      },
    );

    // Caminho antigo (#330): uma tela de entrada aberta antes da atualização. O 308
    // repete o POST, com o mesmo corpo e o CSRF, no caminho novo.
    app.post(LEGACY_GOOGLE_LOGIN_PATH, async (_request, reply) =>
      reply.redirect(GOOGLE_LOGIN_PATH, 308),
    );
  }

  if (providerOnly && providerEnabled) {
    app.get(INVITE_PATH, { schema: { querystring: InviteQuery } }, async (request, reply) => {
      reply
        .header("referrer-policy", "no-referrer")
        .header("cache-control", "no-store")
        .type("text/html; charset=utf-8");
      const { token } = request.query;
      const csrf = reply.generateCsrf();
      const invite = await findInvite(db, token);
      if (!invite) {
        return reply.code(400).send(await providerOnlyPage(csrf, undefined, INVITE_REFUSED, true));
      }
      return reply.send(await invitePage(csrf, token, invite));
    });

    app.post(
      INVITE_PATH,
      {
        schema: { body: InviteBody },
        preValidation: app.csrfProtection,
        config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
      },
      async (request, reply) => {
        const { token } = request.body;
        const invite = await findInvite(db, token);
        if (!invite) {
          return reply
            .code(400)
            .type("text/html; charset=utf-8")
            .send(await providerOnlyPage(reply.generateCsrf(), undefined, INVITE_REFUSED, true));
        }
        try {
          const result = await auth.api.startInvite({
            headers: authHeaders(request),
            body: {
              provider: IDENTITY_PROVIDER_ID,
              invite,
              callbackURL: PANEL_PATH,
              errorCallbackURL: LOGIN_PATH,
            },
            returnHeaders: true,
          });
          forwardSetCookies(reply, result.headers);
          return sendExternalRedirect(reply, result.response.url, redirectTexts);
        } catch (error) {
          request.log.warn({ err: error }, "convite: provedor de identidade indisponível");
        }
        return reply
          .code(503)
          .header("cache-control", "no-store")
          .type("text/html; charset=utf-8")
          .send(
            await invitePage(
              reply.generateCsrf(),
              token,
              invite,
              providerUnavailable(identityProvider),
            ),
          );
      },
    );
  } else if (!providerOnly) {
    // Convite de antes de a opção ser desligada: a pessoa entra pelo link por e-mail.
    app.get(INVITE_PATH, async (_request, reply) => reply.redirect(LOGIN_PATH, 303));
  }

  // Destino do link do e-mail. Só o botão consome o token, e leitores automáticos
  // de e-mail que abrem links não o gastam.
  app.get(
    "/entrar/confirmar",
    { schema: { querystring: ConfirmQuery } },
    async (request, reply) => {
      const siteName = (await site.identity()).name;
      const target = safeReturnTo(request.query.voltar);
      const html = (
        <Layout title={`Entrar · ${siteName}`} appName={siteName}>
          <main class="auth">
            <div class="box auth-card">
              <div class="stack auth-head">
                <p class="eyebrow">Painel</p>
                <h1 safe>{siteName}</h1>
              </div>
              <p class="t2">Confirme para entrar no painel com este link de acesso.</p>
              <form method="get" action={`${AUTH_BASE_PATH}/magic-link/verify`}>
                <input type="hidden" name="token" value={request.query.token} />
                <input type="hidden" name="callbackURL" value={target ?? PANEL_PATH} />
                <input type="hidden" name="errorCallbackURL" value={loginUrl(target)} />
                <button type="submit" class="btn btn-primary btn-block">
                  Entrar no painel
                </button>
              </form>
            </div>
          </main>
        </Layout>
      );
      return reply
        .header("referrer-policy", "no-referrer")
        .type("text/html; charset=utf-8")
        .send(await html);
    },
  );
};
