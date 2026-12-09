import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { AUTH_BASE_PATH, type Auth } from "../auth/auth.js";
import { authHeaders, forwardSetCookies, loadPanelContext } from "../auth/fastify.js";
import { sendAccessLink } from "../auth/links.js";
import type { Mailer } from "../auth/mailer.js";
import {
  CLIENT_METADATA_PATH,
  clientMetadata,
  MARKETPLACE_PROVIDER_ID,
} from "../auth/marketplace-login.js";
import {
  loginUrl,
  MAX_RETURN_LENGTH,
  PANEL_PATH,
  RETURN_PARAM,
  safeReturnTo,
} from "../auth/return-to.js";
import type { SiteSettings } from "../site/settings.js";
import { CsrfField, err, Notice, type NoticeMessage, ok } from "../views/forms.js";
import { Icon } from "../views/icons.js";
import { Layout } from "../views/layout.js";
import { sendMarketplaceRedirect } from "../views/marketplace-redirect.js";
import { PASSKEY_SCRIPTS } from "./assets.js";

/** Destino depois do login (#274): lido só por safeReturnTo. */
const ReturnTo = Type.Optional(Type.String({ maxLength: MAX_RETURN_LENGTH }));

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

const MarketplaceBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })), voltar: ReturnTo },
  { additionalProperties: false },
);

const ConfirmQuery = Type.Object(
  { token: Type.String({ pattern: "^[A-Za-z0-9_-]{16,128}$" }), voltar: ReturnTo },
  { additionalProperties: false },
);

export interface LoginOptions {
  auth: Auth;
  site: SiteSettings;
  /** Sem e-mail de envio, a tela avisa que o link não chega. */
  mailer: Mailer;
  /** Endereço público do site, para o documento de metadados do cliente OIDC. */
  baseUrl: string;
  /** "Entrar com Google" pela conta do marketplace (#37): ligado com MARKETPLACE_URL. */
  marketplace: boolean;
}

/** Mensagens fixas para os erros que o Better Auth devolve na URL. */
function loginError(code: string | undefined): NoticeMessage | undefined {
  if (!code) return undefined;
  if (code === "INVALID_TOKEN" || code === "EXPIRED_TOKEN") {
    return err("Este link de acesso expirou ou já foi usado. Peça um novo.");
  }
  if (code === "new_user_signup_disabled") return err("Este e-mail não tem acesso ao painel.");
  // Conta do marketplace sem vínculo com um acesso do painel (#37).
  if (code === "account_not_linked" || code === "signup_disabled") {
    return err(
      "Esta conta do Google não está vinculada a um acesso do painel. Entre com a passkey ou o link por e-mail e vincule a conta em Minha conta.",
    );
  }
  if (code === "marketplace_unavailable") {
    return err("O marketplace não respondeu. Entre com a passkey ou o link por e-mail.");
  }
  return err("Não foi possível entrar. Tente de novo.");
}

/** Leva o destino adiante nos formulários da entrada. */
function ReturnField({ target }: { target: string | undefined }): JSX.Element {
  return target ? <input type="hidden" name={RETURN_PARAM} value={target} /> : "";
}

/** Entrada no painel: passkey ou link de acesso por e-mail. */
export const loginRoutes: FastifyPluginAsyncTypebox<LoginOptions> = async (
  app,
  { auth, site, mailer, baseUrl, marketplace },
) => {
  const page = async (csrf: string, target: string | undefined, notice?: NoticeMessage) => {
    const siteName = (await site.identity()).name;
    return (
      <Layout title={`Entrar · ${siteName}`} scripts={PASSKEY_SCRIPTS}>
        <main class="auth">
          <div class="box auth-card">
            <div class="stack auth-head">
              <p class="eyebrow">Painel</p>
              <h1 safe>{siteName}</h1>
            </div>
            <Notice notice={notice} />
            <section class="stack">
              <h2>Entrar com passkey</h2>
              <p class="small t2">Use a digital, o rosto ou o PIN deste aparelho.</p>
              <button
                type="button"
                class="btn btn-primary btn-block"
                data-passkey-login
                data-passkey-next={target}
              >
                <Icon name="shield" />
                Entrar com passkey
              </button>
              <p data-passkey-status role="status"></p>
              <noscript>
                A passkey precisa de JavaScript. Ative-o ou use o link por e-mail.
              </noscript>
            </section>
            {marketplace ? (
              <>
                <p class="auth-sep">ou</p>
                <section class="stack" data-marketplace-login>
                  <h2>Entrar com Google</h2>
                  <p class="small t2">
                    Pela sua conta do marketplace, se você já a vinculou em Minha conta.
                  </p>
                  <form method="post" action="/entrar/marketplace">
                    <CsrfField token={csrf} />
                    <ReturnField target={target} />
                    <button type="submit" class="btn btn-secondary btn-block">
                      <Icon name="external" />
                      Entrar com Google
                    </button>
                  </form>
                </section>
              </>
            ) : (
              ""
            )}
            <p class="auth-sep">ou</p>
            <section class="stack">
              <h2>Receber link por e-mail</h2>
              {mailer.isConfigured() ? (
                <p class="small t2">Para um aparelho novo ou se você perdeu a passkey.</p>
              ) : (
                <p class="small t2" data-email-missing>
                  O e-mail de envio deste site não está configurado: o link não chega. Entre com a
                  passkey.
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
      : loginError(request.query.error);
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
      const message = mailer.isConfigured()
        ? ok("Se este e-mail tiver acesso ao painel, enviamos um link. Ele vale por 15 minutos.")
        : err(
            "O e-mail de envio deste site não está configurado: nenhum link foi enviado. Entre com a passkey.",
          );
      return reply.send(await page(csrf, target, message));
    },
  );

  if (marketplace) {
    // Documento de metadados do cliente: a URL dele é o client_id no marketplace.
    app.get(CLIENT_METADATA_PATH, async (_request, reply) => {
      const siteName = (await site.identity()).name;
      return reply
        .header("cache-control", "public, max-age=3600")
        .type("application/json; charset=utf-8")
        .send(clientMetadata(baseUrl, AUTH_BASE_PATH, siteName));
    });

    // Começa a entrada pelo marketplace. O Better Auth gera state, PKCE e nonce e
    // devolve o endereço de autorização; o retorno vai para /api/auth/callback/marketplace.
    app.post(
      "/entrar/marketplace",
      {
        schema: { body: MarketplaceBody },
        preValidation: app.csrfProtection,
        config: { rateLimit: { max: 10, timeWindow: "15 minutes" } },
      },
      async (request, reply) => {
        const target = safeReturnTo(request.body.voltar);
        try {
          const result = await auth.api.signInSocial({
            headers: authHeaders(request),
            body: {
              provider: MARKETPLACE_PROVIDER_ID,
              callbackURL: target ?? PANEL_PATH,
              errorCallbackURL: loginUrl(target),
              disableRedirect: true,
            },
            returnHeaders: true,
          });
          forwardSetCookies(reply, result.headers);
          if (result.response.url) return sendMarketplaceRedirect(reply, result.response.url);
        } catch (error) {
          request.log.warn({ err: error }, "entrada pelo marketplace indisponível");
        }
        return reply.redirect("/entrar?error=marketplace_unavailable", 303);
      },
    );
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
        <Layout title={`Entrar · ${siteName}`}>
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
