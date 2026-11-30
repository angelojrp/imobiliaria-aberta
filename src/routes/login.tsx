import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { AUTH_BASE_PATH, type Auth } from "../auth/auth.js";
import { loadPanelContext } from "../auth/fastify.js";
import { sendAccessLink } from "../auth/links.js";
import type { Mailer } from "../auth/mailer.js";
import type { SiteSettings } from "../site/settings.js";
import { CsrfField, Notice } from "../views/forms.js";
import { Icon } from "../views/icons.js";
import { Layout } from "../views/layout.js";
import { PASSKEY_SCRIPTS } from "./assets.js";

const LoginQuery = Type.Object(
  {
    error: Type.Optional(Type.String({ maxLength: 100 })),
    error_description: Type.Optional(Type.String({ maxLength: 500 })),
    saiu: Type.Optional(Type.String({ maxLength: 10 })),
  },
  { additionalProperties: false },
);

const LinkBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    email: Type.String({ format: "email", maxLength: 255 }),
  },
  { additionalProperties: false },
);

const ConfirmQuery = Type.Object(
  { token: Type.String({ pattern: "^[A-Za-z0-9_-]{16,128}$" }) },
  { additionalProperties: false },
);

export interface LoginOptions {
  auth: Auth;
  site: SiteSettings;
  /** Sem e-mail de envio, a tela avisa que o link não chega. */
  mailer: Mailer;
}

/** Mensagens fixas para os erros que o Better Auth devolve na URL. */
function loginError(code: string | undefined): string | undefined {
  if (!code) return undefined;
  if (code === "INVALID_TOKEN" || code === "EXPIRED_TOKEN") {
    return "Este link de acesso expirou ou já foi usado. Peça um novo.";
  }
  if (code === "new_user_signup_disabled") return "Este e-mail não tem acesso ao painel.";
  return "Não foi possível entrar. Tente de novo.";
}

/** Entrada no painel: passkey ou link de acesso por e-mail. */
export const loginRoutes: FastifyPluginAsyncTypebox<LoginOptions> = async (
  app,
  { auth, site, mailer },
) => {
  const page = async (csrf: string, message?: string) => {
    const siteName = (await site.identity()).name;
    return (
      <Layout title={`Entrar · ${siteName}`} scripts={PASSKEY_SCRIPTS}>
        <main class="auth">
          <div class="box auth-card">
            <div class="stack auth-head">
              <p class="eyebrow">Painel</p>
              <h1 safe>{siteName}</h1>
            </div>
            <Notice message={message} />
            <section class="stack">
              <h2>Entrar com passkey</h2>
              <p class="small t2">Use a digital, o rosto ou o PIN deste aparelho.</p>
              <button type="button" class="btn btn-primary btn-block" data-passkey-login>
                <Icon name="shield" />
                Entrar com passkey
              </button>
              <p data-passkey-status role="status"></p>
              <noscript>
                A passkey precisa de JavaScript. Ative-o ou use o link por e-mail.
              </noscript>
            </section>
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
    if (await loadPanelContext(auth, request, reply)) return reply.redirect("/painel", 303);
    const message = request.query.saiu ? "Você saiu do painel." : loginError(request.query.error);
    return reply.type("text/html; charset=utf-8").send(await page(reply.generateCsrf(), message));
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
      if (request.validationError) {
        return reply.code(400).send(await page(csrf, "Informe um e-mail válido."));
      }
      await sendAccessLink(auth, request, request.body.email);
      // Mesma resposta exista ou não o e-mail: não revela quem tem acesso.
      const message = mailer.isConfigured()
        ? "Se este e-mail tiver acesso ao painel, enviamos um link. Ele vale por 15 minutos."
        : "O e-mail de envio deste site não está configurado: nenhum link foi enviado. Entre com a passkey.";
      return reply.send(await page(csrf, message));
    },
  );

  // Destino do link do e-mail. Só o botão consome o token, e leitores automáticos
  // de e-mail que abrem links não o gastam.
  app.get(
    "/entrar/confirmar",
    { schema: { querystring: ConfirmQuery } },
    async (request, reply) => {
      const siteName = (await site.identity()).name;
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
                <input type="hidden" name="callbackURL" value="/painel" />
                <input type="hidden" name="errorCallbackURL" value="/entrar" />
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
