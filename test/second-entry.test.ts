import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { IDENTITY_PROVIDER_ID } from "../src/auth/identity-provider.js";
import { secondEntrySnoozeKey } from "../src/auth/second-entry.js";
import { removeUser } from "../src/auth/users.js";
import { accounts, appSettings } from "../src/db/schema.js";
import { LOST_PHONE_GUIDE_URL } from "../src/views/second-entry.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  registerPasskey,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import { FakeIdentityProvider } from "./fake-identity-provider.js";
import { createTestApp, resetAuthData } from "./helpers.js";

/** Segunda forma de entrada (#530): aviso no Início, adiamento e ajuda na tela de entrada. */

const SNOOZE_PATH = "/painel/segunda-entrada/adiar";

const home = async (app: FastifyInstance, jar: CookieJar, url = "/painel") =>
  (await browse(app, jar, { url })).body;

/** Só o aviso, sem o resto do Início. */
const warning = (html: string) => html.match(/data-second-entry[\s\S]*?<\/form>/)?.[0];

describe("sem e-mail de envio", async () => {
  const { app, db, mailer } = await createTestApp({}, { emailConfigured: false });
  let seeded: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetAuthData(db);
    seeded = await seedUsers(db);
    mailer.messages.length = 0;
  });

  it("o dono com uma passkey vê os dois caminhos; a segunda passkey tira o aviso", async () => {
    const jar = await loginWithLink(app, mailer, seeded.owner.email);
    await registerPasskey(app, jar);

    const html = await home(app, jar);
    const notice = warning(html);
    expect(notice).toContain("Você só tem uma forma de entrar no painel.");
    expect(notice).toContain("Se perder o aparelho em que entra com a digital ou o rosto");
    expect(notice).toContain(`${LOST_PHONE_GUIDE_URL}#cadastrar-outro-aparelho`);
    expect(notice).toContain('href="/painel/email"');
    expect(html).not.toContain("cadastre este aparelho");

    await registerPasskey(app, jar, "Computador");
    expect(await home(app, jar)).not.toContain("data-second-entry");
  });

  it("sem nenhuma forma, pede a passkey deste aparelho, sem repetir o convite antigo", async () => {
    const jar = await loginWithLink(app, mailer, seeded.owner.email);

    const html = await home(app, jar);
    expect(warning(html)).toContain("Você ainda não tem como entrar de novo no painel.");
    expect(warning(html)).toContain(
      "Cadastrar este aparelho, para entrar com a digital ou o rosto",
    );
    expect(warning(html)).toContain("Não saia do painel");
    expect(html).not.toContain("cadastre este aparelho");
  });

  it("para quem não é o dono, o único caminho é a passkey", async () => {
    const jar = await loginWithLink(app, mailer, seeded.assistant.email);
    await registerPasskey(app, jar);

    const notice = warning(await home(app, jar));
    expect(notice).toContain("Cadastre outro aparelho");
    expect(notice).not.toContain("/painel/email");
  });

  it("adiar esconde o aviso só da própria pessoa, até o prazo vencer", async () => {
    const jar = await loginWithLink(app, mailer, seeded.owner.email);
    const other = await loginWithLink(app, mailer, seeded.assistant.email);
    await registerPasskey(app, jar);

    const response = await browse(app, jar, {
      method: "POST",
      url: SNOOZE_PATH,
      form: { _csrf: await csrfToken(app, jar, "/painel") },
    });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/painel?aviso=entrada-adiada");

    const html = await home(app, jar, "/painel?aviso=entrada-adiada");
    expect(html).toContain("O aviso volta daqui a 30 dias.");
    expect(html).not.toContain("data-second-entry");
    expect(html).not.toContain("cadastre este aparelho");
    expect(await home(app, other)).toContain("data-second-entry");

    const key = secondEntrySnoozeKey(seeded.owner.id);
    const [stored] = await db.select().from(appSettings).where(eq(appSettings.key, key));
    const days = (Date.parse(stored?.value ?? "") - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(30);

    await db
      .update(appSettings)
      .set({ value: new Date(Date.now() - 1000).toISOString() })
      .where(eq(appSettings.key, key));
    expect(await home(app, jar)).toContain("data-second-entry");
  });

  it("adiar exige o token CSRF", async () => {
    const jar = await loginWithLink(app, mailer, seeded.owner.email);

    const response = await browse(app, jar, { method: "POST", url: SNOOZE_PATH, form: {} });
    expect(response.statusCode).toBe(403);
    expect(await home(app, jar)).toContain("data-second-entry");
  });

  it("remover o acesso apaga o adiamento", async () => {
    const jar = await loginWithLink(app, mailer, seeded.assistant.email);
    await browse(app, jar, {
      method: "POST",
      url: SNOOZE_PATH,
      form: { _csrf: await csrfToken(app, jar, "/painel") },
    });
    const key = secondEntrySnoozeKey(seeded.assistant.id);
    const stored = () => db.select().from(appSettings).where(eq(appSettings.key, key));
    expect(await stored()).toHaveLength(1);

    expect(await removeUser(db, seeded.owner.id, seeded.assistant.id)).toBe("removed");
    expect(await stored()).toHaveLength(0);
  });

  it("a tela de entrada leva ao guia de quem perdeu o celular", async () => {
    const response = await app.inject("/entrar");
    expect(response.body).toContain(`href="${LOST_PHONE_GUIDE_URL}"`);
    expect(response.body).toContain("Perdi meu celular");
  });
});

describe("com e-mail de envio", async () => {
  const { app, db, mailer } = await createTestApp();
  let seeded: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetAuthData(db);
    seeded = await seedUsers(db);
    mailer.messages.length = 0;
  });

  it("só o link por e-mail é uma forma: pede a passkey, e com ela o aviso some", async () => {
    const jar = await loginWithLink(app, mailer, seeded.owner.email);

    const notice = warning(await home(app, jar));
    expect(notice).toContain("Hoje você só entra pelo link enviado ao seu e-mail.");
    expect(notice).toContain("Cadastrar este aparelho, para entrar com a digital ou o rosto");
    expect(notice).not.toContain("/painel/email");

    await registerPasskey(app, jar);
    expect(await home(app, jar)).not.toContain("data-second-entry");
  });
});

describe("conta do provedor de identidade vinculada", async () => {
  const fake = await FakeIdentityProvider.start();
  const { app, db, mailer } = await createTestApp(
    { IDENTITY_PROVIDER_URL: fake.issuer },
    { emailConfigured: false },
  );
  let seeded: SeededUsers;
  afterAll(async () => {
    await app.close();
    await fake.stop();
  });

  beforeEach(async () => {
    await resetAuthData(db);
    seeded = await seedUsers(db);
    mailer.messages.length = 0;
  });

  const linkAccount = (userId: string) =>
    db.insert(accounts).values({
      id: randomUUID(),
      accountId: "conta-ficticia",
      providerId: IDENTITY_PROVIDER_ID,
      userId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

  it("conta como forma de entrada", async () => {
    const jar = await loginWithLink(app, mailer, seeded.owner.email);
    await linkAccount(seeded.owner.id);
    expect(warning(await home(app, jar))).toContain("Hoje você só entra com a sua conta Google.");

    await registerPasskey(app, jar);
    expect(await home(app, jar)).not.toContain("data-second-entry");
  });
});

describe("guia Perdi meu celular", () => {
  it("existe no caminho e com a seção que o painel aponta", () => {
    const path = LOST_PHONE_GUIDE_URL.split("/blob/main/")[1] ?? "";
    const guide = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    expect(guide).toMatch(/^# Perdi meu celular$/m);
    expect(guide).toMatch(/^## Cadastrar outro aparelho$/m);
  });
});
