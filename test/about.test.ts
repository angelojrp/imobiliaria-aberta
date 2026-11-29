import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings } from "../src/db/schema.js";
import { identityRows, parseSiteAbout, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

describe("validação da página Sobre", () => {
  it("normaliza o texto e confere ano e CRECI", () => {
    const ok = parseSiteAbout({
      aboutText: "  Começamos em 2009.\r\n\r\n\r\n\r\nHoje somos quatro.  ",
      activeSince: " 2009 ",
      creci: " J-00000/BA ",
    });
    expect(ok).toEqual({
      ok: true,
      about: {
        aboutText: "Começamos em 2009.\n\nHoje somos quatro.",
        activeSince: 2009,
        creci: "J-00000/BA",
      },
    });
    const bad = parseSiteAbout({
      aboutText: "x".repeat(2001),
      activeSince: "209",
      creci: "<script>",
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok)
      expect(Object.keys(bad.errors).sort()).toEqual(["aboutText", "activeSince", "creci"]);
    const future = parseSiteAbout({
      aboutText: "",
      activeSince: String(new Date().getFullYear() + 1),
      creci: "",
    });
    expect(future.ok).toBe(false);
    expect(parseSiteAbout({ aboutText: "", activeSince: "", creci: "" })).toEqual({
      ok: true,
      about: { aboutText: undefined, activeSince: undefined, creci: undefined },
    });
  });
});

describe("página Sobre", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetAuthData(db);
    await db.delete(appSettings);
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
  });

  async function saveAbout(jar: CookieJar, values: Record<string, string>) {
    const csrf = await csrfToken(app, jar, "/painel/seguranca");
    return browse(app, jar, {
      method: "POST",
      url: "/painel/site/sobre",
      form: { _csrf: csrf, ...values },
    });
  }

  async function setting(key: string) {
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, key));
    return row?.value;
  }

  it("sem história, responde 404 e não aparece no menu", async () => {
    const page = await app.inject({ url: "/sobre" });
    expect(page.statusCode).toBe(404);
    expect(page.body).toContain("Não achamos esta página");
    expect((await app.inject({ url: "/" })).body).not.toContain('href="/sobre"');
  });

  it("o dono escreve a história, e o site mostra com escape e quebras de linha", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const saved = await saveAbout(owner, {
      aboutText: "Começamos numa sala <b>pequena</b>.\nHoje somos quatro.",
      activeSince: "2009",
      creci: "J-00000",
    });
    expect(saved.statusCode).toBe(303);
    expect(saved.headers.location).toBe("/painel/site/sobre?aviso=sobre-salvo");
    expect(await setting(SITE_KEYS.creci)).toBe("J-00000");

    const page = await app.inject({ url: "/sobre" });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain(
      '<p class="pre about-story">Começamos numa sala &lt;b>pequena&lt;/b>.\nHoje somos quatro.</p>',
    );
    expect(page.body).toContain("2009");
    expect(page.body).toContain('<a href="/sobre" aria-current="page">Sobre</a>');

    // O menu e o rodapé de todas as páginas passam a ter Sobre e o CRECI.
    const home = (await app.inject({ url: "/" })).body;
    expect(home).toContain('<a href="/sobre">Sobre</a>');
    expect(home).toContain("CRECI J-00000");

    // Apagar a história tira a página do site.
    await saveAbout(owner, { aboutText: "", activeSince: "", creci: "" });
    expect(await setting(SITE_KEYS.aboutText)).toBeUndefined();
    expect((await app.inject({ url: "/sobre" })).statusCode).toBe(404);
  });

  it("recusa dados inválidos e mantém o digitado, com escape", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const response = await saveAbout(owner, {
      aboutText: "História",
      activeSince: "20x9",
      creci: '"><script>',
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Informe o ano com quatro dígitos");
    // Dentro do atributo, as aspas são escapadas: nada sai do value.
    expect(response.body).toContain('value="&#34;><script>"');
    expect(await setting(SITE_KEYS.aboutText)).toBeUndefined();
  });

  it("só o dono edita a página Sobre", async () => {
    const assistant = await loginWithLink(app, mailer, users.assistant.email);
    const response = await saveAbout(assistant, {
      aboutText: "Tentativa",
      activeSince: "",
      creci: "",
    });
    expect(response.statusCode).toBe(403);
    expect(await setting(SITE_KEYS.aboutText)).toBeUndefined();
    const anonymous = await app.inject({
      method: "POST",
      url: "/painel/site/sobre",
      payload: { aboutText: "x" },
    });
    expect([302, 303, 401, 403]).toContain(anonymous.statusCode);
  });
});
