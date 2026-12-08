import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import type { Auth } from "../../auth/auth.js";
import { sendAccessLink } from "../../auth/links.js";
import {
  type BrokerMember,
  createUser,
  EmailTakenError,
  findUser,
  inviteBroker,
  listUsers,
  MemberUnavailableError,
  removeUser,
  revokeSessions,
  TeamFullError,
} from "../../auth/users.js";
import type { Database } from "../../db/client.js";
import { activeConnection } from "../../marketplace/credentials.js";
import { normalizeWhatsapp, type SiteSettings } from "../../site/settings.js";
import { listUnlinkedMembers, MAX_TEAM_MEMBERS } from "../../site/team.js";
import {
  ActionButton,
  CsrfField,
  err,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  Section,
  warn,
} from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import {
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
  SETTINGS_BACK,
  TeamTabs,
} from "../../views/panel.js";
import { panelOf, ROLE_LABELS, requireOwner } from "./context.js";
import {
  ConnectionStatus,
  MARKETPLACE_DISCONNECT_PATH,
  MARKETPLACE_PANEL_PATH,
} from "./marketplace.js";

const BASE = "/painel/seguranca/usuarios";

/** Avisos depois de cada ação; a URL só carrega o código, nunca o texto. */
const NOTICES: Record<string, NoticeMessage> = {
  "convite-enviado": ok("Acesso criado. Enviamos um link para o e-mail da pessoa."),
  "convite-sem-email": warn(
    "Acesso criado, mas o e-mail de envio não está configurado: a pessoa não recebeu o link de acesso.",
  ),
  "email-em-uso": err("Este e-mail já tem acesso ao painel."),
  "dados-invalidos": err("Confira o nome, o e-mail e o papel informados."),
  "whatsapp-invalido": err(
    "Para criar a pessoa do corretor na Equipe, informe o WhatsApp com DDD, por exemplo (DD) 99999-0000.",
  ),
  "pessoa-indisponivel": err(
    "Essa pessoa da Equipe não existe mais ou já tem acesso ao painel. Escolha outra ou crie uma nova.",
  ),
  "equipe-cheia": err(
    `A Equipe já tem ${MAX_TEAM_MEMBERS} pessoas, o máximo. Escolha uma pessoa que já existe.`,
  ),
  "usuario-removido": ok("Acesso removido. As sessões e passkeys da pessoa foram apagadas."),
  "proprio-usuario": err("Você não pode remover o próprio acesso."),
  "sessoes-encerradas": ok("Sessões encerradas."),
  "nao-encontrado": err("Item não encontrado."),
};

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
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

const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

export interface UsersOptions {
  db: Database;
  auth: Auth;
  site: SiteSettings;
}

/**
 * Usuários do painel (/painel/seguranca/usuarios, ADR-003 §3): papéis, convite,
 * remoção, sessões de outra pessoa e o acesso do marketplace. Só o dono. Saiu
 * da tela de Segurança para Configurações (#249), com os mesmos endereços.
 */
export const userRoutes: FastifyPluginAsyncTypebox<UsersOptions> = async (
  app,
  { db, auth, site },
) => {
  app.addHook("onRequest", requireOwner);

  const back = (aviso: keyof typeof NOTICES) => `${BASE}?aviso=${aviso}`;

  app.get("/", { schema: { querystring: Query } }, async (request, reply) => {
    const { user } = panelOf(request);
    const [allUsers, unlinked, identity, marketplace] = await Promise.all([
      listUsers(db),
      listUnlinkedMembers(db),
      site.identity(),
      activeConnection(db),
    ]);
    const notice = noticeFor(NOTICES, request.query.aviso);
    const shell = panelShell(request, reply, identity.name);
    const csrf = shell.csrf;
    const html = await (
      <PanelPage shell={shell} title="Usuários" current="configuracoes">
        <PanelHead title="Equipe e usuários" back={SETTINGS_BACK} />
        <TeamTabs current="usuarios" />
        <Notice notice={notice} />
        <Section title="Quem acessa o painel">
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
                      action={`${BASE}/${item.id}/encerrar-sessoes`}
                      csrf={csrf}
                      label="Encerrar sessões"
                    />
                    <ConfirmLink
                      href={`${BASE}/${item.id}/excluir`}
                      action={`${BASE}/${item.id}/remover`}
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
          <form method="post" action={BASE} class="pn-form form-grid two">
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
              Equipe for a responsável. A pessoa nova aparece no site; oculte em Equipe se preferir.
            </p>
            <div class="field form-submit">
              <button type="submit" class="btn btn-primary">
                Enviar convite
              </button>
            </div>
          </form>
        </Section>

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
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.get("/:id/excluir", { schema: { params: IdParams } }, async (request, reply) => {
    const target = (await listUsers(db)).find((item) => item.id === request.params.id);
    if (!target) return reply.redirect(back("nao-encontrado"), 303);
    const shell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title="Remover acesso" current="configuracoes">
        <ConfirmContent
          title={`Remover o acesso de ${target.name}?`}
          text="A pessoa sai do painel na hora: as sessões e as passkeys dela são apagadas. Os imóveis não mudam."
          action={`${BASE}/${target.id}/remover`}
          csrf={shell.csrf}
          cancelHref={BASE}
          confirmLabel="Remover acesso"
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.post(
    "/",
    { schema: { body: InviteBody }, attachValidation: true },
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
    "/:id/remover",
    { schema: { params: IdParams, body: CsrfBody } },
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
    "/:id/encerrar-sessoes",
    { schema: { params: IdParams, body: CsrfBody } },
    async (request, reply) => {
      if (!(await findUser(db, request.params.id))) {
        return reply.redirect(back("nao-encontrado"), 303);
      }
      await revokeSessions(db, request.params.id);
      return reply.redirect(back("sessoes-encerradas"), 303);
    },
  );
};
