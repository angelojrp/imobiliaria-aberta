import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { browse, loginWithLink, type SeededUsers, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

describe("páginas de acesso e scripts", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    users = await seedUsers(db);
  });

  it("mostra a tela de entrada com passkey e link por e-mail, sem script inline", async () => {
    const response = await app.inject({ url: "/entrar" });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("data-passkey-login");
    expect(response.body).toContain('action="/entrar/link"');
    expect(response.body).toContain('name="_csrf"');
    expect(response.body).toMatch(/<script src="\/assets\/passkey.js" defer><\/script>/);
    expect(response.body).not.toMatch(/<script>(?!<\/script>)/);
  });

  it("mostra mensagem fixa para link inválido, sem refletir a URL", async () => {
    const response = await app.inject({
      url: "/entrar?error=INVALID_TOKEN&error_description=%3Cb%3Einjetado%3C%2Fb%3E",
    });

    expect(response.body).toContain("expirou ou já foi usado");
    expect(response.body).not.toContain("injetado");
  });

  it("leva quem já entrou direto ao painel", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const response = await browse(app, jar, { url: "/entrar" });

    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/painel");
  });

  it("recusa a confirmação sem token válido", async () => {
    const response = await app.inject({ url: "/entrar/confirmar?token=%3Cscript%3E" });
    expect(response.statusCode).toBe(400);
  });

  it.each(["/assets/passkey.js", "/assets/simplewebauthn-browser.js"])(
    "serve %s como JavaScript",
    async (url) => {
      const response = await app.inject({ url });

      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toBe("text/javascript; charset=utf-8");
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
    },
  );

  it("não serve outros arquivos de assets", async () => {
    const response = await app.inject({ url: "/assets/../package.json" });
    expect(response.statusCode).toBe(404);
  });
});
