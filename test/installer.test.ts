import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings, sessions, users } from "../src/db/schema.js";
import { DEFAULT_COLOR } from "../src/site/settings.js";
import {
  ageInstallation,
  browse,
  CookieJar,
  csrfFrom,
  csrfToken,
  loginWithLink,
  loginWithPasskey,
  nextAddress,
  registerPasskey,
  SESSION_COOKIE,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, TEST_INSTALL_CODE } from "./helpers.js";

const EMAIL_MISSING =
  "E-mail de envio não configurado: o cliente não recebe confirmação, o corretor não recebe aviso e o link de acesso não sai";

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

  it("cria o dono, abre a sessão e pede a passkey, sem enviar e-mail", async () => {
    const jar = new CookieJar();
    const response = await install(TEST_INSTALL_CODE, jar);

    expect(response.statusCode).toBe(200);
    const [created] = await db.select().from(users).where(eq(users.email, owner.email));
    expect(created?.role).toBe("owner");
    expect(mailer.messages).toHaveLength(0);
    // A sessão já está aberta e a página pede o cadastro da passkey.
    expect(jar.get(SESSION_COOKIE)).toBeDefined();
    expect(response.body).toContain("Cadastre a digital ou o rosto deste aparelho");
    // Depois da passkey, a etapa opcional do e-mail de envio (#107).
    expect(response.body).toContain('data-passkey-next="/instalar/email"');
    expect(response.body).toContain('src="/assets/passkey.js');
    // Com e-mail de envio configurado, sem o aviso.
    expect(response.body).not.toContain("data-email-missing");

    const authenticator = await registerPasskey(app, jar);
    const passkeyJar = await loginWithPasskey(app, authenticator);
    const panel = await browse(app, passkeyJar, { url: "/painel/seguranca" });
    expect(panel.statusCode).toBe(200);
    expect(panel.body).toContain("<span data-role>dono</span>");
    expect(panel.body).not.toContain("data-email-missing");
    expect(mailer.messages).toHaveLength(0);

    // O link por e-mail continua valendo como recuperação.
    const linkJar = await loginWithLink(app, mailer, owner.email);
    expect((await browse(app, linkJar, { url: "/painel" })).statusCode).toBe(200);
  });

  it("explica o que fazer quando o navegador não aceita passkey", async () => {
    const page = await app.inject({ url: "/instalar" });
    // Revelado por assets/passkey.js antes de criar o dono.
    expect(page.body).toContain("data-passkey-unsupported hidden");
    expect(page.body).toContain("Este navegador não aceita a entrada com a digital ou o rosto.");
    expect(page.body).toContain("<noscript>");

    const response = await install(TEST_INSTALL_CODE);
    expect(response.body).toContain("data-passkey-unsupported hidden");
    expect(response.body).toContain("faça o cadastro em Painel › Minha conta");
    // Sem passkey, segue para a etapa opcional do e-mail de envio, que leva ao painel.
    expect(response.body).toContain('href="/instalar/email"');
  });

  it("não expõe por HTTP a abertura de sessão do instalador", async () => {
    await install(TEST_INSTALL_CODE);
    const [created] = await db.select().from(users).where(eq(users.email, owner.email));
    for (const url of ["/api/auth/open-owner-session", "/api/auth/openOwnerSession"]) {
      const jar = new CookieJar();
      const response = await browse(app, jar, {
        method: "POST",
        url,
        json: { userId: created?.id },
      });
      expect(response.statusCode).toBe(404);
      expect(jar.get(SESSION_COOKIE)).toBeUndefined();
    }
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

  it("recusa código errado sem criar usuário nem abrir sessão", async () => {
    const jar = new CookieJar();
    const response = await install("codigo-errado-0000", jar);
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();

    expect(response.statusCode).toBe(403);
    expect(response.body).toContain("Código de instalação incorreto");
    expect(await db.select().from(users)).toHaveLength(0);
    expect(mailer.messages).toHaveLength(0);
  });

  it("fecha depois da primeira passkey", async () => {
    const jar = new CookieJar();
    await install(TEST_INSTALL_CODE, jar);
    await registerPasskey(app, jar);

    const page = await app.inject({ url: "/instalar" });
    expect(page.statusCode).toBe(404);
    expect(page.body).not.toContain('name="code"');

    const again = await browse(app, new CookieJar(), {
      method: "POST",
      url: "/instalar",
      form: { code: TEST_INSTALL_CODE, ...fields, name: "Outra", email: "outra@exemplo.test" },
    });
    expect(again.statusCode).toBe(403); // sem CSRF
    expect(await db.select().from(users)).toHaveLength(1);
  });

  async function resume(code: string, jar = new CookieJar()) {
    const csrf = await csrfToken(app, jar, "/instalar");
    return browse(app, jar, {
      method: "POST",
      url: "/instalar/retomar",
      form: { _csrf: csrf, code },
      remoteAddress: nextAddress(),
    });
  }

  it("retoma com o código antes da passkey, sem criar outro dono", async () => {
    await install(TEST_INSTALL_CODE);

    // Outro navegador (a sessão inicial não abriu ou a página fechou).
    const page = await app.inject({ url: "/instalar" });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("a entrada com a digital ou o rosto (passkey) ainda não");
    expect(page.body).toContain('action="/instalar/retomar"');
    // A retomada só pede o código: nada dos dados do dono nem do site.
    expect(page.body).not.toContain('name="email"');
    expect(page.body).not.toContain(owner.email);

    const wrongJar = new CookieJar();
    const wrong = await resume("codigo-errado-0000", wrongJar);
    expect(wrong.statusCode).toBe(403);
    expect(wrong.body).toContain("Código de instalação incorreto");
    expect(wrongJar.get(SESSION_COOKIE)).toBeUndefined();

    const jar = new CookieJar();
    const response = await resume(TEST_INSTALL_CODE, jar);
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Cadastre a digital ou o rosto deste aparelho");
    expect(jar.get(SESSION_COOKIE)).toBeDefined();
    expect(await db.select().from(users)).toHaveLength(1);

    const authenticator = await registerPasskey(app, jar);
    const passkeyJar = await loginWithPasskey(app, authenticator);
    expect((await browse(app, passkeyJar, { url: "/painel" })).statusCode).toBe(200);

    // Com a passkey cadastrada, a retomada fecha.
    expect((await app.inject({ url: "/instalar" })).statusCode).toBe(404);
    const late = await browse(app, new CookieJar(), {
      method: "POST",
      url: "/instalar/retomar",
      form: { code: TEST_INSTALL_CODE },
    });
    expect(late.statusCode).toBe(403); // sem CSRF, e o formulário não existe mais
  });

  it("retoma a sessão do dono criado pelo instalador, não a de outro dono", async () => {
    await install(TEST_INSTALL_CODE);
    const [created] = await db.select().from(users).where(eq(users.email, owner.email));
    // Outro dono com data de criação mais antiga não muda quem a retomada abre (#147).
    await db.insert(users).values({
      id: "00000000-0000-4000-8000-000000000001",
      name: "Outro Dono",
      email: "outro-dono@imobiliaria-exemplo.test",
      role: "owner",
      emailVerified: false,
      createdAt: new Date("2020-01-01T00:00:00Z"),
      updatedAt: new Date("2020-01-01T00:00:00Z"),
    });
    await db.delete(sessions);

    const response = await resume(TEST_INSTALL_CODE, new CookieJar());
    expect(response.statusCode).toBe(200);
    const opened = await db.select({ userId: sessions.userId }).from(sessions);
    expect(opened.map((item) => item.userId)).toEqual([created?.id]);
  });

  it("não retoma passado o prazo da instalação", async () => {
    await install(TEST_INSTALL_CODE);
    await ageInstallation(db, 25);

    const page = await app.inject({ url: "/instalar" });
    expect(page.statusCode).toBe(404);
    expect(page.body).not.toContain('name="code"');
  });

  it("recusa a retomada sem token CSRF", async () => {
    await install(TEST_INSTALL_CODE);
    const response = await app.inject({
      method: "POST",
      url: "/instalar/retomar",
      payload: new URLSearchParams({ code: TEST_INSTALL_CODE }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(response.statusCode).toBe(403);
    expect(response.headers["set-cookie"] ?? "").not.toContain(SESSION_COOKIE);
  });

  it("a retomada antes da instalação volta para o formulário", async () => {
    const jar = new CookieJar();
    const csrf = await csrfToken(app, jar, "/instalar");
    const response = await browse(app, jar, {
      method: "POST",
      url: "/instalar/retomar",
      form: { _csrf: csrf, code: TEST_INSTALL_CODE },
      remoteAddress: nextAddress(),
    });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/instalar");
    expect(await db.select().from(users)).toHaveLength(0);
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
  const scratch = mkdtempSync(join(tmpdir(), "imobiliaria-aberta-instalador-"));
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

describe("produção sem e-mail de envio", async () => {
  // Sem SMTP_*: a aplicação inicia em produção com o envio real (desligado).
  const { app, db } = await createTestApp(
    {
      NODE_ENV: "production",
      SMTP_HOST: undefined,
      SMTP_USER: undefined,
      SMTP_PASSWORD: undefined,
      SMTP_FROM: undefined,
    },
    { configMailer: true },
  );
  afterAll(() => app.close());
  beforeEach(() => resetAuthData(db));

  it("inicia, recomenda o e-mail no diagnóstico e instala com passkey", async () => {
    expect(app.mailer.isConfigured()).toBe(false);
    const jar = new CookieJar();
    const page = await browse(app, jar, { url: "/instalar" });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('data-check="smtp" data-status="warning"');
    expect(page.body).toContain('name="code"');

    const response = await browse(app, jar, {
      method: "POST",
      url: "/instalar",
      form: { _csrf: csrfFrom(page.body), code: TEST_INSTALL_CODE, ...fields },
      remoteAddress: nextAddress(),
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Cadastre a digital ou o rosto deste aparelho");
    expect(response.body).toContain(EMAIL_MISSING);
    expect(response.body).toContain("Configure também o e-mail de envio");

    const authenticator = await registerPasskey(app, jar);
    const passkeyJar = await loginWithPasskey(app, authenticator);
    const panel = await browse(app, passkeyJar, { url: "/painel" });
    expect(panel.statusCode).toBe(200);
    // Na instalação nova, o aviso é um passo do "Deixe o site pronto" (#274).
    expect(panel.body).toContain('data-setup-todo="email"');
    expect(panel.body).not.toContain("data-email-missing");
  });

  it("avisa na tela de entrada que o link por e-mail não chega", async () => {
    const page = await app.inject({ url: "/entrar" });
    expect(page.body).toContain("o link não chega");
  });
});

describe("aviso de e-mail de envio no painel", async () => {
  // O mailer falso diz que não há e-mail de envio, mas guarda os links para os testes entrarem.
  const { app, db, mailer } = await createTestApp({}, { emailConfigured: false });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
  });

  it("aparece só para o dono, em todas as telas do painel", async () => {
    const seeded = await seedUsers(db);
    const ownerJar = await loginWithLink(app, mailer, seeded.owner.email);
    for (const url of ["/painel/imoveis", "/painel/seguranca"]) {
      const page = await browse(app, ownerJar, { url });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain(EMAIL_MISSING);
    }

    const assistantJar = await loginWithLink(app, mailer, seeded.assistant.email);
    const assistantPanel = await browse(app, assistantJar, { url: "/painel" });
    expect(assistantPanel.statusCode).toBe(200);
    expect(assistantPanel.body).not.toContain(EMAIL_MISSING);
  });

  it("avisa o dono que o convite não foi enviado por e-mail", async () => {
    const seeded = await seedUsers(db);
    const jar = await loginWithLink(app, mailer, seeded.owner.email);
    mailer.messages.length = 0;
    const page = await browse(app, jar, { url: "/painel/seguranca" });
    const response = await browse(app, jar, {
      method: "POST",
      url: "/painel/seguranca/usuarios",
      form: {
        _csrf: csrfFrom(page.body),
        name: "Pessoa Exemplo",
        email: "pessoa@imobiliaria-exemplo.test",
        role: "assistant",
      },
    });
    expect(response.headers.location).toBe("/painel/seguranca/usuarios?aviso=convite-sem-email");
    expect(mailer.messages).toHaveLength(0);
  });
});
