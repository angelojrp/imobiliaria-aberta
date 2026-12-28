import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { decryptSecret, EMAIL_SETTINGS_KEY } from "../src/auth/email-settings.js";
import type { AppMailer } from "../src/auth/mailer.js";
import { appSettings } from "../src/db/schema.js";
import {
  browse,
  CookieJar,
  csrfFrom,
  csrfToken,
  loginWithLink,
  nextAddress,
  SESSION_COOKIE,
  seedUsers,
} from "./auth-helpers.js";
import { CapturingTransport, createTestApp, resetAuthData, TEST_INSTALL_CODE } from "./helpers.js";

const AUTH_SECRET = "test-secret-0123456789abcdef0123456789";
const PASSWORD = "senha-ficticia-Xy7#2026";
const owner = { name: "Dona Exemplo", email: "dona@imobiliaria-exemplo.test" };
const identity = { siteName: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#8B1E3F" };
const smtp = {
  email: "painel@imobiliaria-exemplo.test",
  password: PASSWORD,
  host: "mail.imobiliaria-exemplo.test",
  port: "587",
  user: "envio-painel",
  senderName: "Atendimento Exemplo",
};
const FROM = "Atendimento Exemplo <painel@imobiliaria-exemplo.test>";

function logCollector() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  return { lines, stream };
}

/** Instala o site e devolve o navegador com a sessão do dono aberta pelo instalador. */
async function installOwner(app: Awaited<ReturnType<typeof createTestApp>>["app"]) {
  const jar = new CookieJar();
  const csrf = await csrfToken(app, jar, "/instalar");
  const response = await browse(app, jar, {
    method: "POST",
    url: "/instalar",
    form: { _csrf: csrf, code: TEST_INSTALL_CODE, ...owner, ...identity },
    remoteAddress: nextAddress(),
  });
  if (response.statusCode !== 200 || !jar.get(SESSION_COOKIE)) {
    throw new Error(`/instalar respondeu ${response.statusCode}`);
  }
  return { jar, page: response };
}

async function storedRow(db: Awaited<ReturnType<typeof createTestApp>>["db"]) {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, EMAIL_SETTINGS_KEY));
  return row?.value;
}

describe("e-mail de envio pelo painel", async () => {
  const transport = new CapturingTransport();
  const { lines, stream } = logCollector();
  const { app, db } = await createTestApp(
    { LOG_LEVEL: "info" },
    { smtpTransport: transport.factory, logStream: stream },
  );
  const email = app.mailer as AppMailer;
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    await email.load();
    transport.sent.length = 0;
    transport.fail = undefined;
    lines.length = 0;
  });

  async function submit(jar: CookieJar, form: Record<string, string>, remoteAddress?: string) {
    const csrf = await csrfToken(app, jar, "/painel/email");
    return browse(app, jar, {
      method: "POST",
      url: "/painel/email",
      form: { _csrf: csrf, ...form },
      remoteAddress: remoteAddress ?? nextAddress(),
    });
  }

  it("configura pelo teste, cifra a senha e o link de acesso passa a funcionar na hora", async () => {
    const { jar } = await installOwner(app);
    expect(email.isConfigured()).toBe(false);

    const before = await browse(app, jar, { url: "/painel/email" });
    expect(before.statusCode).toBe(200);
    expect(before.body).toContain("Não configurado");
    expect(before.body).toContain("Testar e salvar");
    expect(before.body).toContain('aria-current="page"');

    // Antes da configuração, o pedido de link não sai.
    const loginJar = new CookieJar();
    let csrf = await csrfToken(app, loginJar, "/entrar");
    await browse(app, loginJar, {
      method: "POST",
      url: "/entrar/link",
      form: { _csrf: csrf, email: owner.email },
      remoteAddress: nextAddress(),
    });
    expect(transport.sent).toHaveLength(0);

    const response = await submit(jar, smtp);
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/painel/email?aviso=email-configurado");

    // O e-mail de teste foi para o dono, com os dados informados.
    expect(transport.sent).toHaveLength(1);
    const [test] = transport.sent;
    expect(test?.message.to).toBe(owner.email);
    expect(test?.message.from).toBe(FROM);
    expect(test?.settings).toMatchObject({ host: smtp.host, port: 587, user: smtp.user });
    expect(email.isConfigured()).toBe(true);

    // A senha fica cifrada no banco e abre com o AUTH_SECRET.
    const row = await storedRow(db);
    expect(row).toBeDefined();
    expect(row).not.toContain(PASSWORD);
    const stored = JSON.parse(row ?? "{}") as { password: string; host: string };
    expect(stored.host).toBe(smtp.host);
    expect(decryptSecret(stored.password, AUTH_SECRET)).toBe(PASSWORD);

    // A tela mostra "Já há uma senha definida", nunca a senha, e o aviso fixo some.
    const after = await browse(app, jar, { url: "/painel/email?aviso=email-configurado" });
    expect(after.body).toContain("E-mail de teste enviado e configuração salva.");
    expect(after.body).toContain("senha definida");
    expect(after.body).toContain(`value="${smtp.host}"`);
    expect(after.body).not.toContain(PASSWORD);
    expect(after.body).not.toContain("data-email-missing");

    // A troca fica no log, sem a senha.
    const log = lines.join("");
    expect(log).toContain("e-mail de envio: configuração alterada pelo painel");
    expect(log).not.toContain(PASSWORD);

    // Sem reiniciar: o link de acesso sai pelo e-mail de envio novo.
    csrf = await csrfToken(app, loginJar, "/entrar");
    await browse(app, loginJar, {
      method: "POST",
      url: "/entrar/link",
      form: { _csrf: csrf, email: owner.email },
      remoteAddress: nextAddress(),
    });
    const link = transport.lastLinkTo(owner.email);
    expect(link?.pathname).toBe("/entrar/confirmar");
    expect(lines.join("")).not.toContain(PASSWORD);
  });

  it("só com e-mail e senha, deduz o servidor, a porta, o usuário e o remetente", async () => {
    const { jar } = await installOwner(app);
    const address = "Painel@Imobiliaria-Exemplo.test";
    expect((await submit(jar, { email: address, password: PASSWORD })).statusCode).toBe(303);
    expect(transport.sent[0]?.settings).toMatchObject({
      host: "smtp.imobiliaria-exemplo.test",
      port: 587,
      user: address,
    });
    expect(transport.sent[0]?.message.from).toBe(`Imobiliária Exemplo <${address}>`);

    // O deduzido volta em branco: trocar só o e-mail troca o servidor e o usuário.
    const page = await browse(app, jar, { url: "/painel/email" });
    expect(page.body).toContain(`value="${address}"`);
    expect(page.body).toContain("Envia por smtp.imobiliaria-exemplo.test, porta 587");
    expect(page.body).not.toContain('value="smtp.imobiliaria-exemplo.test"');
    expect(page.body).not.toContain('<details class="fold" open');
    const kept = await submit(jar, { email: address, password: "", port: "465" });
    expect(kept.statusCode).toBe(303);
    const other = { email: "painel@outro.test", password: "outra-senha-ficticia" };
    expect((await submit(jar, other)).statusCode).toBe(303);
    expect(transport.sent.at(-1)?.settings).toMatchObject({
      host: "smtp.outro.test",
      user: "painel@outro.test",
    });
  });

  it("servidor sugerido que não existe: mostra o que foi tentado e abre o Avançado", async () => {
    const { jar } = await installOwner(app);
    transport.fail = "EDNS";
    const response = await submit(jar, { email: "painel@outro.test", password: PASSWORD });
    expect(response.statusCode).toBe(422);
    expect(response.body).toContain("Tentamos smtp.outro.test, porta 587.");
    expect(response.body).toContain('<details class="fold" open');
    expect(response.body).toContain('value="painel@outro.test"');
    expect(response.body).not.toContain(PASSWORD);
    expect(await storedRow(db)).toBeUndefined();
  });

  it("não grava nada quando o e-mail de teste falha", async () => {
    const { jar } = await installOwner(app);
    transport.fail = "EAUTH";

    const response = await submit(jar, smtp);
    expect(response.statusCode).toBe(422);
    expect(response.body).toContain("O servidor recusou o usuário ou a senha.");
    expect(response.body).not.toContain(PASSWORD);
    expect(response.body).toContain(`value="${smtp.host}"`);
    expect(await storedRow(db)).toBeUndefined();
    expect(email.isConfigured()).toBe(false);
    const log = lines.join("");
    expect(log).toContain("EAUTH");
    expect(log).not.toContain(PASSWORD);
    expect(log).not.toContain(owner.email);
  });

  it("aceita só as portas 465 e 587 e confere os campos", async () => {
    const { jar } = await installOwner(app);
    for (const port of ["25", "2525", "abc"]) {
      const response = await submit(jar, { ...smtp, port });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Escolha a porta 465 ou 587.");
    }
    const invalid = await submit(jar, {
      ...smtp,
      host: "https://smtp.exemplo.test:25",
      user: "painel\r\nBcc",
      senderName: "Nome\r\nBcc: outro@exemplo.test",
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain("Informe o servidor desse e-mail");
    expect(invalid.body).toContain("Informe o usuário em uma linha só.");
    expect(invalid.body).toContain("Use um nome sem parênteses");
    for (const email of ["", "painel", "a@b.test, c@d.test", "a@b.test\r\nBcc: c@d.test"]) {
      const response = await submit(jar, { ...smtp, email });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Informe o e-mail completo");
    }
    const noPassword = await submit(jar, { ...smtp, password: "" });
    expect(noPassword.statusCode).toBe(400);
    expect(noPassword.body).toContain("Informe a senha da caixa de e-mail.");
    expect(transport.sent).toHaveLength(0);
    expect(await storedRow(db)).toBeUndefined();
  });

  it("mantém a senha gravada quando o campo fica em branco", async () => {
    const { jar } = await installOwner(app);
    expect((await submit(jar, smtp)).statusCode).toBe(303);
    const response = await submit(jar, { ...smtp, port: "465", password: "" });
    expect(response.statusCode).toBe(303);
    expect(transport.sent.at(-1)?.settings).toMatchObject({ port: 465, password: PASSWORD });
    const stored = JSON.parse((await storedRow(db)) ?? "{}") as { port: number; password: string };
    expect(stored.port).toBe(465);
    expect(decryptSecret(stored.password, AUTH_SECRET)).toBe(PASSWORD);
  });

  it("não envia a senha gravada a outro servidor ou usuário", async () => {
    const { jar } = await installOwner(app);
    expect((await submit(jar, smtp)).statusCode).toBe(303);
    const sent = transport.sent.length;
    for (const change of [
      { host: "smtp.outro.test" },
      { user: "outro@exemplo.test" },
      // Em branco, o servidor e o usuário saem do e-mail: também são outros.
      { email: "painel@outro.test", host: "" },
      { user: "" },
    ]) {
      const response = await submit(jar, { ...smtp, ...change, password: "" });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Informe a senha da caixa de e-mail.");
    }
    expect(transport.sent).toHaveLength(sent);
  });

  it("exige o token CSRF e limita os envios de teste", async () => {
    const { jar } = await installOwner(app);
    const noCsrf = await browse(app, jar, {
      method: "POST",
      url: "/painel/email",
      form: smtp,
      remoteAddress: nextAddress(),
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(transport.sent).toHaveLength(0);

    transport.fail = "ECONNECTION";
    const address = nextAddress();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      statuses.push((await submit(jar, smtp, address)).statusCode);
    }
    expect(statuses.slice(0, 5)).toEqual([422, 422, 422, 422, 422]);
    expect(statuses[5]).toBe(429);
  });

  it("pede a senha de novo quando o AUTH_SECRET muda", async () => {
    const { jar } = await installOwner(app);
    expect((await submit(jar, smtp)).statusCode).toBe(303);

    const other = new CapturingTransport();
    const changed = await createTestApp(
      { AUTH_SECRET: "outro-segredo-0123456789abcdef0123456789" },
      { smtpTransport: other.factory },
    );
    try {
      expect(changed.app.mailer.isConfigured()).toBe(false);
      const status = (changed.app.mailer as AppMailer).status();
      expect(status).toMatchObject({
        source: "none",
        passwordSet: false,
        passwordUnreadable: true,
      });
      expect(status.settings?.host).toBe(smtp.host);
    } finally {
      await changed.app.close();
    }
  });

  it("instalador: etapa opcional depois da passkey, com 'Pular por enquanto'", async () => {
    const { jar, page } = await installOwner(app);
    expect(page.body).toContain('data-passkey-next="/instalar/email"');
    expect(page.body).toContain('href="/instalar/email"');

    const step = await browse(app, jar, { url: "/instalar/email" });
    expect(step.statusCode).toBe(200);
    expect(step.body).toContain("4. Configure o e-mail de envio (opcional)");
    expect(step.body).toContain("Pular por enquanto");
    expect(step.body).toContain('href="/painel"');
    expect(step.body).toContain('action="/instalar/email"');

    const response = await browse(app, jar, {
      method: "POST",
      url: "/instalar/email",
      form: { _csrf: csrfFrom(step.body), ...smtp },
      remoteAddress: nextAddress(),
    });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/instalar/email?pronto=1");
    expect(transport.sent[0]?.message.to).toBe(owner.email);
    expect(email.isConfigured()).toBe(true);

    const done = await browse(app, jar, { url: "/instalar/email?pronto=1" });
    expect(done.body).toContain("E-mail de teste enviado e configuração salva.");
    expect(done.body).not.toContain(PASSWORD);
  });

  it("instalador: sem sessão do dono, a etapa não abre nem grava", async () => {
    // Antes da instalação, volta ao /instalar.
    const before = await app.inject({ url: "/instalar/email" });
    expect(before.statusCode).toBe(303);
    expect(before.headers.location).toBe("/instalar");

    await installOwner(app);
    const anonymous = new CookieJar();
    const page = await browse(app, anonymous, { url: "/instalar/email" });
    expect(page.statusCode).toBe(303);
    expect(page.headers.location).toMatch(/^\/entrar(\?|$)/);
    const csrf = await csrfToken(app, anonymous, "/entrar");
    const response = await browse(app, anonymous, {
      method: "POST",
      url: "/instalar/email",
      form: { _csrf: csrf, ...smtp },
      remoteAddress: nextAddress(),
    });
    expect(response.statusCode).toBe(401);
    expect(transport.sent).toHaveLength(0);
    expect(await storedRow(db)).toBeUndefined();
  });
});

describe("e-mail de envio definido pela hospedagem", async () => {
  const transport = new CapturingTransport();
  const { app, db } = await createTestApp(
    {
      SMTP_HOST: "smtp.hospedagem-exemplo.test",
      SMTP_PORT: "465",
      SMTP_USER: "envio@imobiliaria-exemplo.test",
      SMTP_PASSWORD: "senha-da-hospedagem-ficticia",
      SMTP_FROM: "Imobiliária Exemplo <envio@imobiliaria-exemplo.test>",
    },
    { smtpTransport: transport.factory },
  );
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    transport.sent.length = 0;
  });

  it("as variáveis têm precedência e a tela fica só para leitura", async () => {
    const { jar, page } = await installOwner(app);
    // A etapa do instalador é pulada.
    expect(page.body).toContain('data-passkey-next="/painel"');
    const step = await browse(app, jar, { url: "/instalar/email" });
    expect(step.statusCode).toBe(303);
    expect(step.headers.location).toBe("/painel");

    const screen = await browse(app, jar, { url: "/painel/email" });
    expect(screen.statusCode).toBe(200);
    expect(screen.body).toContain("Definido pela hospedagem");
    expect(screen.body).toContain("smtp.hospedagem-exemplo.test");
    expect(screen.body).toContain("definida pela hospedagem");
    expect(screen.body).not.toContain("senha-da-hospedagem-ficticia");
    expect(screen.body).not.toContain('name="host"');
    expect(screen.body).not.toContain("Testar e salvar");

    const response = await browse(app, jar, {
      method: "POST",
      url: "/painel/email",
      form: { _csrf: await csrfToken(app, jar, "/painel/seguranca"), ...smtp },
      remoteAddress: nextAddress(),
    });
    expect(response.statusCode).toBe(409);
    expect(transport.sent).toHaveLength(0);
    expect(await storedRow(db)).toBeUndefined();
  });
});

describe("acesso à tela de e-mail de envio", async () => {
  const { app, db, mailer } = await createTestApp();
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
  });

  it("sem sessão, redireciona para /entrar e recusa o envio", async () => {
    const page = await app.inject({ url: "/painel/email" });
    expect(page.statusCode).toBe(303);
    expect(page.headers.location).toMatch(/^\/entrar(\?|$)/);
    const post = await app.inject({ method: "POST", url: "/painel/email", payload: {} });
    expect(post.statusCode).toBe(401);
  });

  it("o assistente não vê nem usa a tela", async () => {
    const { assistant } = await seedUsers(db);
    const jar = await loginWithLink(app, mailer, assistant.email);
    const page = await browse(app, jar, { url: "/painel/email" });
    expect(page.statusCode).toBe(403);
    const panel = await browse(app, jar, { url: "/painel/seguranca" });
    expect(panel.body).not.toContain('href="/painel/email"');
    const response = await browse(app, jar, {
      method: "POST",
      url: "/painel/email",
      form: { _csrf: csrfFrom(panel.body), ...smtp },
      remoteAddress: nextAddress(),
    });
    expect(response.statusCode).toBe(403);
  });

  it("o aviso fixo de e-mail ausente leva à tela", async () => {
    const empty = await createTestApp({}, { emailConfigured: false });
    try {
      await resetAuthData(empty.db);
      const { owner: seeded } = await seedUsers(empty.db);
      const jar = await loginWithLink(empty.app, empty.mailer, seeded.email);
      const panel = await browse(empty.app, jar, { url: "/painel/imoveis" });
      expect(panel.body).toContain("data-email-missing");
      expect(panel.body).toContain('<a href="/painel/email">Configurar o e-mail de envio</a>');
    } finally {
      await empty.app.close();
    }
  });
});
