import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings, users } from "../src/db/schema.js";
import { DEFAULT_COLOR } from "../src/site/settings.js";
import { browse, CookieJar, csrfToken, loginWithLink, nextAddress } from "./auth-helpers.js";
import { createTestApp, resetAuthData, TEST_INSTALL_CODE } from "./helpers.js";

const owner = { name: "Dona Exemplo", email: "dona@imobiliaria-exemplo.test" };
const identity = { siteName: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#8B1E3F" };
const fields = { ...owner, ...identity };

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
      form: { _csrf: csrf, code, ...fields },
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
    expect(panel.body).toContain('<span class="xs muted">dono</span>');
  });

  it("mostra as verificações de ambiente antes do formulário", async () => {
    const response = await app.inject({ url: "/instalar" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toContain('data-check="node" data-status="ok"');
    expect(response.body).toContain('data-check="database" data-status="ok"');
    expect(response.body).toContain('data-check="install_code" data-status="ok"');
    // MEDIA_DIR dos testes fica numa pasta temporária, fora da aplicação.
    expect(response.body).toContain('data-check="storage" data-status="ok"');
    expect(response.body).toContain('name="siteName"');
    expect(response.body).toContain('name="city"');
    expect(response.body).toContain('type="color"');
    expect(response.body).not.toContain("undefined");
  });

  it("usa a cor padrão se a cor gravada no banco for inválida", async () => {
    await db.insert(appSettings).values([
      { key: "site.name", value: "Imobiliária Exemplo" },
      { key: "site.color", value: "red;}body{display:none" },
    ]);

    const theme = await app.inject({ url: "/tema.css" });
    expect(theme.body).toContain(`--brand:${DEFAULT_COLOR}`);
    expect(theme.body).not.toContain("display:none");
  });

  it("exibe no site público o nome, a cidade e a cor informados", async () => {
    const before = await app.inject({ url: "/" });
    expect(before.body).toContain("Instalação em configuração");

    const response = await install(TEST_INSTALL_CODE);
    expect(response.statusCode).toBe(200);

    const home = await app.inject({ url: "/" });
    expect(home.body).toContain('<span class="brand-name">Imobiliária Exemplo</span>');
    expect(home.body).toContain("Imóveis em Cidade Exemplo");
    expect(home.body).toContain('<link rel="stylesheet" href="/tema.css"');
    expect(home.body).not.toContain("Instalação em configuração");

    const theme = await app.inject({ url: "/tema.css" });
    expect(theme.headers["content-type"]).toBe("text/css; charset=utf-8");
    expect(theme.body).toContain("--brand:#8b1e3f");
    expect(theme.body).toContain("--brand-contrast:#ffffff");

    const login = await app.inject({ url: "/entrar" });
    expect(login.body).toContain("<title>Entrar · Imobiliária Exemplo</title>");
  });

  it.each([
    [{ color: "red;}body{display:none" }, "Escolha uma cor no formato #rrggbb."],
    [{ siteName: "   " }, "Informe o nome comercial do site"],
    [{ city: "" }, "Informe a cidade de atuação"],
    [{ email: "nao-e-email" }, "Informe um e-mail válido."],
  ])("recusa dados inválidos (%o) sem criar o dono", async (override, message) => {
    const jar = new CookieJar();
    const csrf = await csrfToken(app, jar, "/instalar");
    const response = await browse(app, jar, {
      method: "POST",
      url: "/instalar",
      form: { _csrf: csrf, code: TEST_INSTALL_CODE, ...fields, ...override },
      remoteAddress: nextAddress(),
    });

    expect(response.statusCode).toBe(400);
    expect(response.body).toContain(message);
    // Mantém o que foi digitado, menos o código.
    expect(response.body).toContain('value="Dona Exemplo"');
    expect(response.body).not.toContain(TEST_INSTALL_CODE);
    expect(await db.select().from(users)).toHaveLength(0);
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
      form: { code: TEST_INSTALL_CODE, ...fields, name: "Outra", email: "outra@exemplo.test" },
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
      payload: new URLSearchParams({ code: TEST_INSTALL_CODE, ...fields }).toString(),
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
        form: { _csrf: csrf, code: `tentativa-${attempt}-errada`, ...fields },
        remoteAddress: "203.0.113.7",
      });
      statuses.push(response.statusCode);
    }

    expect(statuses.slice(0, 5)).toEqual([403, 403, 403, 403, 403]);
    expect(statuses[5]).toBe(429);
  });
});

describe("instalador com problema de ambiente", async () => {
  // MEDIA_DIR dentro de um arquivo: a gravação falha.
  const scratch = mkdtempSync(join(tmpdir(), "ore-instalador-"));
  writeFileSync(join(scratch, "arquivo"), "x");
  const { app, db } = await createTestApp({ MEDIA_DIR: join(scratch, "arquivo", "fotos") });
  afterAll(() => app.close());
  beforeEach(() => resetAuthData(db));

  it("bloqueia a instalação e diz o que corrigir", async () => {
    const jar = new CookieJar();
    const page = await browse(app, jar, { url: "/instalar" });
    expect(page.statusCode).toBe(503);
    expect(page.body).toContain('data-check="storage" data-status="error"');
    expect(page.body).toContain("MEDIA_DIR aponta para um arquivo");
    expect(page.body).not.toContain(scratch);
    expect(page.body).not.toContain('name="code"');

    const csrf = await csrfToken(app, jar, "/entrar");
    const response = await browse(app, jar, {
      method: "POST",
      url: "/instalar",
      form: { _csrf: csrf, code: TEST_INSTALL_CODE, ...fields },
      remoteAddress: nextAddress(),
    });
    expect(response.statusCode).toBe(503);
    expect(await db.select().from(users)).toHaveLength(0);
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
      form: { _csrf: csrf, code: "qualquer-codigo-1", ...fields },
    });
    expect(response.statusCode).toBe(403);
    expect(await db.select().from(users)).toHaveLength(0);
  });
});
