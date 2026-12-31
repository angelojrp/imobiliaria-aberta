import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createUser } from "../src/auth/users.js";
import { passkeys, sessions, users as usersTable } from "../src/db/schema.js";
import {
  browse,
  CookieJar,
  csrfToken,
  loginWithLink,
  SESSION_COOKIE,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, TEST_BASE_URL } from "./helpers.js";

/** Ajustes que só o dono abre, pela página Configurações (#249). */
const SETTINGS_URLS = [
  "/painel/site",
  "/painel/site/temas/instalar",
  "/painel/site/equipe",
  "/painel/site/contatos",
  "/painel/seguranca/usuarios",
  "/painel/seguranca/usuarios/novo",
  "/painel/imoveis/bairros",
  "/painel/imoveis/campos",
  "/painel/email",
  "/painel/redes-sociais",
  "/painel/tarefas",
  "/painel/dados",
  "/painel/estatisticas-anonimas",
];

describe("acesso ao painel", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
  });

  describe("sem sessão", () => {
    it.each([
      "/painel",
      "/painel/seguranca",
      "/painel/seguranca/usuarios",
      "/painel/configuracoes",
      "/painel/mais",
    ])("GET %s leva à tela de entrada", async (url) => {
      const response = await app.inject({ url });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toMatch(/^\/entrar(\?|$)/);
    });

    it.each([
      "/painel/sair",
      "/painel/seguranca/usuarios",
      "/painel/seguranca/sessoes/encerrar-todas",
      `/painel/seguranca/usuarios/00000000-0000-4000-8000-000000000000/remover`,
    ])("POST %s responde 401", async (url) => {
      const response = await app.inject({ method: "POST", url, payload: {} });
      expect(response.statusCode).toBe(401);
    });

    it("recusa cookie de sessão forjado", async () => {
      const response = await app.inject({
        url: "/painel",
        headers: { cookie: `${SESSION_COOKIE}=token-forjado.assinatura` },
      });
      expect(response.statusCode).toBe(303);
    });

    it("recusa sessão vencida", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });

      const response = await browse(app, jar, { url: "/painel" });
      expect(response.statusCode).toBe(303);
    });
  });

  describe("papéis", () => {
    it("assistente entra no painel e em Minha conta, sem a lista de usuários", async () => {
      const jar = await loginWithLink(app, mailer, users.assistant.email);

      const panel = await browse(app, jar, { url: "/painel" });
      expect(panel.statusCode).toBe(200);

      const security = await browse(app, jar, { url: "/painel/seguranca" });
      expect(security.statusCode).toBe(200);
      expect(security.body).toContain("Suas sessões");
      expect(security.body).toContain("<span data-role>assistente</span>");
      expect(security.body).not.toContain("Dar acesso a uma pessoa");
      expect(security.body).not.toContain(users.owner.email);
    });

    it.each(["assistant", "broker"] as const)("%s não abre as telas do dono", async (role) => {
      const email = role === "broker" ? (await seedBroker(db)).email : users.assistant.email;
      const jar = await loginWithLink(app, mailer, email);
      for (const url of ["/painel/configuracoes", ...SETTINGS_URLS]) {
        const response = await browse(app, jar, { url });
        expect(response.statusCode, url).toBe(403);
        expect(response.body).not.toContain(users.owner.email);
      }
    });

    it("assistente não convida pessoas", async () => {
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const csrf = await csrfToken(app, jar, "/painel/seguranca");

      const response = await browse(app, jar, {
        method: "POST",
        url: "/painel/seguranca/usuarios",
        form: { _csrf: csrf, name: "Intrusa", email: "intrusa@exemplo.test", role: "owner" },
      });

      expect(response.statusCode).toBe(403);
      const created = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.email, "intrusa@exemplo.test"));
      expect(created).toHaveLength(0);
    });

    it("assistente não remove o dono nem encerra as sessões dele", async () => {
      const ownerJar = await loginWithLink(app, mailer, users.owner.email);
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const csrf = await csrfToken(app, jar, "/painel/seguranca");

      for (const action of ["remover", "encerrar-sessoes"]) {
        const response = await browse(app, jar, {
          method: "POST",
          url: `/painel/seguranca/usuarios/${users.owner.id}/${action}`,
          form: { _csrf: csrf },
        });
        expect(response.statusCode).toBe(403);
      }
      const panel = await browse(app, ownerJar, { url: "/painel" });
      expect(panel.statusCode).toBe(200);
    });

    it("dono convida um assistente, que recebe um convite sem token e entra por /entrar (#274)", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const csrf = await csrfToken(app, jar, "/painel/seguranca");

      const response = await browse(app, jar, {
        method: "POST",
        url: "/painel/seguranca/usuarios",
        form: {
          _csrf: csrf,
          name: "Corretor Exemplo",
          email: "Corretor@Exemplo.test",
          role: "assistant",
        },
      });

      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe("/painel/seguranca/usuarios?aviso=convite-enviado");
      const [created] = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.email, "corretor@exemplo.test"));
      expect(created?.role).toBe("assistant");
      const invitation = mailer.messages.at(-1);
      expect(invitation?.to).toBe("corretor@exemplo.test");
      expect(invitation?.subject).toMatch(/^Convite para o painel de /);
      expect(invitation?.text).toContain("Dona Exemplo criou um acesso para você");
      expect(invitation?.text).toContain(`${TEST_BASE_URL}/entrar\n`);
      expect(invitation?.text).not.toContain("token");

      const invited = await loginWithLink(app, mailer, "corretor@exemplo.test");
      const panel = await browse(app, invited, { url: "/painel" });
      expect(panel.body).toContain("Corretor Exemplo");
    });

    it("dono não convida um e-mail já cadastrado", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const csrf = await csrfToken(app, jar, "/painel/seguranca");

      const response = await browse(app, jar, {
        method: "POST",
        url: "/painel/seguranca/usuarios",
        form: { _csrf: csrf, name: "Outra", email: users.assistant.email, role: "owner" },
      });

      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Este e-mail já tem acesso ao painel.");
      expect(response.body).toContain('name="name" value="Outra"');
      const [assistant] = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.id, users.assistant.id));
      expect(assistant?.role).toBe("assistant");
    });

    it("o convite recusado marca os campos e mantém o que foi digitado", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const csrf = await csrfToken(app, jar, "/painel/seguranca");
      const response = await browse(app, jar, {
        method: "POST",
        url: "/painel/seguranca/usuarios",
        form: { _csrf: csrf, name: 'Ana "<b>', email: "sem-arroba", role: "assistant" },
      });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Informe um e-mail válido.");
      expect(response.body).not.toContain("Informe o nome da pessoa.");
      expect(response.body).toContain('value="sem-arroba"');
      expect(response.body).toContain("Ana &#34;");
    });

    it("dono reenvia o convite só a quem ainda não entrou; os outros papéis não", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const url = `/painel/seguranca/usuarios/${users.assistant.id}/convite`;
      const list = async () => (await browse(app, jar, { url: "/painel/seguranca/usuarios" })).body;
      expect(await list()).toContain(`action="${url}"`);
      mailer.messages.length = 0;
      const send = async (from: CookieJar) =>
        browse(app, from, {
          method: "POST",
          url,
          form: { _csrf: await csrfToken(app, from, "/painel/seguranca") },
        });
      expect((await send(jar)).headers.location).toBe(
        "/painel/seguranca/usuarios?aviso=convite-reenviado",
      );
      expect(mailer.messages).toHaveLength(1);
      expect(mailer.messages[0]?.to).toBe(users.assistant.email);
      expect(mailer.messages[0]?.text).not.toContain("token");

      const assistantJar = await loginWithLink(app, mailer, users.assistant.email);
      mailer.messages.length = 0;
      expect((await send(assistantJar)).statusCode).toBe(403);
      expect((await app.inject({ method: "POST", url })).statusCode).toBe(401);
      // Depois de entrar, o convite não sai mais, nem com as sessões encerradas.
      await db.delete(sessions).where(eq(sessions.userId, users.assistant.id));
      expect(await list()).not.toContain(`action="${url}"`);
      expect((await send(jar)).headers.location).toBe("/painel/seguranca/usuarios?aviso=ja-entrou");
      expect(mailer.messages).toHaveLength(0);
    });

    it("dono remove o assistente, e as sessões dele deixam de valer", async () => {
      const assistantJar = await loginWithLink(app, mailer, users.assistant.email);
      await db.insert(passkeys).values({
        id: "11111111-1111-4111-8111-111111111111",
        name: "Celular fictício",
        publicKey: "chave-ficticia",
        userId: users.assistant.id,
        credentialID: "credencial-ficticia",
        counter: 0,
        deviceType: "singleDevice",
        backedUp: false,
        createdAt: new Date(),
      });
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const csrf = await csrfToken(app, jar, "/painel/seguranca");

      const response = await browse(app, jar, {
        method: "POST",
        url: `/painel/seguranca/usuarios/${users.assistant.id}/remover`,
        form: { _csrf: csrf },
      });

      expect(response.headers.location).toBe("/painel/seguranca/usuarios?aviso=usuario-removido");
      expect(
        await db.select().from(sessions).where(eq(sessions.userId, users.assistant.id)),
      ).toHaveLength(0);
      expect(
        await db.select().from(passkeys).where(eq(passkeys.userId, users.assistant.id)),
      ).toHaveLength(0);
      const blocked = await browse(app, assistantJar, { url: "/painel" });
      expect(blocked.statusCode).toBe(303);
    });

    it("dois donos que se removem ao mesmo tempo deixam um dono", async () => {
      const secondOwnerId = await createUser(db, {
        name: "Sócio Exemplo",
        email: "socio@imobiliaria-exemplo.test",
        role: "owner",
      });
      const first = await loginWithLink(app, mailer, users.owner.email);
      const second = await loginWithLink(app, mailer, "socio@imobiliaria-exemplo.test");
      const firstCsrf = await csrfToken(app, first, "/painel/seguranca");
      const secondCsrf = await csrfToken(app, second, "/painel/seguranca");

      await Promise.all([
        browse(app, first, {
          method: "POST",
          url: `/painel/seguranca/usuarios/${secondOwnerId}/remover`,
          form: { _csrf: firstCsrf },
        }),
        browse(app, second, {
          method: "POST",
          url: `/painel/seguranca/usuarios/${users.owner.id}/remover`,
          form: { _csrf: secondCsrf },
        }),
      ]);

      const owners = await db.select().from(usersTable).where(eq(usersTable.role, "owner"));
      expect(owners).toHaveLength(1);
    });

    it("dono não remove o próprio acesso", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const csrf = await csrfToken(app, jar, "/painel/seguranca");

      const response = await browse(app, jar, {
        method: "POST",
        url: `/painel/seguranca/usuarios/${users.owner.id}/remover`,
        form: { _csrf: csrf },
      });

      expect(response.headers.location).toBe("/painel/seguranca/usuarios?aviso=proprio-usuario");
      expect(
        await db.select().from(usersTable).where(eq(usersTable.id, users.owner.id)),
      ).toHaveLength(1);
    });
  });

  describe("endpoints do Better Auth", () => {
    it("assistente não muda o próprio papel", async () => {
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const response = await browse(app, jar, {
        method: "POST",
        url: "/api/auth/update-user",
        json: { role: "owner" },
      });

      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      const [row] = await db.select().from(usersTable).where(eq(usersTable.id, users.assistant.id));
      expect(row?.role).toBe("assistant");
    });

    it("não há cadastro aberto por e-mail e senha", async () => {
      const response = await browse(app, new CookieJar(), {
        method: "POST",
        url: "/api/auth/sign-up/email",
        json: { name: "Intrusa", email: "intrusa@exemplo.test", password: "senha-ficticia-123" },
      });

      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(await db.select().from(usersTable)).toHaveLength(2);
    });

    it("não apaga a própria conta pelo Better Auth", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const response = await browse(app, jar, {
        method: "POST",
        url: "/api/auth/delete-user",
        json: {},
      });

      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(await db.select().from(usersTable)).toHaveLength(2);
    });
  });

  describe("CSRF", () => {
    it("recusa ação do painel sem token", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const response = await browse(app, jar, {
        method: "POST",
        url: "/painel/seguranca/sessoes/encerrar-todas",
        form: {},
      });

      expect(response.statusCode).toBe(403);
      expect(await db.select().from(sessions)).toHaveLength(1);
    });

    it("recusa token de outro navegador", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const other = new CookieJar();
      const foreign = await csrfToken(app, other, "/entrar");

      const response = await browse(app, jar, {
        method: "POST",
        url: "/painel/seguranca/sessoes/encerrar-todas",
        form: { _csrf: foreign },
      });

      expect(response.statusCode).toBe(403);
    });

    it("aceita o token no cabeçalho, como o htmx envia", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const csrf = await csrfToken(app, jar, "/painel/seguranca");

      const response = await browse(app, jar, {
        method: "POST",
        url: "/painel/sair",
        headers: { "x-csrf-token": csrf },
      });

      expect(response.statusCode).toBe(303);
    });
  });

  it("responde o painel com cabeçalhos de segurança e sem cache", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const response = await browse(app, jar, { url: "/painel" });

    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-frame-options"]).toBe("DENY");
    expect(response.headers["content-security-policy"]).toContain("script-src 'self'");
  });
});
