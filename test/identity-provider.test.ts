import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { IDENTITY_PROVIDER_ID } from "../src/auth/identity-provider.js";
import { loadConfig } from "../src/config.js";
import { accounts, sessions } from "../src/db/schema.js";
import {
  browse,
  CookieJar,
  csrfToken,
  loginWithLink,
  loginWithPasskey,
  nextAddress,
  registerPasskey,
  SESSION_COOKIE,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import {
  closedPortUrl,
  FakeIdentityProvider,
  type IdentityUser,
} from "./fake-identity-provider.js";
import { createTestApp, resetAuthData, TEST_BASE_URL } from "./helpers.js";

type TestApp = Awaited<ReturnType<typeof createTestApp>>["app"];

const GOOGLE_OWNER: IdentityUser = { sub: "google-dona-123", email: "dona.exemplo@gmail.test" };
const GOOGLE_OTHER: IdentityUser = { sub: "google-outra-456", email: "outra@gmail.test" };

/** Começa a entrada com Google num navegador novo e devolve o endereço de autorização. */
async function startLogin(app: TestApp, jar: CookieJar, form: Record<string, string> = {}) {
  const csrf = await csrfToken(app, jar, "/entrar");
  return browse(app, jar, {
    method: "POST",
    url: "/entrar/google",
    form: { _csrf: csrf, ...form },
    remoteAddress: nextAddress(),
  });
}

/**
 * Endereço de autorização da página de passagem (#37): resposta 200 com o
 * cabeçalho Refresh e o link, nunca um redirecionamento do formulário, que o
 * form-action da CSP conferiria também no salto do provedor para o Google.
 */
function authorizationUrl(response: Awaited<ReturnType<typeof browse>>): string {
  expect(response.statusCode).toBe(200);
  expect(response.headers.location).toBeUndefined();
  const refresh = String(response.headers.refresh ?? "");
  expect(refresh.startsWith("0;url=")).toBe(true);
  const url = refresh.slice("0;url=".length);
  expect(response.body).toContain(`href="${url}"`);
  return url;
}

/** Entrada completa com Google: devolve o navegador e a resposta do retorno. */
async function loginWithGoogle(
  app: TestApp,
  fake: FakeIdentityProvider,
  user: IdentityUser,
  form: Record<string, string> = {},
) {
  const jar = new CookieJar();
  const started = await startLogin(app, jar, form);
  const callback = await browse(app, jar, {
    url: fake.approve(authorizationUrl(started), user),
  });
  return { jar, callback };
}

/** Vínculo completo em Minha conta, com a sessão do navegador. */
async function link(app: TestApp, fake: FakeIdentityProvider, jar: CookieJar, user: IdentityUser) {
  const csrf = await csrfToken(app, jar, "/painel/seguranca");
  const started = await browse(app, jar, {
    method: "POST",
    url: "/painel/seguranca/google/vincular",
    form: { _csrf: csrf },
  });
  return browse(app, jar, { url: fake.approve(authorizationUrl(started), user) });
}

/** Seção "Entrar com Google" de Minha conta. */
function googleSection(body: string): string {
  const match = body.match(/<section[^>]*id="google"[^>]*>[\s\S]*?<\/section>/);
  expect(match).toBeTruthy();
  return match?.[0] ?? "";
}

describe("entrar com Google pelo provedor de identidade", async () => {
  const fake = await FakeIdentityProvider.start();
  const { app, db, mailer } = await createTestApp({ IDENTITY_PROVIDER_URL: fake.issuer });
  let users: SeededUsers;
  afterAll(async () => {
    await app.close();
    await fake.stop();
  });
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
    fake.tokenErrors.length = 0;
    users = await seedUsers(db);
  });

  it("publica o documento de metadados do cliente, que é o client_id", async () => {
    const response = await app.inject({ url: "/oauth/client-metadata.json" });

    expect(response.statusCode).toBe(200);
    // Sem MARKETPLACE_URL, só o retorno da entrada com Google, no caminho da #37.
    expect(response.json()).toMatchObject({
      client_id: `${TEST_BASE_URL}/oauth/client-metadata.json`,
      redirect_uris: [`${TEST_BASE_URL}/api/auth/callback/marketplace`],
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  });

  it("mostra a opção na entrada sem abrir o form-action para outra origem", async () => {
    const response = await app.inject({ url: "/entrar" });

    expect(response.body).toContain("Entrar com Google");
    expect(response.body).toContain('action="/entrar/google"');
    expect(response.body.toLowerCase()).not.toContain("marketplace");
    expect(response.headers["content-security-policy"]).toContain("form-action 'self';");
  });

  it("o dono vincula a conta e passa a entrar com Google", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const page = await browse(app, jar, { url: "/painel/seguranca" });
    expect(page.body).toContain("Vincular conta Google");
    expect(googleSection(page.body).toLowerCase()).not.toContain("marketplace");

    const csrf = await csrfToken(app, jar, "/painel/seguranca");
    const started = await browse(app, jar, {
      method: "POST",
      url: "/painel/seguranca/google/vincular",
      form: { _csrf: csrf },
    });
    expect(started.body).toContain("Abrindo a entrada com Google");
    expect(started.body).not.toContain("Abrindo o marketplace");
    // Autorização com cliente público, PKCE S256, state e nonce.
    const authorize = new URL(authorizationUrl(started));
    expect(authorize.origin + authorize.pathname).toBe(`${fake.issuer}/authorize`);
    expect(authorize.searchParams.get("client_id")).toBe(
      `${TEST_BASE_URL}/oauth/client-metadata.json`,
    );
    expect(authorize.searchParams.get("redirect_uri")).toBe(
      `${TEST_BASE_URL}/api/auth/callback/marketplace`,
    );
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("state")).toBeTruthy();
    expect(authorize.searchParams.get("nonce")).toBeTruthy();
    expect(authorize.searchParams.get("scope")?.split(" ")).toEqual(
      expect.arrayContaining(["openid", "email"]),
    );

    const callback = await browse(app, jar, {
      url: fake.approve(authorize.toString(), GOOGLE_OWNER),
    });
    expect(callback.statusCode).toBe(302);
    expect(callback.headers.location).toBe("/painel/seguranca?aviso=google-vinculado#google");
    expect(fake.tokenErrors).toEqual([]);

    const [row] = await db
      .select()
      .from(accounts)
      .where(eq(accounts.providerId, IDENTITY_PROVIDER_ID));
    expect(row).toMatchObject({ userId: users.owner.id, accountId: GOOGLE_OWNER.sub });
    // O access_token do provedor não fica em claro no banco.
    expect(row?.accessToken).not.toBe(fake.accessTokens.at(-1));
    const linked = await browse(app, jar, { url: "/painel/seguranca" });
    expect(linked.body).toContain("data-google-linked");
    expect(googleSection(linked.body)).toContain("Sua conta Google está vinculada");
    expect(googleSection(linked.body).toLowerCase()).not.toContain("marketplace");

    // Num navegador novo, sem passkey nem e-mail.
    const login = await loginWithGoogle(app, fake, GOOGLE_OWNER);
    expect(login.callback.statusCode).toBe(302);
    expect(login.callback.headers.location).toBe("/painel");
    expect(login.jar.get(SESSION_COOKIE)).toBeTruthy();
    const panel = await browse(app, login.jar, { url: "/painel" });
    expect(panel.statusCode).toBe(200);
    expect(panel.body).toContain("Olá, Dona Exemplo");
    // Entrar com Google não muda o nome nem o e-mail do painel.
    const home = await browse(app, login.jar, { url: "/painel/seguranca/usuarios" });
    expect(home.body).toContain(users.owner.email);

    // Volta à página pedida (#274); destino de fora do painel é ignorado.
    const back = await loginWithGoogle(app, fake, GOOGLE_OWNER, {
      voltar: "/painel/contatos?vista=etapas",
    });
    expect(back.callback.headers.location).toBe("/painel/contatos?vista=etapas");
    const evil = await loginWithGoogle(app, fake, GOOGLE_OWNER, { voltar: "//mal.test/x" });
    expect(evil.callback.headers.location).toBe("/painel");
    const unknown = await loginWithGoogle(app, fake, GOOGLE_OTHER, {
      voltar: "/painel/contatos",
    });
    expect(unknown.callback.headers.location).toBe(
      "/entrar?voltar=%2Fpainel%2Fcontatos&error=signup_disabled",
    );
  });

  it("conta Google sem vínculo não entra nem cria usuário", async () => {
    const { jar, callback } = await loginWithGoogle(app, fake, GOOGLE_OTHER);

    expect(callback.headers.location).toBe("/entrar?error=signup_disabled");
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
    const page = await app.inject({ url: callback.headers.location as string });
    expect(page.body).toContain("não está vinculada a um acesso do painel");
    expect(await db.select().from(accounts)).toEqual([]);
  });

  it("não vincula pelo e-mail: a conta com o e-mail do dono só entra depois do vínculo", async () => {
    const sameEmail = { sub: "google-mesmo-email", email: users.owner.email };
    const { jar, callback } = await loginWithGoogle(app, fake, sameEmail);

    expect(callback.headers.location).toBe("/entrar?error=account_not_linked");
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
    expect(await db.select().from(accounts)).toEqual([]);
  });

  it("o sub em outra caixa é outra conta: não entra no lugar da vinculada (#414)", async () => {
    const linked = { sub: "Conta-Ab12", email: GOOGLE_OWNER.email };
    const jar = await loginWithLink(app, mailer, users.owner.email);
    await link(app, fake, jar, linked);

    for (const sub of ["conta-ab12", "CONTA-AB12", "Cónta-Ab12"]) {
      const other = await loginWithGoogle(app, fake, { ...linked, sub });
      expect(other.callback.headers.location, sub).toBe("/entrar?error=signup_disabled");
      expect(other.jar.get(SESSION_COOKIE), sub).toBeUndefined();
    }
    const same = await loginWithGoogle(app, fake, linked);
    expect(same.callback.headers.location).toBe("/painel");
  });

  it("desvincular remove esse caminho de acesso", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    await link(app, fake, jar, GOOGLE_OWNER);

    const confirm = await browse(app, jar, { url: "/painel/seguranca/google/desvincular" });
    expect(confirm.body).toContain("Desvincular a conta Google?");
    const response = await browse(app, jar, {
      method: "POST",
      url: "/painel/seguranca/google/desvincular",
      form: { _csrf: await csrfToken(app, jar, "/painel/seguranca") },
    });

    expect(response.headers.location).toBe("/painel/seguranca?aviso=google-desvinculado");
    expect(await db.select().from(accounts)).toEqual([]);
    const page = await browse(app, jar, { url: "/painel/seguranca" });
    expect(page.body).toContain("Vincular conta Google");
    const { jar: other, callback } = await loginWithGoogle(app, fake, GOOGLE_OWNER);
    expect(callback.headers.location).toBe("/entrar?error=signup_disabled");
    expect(other.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("desvincular só mexe no vínculo da própria pessoa", async () => {
    const ownerJar = await loginWithLink(app, mailer, users.owner.email);
    await link(app, fake, ownerJar, GOOGLE_OWNER);
    const assistantJar = await loginWithLink(app, mailer, users.assistant.email);

    const response = await browse(app, assistantJar, {
      method: "POST",
      url: "/painel/seguranca/google/desvincular",
      form: { _csrf: await csrfToken(app, assistantJar, "/painel/seguranca") },
    });

    expect(response.headers.location).toBe("/painel/seguranca?aviso=nao-encontrado");
    expect(await db.select().from(accounts)).toHaveLength(1);
  });

  it("recusa vincular a conta que já está vinculada a outro acesso", async () => {
    const ownerJar = await loginWithLink(app, mailer, users.owner.email);
    await link(app, fake, ownerJar, GOOGLE_OWNER);
    const assistantJar = await loginWithLink(app, mailer, users.assistant.email);

    const callback = await link(app, fake, assistantJar, GOOGLE_OWNER);

    expect(callback.headers.location).toBe(
      "/painel/seguranca?error=account_already_linked_to_different_user",
    );
    const page = await browse(app, assistantJar, { url: callback.headers.location as string });
    expect(page.body).toContain("já está vinculada a outro acesso do painel");
    const rows = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.providerId, IDENTITY_PROVIDER_ID)));
    expect(rows.map((row) => row.userId)).toEqual([users.owner.id]);
  });

  it("vincular exige CSRF e uma entrada de menos de 1 dia", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const noToken = await browse(app, jar, {
      method: "POST",
      url: "/painel/seguranca/google/vincular",
      form: {},
    });
    expect(noToken.statusCode).toBe(403);

    await db
      .update(sessions)
      .set({ createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .where(eq(sessions.userId, users.owner.id));
    const stale = await browse(app, jar, {
      method: "POST",
      url: "/painel/seguranca/google/vincular",
      form: { _csrf: await csrfToken(app, jar, "/painel/seguranca") },
    });
    expect(stale.headers.location).toBe("/painel/seguranca?aviso=google-sessao-antiga");
  });

  it("entrar com Google exige CSRF", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/entrar/google",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "",
    });

    expect(response.statusCode).toBe(403);
  });

  it("os endpoints OAuth do Better Auth ficam fora do roteador, menos o retorno", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    for (const url of [
      "/api/auth/sign-in/social",
      "/api/auth/link-social",
      "/api/auth/unlink-account",
    ]) {
      const response = await browse(app, jar, {
        method: "POST",
        url,
        json: { provider: IDENTITY_PROVIDER_ID, accountId: "x" },
      });
      expect(response.statusCode, url).toBe(404);
    }
    for (const url of ["/api/auth/list-accounts", "/api/auth/get-access-token"]) {
      expect((await browse(app, jar, { url })).statusCode, url).toBe(404);
    }
  });

  it("retorno com state forjado não abre sessão", async () => {
    const jar = new CookieJar();
    const started = await startLogin(app, jar);
    const path = fake.approve(authorizationUrl(started), GOOGLE_OWNER);
    const forged = path.replace(/state=[^&]+/, "state=forjado");

    const response = await browse(app, jar, { url: forged });

    expect(response.headers.location).toBe(`${TEST_BASE_URL}/entrar?error=state_mismatch`);
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
  });
});

describe("entrar com Google sem o provedor de identidade disponível", () => {
  let users: SeededUsers;

  it("com o provedor fora do ar, a passkey e o link continuam funcionando", async () => {
    const { app, db, mailer } = await createTestApp({
      IDENTITY_PROVIDER_URL: await closedPortUrl(),
    });
    try {
      await resetAuthData(db);
      users = await seedUsers(db);
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const authenticator = await registerPasskey(app, jar);
      const passkeyJar = await loginWithPasskey(app, authenticator);
      expect((await browse(app, passkeyJar, { url: "/painel" })).statusCode).toBe(200);

      const started = await startLogin(app, new CookieJar());
      expect(started.headers.location).toBe("/entrar?error=google_unavailable");
      const page = await app.inject({ url: started.headers.location as string });
      expect(page.body).toContain("A entrada com Google não respondeu");
      // Código antigo, de uma tela aberta antes da atualização (#330).
      const legacy = await app.inject({ url: "/entrar?error=marketplace_unavailable" });
      expect(legacy.body).toContain("A entrada com Google não respondeu");

      const security = await browse(app, jar, { url: "/painel/seguranca" });
      const linkStart = await browse(app, jar, {
        method: "POST",
        url: "/painel/seguranca/google/vincular",
        form: { _csrf: await csrfToken(app, jar, "/painel/seguranca") },
      });
      expect(security.statusCode).toBe(200);
      expect(linkStart.headers.location).toBe("/painel/seguranca?aviso=google-indisponivel");
    } finally {
      await app.close();
    }
  }, 30_000);

  describe("provedor que aceita a conexão e não responde", () => {
    let hanging: FakeIdentityProvider;
    beforeAll(async () => {
      hanging = await FakeIdentityProvider.start("hang");
    });
    afterAll(() => hanging.stop());

    it("não trava a entrada local", async () => {
      const { app, db, mailer } = await createTestApp({ IDENTITY_PROVIDER_URL: hanging.issuer });
      try {
        await resetAuthData(db);
        users = await seedUsers(db);
        const started = Date.now();
        const jar = await loginWithLink(app, mailer, users.owner.email);
        expect((await browse(app, jar, { url: "/painel" })).statusCode).toBe(200);
        // O prazo do discovery na inicialização é de 3 s.
        expect(Date.now() - started).toBeLessThan(8000);
      } finally {
        await app.close();
      }
    }, 30_000);
  });

  it("sem IDENTITY_PROVIDER_URL nem MARKETPLACE_URL, a opção não aparece e as rotas não existem", async () => {
    const { app } = await createTestApp();
    try {
      const login = await app.inject({ url: "/entrar" });
      expect(login.body).not.toContain("Entrar com Google");
      expect(login.headers["content-security-policy"]).toContain("form-action 'self';");
      expect((await app.inject({ url: "/oauth/client-metadata.json" })).statusCode).toBe(404);
      for (const url of ["/entrar/google", "/entrar/marketplace"]) {
        const post = await app.inject({
          method: "POST",
          url,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          payload: "",
        });
        expect(post.statusCode, url).toBe(404);
      }
    } finally {
      await app.close();
    }
  });
});

describe("transição do nome antigo (#330)", () => {
  it("só com MARKETPLACE_URL, a entrada com Google continua e o log avisa do nome antigo", async () => {
    const fake = await FakeIdentityProvider.start();
    const logStream = new PassThrough();
    const log: string[] = [];
    logStream.on("data", (chunk) => log.push(String(chunk)));
    const { app, db, mailer } = await createTestApp(
      { MARKETPLACE_URL: fake.issuer, LOG_LEVEL: "info" },
      { logStream },
    );
    try {
      await resetAuthData(db);
      const users = await seedUsers(db);
      await app.ready();
      expect(log.join("")).toContain("configure IDENTITY_PROVIDER_URL");

      const page = await app.inject({ url: "/entrar" });
      expect(page.body).toContain('action="/entrar/google"');
      // O documento lista só o retorno da entrada com Google: o da #206 saiu na #333.
      const metadata = await app.inject({ url: "/oauth/client-metadata.json" });
      expect(metadata.json().redirect_uris).toEqual([
        `${TEST_BASE_URL}/api/auth/callback/marketplace`,
      ]);

      const jar = await loginWithLink(app, mailer, users.owner.email);
      await link(app, fake, jar, GOOGLE_OWNER);
      const login = await loginWithGoogle(app, fake, GOOGLE_OWNER);
      expect(login.callback.headers.location).toBe("/painel");
      expect(login.jar.get(SESSION_COOKIE)).toBeTruthy();
    } finally {
      await app.close();
      await fake.stop();
    }
  });

  it("com o nome novo preenchido, não avisa e usa o provedor de IDENTITY_PROVIDER_URL", async () => {
    const identity = await FakeIdentityProvider.start();
    const marketplace = await FakeIdentityProvider.start();
    const logStream = new PassThrough();
    const log: string[] = [];
    logStream.on("data", (chunk) => log.push(String(chunk)));
    const { app } = await createTestApp(
      {
        IDENTITY_PROVIDER_URL: identity.issuer,
        MARKETPLACE_URL: marketplace.issuer,
        LOG_LEVEL: "info",
      },
      { logStream },
    );
    try {
      await app.ready();
      expect(log.join("")).not.toContain("configure IDENTITY_PROVIDER_URL");
      const started = await startLogin(app, new CookieJar());
      expect(authorizationUrl(started).startsWith(`${identity.issuer}/authorize`)).toBe(true);
    } finally {
      await app.close();
      await identity.stop();
      await marketplace.stop();
    }
  });

  it("quem vinculou o Google antes da atualização continua entrando, sem vincular de novo", async () => {
    const fake = await FakeIdentityProvider.start();
    const { app, db } = await createTestApp({ IDENTITY_PROVIDER_URL: fake.issuer });
    try {
      await resetAuthData(db);
      const users = await seedUsers(db);
      // Vínculo gravado pela versão da #37, com o providerId "marketplace".
      const now = new Date();
      await db.insert(accounts).values({
        id: randomUUID(),
        accountId: GOOGLE_OWNER.sub,
        providerId: "marketplace",
        userId: users.owner.id,
        createdAt: now,
        updatedAt: now,
      });

      const login = await loginWithGoogle(app, fake, GOOGLE_OWNER);

      expect(login.callback.headers.location).toBe("/painel");
      expect(login.jar.get(SESSION_COOKIE)).toBeTruthy();
      const security = await browse(app, login.jar, { url: "/painel/seguranca" });
      expect(security.body).toContain("data-google-linked");
      expect(await db.select().from(accounts)).toHaveLength(1);
    } finally {
      await app.close();
      await fake.stop();
    }
  });

  it("os caminhos antigos redirecionam para os novos", async () => {
    const fake = await FakeIdentityProvider.start();
    const { app, db, mailer } = await createTestApp({ IDENTITY_PROVIDER_URL: fake.issuer });
    try {
      await resetAuthData(db);
      const users = await seedUsers(db);
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const csrf = await csrfToken(app, jar, "/painel/seguranca");

      const login = await browse(app, new CookieJar(), {
        method: "POST",
        url: "/entrar/marketplace",
        form: {},
      });
      expect(login.statusCode).toBe(308);
      expect(login.headers.location).toBe("/entrar/google");

      const linkStart = await browse(app, jar, {
        method: "POST",
        url: "/painel/seguranca/marketplace/vincular",
        form: { _csrf: csrf },
      });
      expect(linkStart.statusCode).toBe(308);
      expect(linkStart.headers.location).toBe("/painel/seguranca/google/vincular");
      // O navegador repete o POST, com o mesmo corpo e o CSRF, no caminho novo.
      const repeated = await browse(app, jar, {
        method: "POST",
        url: linkStart.headers.location as string,
        form: { _csrf: csrf },
      });
      const callback = await browse(app, jar, {
        url: fake.approve(authorizationUrl(repeated), GOOGLE_OWNER),
      });
      expect(callback.headers.location).toBe("/painel/seguranca?aviso=google-vinculado#google");

      const confirm = await browse(app, jar, { url: "/painel/seguranca/marketplace/desvincular" });
      expect(confirm.statusCode).toBe(301);
      expect(confirm.headers.location).toBe("/painel/seguranca/google/desvincular");

      const unlink = await browse(app, jar, {
        method: "POST",
        url: "/painel/seguranca/marketplace/desvincular",
        form: { _csrf: csrf },
      });
      expect(unlink.statusCode).toBe(308);
      expect(unlink.headers.location).toBe("/painel/seguranca/google/desvincular");
    } finally {
      await app.close();
      await fake.stop();
    }
  });

  it("em produção, IDENTITY_PROVIDER_URL e MARKETPLACE_URL exigem https", () => {
    const production = {
      NODE_ENV: "production",
      DATABASE_URL: "mysql://usuario:senha@127.0.0.1:3306/banco",
      BASE_URL: "https://imobiliaria-exemplo.test",
      AUTH_SECRET: "segredo-ficticio-0123456789abcdef0123",
      MEDIA_DIR: mkdtempSync(join(tmpdir(), "imobiliaria-aberta-media-")),
    };
    expect(() =>
      loadConfig({ ...production, IDENTITY_PROVIDER_URL: "http://login.exemplo.test" }),
    ).toThrow("IDENTITY_PROVIDER_URL precisa usar https:// em produção.");
    expect(() =>
      loadConfig({ ...production, MARKETPLACE_URL: "http://marketplace.exemplo.test" }),
    ).toThrow("MARKETPLACE_URL precisa usar https:// em produção.");
    expect(
      loadConfig({ ...production, IDENTITY_PROVIDER_URL: "https://login.exemplo.test" })
        .IDENTITY_PROVIDER_URL,
    ).toBe("https://login.exemplo.test");
  });
});
