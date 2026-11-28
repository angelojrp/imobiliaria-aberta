import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { users } from "../src/db/schema.js";
import { browse, CookieJar, csrfToken, loginWithLink, nextAddress } from "./auth-helpers.js";
import { createTestApp, resetAuthData, TEST_INSTALL_CODE } from "./helpers.js";

const owner = { name: "Dona Exemplo", email: "dona@imobiliaria-exemplo.test" };

describe("instalador", async () => {
  const { app, db, mailer } = await createTestApp();
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
  });

  async function install(code: string, jar = new CookieJar()) {
    const csrf = await csrfToken(app, jar, "/instalar");
    return browse(app, jar, {
      method: "POST",
      url: "/instalar",
      form: { _csrf: csrf, code, ...owner },
      remoteAddress: nextAddress(),
    });
  }

  it("cria o primeiro dono com o código de instalação e envia o link", async () => {
    const response = await install(TEST_INSTALL_CODE);

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Enviamos um link de acesso");
    const [created] = await db.select().from(users).where(eq(users.email, owner.email));
    expect(created?.role).toBe("owner");

    const jar = await loginWithLink(app, mailer, owner.email);
    const panel = await browse(app, jar, { url: "/painel" });
    expect(panel.body).toContain("(dono)");
  });

  it("recusa código errado sem criar usuário", async () => {
    const response = await install("codigo-errado-0000");

    expect(response.statusCode).toBe(403);
    expect(response.body).toContain("Código de instalação incorreto");
    expect(await db.select().from(users)).toHaveLength(0);
    expect(mailer.messages).toHaveLength(0);
  });

  it("fecha depois da instalação", async () => {
    await install(TEST_INSTALL_CODE);

    const page = await app.inject({ url: "/instalar" });
    expect(page.statusCode).toBe(404);

    const again = await browse(app, new CookieJar(), {
      method: "POST",
      url: "/instalar",
      form: { code: TEST_INSTALL_CODE, name: "Outra", email: "outra@exemplo.test" },
    });
    expect(again.statusCode).toBe(403); // sem CSRF
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it("não cria dois donos em instalações simultâneas", async () => {
    const results = await Promise.all([install(TEST_INSTALL_CODE), install(TEST_INSTALL_CODE)]);

    expect(results.map((item) => item.statusCode).sort()).toEqual([200, 404]);
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it("recusa o envio sem token CSRF", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/instalar",
      payload: new URLSearchParams({ code: TEST_INSTALL_CODE, ...owner }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });

    expect(response.statusCode).toBe(403);
    expect(await db.select().from(users)).toHaveLength(0);
  });

  it("limita as tentativas de código", async () => {
    const jar = new CookieJar();
    const csrf = await csrfToken(app, jar, "/instalar");
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      const response = await browse(app, jar, {
        method: "POST",
        url: "/instalar",
        form: { _csrf: csrf, code: `tentativa-${attempt}-errada`, ...owner },
        remoteAddress: "203.0.113.7",
      });
      statuses.push(response.statusCode);
    }

    expect(statuses.slice(0, 5)).toEqual([403, 403, 403, 403, 403]);
    expect(statuses[5]).toBe(429);
  });
});

describe("instalador sem INSTALL_CODE", async () => {
  const { app, db } = await createTestApp({ INSTALL_CODE: undefined });
  afterAll(() => app.close());
  beforeEach(() => resetAuthData(db));

  it("explica como definir o código e não aceita instalação", async () => {
    const jar = new CookieJar();
    const page = await browse(app, jar, { url: "/instalar" });
    expect(page.body).toContain("INSTALL_CODE");
    expect(page.body).not.toContain('name="code"');

    const csrf = await csrfToken(app, jar, "/entrar");
    const response = await browse(app, jar, {
      method: "POST",
      url: "/instalar",
      form: { _csrf: csrf, code: "qualquer-codigo-1", ...owner },
    });
    expect(response.statusCode).toBe(403);
    expect(await db.select().from(users)).toHaveLength(0);
  });
});
