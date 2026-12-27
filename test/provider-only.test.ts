import { PassThrough } from "node:stream";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { findInvite } from "../src/auth/invite-link.js";
import { createUser, installOwner } from "../src/auth/users.js";
import { loadConfig } from "../src/config.js";
import { createDb } from "../src/db/client.js";
import { accounts, panelInvites, sessions, users } from "../src/db/schema.js";
import {
  browse,
  CookieJar,
  csrfToken,
  loginWithLink,
  loginWithPasskey,
  nextAddress,
  registerPasskey,
  SESSION_COOKIE,
  seedUsers,
} from "./auth-helpers.js";
import {
  closedPortUrl,
  FakeIdentityProvider,
  type IdentityUser,
} from "./fake-identity-provider.js";
import { createTestApp, resetAuthData, TEST_INSTALL_CODE, testDatabaseUrl } from "./helpers.js";

/** Entrada só pelo provedor de identidade (#414, ADR-003 · revisão de 2026-12-15). */

type TestApp = Awaited<ReturnType<typeof createTestApp>>["app"];

const OWNER_EMAIL = "dona@rede-exemplo.test";
/** Sub com maiúsculas: o OpenID Connect as diferencia. */
const OWNER: IdentityUser = { sub: "Conta-Dona-Ab12", email: OWNER_EMAIL };
const GUEST: IdentityUser = { sub: "conta-convidada-1", email: "pessoal@outro-exemplo.test" };
const STRANGER: IdentityUser = { sub: "conta-estranha-9", email: "estranha@rede-exemplo.test" };

const settings = (issuer: string) => ({
  IDENTITY_PROVIDER_URL: issuer,
  IDENTITY_PROVIDER_ONLY: "true",
  IDENTITY_PROVIDER_NAME: "Rede Exemplo",
  IDENTITY_PROVIDER_OWNER_EMAIL: OWNER_EMAIL,
  IDENTITY_PROVIDER_OWNER_SUB: OWNER.sub,
  IDENTITY_PROVIDER_OWNER_NAME: "Dona Exemplo",
});

const { db: setupDb, close: closeSetup } = createDb(testDatabaseUrl());
afterAll(() => closeSetup());
beforeEach(() => resetAuthData(setupDb));

/** Endereço de autorização da página de passagem. */
function authorizationUrl(response: Awaited<ReturnType<typeof browse>>): string {
  expect(response.statusCode).toBe(200);
  return String(response.headers.refresh).slice("0;url=".length);
}

async function login(app: TestApp, fake: FakeIdentityProvider, user: IdentityUser) {
  const jar = new CookieJar();
  const started = await browse(app, jar, {
    method: "POST",
    url: "/entrar/google",
    form: { _csrf: await csrfToken(app, jar, "/entrar") },
    remoteAddress: nextAddress(),
  });
  const callback = await browse(app, jar, {
    url: fake.approve(authorizationUrl(started), user),
    remoteAddress: nextAddress(),
  });
  return { jar, callback };
}

/** Abre o convite do e-mail e começa a entrada no provedor. */
async function startInvite(app: TestApp, link: URL) {
  const jar = new CookieJar();
  const url = `${link.pathname}${link.search}`;
  const started = await browse(app, jar, {
    method: "POST",
    url: "/entrar/convite",
    form: {
      _csrf: await csrfToken(app, jar, url),
      token: link.searchParams.get("token") ?? "",
    },
    remoteAddress: nextAddress(),
  });
  return { jar, started };
}

async function invite(app: TestApp, jar: CookieJar, email: string, role = "assistant") {
  const response = await browse(app, jar, {
    method: "POST",
    url: "/painel/seguranca/usuarios",
    form: {
      _csrf: await csrfToken(app, jar, "/painel/seguranca/usuarios/novo"),
      name: "Pessoa Convidada",
      email,
      role,
    },
  });
  expect(response.headers.location).toBe("/painel/seguranca/usuarios?aviso=convite-enviado");
}

function captureLog() {
  const logStream = new PassThrough();
  const lines: string[] = [];
  logStream.on("data", (chunk) => lines.push(String(chunk)));
  return { logStream, text: () => lines.join("") };
}

/** Roda com a aplicação e o provedor falso e fecha os dois. */
async function withApp(
  run: (
    ctx: Awaited<ReturnType<typeof createTestApp>> & { fake: FakeIdentityProvider },
  ) => Promise<void>,
  overrides: Parameters<typeof createTestApp>[0] = {},
  deps: Parameters<typeof createTestApp>[1] = {},
) {
  const fake = await FakeIdentityProvider.start();
  const ctx = await createTestApp({ ...settings(fake.issuer), ...overrides }, deps);
  try {
    await run({ ...ctx, fake });
  } finally {
    await ctx.app.close();
    await fake.stop();
  }
}

describe("instalação nova só com o provedor de identidade", () => {
  it("nasce com o dono vinculado, que entra sem passkey e sem o /instalar", () =>
    withApp(async ({ app, db, fake }) => {
      const [owner] = await db.select().from(users);
      expect(owner).toMatchObject({ email: OWNER_EMAIL, name: "Dona Exemplo", role: "owner" });
      const [account] = await db.select().from(accounts);
      expect(account).toMatchObject({ userId: owner?.id, accountId: OWNER.sub });

      const { jar, callback } = await login(app, fake, OWNER);
      expect(callback.headers.location).toBe("/painel");
      const panel = await browse(app, jar, { url: "/painel" });
      expect(panel.statusCode).toBe(200);
      expect(panel.body).toContain("Olá, Dona Exemplo");
      expect(panel.body).not.toContain("cadastre este aparelho");
      // Não há segunda forma a oferecer (#530); o link de ajuda continua na entrada.
      expect(panel.body).not.toContain("data-second-entry");
      expect((await app.inject("/entrar")).body).toContain("Perdi meu celular");
    }));

  it("iniciar de novo, com outro dono na configuração, não muda ninguém", async () => {
    await withApp(async () => {});
    await withApp(
      async ({ db }) => {
        expect((await db.select().from(users)).map((item) => item.email)).toEqual([OWNER_EMAIL]);
        expect((await db.select().from(accounts)).map((item) => item.accountId)).toEqual([
          OWNER.sub,
        ]);
      },
      {
        IDENTITY_PROVIDER_OWNER_EMAIL: "outra@rede-exemplo.test",
        IDENTITY_PROVIDER_OWNER_SUB: "outra-conta",
      },
    );
  });

  it("o /instalar fica fechado, inclusive a retomada com o código", () =>
    withApp(async ({ app, db }) => {
      const page = await app.inject({ url: "/instalar" });
      expect(page.statusCode).toBe(404);
      expect(page.body).not.toContain('name="code"');
      for (const url of ["/instalar", "/instalar/retomar", "/instalar/email"]) {
        const response = await app.inject({
          method: "POST",
          url,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          payload: new URLSearchParams({ code: TEST_INSTALL_CODE }).toString(),
        });
        expect(response.statusCode, url).toBe(404);
        expect(response.headers["set-cookie"], url).toBeUndefined();
      }
      expect(await db.select().from(sessions)).toEqual([]);
    }));
});

describe("entrada só pelo provedor", () => {
  it("mostra só o provedor, com o nome configurado", () =>
    withApp(async ({ app }) => {
      const page = await app.inject({ url: "/entrar" });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("Entrar com Rede Exemplo");
      expect(page.body).not.toContain("Google");
      expect(page.body).not.toContain("passkey");
      expect(page.body).not.toContain("/entrar/link");
    }));

  it("escapa o nome do provedor", () =>
    withApp(
      async ({ app }) => {
        const page = await app.inject({ url: "/entrar" });
        expect(page.body).not.toContain("<img");
        expect(page.body).toContain("&lt;img");
      },
      { IDENTITY_PROVIDER_NAME: "<img src=x>" },
    ));

  it("recusa a passkey e o link por e-mail também pelo endereço direto", async () => {
    // Passkey e link pedidos antes de ligar a opção: os dois ainda valeriam.
    const before = await createTestApp();
    const seeded = await seedUsers(before.db);
    const ownerJar = await loginWithLink(before.app, before.mailer, seeded.owner.email);
    const passkey = await registerPasskey(before.app, ownerJar);
    const anonymous = new CookieJar();
    await browse(before.app, anonymous, {
      method: "POST",
      url: "/entrar/link",
      form: {
        _csrf: await csrfToken(before.app, anonymous, "/entrar"),
        email: seeded.owner.email,
      },
      remoteAddress: nextAddress(),
    });
    const token = before.mailer.lastLinkTo(seeded.owner.email)?.searchParams.get("token") ?? "";
    expect(token).not.toBe("");
    await before.app.close();

    await withApp(async ({ app, db, mailer }) => {
      const opened = (await db.select().from(sessions)).length;
      const verify = `/api/auth/magic-link/verify?${new URLSearchParams({ token, callbackURL: "/painel" })}`;
      for (const url of [
        verify,
        verify.replace("/api/auth/", "/api/auth//"),
        `/entrar/confirmar?token=${token}`,
        "/entrar/codigo",
        "/api/auth/passkey/generate-authenticate-options",
        "/api/auth/passkey/generate-register-options",
        "/api/auth/get-session",
        "/api/auth/callback/outro",
      ]) {
        const response = await browse(app, new CookieJar(), { url });
        expect(response.statusCode, url).toBe(403);
      }
      const html = await browse(app, new CookieJar(), {
        url: verify,
        headers: { accept: "text/html" },
      });
      expect(html.statusCode).toBe(403);
      expect(html.body).toContain("Esta forma de entrar está desligada");

      const jar = new CookieJar();
      const _csrf = await csrfToken(app, jar, "/entrar");
      for (const url of ["/entrar/link", "/entrar/codigo"]) {
        const form = { _csrf, email: seeded.owner.email, codigo: "12345678" };
        const response = await browse(app, jar, { method: "POST", url, form });
        expect(response.statusCode, url).toBe(403);
      }
      for (const url of [
        "/api/auth/passkey/verify-authentication",
        "/api/auth/passkey/verify-registration",
        "/api/auth/sign-in/email-otp",
        "/api/auth/sign-in/magic-link",
      ]) {
        const response = await browse(app, ownerJar, { method: "POST", url, json: {} });
        expect(response.statusCode, url).toBe(403);
      }
      await expect(loginWithPasskey(app, passkey)).rejects.toThrow();
      expect(mailer.messages).toEqual([]);
      expect(await db.select().from(sessions)).toHaveLength(opened);
    });
  });

  it("a conta com o e-mail do dono e outro sub não entra, nem com o sub em outra caixa", () =>
    withApp(async ({ app, db, fake }) => {
      for (const sub of ["outro-sub", OWNER.sub.toLowerCase(), OWNER.sub.toUpperCase()]) {
        const { jar, callback } = await login(app, fake, { sub, email: OWNER_EMAIL });
        expect(callback.headers.location, sub).toBe("/entrar?error=account_not_linked");
        expect(jar.get(SESSION_COOKIE), sub).toBeUndefined();
      }
      const page = await app.inject({ url: "/entrar?error=account_not_linked" });
      expect(page.body).toContain("não está vinculada a um acesso do painel");
      expect(page.body).not.toContain("passkey");
      expect(await db.select().from(accounts)).toHaveLength(1);
      expect(await db.select().from(sessions)).toEqual([]);
    }));

  it("Minha conta não oferece passkey nem deixa a pessoa se desvincular", () =>
    withApp(async ({ app, db, fake }) => {
      const { jar } = await login(app, fake, OWNER);
      const page = await browse(app, jar, { url: "/painel/seguranca" });
      expect(page.body).toContain("Sua conta Rede Exemplo está vinculada");
      expect(page.body).not.toContain("data-passkey-register");
      expect(page.body).not.toContain("/painel/seguranca/google/desvincular");

      const response = await browse(app, jar, {
        method: "POST",
        url: "/painel/seguranca/google/desvincular",
        form: { _csrf: await csrfToken(app, jar, "/painel/seguranca") },
      });
      expect(response.headers.location).toBe("/painel/seguranca?aviso=google-obrigatorio");
      expect(await db.select().from(accounts)).toHaveLength(1);
    }));

  it("com o provedor fora do ar, explica o problema e mantém as sessões abertas", async () => {
    let jar = new CookieJar();
    await withApp(async ({ app, fake }) => {
      jar = (await login(app, fake, OWNER)).jar;
    });
    const { app } = await createTestApp(settings(await closedPortUrl()));
    try {
      expect((await browse(app, jar, { url: "/painel" })).statusCode).toBe(200);
      const visitor = new CookieJar();
      const started = await browse(app, visitor, {
        method: "POST",
        url: "/entrar/google",
        form: { _csrf: await csrfToken(app, visitor, "/entrar") },
      });
      expect(started.headers.location).toBe("/entrar?error=google_unavailable");
      const page = await app.inject({ url: "/entrar?error=google_unavailable" });
      expect(page.body).toContain("A entrada com Rede Exemplo não respondeu");
      expect(page.body).not.toContain("passkey");
    } finally {
      await app.close();
    }
  }, 30_000);
});

describe("convite aceito com a conta do provedor", () => {
  it("a pessoa entra com a própria conta, só com o papel do convite", () =>
    withApp(async ({ app, db, mailer, fake }) => {
      const { jar: ownerJar } = await login(app, fake, OWNER);
      await invite(app, ownerJar, "convidada@rede-exemplo.test");
      const link = mailer.lastLinkTo("convidada@rede-exemplo.test") as URL;
      expect(link.pathname).toBe("/entrar/convite");
      const [stored] = await db.select().from(panelInvites);
      expect(stored?.tokenHash).not.toBe(link.searchParams.get("token"));
      const list = await browse(app, ownerJar, { url: "/painel/seguranca/usuarios" });
      expect(list.body).toContain("Reenviar convite");

      // Abrir o link, como um leitor automático de e-mail, não gasta o convite.
      const page = await app.inject({ url: `${link.pathname}${link.search}` });
      expect(page.body).toContain("Olá, Pessoa Convidada.");
      expect(page.headers["referrer-policy"]).toBe("no-referrer");

      const { jar, started } = await startInvite(app, link);
      const callback = await browse(app, jar, {
        url: fake.approve(authorizationUrl(started), GUEST),
      });
      expect(callback.headers.location).toBe("/painel");
      expect(fake.tokenErrors).toEqual([]);
      expect(jar.get(SESSION_COOKIE)).toBeTruthy();

      const [guest] = await db
        .select()
        .from(users)
        .where(eq(users.email, "convidada@rede-exemplo.test"));
      expect(guest).toMatchObject({ role: "assistant", emailVerified: true });
      expect((await browse(app, jar, { url: "/painel" })).statusCode).toBe(200);
      expect((await browse(app, jar, { url: "/painel/seguranca/usuarios" })).statusCode).toBe(403);
      expect(await db.select().from(panelInvites)).toEqual([]);

      // Daqui em diante, a conta entra pela tela comum.
      const again = await login(app, fake, GUEST);
      expect(again.callback.headers.location).toBe("/painel");
      const after = await browse(app, ownerJar, { url: "/painel/seguranca/usuarios" });
      expect(after.body).not.toContain("Reenviar convite");
    }));

  it("vale uma vez só, mesmo com duas entradas começadas antes de aceitar", () =>
    withApp(async ({ app, db, mailer, fake }) => {
      const { jar: ownerJar } = await login(app, fake, OWNER);
      await invite(app, ownerJar, "convidada@rede-exemplo.test");
      const link = mailer.lastLinkTo("convidada@rede-exemplo.test") as URL;
      const first = await startInvite(app, link);
      const second = await startInvite(app, link);

      const [accepted, refused] = await Promise.all([
        browse(app, first.jar, { url: fake.approve(authorizationUrl(first.started), GUEST) }),
        browse(app, second.jar, { url: fake.approve(authorizationUrl(second.started), STRANGER) }),
      ]);

      expect([accepted.headers.location, refused.headers.location].sort()).toEqual([
        "/entrar?error=unable_to_link_account",
        "/painel",
      ]);
      expect(await db.select().from(accounts)).toHaveLength(2);
      const cookies = [first.jar, second.jar].filter((jar) => jar.get(SESSION_COOKIE));
      expect(cookies).toHaveLength(1);
      const used = await app.inject({ url: `${link.pathname}${link.search}` });
      expect(used.statusCode).toBe(400);
      expect(used.body).toContain("Este convite venceu, já foi usado");
    }));

  it("conta já vinculada a outro acesso não aceita o convite, que continua valendo", () =>
    withApp(async ({ app, db, mailer, fake }) => {
      const { jar: ownerJar } = await login(app, fake, OWNER);
      await invite(app, ownerJar, "convidada@rede-exemplo.test");
      const link = mailer.lastLinkTo("convidada@rede-exemplo.test") as URL;
      const { jar, started } = await startInvite(app, link);

      const callback = await browse(app, jar, {
        url: fake.approve(authorizationUrl(started), OWNER),
      });

      expect(callback.headers.location).toBe(
        "/entrar?error=account_already_linked_to_different_user",
      );
      expect(jar.get(SESSION_COOKIE)).toBeUndefined();
      expect(await db.select().from(panelInvites)).toHaveLength(1);
    }));

  it("vence em 7 dias, e reenviar troca o token", () =>
    withApp(async ({ app, db, mailer, fake }) => {
      const { jar: ownerJar } = await login(app, fake, OWNER);
      await invite(app, ownerJar, "convidada@rede-exemplo.test");
      const token = () =>
        mailer.lastLinkTo("convidada@rede-exemplo.test")?.searchParams.get("token") ?? "";
      const old = token();
      const day = 24 * 60 * 60 * 1000;
      expect(await findInvite(db, old, new Date(Date.now() + 6 * day))).not.toBeNull();
      expect(await findInvite(db, old, new Date(Date.now() + 8 * day))).toBeNull();

      const [row] = await db.select().from(panelInvites);
      const resent = await browse(app, ownerJar, {
        method: "POST",
        url: `/painel/seguranca/usuarios/${row?.userId}/convite`,
        form: { _csrf: await csrfToken(app, ownerJar, "/painel/seguranca/usuarios") },
      });
      expect(resent.headers.location).toBe("/painel/seguranca/usuarios?aviso=convite-reenviado");
      expect(await findInvite(db, old)).toBeNull();
      expect(await findInvite(db, token())).not.toBeNull();
    }));

  it("quem já usava o painel por outro meio também recebe o convite", () =>
    withApp(async ({ app, db, mailer, fake }) => {
      const id = await createUser(db, {
        name: "Assistente Antiga",
        email: "antiga@rede-exemplo.test",
        role: "assistant",
      });
      await db.update(users).set({ emailVerified: true }).where(eq(users.id, id));
      const { jar } = await login(app, fake, OWNER);
      const page = await browse(app, jar, { url: "/painel/seguranca/usuarios" });
      expect(page.body).toContain("sem conta Rede Exemplo vinculada");

      const response = await browse(app, jar, {
        method: "POST",
        url: `/painel/seguranca/usuarios/${id}/convite`,
        form: { _csrf: await csrfToken(app, jar, "/painel/seguranca/usuarios") },
      });

      expect(response.headers.location).toBe("/painel/seguranca/usuarios?aviso=convite-reenviado");
      expect(mailer.lastLinkTo("antiga@rede-exemplo.test")?.pathname).toBe("/entrar/convite");
    }));
});

describe("configuração incompleta", () => {
  it.each([
    ["sem provedor", { IDENTITY_PROVIDER_URL: "" }, "IDENTITY_PROVIDER_URL"],
    ["sem o sub do dono", { IDENTITY_PROVIDER_OWNER_SUB: "" }, "IDENTITY_PROVIDER_OWNER_SUB"],
    [
      "sem o e-mail do dono",
      { IDENTITY_PROVIDER_OWNER_EMAIL: "" },
      "IDENTITY_PROVIDER_OWNER_EMAIL",
    ],
  ])("%s, avisa e não abre outra entrada", async (_name, overrides, variable) => {
    const log = captureLog();
    await withApp(
      async ({ app, db }) => {
        const page = await app.inject({ url: "/entrar" });
        expect(page.statusCode).toBe(503);
        expect(page.body).toContain(variable);
        expect(page.body).not.toContain("<form");
        expect((await app.inject({ url: "/instalar" })).statusCode).toBe(404);
        expect((await app.inject({ url: "/entrar/codigo" })).statusCode).toBe(403);
        // O site público continua no ar.
        expect((await app.inject({ url: "/" })).statusCode).toBe(200);
        expect(await db.select().from(users)).toEqual([]);
        expect(log.text()).toContain(variable);
      },
      { ...overrides, LOG_LEVEL: "info" },
      { logStream: log.logStream },
    );
  });

  it("num site já instalado sem dono vinculado, o log avisa", async () => {
    await installOwner(setupDb, { name: "Dona Exemplo", email: OWNER_EMAIL });
    const log = captureLog();
    await withApp(
      async ({ db }) => {
        expect(log.text()).toContain("nenhum dono tem conta do provedor vinculada");
        expect(await db.select().from(accounts)).toEqual([]);
      },
      { LOG_LEVEL: "info" },
      { logStream: log.logStream },
    );
  });

  it("não vale na demonstração, e a variável vazia vale o padrão", () => {
    const base = {
      DATABASE_URL: "mysql://usuario:senha@127.0.0.1:3306/banco",
      BASE_URL: "https://imobiliaria-exemplo.test",
      AUTH_SECRET: "segredo-ficticio-0123456789abcdef0123",
    };
    expect(() =>
      loadConfig({ ...base, IDENTITY_PROVIDER_ONLY: "true", DEMO_MODE: "true" }),
    ).toThrow("IDENTITY_PROVIDER_ONLY não vale no site de demonstração");
    expect(loadConfig({ ...base, IDENTITY_PROVIDER_ONLY: "" }).IDENTITY_PROVIDER_ONLY).toBe(false);
  });
});

describe("volta ao modo comum", () => {
  it("o dono entra pelo link por e-mail, cadastra a passkey e mantém o vínculo", async () => {
    await withApp(async () => {});
    await withApp(
      async ({ app, db, mailer, fake }) => {
        const jar = await loginWithLink(app, mailer, OWNER_EMAIL);
        expect((await browse(app, jar, { url: "/painel" })).statusCode).toBe(200);
        const passkey = await registerPasskey(app, jar);
        const passkeyJar = await loginWithPasskey(app, passkey);
        expect((await browse(app, passkeyJar, { url: "/painel" })).statusCode).toBe(200);
        // O vínculo continua: ligar a opção de novo não deixa o dono de fora.
        expect(await db.select().from(accounts)).toHaveLength(1);
        expect((await login(app, fake, OWNER)).callback.headers.location).toBe("/painel");
        const old = await app.inject({ url: "/entrar/convite?token=abcdefghijklmnopqrst" });
        expect(old.headers.location).toBe("/entrar");
      },
      { IDENTITY_PROVIDER_ONLY: "false" },
    );
  });
});
