import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sessions, verifications } from "../src/db/schema.js";
import { parseAccessCode } from "../src/routes/login.js";
import {
  browse,
  CookieJar,
  csrfToken,
  nextAddress,
  requestLink,
  SESSION_COOKIE,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { type CapturingMailer, createTestApp, resetAuthData } from "./helpers.js";

/** Código de 8 algarismos do último e-mail de acesso, como aparece no texto ("1234 5678"). */
function lastCodeTo(mailer: CapturingMailer, email: string): string {
  const message = mailer.messages.filter((item) => item.to === email).at(-1);
  const match = message?.text.match(/^(\d{4} \d{4})$/m);
  if (!match?.[1]) throw new Error("E-mail sem código.");
  return match[1];
}

describe("entrada pelo código do e-mail (#233)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  let broker: SeededBroker;
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
    broker = await seedBroker(db);
  });

  /** Envia o código pela tela /entrar/codigo, com os cookies de `jar`. */
  async function submitCode(
    jar: CookieJar,
    email: string,
    codigo: string,
    extra: Record<string, string> = {},
  ) {
    const csrf = await csrfToken(app, jar, "/entrar/codigo");
    return browse(app, jar, {
      method: "POST",
      url: "/entrar/codigo",
      form: { _csrf: csrf, email, codigo, ...extra },
      remoteAddress: nextAddress(),
    });
  }

  it("o e-mail do link traz também um código, e a resposta mostra onde digitá-lo", async () => {
    const jar = new CookieJar();
    const csrf = await csrfToken(app, jar, "/entrar");
    const response = await browse(app, jar, {
      method: "POST",
      url: "/entrar/link",
      form: { _csrf: csrf, email: "Dona@Imobiliaria-Exemplo.test" },
      remoteAddress: nextAddress(),
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("enviamos um link e um código");
    expect(response.body).toContain('action="/entrar/codigo"');
    expect(response.body).toContain('value="dona@imobiliaria-exemplo.test"');
    expect(response.body).toContain('autocomplete="one-time-code"');

    const [message] = mailer.messages;
    expect(message?.to).toBe(users.owner.email);
    // O link continua o primeiro endereço do texto; o código vem depois.
    expect(mailer.lastLinkTo(users.owner.email)?.pathname).toBe("/entrar/confirmar");
    expect(lastCodeTo(mailer, users.owner.email)).toMatch(/^\d{4} \d{4}$/);
    expect(message?.text).toContain("valem por 15 minutos e só podem ser usados uma vez");
  });

  it("dono, assistente e corretor entram pelo código e continuam conectados", async () => {
    for (const email of [users.owner.email, users.assistant.email, broker.email]) {
      await requestLink(app, mailer, email);
      const jar = new CookieJar();
      const response = await submitCode(jar, email, lastCodeTo(mailer, email));
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe("/painel");
      expect(jar.get(SESSION_COOKIE)).toBeDefined();
      const panel = await browse(app, jar, { url: "/painel/seguranca" });
      expect(panel.statusCode).toBe(200);
      expect(panel.body).toContain(email);
    }
    const rows = await db.select().from(sessions).where(eq(sessions.userId, broker.id));
    expect(rows).toHaveLength(1);
  });

  it("aceita o código sem o espaço e leva ao destino pedido do painel", async () => {
    await requestLink(app, mailer, users.owner.email);
    const code = lastCodeTo(mailer, users.owner.email).replace(" ", "");
    const jar = new CookieJar();
    const response = await submitCode(jar, users.owner.email, code, {
      voltar: "/painel/imoveis",
    });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/painel/imoveis");
  });

  it("destino de outra origem leva ao painel", async () => {
    await requestLink(app, mailer, users.owner.email);
    const jar = new CookieJar();
    const response = await submitCode(
      jar,
      users.owner.email,
      lastCodeTo(mailer, users.owner.email),
      { voltar: "https://outro.example/painel" },
    );
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/painel");
  });

  it("o código vale uma vez só", async () => {
    await requestLink(app, mailer, users.owner.email);
    const code = lastCodeTo(mailer, users.owner.email);
    expect((await submitCode(new CookieJar(), users.owner.email, code)).statusCode).toBe(303);

    const jar = new CookieJar();
    const again = await submitCode(jar, users.owner.email, code);
    expect(again.statusCode).toBe(400);
    expect(again.body).toContain("Código inválido ou vencido");
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("depois de três erros, nem o código certo entra", async () => {
    await requestLink(app, mailer, users.owner.email);
    const code = lastCodeTo(mailer, users.owner.email).replace(" ", "");
    const wrong = code === "00000000" ? "11111111" : "00000000";
    for (let i = 0; i < 3; i++) {
      const response = await submitCode(new CookieJar(), users.owner.email, wrong);
      expect(response.statusCode).toBe(400);
    }
    const jar = new CookieJar();
    const response = await submitCode(jar, users.owner.email, code);
    expect(response.statusCode).toBe(400);
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("recusa o código vencido", async () => {
    await requestLink(app, mailer, users.owner.email);
    const code = lastCodeTo(mailer, users.owner.email);
    await db.update(verifications).set({ expiresAt: new Date(Date.now() - 1000) });
    const jar = new CookieJar();
    const response = await submitCode(jar, users.owner.email, code);
    expect(response.statusCode).toBe(400);
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("o código de uma pessoa não abre a conta de outra", async () => {
    await requestLink(app, mailer, users.owner.email);
    const code = lastCodeTo(mailer, users.owner.email);
    const jar = new CookieJar();
    const response = await submitCode(jar, users.assistant.email, code);
    expect(response.statusCode).toBe(400);
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("e-mail sem acesso recebe a mesma recusa", async () => {
    const jar = new CookieJar();
    const response = await submitCode(jar, "desconhecido@exemplo.test", "12345678");
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Código inválido ou vencido");
    expect(mailer.messages).toHaveLength(0);
  });

  it("guarda o código cifrado, nunca como está no e-mail", async () => {
    await requestLink(app, mailer, users.owner.email);
    const code = lastCodeTo(mailer, users.owner.email).replace(" ", "");
    const rows = await db.select().from(verifications);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.value).not.toContain(code);
  });

  it("recusa o envio sem token CSRF", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/entrar/codigo",
      payload: new URLSearchParams({ email: users.owner.email, codigo: "12345678" }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(response.statusCode).toBe(403);
  });

  it("os endpoints HTTP de código do Better Auth ficam desligados", async () => {
    for (const path of [
      "/api/auth/sign-in/email-otp",
      "/api/auth/email-otp/send-verification-otp",
      "/api/auth/email-otp/check-verification-otp",
      "/api/auth/forget-password/email-otp",
    ]) {
      const response = await browse(app, new CookieJar(), {
        method: "POST",
        url: path,
        json: { email: users.owner.email, otp: "12345678", type: "sign-in" },
      });
      expect(response.statusCode, path).toBe(404);
    }
    expect(mailer.messages).toHaveLength(0);
  });

  it("com sessão aberta, a tela do código leva ao painel", async () => {
    await requestLink(app, mailer, users.owner.email);
    const jar = new CookieJar();
    await submitCode(jar, users.owner.email, lastCodeTo(mailer, users.owner.email));
    const response = await browse(app, jar, { url: "/entrar/codigo" });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/painel");
  });

  it("a entrada leva à tela do código, com o destino", async () => {
    const page = await app.inject({ url: "/entrar?voltar=%2Fpainel%2Fagenda" });
    expect(page.body).toContain('href="/entrar/codigo?voltar=%2Fpainel%2Fagenda"');
  });
});

describe("leitura do código digitado", () => {
  it("aceita só 8 algarismos, com ou sem separadores", () => {
    expect(parseAccessCode("1234 5678")).toBe("12345678");
    expect(parseAccessCode(" 1234-5678 ")).toBe("12345678");
    expect(parseAccessCode("12345678")).toBe("12345678");
    expect(parseAccessCode("1234567")).toBeNull();
    expect(parseAccessCode("123456789")).toBeNull();
    expect(parseAccessCode("1234abcd")).toBeNull();
    expect(parseAccessCode("")).toBeNull();
  });
});
