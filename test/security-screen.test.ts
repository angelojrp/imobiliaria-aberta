import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { passkeys, sessions } from "../src/db/schema.js";
import {
  browse,
  CookieJar,
  csrfFrom,
  csrfToken,
  loginWithLink,
  SESSION_COOKIE,
  type SeededUsers,
  SoftAuthenticator,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, TEST_BASE_URL } from "./helpers.js";

describe("Minha conta e usuários", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
  });

  it("lista usuários e papéis, passkeys e sessões para o dono", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const response = await browse(app, jar, {
      url: "/painel/seguranca",
      headers: { "user-agent": "Navegador Exemplo/1.0" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Entrar com a digital ou o rosto (passkey)");
    expect(response.body).toContain("Nenhum aparelho cadastrado");
    expect(response.body).toContain("Este aparelho");
    expect(response.body).toContain("Sair de todas as sessões");
    expect(response.body).toContain('<form method="post" action="/painel/sair">');
    // Os outros usuários ficam em Configurações (#249).
    expect(response.body).not.toContain(users.assistant.email);
    // A sessão aparece pelo navegador e pelo sistema, não pelo User-Agent bruto.
    expect(response.body).not.toContain("Navegador Exemplo/1.0");

    const list = await browse(app, jar, { url: "/painel/seguranca/usuarios" });
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain(users.assistant.email);
    expect(list.body).toContain("Assistente · ainda não entrou");
    expect(list.body).toContain(users.owner.email);
    expect(list.body).toContain("Dono · 1 sessão aberta");
  });

  it("encerra outra sessão da própria pessoa", async () => {
    const other = await loginWithLink(app, mailer, users.owner.email);
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const rows = await db.select().from(sessions).where(eq(sessions.userId, users.owner.id));
    const current = rows.find((row) => jar.get(SESSION_COOKIE)?.startsWith(row.token));
    const target = rows.find((row) => row.id !== current?.id);
    expect(target).toBeDefined();

    const csrf = await csrfToken(app, jar, "/painel/seguranca");
    const response = await browse(app, jar, {
      method: "POST",
      url: `/painel/seguranca/sessoes/${target?.id}/encerrar`,
      form: { _csrf: csrf },
    });

    expect(response.headers.location).toBe("/painel/seguranca?aviso=sessao-encerrada");
    expect((await browse(app, other, { url: "/painel" })).statusCode).toBe(303);
    expect((await browse(app, jar, { url: "/painel" })).statusCode).toBe(200);
  });

  it("não encerra sessão de outra pessoa pela rota da própria sessão", async () => {
    const assistantJar = await loginWithLink(app, mailer, users.assistant.email);
    const [assistantSession] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, users.assistant.id));
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const csrf = await csrfToken(app, jar, "/painel/seguranca");

    const response = await browse(app, jar, {
      method: "POST",
      url: `/painel/seguranca/sessoes/${assistantSession?.id}/encerrar`,
      form: { _csrf: csrf },
    });

    expect(response.headers.location).toBe("/painel/seguranca?aviso=nao-encontrado");
    expect((await browse(app, assistantJar, { url: "/painel" })).statusCode).toBe(200);
  });

  it("sai de todas as sessões, inclusive a atual", async () => {
    const first = await loginWithLink(app, mailer, users.owner.email);
    const second = await loginWithLink(app, mailer, users.owner.email);
    const assistantJar = await loginWithLink(app, mailer, users.assistant.email);
    const csrf = await csrfToken(app, second, "/painel/seguranca");

    const response = await browse(app, second, {
      method: "POST",
      url: "/painel/seguranca/sessoes/encerrar-todas",
      form: { _csrf: csrf },
    });

    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/entrar?saiu=1");
    expect(
      await db.select().from(sessions).where(eq(sessions.userId, users.owner.id)),
    ).toHaveLength(0);
    expect((await browse(app, first, { url: "/painel" })).statusCode).toBe(303);
    expect((await browse(app, second, { url: "/painel" })).statusCode).toBe(303);
    // As sessões de outras pessoas continuam.
    expect((await browse(app, assistantJar, { url: "/painel" })).statusCode).toBe(200);
  });

  it("dono encerra as sessões do assistente", async () => {
    const assistantJar = await loginWithLink(app, mailer, users.assistant.email);
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const csrf = await csrfToken(app, jar, "/painel/seguranca");

    const response = await browse(app, jar, {
      method: "POST",
      url: `/painel/seguranca/usuarios/${users.assistant.id}/encerrar-sessoes`,
      form: { _csrf: csrf },
    });

    expect(response.headers.location).toBe("/painel/seguranca/usuarios?aviso=sessoes-encerradas");
    expect((await browse(app, assistantJar, { url: "/painel" })).statusCode).toBe(303);
  });

  describe("passkey", () => {
    async function registerPasskey(jar: CookieJar) {
      const authenticator = new SoftAuthenticator();
      const options = await browse(app, jar, {
        url: "/api/auth/passkey/generate-register-options?name=Celular%20de%20teste",
      });
      expect(options.statusCode).toBe(200);
      const optionsJson = options.json() as { challenge: string; rp: { id: string } };
      expect(optionsJson.rp.id).toBe(new URL(TEST_BASE_URL).hostname);

      const verified = await browse(app, jar, {
        method: "POST",
        url: "/api/auth/passkey/verify-registration",
        json: { response: authenticator.register(optionsJson), name: "Celular de teste" },
      });
      expect(verified.statusCode).toBe(200);
      return authenticator;
    }

    async function authenticate(authenticator: SoftAuthenticator, origin?: string) {
      const jar = new CookieJar();
      const options = await browse(app, jar, {
        url: "/api/auth/passkey/generate-authenticate-options",
      });
      expect(options.statusCode).toBe(200);
      const response = await browse(app, jar, {
        method: "POST",
        url: "/api/auth/passkey/verify-authentication",
        json: { response: authenticator.authenticate(options.json(), origin) },
      });
      return { jar, response };
    }

    it("cadastra uma passkey e entra com ela", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const authenticator = await registerPasskey(jar);

      const security = await browse(app, jar, { url: "/painel/seguranca" });
      expect(security.body).toContain("Celular de teste");

      const { jar: passkeyJar, response } = await authenticate(authenticator);
      expect(response.statusCode).toBe(200);
      expect(passkeyJar.get(SESSION_COOKIE)).toBeDefined();
      const panel = await browse(app, passkeyJar, { url: "/painel" });
      expect(panel.statusCode).toBe(200);
      expect(panel.body).toContain("Dona Exemplo");
    });

    it("recusa assinatura feita para outro site", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const authenticator = await registerPasskey(jar);

      const { jar: passkeyJar, response } = await authenticate(
        authenticator,
        "https://site-falso.test",
      );
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(passkeyJar.get(SESSION_COOKIE)).toBeUndefined();
    });

    it("não cadastra passkey sem sessão", async () => {
      const jar = new CookieJar();
      const options = await browse(app, jar, {
        url: "/api/auth/passkey/generate-register-options",
      });
      expect(options.statusCode).toBe(401);
    });

    it("remove a passkey, que deixa de entrar", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const authenticator = await registerPasskey(jar);
      const [row] = await db.select().from(passkeys).where(eq(passkeys.userId, users.owner.id));
      const page = await browse(app, jar, { url: "/painel/seguranca" });

      const removed = await browse(app, jar, {
        method: "POST",
        url: `/painel/seguranca/passkeys/${row?.id}/remover`,
        form: { _csrf: csrfFrom(page.body) },
      });
      expect(removed.headers.location).toBe("/painel/seguranca?aviso=passkey-removida");

      const { response } = await authenticate(authenticator);
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
    });
  });
});
