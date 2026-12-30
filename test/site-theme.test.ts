// Tema em uso no site e a escolha em Identidade (ADR-030, #590).
import { readdirSync, readFileSync } from "node:fs";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings } from "../src/db/schema.js";
import { APP_ROOT } from "../src/paths.js";
import { assetUrl } from "../src/routes/assets.js";
import { palette } from "../src/site/palette.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { contrastProblems } from "../src/themes/contrast.js";
import { readThemes, type Theme } from "../src/themes/reader.js";
import { stylesheetOf, themeFileUrl, themeStylesheet } from "../src/themes/stylesheet.js";
import { browse, type CookieJar, csrfFrom, loginWithLink, seedUsers } from "./auth-helpers.js";
import { cssRules } from "./css-helpers.js";
import { PNG } from "./fixtures/images.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";
import { EXAMPLE, SHEET, sheetWith, WOFF2, writeThemeFiles } from "./theme-helpers.js";

const COLOR = "#e3b23c";
const YEAR = "public, max-age=31536000, immutable";
const MINUTE = "public, max-age=60";
const THEME_ID = SHEET.id;

const contract = JSON.parse(
  readFileSync(new URL("../config/theme-contract.json", import.meta.url), "utf8"),
) as { variables: { name: string; use: string }[] };

/** Declarações de um bloco da folha do tema. */
const declarationsOf = (css: string, selector: string) =>
  cssRules(css).find((rule) => rule.selectors.includes(selector))?.declarations;

describe("temas do projeto", () => {
  let themes: Theme[] = [];
  beforeAll(async () => {
    const catalog = await readThemes({ themesDir: "", mediaDir: "", production: true });
    expect(catalog.refused).toEqual([]);
    themes = catalog.themes;
  });

  it("passam todos na conferência, com miniatura e licença", () => {
    const folders = readdirSync(join(APP_ROOT, "themes"));
    expect(themes.map((theme) => theme.folder)).toEqual(folders);
    expect(folders.length).toBeGreaterThan(0);
    for (const theme of themes) {
      expect(theme.folder).toBe(theme.sheet.id);
      expect(theme.preview, theme.folder).toBe("preview.jpg");
      expect(theme.files.map((file) => file.path)).toContain("LICENSE");
      expect(contrastProblems(theme.sheet.colors)).toEqual([]);
    }
  });

  it("preenchem todas as variáveis que o contrato deixa para o tema", () => {
    const defined = contract.variables.filter((item) => item.use === "define");
    for (const { sheet, css } of themes) {
      const light = declarationsOf(themeStylesheet({ sheet, css }, COLOR), ":root");
      const missing = defined
        .map((item) => item.name)
        .filter((name) => !light?.has(name))
        // Sem a fonte na ficha, vale a do site.
        .filter((name) => !(name === "--font" && !sheet.fonts?.text))
        .filter((name) => !(name === "--font-title" && !sheet.fonts?.title));
      expect(missing).toEqual([]);
    }
  });

  it("não são citados pelo nome no código", () => {
    const ids = themes.map((theme) => theme.sheet.id);
    const cited = ["src", "assets", "wizard"].flatMap((folder) =>
      readdirSync(join(APP_ROOT, folder), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.(?:tsx?|js|css|html)$/.test(entry.name))
        .map((entry) => join(entry.parentPath, entry.name))
        .filter((path) =>
          new RegExp(`\\b(?:${ids.join("|")})\\b`, "i").test(readFileSync(path, "utf8")),
        ),
    );
    expect(cited).toEqual([]);
  });
});

describe("folha de estilo do tema", () => {
  const css = themeStylesheet({ sheet: SHEET, css: ".card { color: red }" }, COLOR);

  it("traz a ficha nos dois modos, com a cor calculada contra os fundos do tema", () => {
    const light = declarationsOf(css, ":root");
    expect(light?.get("--bg")).toBe(SHEET.colors.light.bg);
    expect(light?.get("--r-md")).toBe("12px");
    expect(light?.get("--sh-1")).toBe(SHEET.shadows.light.small);
    expect(light?.get("--font-title")).toBe('"Fonte Exemplo",serif');
    expect(light?.has("--font")).toBe(false);
    const { ink, inkDark } = palette(COLOR, SHEET.colors);
    expect(light?.get("--brand-ink")).toBe(ink);
    expect(light?.get("--brand-ink-d")).toBe(inkDark);
    // Os mesmos seletores do CSS base: a aparência fixa e a do aparelho.
    for (const selector of [
      ':root[data-aparencia="escura"]',
      ':root:not([data-aparencia="clara"])',
    ]) {
      const dark = declarationsOf(css, selector);
      expect(dark?.get("--bg"), selector).toBe(SHEET.colors.dark.bg);
      expect(dark?.get("--sh-2"), selector).toBe("none");
    }
  });

  it("declara a fonte com endereço relativo e termina com o theme.css", () => {
    expect(css).toContain('src:url("fonts/titulo.woff2") format("woff2")');
    expect(css).toContain("font-display:swap");
    expect(css.endsWith("\n.card { color: red }")).toBe(true);
  });
});

describe("tema do site", () => {
  let folder: string;
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let owner: CookieJar;

  const start = async (overrides: Parameters<typeof createTestApp>[0] = {}) => {
    ctx = await createTestApp({ THEMES_DIR: folder, ...overrides });
    await resetAuthData(ctx.db);
    await resetCatalogData(ctx.db);
    const users = await seedUsers(ctx.db);
    await ctx.db
      .insert(appSettings)
      .values(identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: COLOR }));
    owner = await loginWithLink(ctx.app, ctx.mailer, users.owner.email);
  };

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "imobiliaria-aberta-temas-"));
  });
  afterEach(async () => {
    await ctx.app.close();
    await rm(folder, { recursive: true, force: true });
  });
  afterAll(async () => {
    const { app, db } = await createTestApp();
    await resetAuthData(db);
    await app.close();
  });

  const open = async (url: string) => (await browse(ctx.app, owner, { url })).body;
  const identityPage = () => open("/painel/site");
  const save = async (form: Record<string, string>) =>
    browse(ctx.app, owner, {
      method: "POST",
      url: "/painel/site",
      form: {
        _csrf: csrfFrom(await identityPage()),
        name: "Imobiliária Exemplo",
        color: COLOR,
        appearance: "auto",
        ...form,
      },
    });
  const storedTheme = async () =>
    (await ctx.db.select().from(appSettings).where(eq(appSettings.key, SITE_KEYS.theme)))[0]?.value;
  const stylesheetIn = (html: string) => html.match(/href="(\/temas\/[^"]+)"/)?.[1];
  const homeStylesheet = async () => stylesheetIn((await ctx.app.inject("/")).body);
  const option = (html: string, id: string) =>
    html.match(new RegExp(`<input type="radio" name="theme" value="${id}"[^>]*>`))?.[0];

  it("sem escolha, o site fica no Reto, e o tema copiado aparece sem reiniciar", async () => {
    await start();
    const before = await identityPage();
    expect(option(before, "reto")).toContain("checked");
    expect(option(before, THEME_ID)).toBeUndefined();
    expect(await homeStylesheet()).toBeUndefined();

    await writeThemeFiles(folder, "exemplo");
    const after = await identityPage();
    expect(option(after, "reto")).toContain("checked");
    expect(option(after, THEME_ID)).not.toContain("checked");
    expect(after).toContain("Pessoa Exemplo · versão 1.0.0 · tema de fora");
    expect(await homeStylesheet()).toBeUndefined();
    expect(await storedTheme()).toBeUndefined();
  });

  it("o tema escolhido muda só as páginas públicas, depois do CSS base", async () => {
    await writeThemeFiles(folder, "exemplo");
    await start();
    expect((await save({ theme: THEME_ID })).statusCode).toBe(303);
    expect(await storedTheme()).toBe(THEME_ID);
    expect(option(await identityPage(), THEME_ID)).toContain("checked");

    for (const url of ["/", "/privacidade", "/anuncie-seu-imovel", "/nao-existe"]) {
      const { body, headers } = await ctx.app.inject({ url, headers: { accept: "text/html" } });
      const base = body.indexOf(assetUrl("/assets/site.css"));
      expect(body.indexOf('href="/temas/'), url).toBeGreaterThan(base);
      expect(headers["content-security-policy"]).toContain("style-src 'self'");
      expect(body).not.toMatch(/\sstyle=|<style/);
    }
    for (const html of [
      await open("/painel"),
      await identityPage(),
      (await ctx.app.inject("/entrar")).body,
      (await ctx.app.inject("/instalar")).body,
    ]) {
      expect(html).not.toMatch(/<link[^>]+\/temas\//);
    }

    // Voltar ao Reto apaga a escolha.
    await save({ theme: "reto" });
    expect(await storedTheme()).toBeUndefined();
    expect(await homeStylesheet()).toBeUndefined();
  });

  it("serve os arquivos do tema com endereço versionado, e só os conferidos", async () => {
    const dir = await writeThemeFiles(folder, "exemplo");
    await start();
    await save({ theme: THEME_ID });
    const url = await homeStylesheet();
    if (!url) throw new Error("a página não liga a folha do tema");
    const css = await ctx.app.inject(url);
    expect(css.headers["content-type"]).toBe("text/css; charset=utf-8");
    expect(css.headers["cache-control"]).toBe(YEAR);
    expect(css.body).toContain(`--bg:${SHEET.colors.light.bg}`);

    const base = url.slice(0, url.lastIndexOf("/"));
    for (const [path, type, content] of [
      ["fonts/titulo.woff2", "font/woff2", WOFF2],
      ["images/fundo.png", "image/png", PNG],
    ] as const) {
      const file = await ctx.app.inject(`${base}/${path}`);
      expect(file.headers["content-type"], path).toBe(type);
      expect(file.headers["cache-control"]).toBe(YEAR);
      expect(file.headers["x-content-type-options"]).toBe("nosniff");
      expect(file.rawPayload).toEqual(content);
    }
    // Endereço de outra versão: o conteúdo atual, sem o cache longo.
    for (const path of ["images/fundo.png", "theme.css?v=000000000000"]) {
      const old = await ctx.app.inject(`/temas/${THEME_ID}/000000000000/${path}`);
      expect(old.statusCode, path).toBe(200);
      expect(old.headers["cache-control"]).toBe(MINUTE);
    }
    for (const path of [
      `${base}/theme.json`,
      `${base}/LICENSE`,
      `${base}/images/outra.png`,
      `${base}/..%2F..%2Fpackage.json`,
      `${base}/images/..%2Ftheme.json`,
      "/temas/outro-tema/000000000000/theme.css",
      "/temas/reto/000000000000/theme.css",
    ]) {
      expect((await ctx.app.inject(path)).statusCode, path).toBe(404);
    }

    // Trocado na pasta por algo que não passa: não sai, e o tema deixa de valer.
    await writeFile(join(dir, "images/fundo.png"), "<svg onload=alert(1)>");
    ctx.app.themes.refresh = () => ctx.app.themes.reload();
    expect((await ctx.app.inject(`${base}/images/fundo.png`)).statusCode).toBe(404);
    expect(await homeStylesheet()).toBeUndefined();
  });

  it("entrega a versão que outro processo do site instalou", async () => {
    const dir = await writeThemeFiles(folder, "exemplo");
    await start();
    await save({ theme: THEME_ID });
    await homeStylesheet();
    // O outro processo troca o tema e já liga a folha nova; este ainda tem a anterior.
    await writeFile(join(dir, "theme.css"), ".card { color: rebeccapurple }");
    await writeFile(join(dir, "images/nova.png"), PNG);
    const [theme] = (
      await readThemes({ themesDir: folder, mediaDir: "", production: false })
    ).themes.filter((item) => item.origin === "external");
    if (!theme) throw new Error("tema de exemplo recusado");
    const { version } = stylesheetOf(theme, COLOR);
    ctx.app.themes.refresh = () => ctx.app.themes.reload();
    const image = await ctx.app.inject(themeFileUrl(theme, "images/nova.png"));
    expect(image.statusCode).toBe(200);
    expect(image.headers["cache-control"]).toBe(YEAR);
    const css = await ctx.app.inject(`${themeFileUrl(theme, "theme.css")}?v=${version}`);
    expect(css.body).toContain("rebeccapurple");
    expect(css.headers["cache-control"]).toBe(YEAR);
  });

  it("a cor nova muda o endereço da folha", async () => {
    await writeThemeFiles(folder, "exemplo");
    await start();
    await save({ theme: THEME_ID });
    const before = await homeStylesheet();
    await save({ theme: THEME_ID, color: "#1f5f8b" });
    const after = await homeStylesheet();
    expect(after).not.toBe(before);
    expect((await ctx.app.inject(String(after))).body).toContain("--brand:#1f5f8b");
  });

  it("a escolha continua depois de atualizar o site, que recria o processo", async () => {
    await writeThemeFiles(folder, "exemplo");
    await start();
    await save({ theme: THEME_ID });
    const before = await homeStylesheet();
    await ctx.app.close();
    ctx = await createTestApp({ THEMES_DIR: folder });
    expect(await homeStylesheet()).toBe(before);
  });

  it("apagar a pasta do tema em uso volta ao Reto, avisa o dono e guarda a escolha", async () => {
    const dir = await writeThemeFiles(folder, "exemplo");
    await start();
    await save({ theme: THEME_ID });
    expect(await open("/painel")).not.toContain('data-pending="tema"');

    await rm(dir, { recursive: true });
    const page = await identityPage();
    expect(page).toContain("data-theme-missing");
    expect(page).toContain("não foi encontrado na pasta dos temas");
    expect(option(page, THEME_ID)).toContain("checked");
    const home = await ctx.app.inject("/");
    expect(home.statusCode).toBe(200);
    expect(stylesheetIn(home.body)).toBeUndefined();
    const pending = await open("/painel");
    expect(pending).toContain('data-pending="tema"');
    expect(pending).toContain("1 pendência hoje");

    // Mudar o nome não troca o tema guardado, que volta com a pasta.
    expect((await save({ theme: THEME_ID, name: "Outro Nome" })).statusCode).toBe(303);
    expect(await storedTheme()).toBe(THEME_ID);
    // As outras abas também não: elas gravam só os próprios campos.
    const contacts = await browse(ctx.app, owner, {
      method: "POST",
      url: "/painel/site/canais",
      form: { _csrf: csrfFrom(await identityPage()), email: "contato@exemplo.test" },
    });
    expect(contacts.statusCode).toBe(303);
    expect(await storedTheme()).toBe(THEME_ID);
    await writeThemeFiles(folder, "exemplo");
    await identityPage();
    expect(await homeStylesheet()).toBeDefined();
    expect(await open("/painel")).not.toContain('data-pending="tema"');
  });

  it("um tema com problema aparece com o motivo e não pode ser escolhido", async () => {
    await writeThemeFiles(folder, "exemplo", { ...EXAMPLE, "script.js": "alert(1)" });
    await writeThemeFiles(folder, "claro", {
      "theme.json": sheetWith({
        id: "claro",
        name: "Tema <claro>",
        colors: { ...SHEET.colors, light: { ...SHEET.colors.light, text: "#cccccc" } },
      }),
    });
    await start();
    const page = await identityPage();
    expect(page).toContain('data-theme-refused="exemplo"');
    expect(page).toContain("script.js: Arquivo não aceito.");
    expect(page).toContain("theme.json: colors.light.text: contraste de");
    expect(page).toContain("Tema &lt;claro>");
    for (const id of [THEME_ID, "claro"]) {
      expect(option(page, id)).toBeUndefined();
      const refused = await save({ theme: id });
      expect(refused.statusCode).toBe(400);
      expect(refused.body).toContain("Este tema não pode ser usado. Escolha outro da lista.");
    }
    expect(await storedTheme()).toBeUndefined();
  });

  it("um envio sem tema, ou com um tema recusado, mantém o que está gravado", async () => {
    await writeThemeFiles(folder, "exemplo");
    await start();
    await save({ theme: THEME_ID });
    // O tema sumiu da lista entre abrir a tela e salvar: volta marcado o gravado.
    const refused = await save({ theme: "sumiu", name: "Outro Nome" });
    expect(refused.statusCode).toBe(400);
    expect(option(refused.body, THEME_ID)).toContain("checked");
    expect(refused.body).toContain('value="Outro Nome"');
    // Sem opção marcada, o navegador não manda o campo.
    expect((await save({ name: "Outro Nome" })).statusCode).toBe(303);
    expect(await storedTheme()).toBe(THEME_ID);
  });

  it("sem THEMES_DIR, oferece os temas do projeto e diz como usar os de fora", async () => {
    await start({ THEMES_DIR: undefined });
    const page = await identityPage();
    expect(page).toContain("informa o caminho na variável THEMES_DIR");
    for (const id of readdirSync(join(APP_ROOT, "themes"))) {
      expect(option(page, id)).toBeDefined();
      expect((await save({ theme: id })).statusCode).toBe(303);
      const url = await homeStylesheet();
      expect(url).toContain(`/temas/${id}/`);
      expect((await ctx.app.inject(String(url))).statusCode).toBe(200);
    }
  });

  it("com THEMES_DIR dentro do projeto em produção, explica e continua no ar", async () => {
    await start({ NODE_ENV: "production", THEMES_DIR: join(process.cwd(), "temas") });
    const page = await identityPage();
    expect(page).toContain("data-themes-folder");
    expect(page).toContain("fora da pasta da aplicação");
    expect((await ctx.app.inject("/")).statusCode).toBe(200);
  });

  it("em desenvolvimento, a mudança no CSS aparece ao recarregar a página", async () => {
    const dir = await writeThemeFiles(folder, "exemplo");
    await start({ NODE_ENV: "development" });
    await save({ theme: THEME_ID });
    const before = await homeStylesheet();
    await writeFile(join(dir, "theme.css"), ".card { color: rebeccapurple }");
    const after = String(await homeStylesheet());
    expect(after).not.toBe(before);
    expect((await ctx.app.inject(after)).body).toContain("rebeccapurple");
  });

  it("um tema do projeto copiado para a pasta de fora não o substitui", async () => {
    const [id = ""] = readdirSync(join(APP_ROOT, "themes"));
    await cp(join(APP_ROOT, "themes", id), join(folder, "copia"), { recursive: true });
    await start();
    const page = await identityPage();
    expect(page).toContain('data-theme-refused="copia"');
    expect(page).toContain("um tema do projeto já usa");
    expect((await ctx.app.themes.find(id))?.origin).toBe("project");
  });
});
