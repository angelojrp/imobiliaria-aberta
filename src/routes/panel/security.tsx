import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import type { Auth } from "../../auth/auth.js";
import { authHeaders, forwardSetCookies } from "../../auth/fastify.js";
import {
  findGoogleAccount,
  IDENTITY_PROVIDER_ID,
  type IdentityProviderSetting,
  unlinkGoogleAccount,
} from "../../auth/identity-provider.js";
import { describeUserAgent } from "../../auth/user-agent.js";
import {
  deletePasskey,
  listPasskeys,
  listSessions,
  revokeSession,
  revokeSessions,
} from "../../auth/users.js";
import { readContactAlertPreference } from "../../contacts/new-contact-alert.js";
import type { Database } from "../../db/client.js";
import { readDigestPreference } from "../../pending/digest.js";
import { countDevices } from "../../push/devices.js";
import { readTaskReminderPreference } from "../../service-tasks/reminders.js";
import type { SiteSettings } from "../../site/settings.js";
import { identityProviderRedirect, sendExternalRedirect } from "../../views/external-redirect.js";
import {
  ActionButton,
  CsrfField,
  err,
  formatDate,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  okKeep,
  Section,
} from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import {
  type Confirmation,
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
} from "../../views/panel.js";
import { PasskeyRegisterHelp } from "../../views/passkey-help.js";
import { ContactAlertSection, DigestSection, TaskReminderSection } from "../../views/pending.js";
import { PASSKEY_SCRIPTS } from "../assets.js";
import { APP_INSTALL_PATH } from "./app-install.js";
import { panelOf, ROLE_LABELS } from "./context.js";

const removePasskey = (name: string | null): Confirmation => ({
  title: `Remover o aparelho ${name ?? "sem nome"}?`,
  text: "Ele não vai mais entrar com a digital ou o rosto. Você pode cadastrar de novo depois.",
  confirmLabel: "Remover",
});
const unlinkAccount = (provider: string): Confirmation => ({
  title: `Desvincular a conta ${provider}?`,
  text: `Você deixa de entrar com ${provider} na hora. As sessões já abertas continuam até você encerrá-las. Dá para vincular de novo depois.`,
  confirmLabel: "Desvincular",
  icon: "x-circle",
});

/** Avisos depois de cada ação; a URL só carrega o código, nunca o texto. */
const noticesFor = ({
  name: provider,
  only,
}: IdentityProviderSetting): Record<string, NoticeMessage> => ({
  "resumo-ligado": ok("Você vai receber o resumo semanal toda segunda-feira."),
  "resumo-desligado": ok("Resumo semanal desligado."),
  "avisos-ligados": ok("Você vai receber por e-mail o aviso de cada contato novo."),
  "avisos-desligados": ok("Aviso de contato novo por e-mail desligado."),
  "lembretes-ligados": ok("Você vai receber por e-mail o lembrete das suas tarefas."),
  "lembretes-desligados": ok("Lembrete de tarefas por e-mail desligado."),
  "sessao-encerrada": ok("Sessão encerrada."),
  "passkey-cadastrada": ok("Pronto: este aparelho já entra com a digital ou o rosto."),
  "passkey-removida": ok("Aparelho removido da entrada com a digital ou o rosto."),
  "nao-encontrado": err("Item não encontrado."),
  "google-vinculado": ok(
    `Conta vinculada. Você já pode entrar com ${provider} pela tela de entrada.`,
  ),
  "google-desvinculado": okKeep(
    "Conta desvinculada: ela não entra mais no painel. Se suspeitar de acesso indevido, saia de todas as sessões.",
  ),
  "google-sessao-antiga": err(
    // Na entrada só pelo provedor, sair sem o vínculo deixaria a pessoa de fora (#414).
    only
      ? "O vínculo exige uma entrada de menos de 1 dia. Não saia do painel: peça ao dono do site um convite para vincular a conta."
      : "Para vincular a conta, saia e entre de novo no painel: o vínculo exige uma entrada de menos de 1 dia.",
  ),
  "google-ja-vinculado": err(`Esta conta ${provider} já está vinculada a outro acesso do painel.`),
  "google-erro": err("Não foi possível vincular a conta. Tente de novo."),
  "google-indisponivel": err(`A entrada com ${provider} não respondeu. Tente de novo mais tarde.`),
  "google-obrigatorio": err(
    `Este painel só abre com a conta ${provider}: sem o vínculo, você ficaria de fora.`,
  ),
});

/** Vincular uma forma de entrar exige sessão recente, como cadastrar passkey (ADR-003 §5). */
const FRESH_SESSION_MS = 24 * 60 * 60 * 1000;

const SecurityQuery = Type.Object(
  {
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    // Erro do retorno do provedor de identidade, acrescentado pelo Better Auth ao vincular (#37).
    error: Type.Optional(Type.String({ maxLength: 100 })),
    error_description: Type.Optional(Type.String({ maxLength: 500 })),
  },
  { additionalProperties: false },
);

const IdParams = Type.Object(
  { id: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);

const GOOGLE_LINK_PATH = "/painel/seguranca/google/vincular";
/** POST desvincula; o GET do mesmo caminho é a confirmação para quem navega sem JavaScript. */
const GOOGLE_UNLINK_PATH = "/painel/seguranca/google/desvincular";

const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

export interface SecurityOptions {
  db: Database;
  auth: Auth;
  site: SiteSettings;
  /** "Entrar com Google" pelo provedor de identidade (#37, #330), ou só por ele (#414). */
  identityProvider: IdentityProviderSetting;
}

/**
 * Minha conta (/painel/seguranca, ADR-003 §3), de todos os papéis: perfil do
 * corretor, passkeys, sessões, conta Google, resumo semanal e Sair. Os usuários do
 * painel ficam em users.tsx, só para o dono (#249).
 */
export const securityRoutes: FastifyPluginAsyncTypebox<SecurityOptions> = async (
  app,
  { db, auth, site, identityProvider },
) => {
  const { name: providerName, only: providerOnly } = identityProvider;
  const providerEnabled = identityProvider.issuer !== null;
  const notices = noticesFor(identityProvider);
  const unlinkConfirmation = unlinkAccount(providerName);
  const redirectTexts = identityProviderRedirect(providerName);
  const back = (aviso: string) => `/painel/seguranca?aviso=${aviso}`;

  app.get("/", { schema: { querystring: SecurityQuery } }, async (request, reply) => {
    const { user, session } = panelOf(request);
    const [
      myPasskeys,
      mySessions,
      identity,
      google,
      digestOn,
      contactAlertOn,
      reminderOn,
      pushDevices,
    ] = await Promise.all([
      listPasskeys(db, user.id),
      listSessions(db, user.id),
      site.identity(),
      findGoogleAccount(db, user.id),
      readDigestPreference(db, user),
      readContactAlertPreference(db, user.id),
      readTaskReminderPreference(db, user.id),
      countDevices(db, user.id),
    ]);
    const code = request.query.error
      ? request.query.error === "account_already_linked_to_different_user"
        ? "google-ja-vinculado"
        : "google-erro"
      : request.query.aviso;
    const notice = noticeFor(notices, code);

    const shell = panelShell(request, reply, identity.name);
    const csrf = shell.csrf;
    const html = (
      <PanelPage shell={shell} title="Minha conta" current="conta" scripts={PASSKEY_SCRIPTS}>
        <PanelHead title="Minha conta">
          <form method="post" action="/painel/sair">
            <CsrfField token={csrf} />
            <button type="submit" class="btn btn-secondary">
              <Icon name="logout" />
              Sair
            </button>
          </form>
        </PanelHead>
        <p class="t2">
          <b safe>{user.name}</b>
          {" · "}
          <span safe>{user.email}</span>
          {" · "}
          <span data-role>{ROLE_LABELS[user.role]}</span>
        </p>
        <Notice notice={notice} />

        {user.role === "broker" ? (
          <a class="box shortcut" href="/painel/perfil">
            <Icon name="user" size={24} />
            <span>
              <b>Meu perfil</b>
              <span class="small t2">Foto, WhatsApp, Instagram e CRECI na Equipe</span>
            </span>
          </a>
        ) : (
          ""
        )}

        <a class="box shortcut" href={APP_INSTALL_PATH}>
          <Icon name="phone" size={24} />
          <span>
            <b>Instalar no celular</b>
            <span class="small t2">
              O painel com ícone na tela de início, sem loja de aplicativos
            </span>
          </span>
        </a>

        {providerOnly ? (
          ""
        ) : (
          <Section title="Entrar com a digital ou o rosto (passkey)">
            <p class="small t2">
              Cada aparelho cadastrado abre o painel com a digital, o rosto ou o PIN dele, sem
              senha. É o jeito mais seguro de entrar, e a digital e o rosto não saem do aparelho.
            </p>
            {myPasskeys.length === 0 ? (
              <div class="alert alert-warn" role="status">
                <Icon name="alert" />
                <span>
                  <b>Atenção.</b> Nenhum aparelho cadastrado: você só entra pelo link por e-mail ou
                  enquanto esta sessão durar.
                </span>
              </div>
            ) : (
              <ul class="list">
                {myPasskeys.map((item) => (
                  <li>
                    <Icon name="shield" />
                    <span class="grow">
                      <b safe>{item.name ?? "Aparelho sem nome"}</b>
                      <span class="small t2" safe>
                        {` · cadastrado em ${formatDate(item.createdAt)}${item.backedUp ? " · sincronizado" : ""}`}
                      </span>
                    </span>
                    <ConfirmLink
                      {...removePasskey(item.name)}
                      href={`/painel/seguranca/passkeys/${item.id}/excluir`}
                      action={`/painel/seguranca/passkeys/${item.id}/remover`}
                      csrf={csrf}
                      label="Remover"
                    />
                  </li>
                ))}
              </ul>
            )}
            <form data-passkey-register class="row passkey-form">
              <label class="field grow">
                <span class="label">Nome do aparelho</span>
                <input class="input" name="name" maxlength="60" placeholder="Celular" />
              </label>
              <button type="submit" class="btn btn-primary">
                Cadastrar este aparelho
              </button>
              <p data-passkey-status role="status"></p>
            </form>
            <PasskeyRegisterHelp emailConfigured={request.server.mailer.isConfigured()} />
          </Section>
        )}

        <Section title="Suas sessões">
          <ul class="list">
            {mySessions.map((item) => (
              <li>
                <Icon name={item.id === session.id ? "check-circle" : "clock"} />
                <span class="grow">
                  <b safe>{describeUserAgent(item.userAgent)}</b>
                  {item.id === session.id ? (
                    <span class="chip chip-ok session-current">Este aparelho</span>
                  ) : (
                    ""
                  )}
                  <span class="small t2 session-meta" safe>
                    {`IP ${item.ipAddress ?? "—"} · desde ${formatDate(item.createdAt)} · vence em ${formatDate(item.expiresAt)}`}
                  </span>
                </span>
                {item.id === session.id ? (
                  ""
                ) : (
                  <ActionButton
                    action={`/painel/seguranca/sessoes/${item.id}/encerrar`}
                    csrf={csrf}
                    label="Encerrar"
                  />
                )}
              </li>
            ))}
          </ul>
          <ActionButton
            action="/painel/seguranca/sessoes/encerrar-todas"
            csrf={csrf}
            label="Sair de todas as sessões"
          />
        </Section>

        {providerEnabled || google ? (
          <Section title={`Entrar com ${providerName}`} id="google">
            {google ? (
              <>
                <p class="small t2" data-google-linked safe>
                  {providerOnly
                    ? `Sua conta ${providerName} está vinculada desde ${formatDate(google.createdAt)}: é com ela que você entra neste painel.`
                    : `Sua conta ${providerName} está vinculada desde ${formatDate(google.createdAt)}: você entra com ${providerName} pela tela de entrada. A digital ou o rosto e o link por e-mail continuam valendo.`}
                </p>
                {providerOnly ? (
                  ""
                ) : (
                  <div class="row">
                    <ConfirmLink
                      {...unlinkConfirmation}
                      href={GOOGLE_UNLINK_PATH}
                      action={GOOGLE_UNLINK_PATH}
                      csrf={csrf}
                      label="Desvincular"
                    />
                  </div>
                )}
              </>
            ) : (
              <>
                <p class="small t2" safe>
                  {providerOnly
                    ? `Vincule sua conta ${providerName} agora: este painel só abre com ela, e sem o vínculo você não entra de novo quando esta sessão terminar.`
                    : `Vincule sua conta ${providerName} para entrar com ela pela tela de entrada. A digital ou o rosto e o link por e-mail continuam valendo.`}
                </p>
                <form method="post" action={GOOGLE_LINK_PATH} class="inline">
                  <CsrfField token={csrf} />
                  <button type="submit" class="btn btn-secondary btn-sm" safe>
                    {`Vincular conta ${providerName}`}
                  </button>
                </form>
              </>
            )}
          </Section>
        ) : (
          ""
        )}

        {/* O assistente não recebe o aviso de contato novo (#232). */}
        {user.role === "assistant" ? (
          ""
        ) : (
          <ContactAlertSection
            enabled={contactAlertOn}
            emailConfigured={request.server.mailer.isConfigured()}
            isOwner={user.role === "owner"}
            pushDevices={pushDevices}
            csrf={csrf}
          />
        )}

        <TaskReminderSection
          enabled={reminderOn}
          emailConfigured={request.server.mailer.isConfigured()}
          isOwner={user.role === "owner"}
          pushDevices={pushDevices}
          csrf={csrf}
        />

        <DigestSection
          enabled={digestOn}
          emailConfigured={request.server.mailer.isConfigured()}
          isOwner={user.role === "owner"}
          csrf={csrf}
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(await html);
  });

  // ── Ações da própria pessoa ────────────────────────────────────────────────

  // Confirmações antes de remover, para quem navega sem JavaScript (com ele, um <dialog>).
  app.get("/passkeys/:id/excluir", { schema: { params: IdParams } }, async (request, reply) => {
    const { user } = panelOf(request);
    const passkey = (await listPasskeys(db, user.id)).find((item) => item.id === request.params.id);
    if (!passkey) return reply.redirect(back("nao-encontrado"), 303);
    const shell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title="Remover aparelho" current="conta">
        <ConfirmContent
          {...removePasskey(passkey.name)}
          action={`/painel/seguranca/passkeys/${passkey.id}/remover`}
          csrf={shell.csrf}
          cancelHref="/painel/seguranca"
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.post(
    "/passkeys/:id/remover",
    { schema: { params: IdParams, body: CsrfBody } },
    async (request, reply) => {
      const removed = await deletePasskey(db, panelOf(request).user.id, request.params.id);
      return reply.redirect(back(removed ? "passkey-removida" : "nao-encontrado"), 303);
    },
  );

  app.post(
    "/sessoes/:id/encerrar",
    { schema: { params: IdParams, body: CsrfBody } },
    async (request, reply) => {
      const removed = await revokeSession(db, panelOf(request).user.id, request.params.id);
      return reply.redirect(back(removed ? "sessao-encerrada" : "nao-encontrado"), 303);
    },
  );

  app.post("/sessoes/encerrar-todas", { schema: { body: CsrfBody } }, async (request, reply) => {
    // Encerra a sessão atual pelo Better Auth (apaga o cookie) e depois as demais.
    const result = await auth.api.signOut({ headers: authHeaders(request), returnHeaders: true });
    forwardSetCookies(reply, result.headers);
    await revokeSessions(db, panelOf(request).user.id);
    return reply.redirect("/entrar?saiu=1", 303);
  });

  // ── Entrar com Google pelo provedor de identidade (#37, #330) ───────────────
  // Os caminhos antigos, /painel/seguranca/marketplace/*, redirecionam para os novos:
  // 308 no POST, que o navegador repete com o mesmo corpo e o CSRF; 301 no GET.

  if (providerEnabled) {
    // Vincular: o Better Auth guarda a sessão no state e, no retorno, liga a conta
    // Google a esta pessoa. Exige sessão recente, como a passkey.
    app.post("/google/vincular", { schema: { body: CsrfBody } }, async (request, reply) => {
      const { session } = panelOf(request);
      if (Date.now() - session.createdAt.getTime() > FRESH_SESSION_MS) {
        return reply.redirect(back("google-sessao-antiga"), 303);
      }
      try {
        const result = await auth.api.linkSocialAccount({
          headers: authHeaders(request),
          body: {
            provider: IDENTITY_PROVIDER_ID,
            callbackURL: `${back("google-vinculado")}#google`,
            errorCallbackURL: "/painel/seguranca",
            disableRedirect: true,
          },
          returnHeaders: true,
        });
        forwardSetCookies(reply, result.headers);
        if (result.response.url) {
          return sendExternalRedirect(reply, result.response.url, redirectTexts);
        }
      } catch (error) {
        request.log.warn({ err: error }, "vínculo com o provedor de identidade indisponível");
      }
      return reply.redirect(back("google-indisponivel"), 303);
    });
    app.post("/marketplace/vincular", async (_request, reply) =>
      reply.redirect(GOOGLE_LINK_PATH, 308),
    );
  }

  // Desvincular vale mesmo com a entrada com Google desligada, para limpar um vínculo antigo.
  // Na entrada só pelo provedor (#414), não: a pessoa ficaria sem como entrar.
  app.get("/google/desvincular", async (request, reply) => {
    if (providerOnly) return reply.redirect(back("google-obrigatorio"), 303);
    if (!(await findGoogleAccount(db, panelOf(request).user.id))) {
      return reply.redirect(back("nao-encontrado"), 303);
    }
    const shell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title="Desvincular conta" current="conta">
        <ConfirmContent
          {...unlinkConfirmation}
          action={GOOGLE_UNLINK_PATH}
          csrf={shell.csrf}
          cancelHref="/painel/seguranca"
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.post("/google/desvincular", { schema: { body: CsrfBody } }, async (request, reply) => {
    if (providerOnly) return reply.redirect(back("google-obrigatorio"), 303);
    const removed = await unlinkGoogleAccount(db, panelOf(request).user.id);
    if (removed) request.log.info("painel: conta do provedor desvinculada");
    return reply.redirect(back(removed ? "google-desvinculado" : "nao-encontrado"), 303);
  });
  app.get("/marketplace/desvincular", async (_request, reply) =>
    reply.redirect(GOOGLE_UNLINK_PATH, 301),
  );
  app.post("/marketplace/desvincular", async (_request, reply) =>
    reply.redirect(GOOGLE_UNLINK_PATH, 308),
  );
};
