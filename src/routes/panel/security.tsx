import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import type { Auth } from "../../auth/auth.js";
import { authHeaders, forwardSetCookies } from "../../auth/fastify.js";
import { sendAccessLink } from "../../auth/links.js";
import {
  createUser,
  deletePasskey,
  EmailTakenError,
  findUser,
  listPasskeys,
  listSessions,
  listUsers,
  removeUser,
  revokeSession,
  revokeSessions,
} from "../../auth/users.js";
import type { Database } from "../../db/client.js";
import type { SiteSettings } from "../../site/settings.js";
import { ActionButton, CsrfField, formatDate, Notice, Section } from "../../views/forms.js";
import { Layout } from "../../views/layout.js";
import { PASSKEY_SCRIPTS } from "../assets.js";
import { panelOf, ROLE_LABELS, requireOwner } from "./context.js";

/** Avisos depois de cada ação; a URL só carrega o código, nunca o texto. */
const NOTICES: Record<string, string> = {
  "convite-enviado": "Acesso criado. Enviamos um link para o e-mail da pessoa.",
  "email-em-uso": "Este e-mail já tem acesso ao painel.",
  "dados-invalidos": "Confira o nome, o e-mail e o papel informados.",
  "usuario-removido": "Acesso removido. As sessões e passkeys da pessoa foram apagadas.",
  "proprio-usuario": "Você não pode remover o próprio acesso.",
  "sessoes-encerradas": "Sessões encerradas.",
  "sessao-encerrada": "Sessão encerrada.",
  "passkey-cadastrada": "Passkey cadastrada neste aparelho.",
  "passkey-removida": "Passkey removida.",
  "nao-encontrado": "Item não encontrado.",
};

const SecurityQuery = Type.Object(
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
    role: Type.Union([Type.Literal("owner"), Type.Literal("assistant")]),
  },
  { additionalProperties: false },
);

const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

export interface SecurityOptions {
  db: Database;
  auth: Auth;
  site: SiteSettings;
}

/** Tela de Segurança (ADR-003 §3): usuários e papéis, passkeys e sessões. */
export const securityRoutes: FastifyPluginAsyncTypebox<SecurityOptions> = async (
  app,
  { db, auth, site },
) => {
  const back = (aviso: keyof typeof NOTICES) => `/painel/seguranca?aviso=${aviso}`;

  app.get("/", { schema: { querystring: SecurityQuery } }, async (request, reply) => {
    const { user, session } = panelOf(request);
    const csrf = reply.generateCsrf();
    const isOwner = user.role === "owner";
    const [myPasskeys, mySessions, allUsers, identity] = await Promise.all([
      listPasskeys(db, user.id),
      listSessions(db, user.id),
      isOwner ? listUsers(db) : Promise.resolve([]),
      site.identity(),
    ]);
    const notice = request.query.aviso ? NOTICES[request.query.aviso] : undefined;

    const html = (
      <Layout title={`Segurança · ${identity.name}`} scripts={PASSKEY_SCRIPTS}>
        <main>
          <p>
            <a href="/painel">← Painel</a>
          </p>
          <h1>Segurança</h1>
          <Notice message={notice} />

          <Section title="Suas passkeys">
            {myPasskeys.length === 0 ? <p>Nenhuma passkey cadastrada.</p> : ""}
            <ul>
              {myPasskeys.map((item) => (
                <li>
                  <span safe>{item.name ?? "Passkey"}</span> · cadastrada em{" "}
                  <span safe>{formatDate(item.createdAt)}</span>
                  {item.backedUp ? " · sincronizada" : ""}{" "}
                  <ActionButton
                    action={`/painel/seguranca/passkeys/${item.id}/remover`}
                    csrf={csrf}
                    label="Remover"
                  />
                </li>
              ))}
            </ul>
            <form data-passkey-register>
              <label>
                Nome do aparelho <input name="name" maxlength="60" placeholder="Celular" />
              </label>{" "}
              <button type="submit">Cadastrar passkey neste aparelho</button>
              <p data-passkey-status role="status"></p>
            </form>
          </Section>

          <Section title="Suas sessões">
            <ul>
              {mySessions.map((item) => (
                <li>
                  {item.id === session.id ? <strong>Este aparelho · </strong> : ""}
                  <span safe>{item.userAgent ?? "Navegador desconhecido"}</span> · IP{" "}
                  <span safe>{item.ipAddress ?? "—"}</span> · desde{" "}
                  <span safe>{formatDate(item.createdAt)}</span> · vence em{" "}
                  <span safe>{formatDate(item.expiresAt)}</span>{" "}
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

          {isOwner ? (
            <Section title="Usuários">
              <table>
                <thead>
                  <tr>
                    <th>Nome</th>
                    <th>E-mail</th>
                    <th>Papel</th>
                    <th>Passkeys</th>
                    <th>Sessões</th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {allUsers.map((item) => (
                    <tr>
                      <td safe>{item.name}</td>
                      <td safe>{item.email}</td>
                      <td>{ROLE_LABELS[item.role]}</td>
                      <td safe>{String(item.passkeys)}</td>
                      <td safe>{String(item.sessions)}</td>
                      <td>
                        {item.id === user.id ? (
                          "você"
                        ) : (
                          <>
                            <ActionButton
                              action={`/painel/seguranca/usuarios/${item.id}/encerrar-sessoes`}
                              csrf={csrf}
                              label="Encerrar sessões"
                            />
                            <ActionButton
                              action={`/painel/seguranca/usuarios/${item.id}/remover`}
                              csrf={csrf}
                              label="Remover acesso"
                            />
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h3>Dar acesso a uma pessoa</h3>
              <form method="post" action="/painel/seguranca/usuarios">
                <CsrfField token={csrf} />
                <label>
                  Nome <input name="name" required maxlength="120" />
                </label>{" "}
                <label>
                  E-mail <input name="email" type="email" required maxlength="255" />
                </label>{" "}
                <label>
                  Papel{" "}
                  <select name="role">
                    <option value="assistant">Assistente (imóveis e fotos)</option>
                    <option value="owner">Dono (tudo, inclusive segurança)</option>
                  </select>
                </label>{" "}
                <button type="submit">Enviar convite</button>
              </form>
            </Section>
          ) : (
            ""
          )}
        </main>
      </Layout>
    );
    return reply.type("text/html; charset=utf-8").send(await html);
  });

  // ── Ações da própria pessoa ────────────────────────────────────────────────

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

  // ── Ações do dono ──────────────────────────────────────────────────────────

  app.post(
    "/usuarios",
    { schema: { body: InviteBody }, attachValidation: true, onRequest: requireOwner },
    async (request, reply) => {
      if (request.validationError) return reply.redirect(back("dados-invalidos"), 303);
      const { name, email, role } = request.body;
      try {
        await createUser(db, { name, email, role });
      } catch (error) {
        if (error instanceof EmailTakenError) return reply.redirect(back("email-em-uso"), 303);
        throw error;
      }
      request.log.info({ role }, "painel: acesso criado");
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
