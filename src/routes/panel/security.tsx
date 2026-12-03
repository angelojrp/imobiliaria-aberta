import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import type { Auth } from "../../auth/auth.js";
import { authHeaders, forwardSetCookies } from "../../auth/fastify.js";
import { sendAccessLink } from "../../auth/links.js";
import {
  findMarketplaceAccount,
  MARKETPLACE_PROVIDER_ID,
  unlinkMarketplaceAccount,
} from "../../auth/marketplace-login.js";
import { describeUserAgent } from "../../auth/user-agent.js";
import {
  type BrokerMember,
  createUser,
  deletePasskey,
  EmailTakenError,
  findUser,
  inviteBroker,
  listPasskeys,
  listSessions,
  listUsers,
  MemberUnavailableError,
  removeUser,
  revokeSession,
  revokeSessions,
  TeamFullError,
} from "../../auth/users.js";
import type { Database } from "../../db/client.js";
import { activeConnection } from "../../marketplace/credentials.js";
import { normalizeWhatsapp, type SiteSettings } from "../../site/settings.js";
import { listUnlinkedMembers, MAX_TEAM_MEMBERS } from "../../site/team.js";
import { ActionButton, CsrfField, formatDate, Notice, Section } from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { sendMarketplaceRedirect } from "../../views/marketplace-redirect.js";
import {
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
} from "../../views/panel.js";
import { PASSKEY_SCRIPTS } from "../assets.js";
import { panelOf, ROLE_LABELS, requireOwner } from "./context.js";
import {
  ConnectionStatus,
  MARKETPLACE_DISCONNECT_PATH,
  MARKETPLACE_PANEL_PATH,
} from "./marketplace.js";

/** Avisos depois de cada ação; a URL só carrega o código, nunca o texto. */
const NOTICES: Record<string, string> = {
  "convite-enviado": "Acesso criado. Enviamos um link para o e-mail da pessoa.",
  "convite-sem-email":
    "Acesso criado, mas o e-mail de envio não está configurado: a pessoa não recebeu o link de acesso.",
  "email-em-uso": "Este e-mail já tem acesso ao painel.",
  "dados-invalidos": "Confira o nome, o e-mail e o papel informados.",
  "whatsapp-invalido":
    "Para criar a pessoa do corretor na Equipe, informe o WhatsApp com DDD, por exemplo (DD) 99999-0000.",
  "pessoa-indisponivel":
    "Essa pessoa da Equipe não existe mais ou já tem acesso ao painel. Escolha outra ou crie uma nova.",
  "equipe-cheia": `A Equipe já tem ${MAX_TEAM_MEMBERS} pessoas, o máximo. Escolha uma pessoa que já existe.`,
  "usuario-removido": "Acesso removido. As sessões e passkeys da pessoa foram apagadas.",
  "proprio-usuario": "Você não pode remover o próprio acesso.",
  "sessoes-encerradas": "Sessões encerradas.",
  "sessao-encerrada": "Sessão encerrada.",
  "passkey-cadastrada": "Passkey cadastrada neste aparelho.",
  "passkey-removida": "Passkey removida.",
  "nao-encontrado": "Item não encontrado.",
  "google-vinculado": "Conta vinculada. Você já pode entrar com Google pela tela de entrada.",
  "google-desvinculado":
    "Conta desvinculada: ela não entra mais no painel. Se suspeitar de acesso indevido, saia de todas as sessões.",
  "google-sessao-antiga":
    "Para vincular a conta, saia e entre de novo no painel: o vínculo exige uma entrada de menos de 1 dia.",
  "google-ja-vinculado": "Esta conta do Google já está vinculada a outro acesso do painel.",
  "google-erro": "Não foi possível vincular a conta. Tente de novo.",
  "google-indisponivel": "O marketplace não respondeu. Tente de novo mais tarde.",
};

/** Vincular uma forma de entrar exige sessão recente, como cadastrar passkey (ADR-003 §5). */
const FRESH_SESSION_MS = 24 * 60 * 60 * 1000;

const SecurityQuery = Type.Object(
  {
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    // Erro do retorno do marketplace, acrescentado pelo Better Auth ao vincular (#37).
    error: Type.Optional(Type.String({ maxLength: 100 })),
    error_description: Type.Optional(Type.String({ maxLength: 500 })),
  },
  { additionalProperties: false },
);

const IdParams = Type.Object(
  { id: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);

const InviteBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    name: Type.String({ minLength: 1, maxLength: 120 }),
    email: Type.String({ format: "email", maxLength: 255 }),
    role: Type.Union([Type.Literal("owner"), Type.Literal("assistant"), Type.Literal("broker")]),
    /** Corretor (#139): pessoa da Equipe que já existe; vazio cria uma nova com o nome do convite. */
    memberId: Type.Optional(Type.Union([Type.Literal(""), Type.String({ format: "uuid" })])),
    /** Corretor com pessoa nova: o WhatsApp dela, obrigatório. */
    whatsapp: Type.Optional(Type.String({ maxLength: 100 })),
  },
  { additionalProperties: false },
);

const GOOGLE_LINK_PATH = "/painel/seguranca/marketplace/vincular";
/** POST desvincula; o GET do mesmo caminho é a confirmação para quem navega sem JavaScript. */
const GOOGLE_UNLINK_PATH = "/painel/seguranca/marketplace/desvincular";

const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

export interface SecurityOptions {
  db: Database;
  auth: Auth;
  site: SiteSettings;
  /** "Entrar com Google" pela conta do marketplace (#37): ligado com MARKETPLACE_URL. */
  marketplaceLogin: boolean;
}

/** Tela de Segurança (ADR-003 §3): usuários e papéis, passkeys e sessões. */
export const securityRoutes: FastifyPluginAsyncTypebox<SecurityOptions> = async (
  app,
  { db, auth, site, marketplaceLogin },
) => {
  const back = (aviso: keyof typeof NOTICES) => `/painel/seguranca?aviso=${aviso}`;

  app.get("/", { schema: { querystring: SecurityQuery } }, async (request, reply) => {
    const { user, session } = panelOf(request);
    const csrf = reply.generateCsrf();
    const isOwner = user.role === "owner";
    const [myPasskeys, mySessions, allUsers, unlinked, identity, marketplace, google] =
      await Promise.all([
        listPasskeys(db, user.id),
        listSessions(db, user.id),
        isOwner ? listUsers(db) : Promise.resolve([]),
        isOwner ? listUnlinkedMembers(db) : Promise.resolve([]),
        site.identity(),
        isOwner ? activeConnection(db) : Promise.resolve(null),
        findMarketplaceAccount(db, user.id),
      ]);
    const code = request.query.error
      ? request.query.error === "account_already_linked_to_different_user"
        ? "google-ja-vinculado"
        : "google-erro"
      : request.query.aviso;
    const notice = code && Object.hasOwn(NOTICES, code) ? NOTICES[code] : undefined;

    const shell = panelShell(request, reply, identity.name);
    const html = (
      <PanelPage shell={shell} title="Segurança" current="seguranca" scripts={PASSKEY_SCRIPTS}>
        <PanelHead title="Segurança" />
        <Notice message={notice} />

        <Section title="Suas passkeys">
          <p class="small t2">
            A passkey usa a digital, o rosto ou o PIN do aparelho. É o jeito mais seguro de entrar.
          </p>
          {myPasskeys.length === 0 ? (
            <div class="alert alert-warn" role="status">
              <Icon name="alert" />
              <span>
                <b>Atenção.</b> Nenhuma passkey cadastrada: você só entra pelo link por e-mail ou
                enquanto esta sessão durar.
              </span>
            </div>
          ) : (
            <ul class="list">
              {myPasskeys.map((item) => (
                <li>
                  <Icon name="shield" />
                  <span class="grow">
                    <b safe>{item.name ?? "Passkey"}</b>
                    <span class="small t2" safe>
                      {` · cadastrada em ${formatDate(item.createdAt)}${item.backedUp ? " · sincronizada" : ""}`}
                    </span>
                  </span>
                  <ConfirmLink
                    href={`/painel/seguranca/passkeys/${item.id}/excluir`}
                    action={`/painel/seguranca/passkeys/${item.id}/remover`}
                    csrf={csrf}
                    message={`Remover a passkey ${item.name ?? "Passkey"}?`}
                    label="Remover"
                    confirmLabel="Remover"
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
              Cadastrar passkey neste aparelho
            </button>
            <p data-passkey-status role="status"></p>
          </form>
        </Section>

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

        {marketplaceLogin || google ? (
          <Section title="Entrar com Google" id="google">
            {google ? (
              <>
                <p class="small t2" data-google-linked safe>
                  {`Sua conta do marketplace está vinculada desde ${formatDate(google.createdAt)}: você entra com Google pela tela de entrada. A passkey e o link por e-mail continuam valendo.`}
                </p>
                <div class="row">
                  <ConfirmLink
                    href={GOOGLE_UNLINK_PATH}
                    action={GOOGLE_UNLINK_PATH}
                    csrf={csrf}
                    message="Desvincular a conta? Ela deixa de entrar no painel na hora."
                    label="Desvincular"
                    confirmLabel="Desvincular"
                  />
                </div>
              </>
            ) : (
              <>
                <p class="small t2">
                  Vincule sua conta do marketplace para entrar com Google. O marketplace faz a ponte
                  com o Google; a passkey e o link por e-mail continuam valendo.
                </p>
                <form method="post" action={GOOGLE_LINK_PATH} class="inline">
                  <CsrfField token={csrf} />
                  <button type="submit" class="btn btn-secondary btn-sm">
                    Vincular conta do marketplace
                  </button>
                </form>
              </>
            )}
          </Section>
        ) : (
          ""
        )}

        {isOwner ? (
          <Section title="Usuários">
            <ul class="list">
              {allUsers.map((item) => (
                <li>
                  <Icon name="users" />
                  <span class="grow">
                    <b safe>{item.name}</b>
                    <span class="small t2" safe>
                      {` · ${item.email} · ${ROLE_LABELS[item.role]}${item.memberName ? ` (${item.memberName} na Equipe)` : ""} · ${item.passkeys} ${item.passkeys === 1 ? "passkey" : "passkeys"} · ${item.sessions} ${item.sessions === 1 ? "sessão" : "sessões"}`}
                    </span>
                  </span>
                  {item.id === user.id ? (
                    <span class="chip">você</span>
                  ) : (
                    <span class="row">
                      <ActionButton
                        action={`/painel/seguranca/usuarios/${item.id}/encerrar-sessoes`}
                        csrf={csrf}
                        label="Encerrar sessões"
                      />
                      <ConfirmLink
                        href={`/painel/seguranca/usuarios/${item.id}/excluir`}
                        action={`/painel/seguranca/usuarios/${item.id}/remover`}
                        csrf={csrf}
                        message={`Remover o acesso de ${item.name}?`}
                        label="Remover acesso"
                        confirmLabel="Remover acesso"
                      />
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <h3>Dar acesso a uma pessoa</h3>
            <form method="post" action="/painel/seguranca/usuarios" class="pn-form form-grid two">
              <CsrfField token={csrf} />
              <label class="field">
                <span class="label">Nome</span>
                <input class="input" name="name" required maxlength="120" />
              </label>
              <label class="field">
                <span class="label">E-mail</span>
                <input class="input" name="email" type="email" required maxlength="255" />
              </label>
              <label class="field">
                <span class="label">Papel</span>
                <select class="select" name="role">
                  <option value="assistant">Assistente (todos os imóveis e fotos)</option>
                  <option value="broker">Corretor (só os próprios imóveis)</option>
                  <option value="owner">Dono (tudo, inclusive segurança)</option>
                </select>
              </label>
              <label class="field">
                <span class="label">Pessoa da Equipe (só para corretor)</span>
                <select class="select" name="memberId">
                  <option value="">Criar a pessoa na Equipe com o nome acima</option>
                  {unlinked.map((member) => (
                    <option value={member.id} safe>
                      {member.isPublic ? member.name : `${member.name} (oculta no site)`}
                    </option>
                  ))}
                </select>
              </label>
              <label class="field">
                <span class="label">WhatsApp da pessoa nova (só para corretor)</span>
                <input
                  class="input"
                  name="whatsapp"
                  type="tel"
                  maxlength="25"
                  placeholder="(DD) 99999-0000"
                />
              </label>
              <p class="hint">
                O corretor mantém só os imóveis que cadastrar e aqueles dos quais a pessoa dele na
                Equipe for a responsável. A pessoa nova aparece no site; oculte em Equipe se
                preferir.
              </p>
              <div class="field form-submit">
                <button type="submit" class="btn btn-primary">
                  Enviar convite
                </button>
              </div>
            </form>
          </Section>
        ) : (
          ""
        )}

        {isOwner ? (
          <Section title="Marketplace" id="marketplace">
            <ConnectionStatus connection={marketplace} />
            <div class="row">
              <a class="btn btn-secondary btn-sm" href={MARKETPLACE_PANEL_PATH}>
                {marketplace ? "Ofertas divulgadas" : "Conectar ao marketplace"}
              </a>
              {marketplace ? (
                <ConfirmLink
                  href={MARKETPLACE_DISCONNECT_PATH}
                  action={MARKETPLACE_DISCONNECT_PATH}
                  csrf={csrf}
                  message="Desligar a conexão com o marketplace? A chave deixa de valer na hora."
                  label="Revogar acesso"
                  confirmLabel="Revogar"
                />
              ) : (
                ""
              )}
            </div>
          </Section>
        ) : (
          ""
        )}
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
      <PanelPage shell={shell} title="Remover passkey" current="seguranca">
        <ConfirmContent
          title={`Remover a passkey ${passkey.name ?? "Passkey"}?`}
          text="Este aparelho não vai mais entrar com a passkey. Você pode cadastrar de novo depois."
          action={`/painel/seguranca/passkeys/${passkey.id}/remover`}
          csrf={shell.csrf}
          cancelHref="/painel/seguranca"
          confirmLabel="Remover"
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.get(
    "/usuarios/:id/excluir",
    { schema: { params: IdParams }, onRequest: requireOwner },
    async (request, reply) => {
      const target = (await listUsers(db)).find((item) => item.id === request.params.id);
      if (!target) return reply.redirect(back("nao-encontrado"), 303);
      const shell = panelShell(request, reply, (await site.identity()).name);
      const html = await (
        <PanelPage shell={shell} title="Remover acesso" current="seguranca">
          <ConfirmContent
            title={`Remover o acesso de ${target.name}?`}
            text="A pessoa sai do painel na hora: as sessões e as passkeys dela são apagadas. Os imóveis não mudam."
            action={`/painel/seguranca/usuarios/${target.id}/remover`}
            csrf={shell.csrf}
            cancelHref="/painel/seguranca"
            confirmLabel="Remover acesso"
          />
        </PanelPage>
      );
      return reply.type("text/html; charset=utf-8").send(html);
    },
  );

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

  // ── Entrar com Google pela conta do marketplace (#37) ──────────────────────

  if (marketplaceLogin) {
    // Vincular: o Better Auth guarda a sessão no state e, no retorno, liga a conta
    // do marketplace a esta pessoa. Exige sessão recente, como a passkey.
    app.post("/marketplace/vincular", { schema: { body: CsrfBody } }, async (request, reply) => {
      const { session } = panelOf(request);
      if (Date.now() - session.createdAt.getTime() > FRESH_SESSION_MS) {
        return reply.redirect(back("google-sessao-antiga"), 303);
      }
      try {
        const result = await auth.api.linkSocialAccount({
          headers: authHeaders(request),
          body: {
            provider: MARKETPLACE_PROVIDER_ID,
            callbackURL: `${back("google-vinculado")}#google`,
            errorCallbackURL: "/painel/seguranca",
            disableRedirect: true,
          },
          returnHeaders: true,
        });
        forwardSetCookies(reply, result.headers);
        if (result.response.url) return sendMarketplaceRedirect(reply, result.response.url);
      } catch (error) {
        request.log.warn({ err: error }, "vínculo com o marketplace indisponível");
      }
      return reply.redirect(back("google-indisponivel"), 303);
    });
  }

  // Desvincular vale mesmo com o marketplace desligado, para limpar um vínculo antigo.
  app.get("/marketplace/desvincular", async (request, reply) => {
    if (!(await findMarketplaceAccount(db, panelOf(request).user.id))) {
      return reply.redirect(back("nao-encontrado"), 303);
    }
    const shell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title="Desvincular conta" current="seguranca">
        <ConfirmContent
          title="Desvincular a conta do marketplace?"
          text="Você deixa de entrar com Google na hora. As sessões já abertas continuam até você encerrá-las. Dá para vincular de novo depois."
          action={GOOGLE_UNLINK_PATH}
          csrf={shell.csrf}
          cancelHref="/painel/seguranca"
          confirmLabel="Desvincular"
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.post("/marketplace/desvincular", { schema: { body: CsrfBody } }, async (request, reply) => {
    const removed = await unlinkMarketplaceAccount(db, panelOf(request).user.id);
    if (removed) request.log.info("painel: conta do marketplace desvinculada");
    return reply.redirect(back(removed ? "google-desvinculado" : "nao-encontrado"), 303);
  });

  // ── Ações do dono ──────────────────────────────────────────────────────────

  app.post(
    "/usuarios",
    { schema: { body: InviteBody }, attachValidation: true, onRequest: requireOwner },
    async (request, reply) => {
      if (request.validationError) return reply.redirect(back("dados-invalidos"), 303);
      const { name, email, role, memberId = "", whatsapp = "" } = request.body;
      let member: BrokerMember | undefined;
      if (role === "broker") {
        // Um acesso, uma pessoa: a que já existe ou uma nova, com o WhatsApp (#139).
        const normalized = memberId ? undefined : normalizeWhatsapp(whatsapp);
        if (!memberId && !normalized) return reply.redirect(back("whatsapp-invalido"), 303);
        member = memberId ? { memberId } : { whatsapp: normalized as string };
      }
      try {
        if (member) await inviteBroker(db, { name, email }, member);
        else await createUser(db, { name, email, role });
      } catch (error) {
        if (error instanceof EmailTakenError) return reply.redirect(back("email-em-uso"), 303);
        if (error instanceof MemberUnavailableError) {
          return reply.redirect(back("pessoa-indisponivel"), 303);
        }
        if (error instanceof TeamFullError) return reply.redirect(back("equipe-cheia"), 303);
        throw error;
      }
      request.log.info({ role }, "painel: acesso criado");
      if (!request.server.mailer.isConfigured()) {
        return reply.redirect(back("convite-sem-email"), 303);
      }
      await sendAccessLink(auth, request, email);
      return reply.redirect(back("convite-enviado"), 303);
    },
  );

  app.post(
    "/usuarios/:id/remover",
    { schema: { params: IdParams, body: CsrfBody }, onRequest: requireOwner },
    async (request, reply) => {
      const result = await removeUser(db, panelOf(request).user.id, request.params.id);
      if (result === "self") return reply.redirect(back("proprio-usuario"), 303);
      if (result === "not-found") return reply.redirect(back("nao-encontrado"), 303);
      if (result === "not-owner") {
        return reply
          .code(403)
          .type("text/plain; charset=utf-8")
          .send("Ação restrita ao dono da instalação.");
      }
      request.log.info("painel: acesso removido");
      return reply.redirect(back("usuario-removido"), 303);
    },
  );

  app.post(
    "/usuarios/:id/encerrar-sessoes",
    { schema: { params: IdParams, body: CsrfBody }, onRequest: requireOwner },
    async (request, reply) => {
      if (!(await findUser(db, request.params.id))) {
        return reply.redirect(back("nao-encontrado"), 303);
      }
      await revokeSessions(db, request.params.id);
      return reply.redirect(back("sessoes-encerradas"), 303);
    },
  );
};
