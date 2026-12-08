import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sessions, verifications } from "../src/db/schema.js";
import {
  browse,
  CookieJar,
  csrfToken,
  loginWithLink,
  requestLink,
  SESSION_COOKIE,
  type SeededUsers,
  seedUsers,
  verifyUrl,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

describe("entrada pelo link por e-mail", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
  });

  it("envia um link de uso único e cria a sessão no banco", async () => {
    const link = await requestLink(app, mailer, users.owner.email);
    expect(link.origin + link.pathname).toBe("https://imobiliaria-exemplo.test/entrar/confirmar");

    // A página de confirmação não consome o token: só o botão leva à verificação.
    const confirm = await app.inject({ url: `${link.pathname}${link.search}` });
    expect(confirm.statusCode).toBe(200);
    expect(confirm.headers["referrer-policy"]).toBe("no-referrer");
    expect(confirm.body).toContain('action="/api/auth/magic-link/verify"');

    const jar = new CookieJar();
    const verified = await browse(app, jar, { url: verifyUrl(link) });
    expect(verified.statusCode).toBe(302);
    expect(verified.headers.location).toBe("https://imobiliaria-exemplo.test/painel");

    const rows = await db.select().from(sessions).where(eq(sessions.userId, users.owner.id));
    expect(rows).toHaveLength(1);

    const panel = await browse(app, jar, { url: "/painel" });
    expect(panel.statusCode).toBe(200);
    expect(panel.body).toContain("Dona Exemplo");
  });

  it("define o cookie de sessão com HttpOnly, Secure e SameSite=Lax", async () => {
    const link = await requestLink(app, mailer, users.owner.email);
    const response = await app.inject({ url: verifyUrl(link) });
    const cookies = [response.headers["set-cookie"]].flat().map(String);
    const session = cookies.find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`));

    expect(session).toBeDefined();
    expect(session).toMatch(/;\s*HttpOnly/i);
    expect(session).toMatch(/;\s*Secure/i);
    expect(session).toMatch(/;\s*SameSite=Lax/i);
  });

  it("recusa o mesmo link na segunda vez", async () => {
    const link = await requestLink(app, mailer, users.owner.email);
    const first = await app.inject({ url: verifyUrl(link) });
    expect(first.statusCode).toBe(302);

    const jar = new CookieJar();
    const second = await browse(app, jar, { url: verifyUrl(link) });
    expect(second.headers.location).toContain("/entrar?error=INVALID_TOKEN");
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("recusa o link expirado", async () => {
    const link = await requestLink(app, mailer, users.owner.email);
    await db.update(verifications).set({ expiresAt: new Date(Date.now() - 1000) });

    const jar = new CookieJar();
    const response = await browse(app, jar, { url: verifyUrl(link) });
    expect(response.headers.location).toContain("/entrar?error=");
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("guarda o token do link só como hash", async () => {
    const link = await requestLink(app, mailer, users.owner.email);
    const token = link.searchParams.get("token") ?? "";
    const rows = await db.select().from(verifications);

    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.identifier).not.toContain(token);
      expect(row.value).not.toContain(token);
    }
  });

  it("não envia e-mail para quem não tem acesso, e responde igual", async () => {
    const jar = new CookieJar();
    const csrf = await csrfToken(app, jar, "/entrar");
    const response = await browse(app, jar, {
      method: "POST",
      url: "/entrar/link",
      form: { _csrf: csrf, email: "desconhecido@exemplo.test" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Se este e-mail tiver acesso");
    expect(mailer.messages).toHaveLength(0);
  });

  it("cria uma sessão nova, com outro ID, a cada entrada", async () => {
    const first = await loginWithLink(app, mailer, users.owner.email);
    const second = await loginWithLink(app, mailer, users.owner.email);

    expect(first.get(SESSION_COOKIE)).not.toBe(second.get(SESSION_COOKIE));
    const rows = await db.select().from(sessions).where(eq(sessions.userId, users.owner.id));
    expect(new Set(rows.map((row) => row.id)).size).toBe(2);
  });

  it("não reaproveita um cookie de sessão enviado antes da entrada", async () => {
    const link = await requestLink(app, mailer, users.owner.email);
    const jar = new CookieJar();
    const planted = "token-plantado.assinatura-falsa";
    const response = await app.inject({
      url: verifyUrl(link),
      headers: { cookie: `${SESSION_COOKIE}=${planted}` },
    });
    jar.store(response);

    expect(jar.get(SESSION_COOKIE)).toBeDefined();
    expect(jar.get(SESSION_COOKIE)).not.toBe(planted);
  });

  it("recusa o pedido de link sem token CSRF", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/entrar/link",
      payload: new URLSearchParams({ email: users.owner.email }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });

    expect(response.statusCode).toBe(403);
    expect(mailer.messages).toHaveLength(0);
  });

  it("não aceita o pedido de link direto no Better Auth", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/sign-in/magic-link",
      payload: { email: users.owner.email },
      headers: { origin: "https://imobiliaria-exemplo.test" },
    });

    expect(response.statusCode).toBe(404);
    expect(mailer.messages).toHaveLength(0);
  });

  it("sai do painel e encerra a sessão no banco", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const csrf = await csrfToken(app, jar, "/painel/seguranca");
    const stale = jar.clone();

    const response = await browse(app, jar, {
      method: "POST",
      url: "/painel/sair",
      form: { _csrf: csrf },
    });
    expect(response.statusCode).toBe(303);
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();

    const reused = await browse(app, stale, { url: "/painel" });
    expect(reused.statusCode).toBe(303);
    expect(reused.headers.location).toMatch(/^\/entrar(\?|$)/);
  });
});
