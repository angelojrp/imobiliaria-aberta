import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { passkeys, sessions } from "../src/db/schema.js";
import {
  browse,
  CookieJar,
  loginWithLink,
  loginWithPasskey,
  registerPasskey,
  SESSION_COOKIE,
  type SeededUsers,
  SoftAuthenticator,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

/** Pede as opções de cadastro e envia a resposta do autenticador. */
async function register(
  app: Awaited<ReturnType<typeof createTestApp>>["app"],
  jar: CookieJar,
  authenticator: SoftAuthenticator,
) {
  const options = await browse(app, jar, { url: "/api/auth/passkey/generate-register-options" });
  const response = await browse(app, jar, {
    method: "POST",
    url: "/api/auth/passkey/verify-registration",
    json: { response: authenticator.register(options.json()), name: "Chave sem PIN" },
  });
  return { options: options.json(), response };
}

/** Pede as opções de entrada e envia a resposta do autenticador num navegador novo. */
async function authenticate(
  app: Awaited<ReturnType<typeof createTestApp>>["app"],
  authenticator: SoftAuthenticator,
) {
  const jar = new CookieJar();
  const options = await browse(app, jar, {
    url: "/api/auth/passkey/generate-authenticate-options",
  });
  const response = await browse(app, jar, {
    method: "POST",
    url: "/api/auth/passkey/verify-authentication",
    json: { response: authenticator.authenticate(options.json()) },
  });
  return { options: options.json(), response, jar };
}

describe("verificação da pessoa na passkey (#580)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  let owner: CookieJar;
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
    owner = await loginWithLink(app, mailer, users.owner.email);
  });

  it("recusa o cadastro sem a verificação e não grava a passkey", async () => {
    const key = new SoftAuthenticator();
    key.userVerified = false;
    const { options, response } = await register(app, owner, key);

    expect(options.authenticatorSelection.userVerification).toBe("required");
    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe("PASSKEY_UNVERIFIED");
    expect(await db.select().from(passkeys)).toHaveLength(0);
  });

  it("recusa a entrada sem a verificação e não abre sessão", async () => {
    const key = await registerPasskey(app, owner);
    const before = await db.select().from(sessions);
    key.userVerified = false;
    const { options, response, jar } = await authenticate(app, key);

    expect(options.userVerification).toBe("required");
    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe("PASSKEY_UNVERIFIED");
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
    expect(await db.select().from(sessions)).toHaveLength(before.length);
  });

  it("aceita o cadastro e a entrada com a verificação", async () => {
    const key = await registerPasskey(app, owner);

    expect((await loginWithPasskey(app, key)).get(SESSION_COOKIE)).toBeDefined();
  });

  it("deixa a resposta ilegível para a biblioteca recusar", async () => {
    const jar = new CookieJar();
    await browse(app, jar, { url: "/api/auth/passkey/generate-authenticate-options" });
    const response = await browse(app, jar, {
      method: "POST",
      url: "/api/auth/passkey/verify-authentication",
      json: { response: { id: "inexistente", response: { authenticatorData: "!!" } } },
    });

    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(response.json().code).not.toBe("PASSKEY_UNVERIFIED");
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("mostra na entrada a explicação escondida, que leva ao link por e-mail", async () => {
    const page = await app.inject({ url: "/entrar" });
    const help = page.body.match(/<div[^>]*data-passkey-unverified[\s\S]*?<\/div>/)?.[0] ?? "";

    expect(help).toMatch(/^<div[^>]*\shidden[\s=>]/);
    // .alert define display: sem a regra própria, o hidden não esconde a explicação.
    const css = readFileSync(new URL("../assets/site.css", import.meta.url), "utf8");
    expect(css).toMatch(/\[data-passkey-unverified\]\[hidden\] \{\s*display: none;/);
    expect(help).toContain("sem PIN");
    expect(help).toContain('href="#entrar-por-email"');
    expect(page.body).toContain('id="entrar-por-email"');
  });

  it("explica o cadastro em Minha conta", async () => {
    const page = await browse(app, owner, { url: "/painel/seguranca" });

    expect(page.body).toContain("data-passkey-unverified");
    expect(page.body).toContain("Crie um PIN na chave");
  });
});

describe("explicação da passkey sem e-mail de envio (#580)", async () => {
  const { app } = await createTestApp({}, { emailConfigured: false });
  afterAll(() => app.close());

  it("diz como recuperar o acesso", async () => {
    const page = await app.inject({ url: "/entrar" });
    const help = page.body.match(/<div[^>]*data-passkey-unverified[\s\S]*?<\/div>/)?.[0] ?? "";

    expect(help).toContain("o link não chega");
    expect(help).toContain("crie um PIN na chave");
    expect(help).toContain("quem cuida da hospedagem");
    expect(help).toContain("perdi-meu-celular.md#não-tenho-nenhum-dos-dois");
    expect(help).not.toContain('href="#entrar-por-email"');
  });
});
