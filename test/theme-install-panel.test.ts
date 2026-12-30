// Instalar, atualizar e remover temas em Identidade (ADR-030, #594).
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { appSettings } from "../src/db/schema.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  type CookieJar,
  csrfFrom,
  loginWithLink,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { JPEG } from "./fixtures/images.js";
import { multipart } from "./fixtures/multipart.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";
import { EXAMPLE, SHEET, sheetWith, themeZip, writeThemeFiles } from "./theme-helpers.js";

const ID = SHEET.id;
const V2 = { ...EXAMPLE, "theme.json": sheetWith({ version: "2.0.0" }) };
const BASE = "/painel/site/temas";

describe("instalação de temas no painel", () => {
  let folder: string;
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let users: SeededUsers;
  let owner: CookieJar;

  const start = async (overrides: Parameters<typeof createTestApp>[0] = {}) => {
    ctx = await createTestApp({ THEMES_DIR: folder, ...overrides });
    await resetAuthData(ctx.db);
    await resetCatalogData(ctx.db);
    users = await seedUsers(ctx.db);
    await ctx.db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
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

  const open = (url: string, jar = owner) => browse(ctx.app, jar, { url });
  /** O token vale para a sessão do navegador; o Início o tem para todos os papéis. */
  const csrf = async (jar = owner) => csrfFrom((await open("/painel", jar)).body);
  const post = async (url: string, form: Record<string, string> = {}, jar = owner) =>
    browse(ctx.app, jar, { method: "POST", url, form: { _csrf: await csrf(jar), ...form } });
  const upload = async (data: Buffer, jar = owner, filename = "tema.zip") => {
    const { payload, contentType } = multipart({ _csrf: await csrf(jar) }, [
      { field: "tema", filename, data, type: "application/zip" },
    ]);
    const response = await ctx.app.inject({
      method: "POST",
      url: `${BASE}/enviar`,
      payload,
      headers: { "content-type": contentType, cookie: jar.header() },
    });
    return response;
  };
  const choose = (theme: string) =>
    post("/painel/site", { name: "Imobiliária Exemplo", color: "#1f5f8b", theme });
  const stylesheet = async () =>
    (await ctx.app.inject("/")).body.match(/href="(\/temas\/[^"]+)"/)?.[1];

  it("envia, mostra a ficha, confirma, e o tema aparece na escolha sem reiniciar", async () => {
    await start();
    const identity = (await open("/painel/site")).body;
    expect(identity).toContain(`href="${BASE}/instalar"`);
    const form = (await open(`${BASE}/instalar`)).body;
    expect(form).toContain('enctype="multipart/form-data"');
    expect(form).toContain("alguém de confiança");
    expect(form).toContain("muda a aparência");

    const sent = await upload(await themeZip(EXAMPLE, "tema-main/"));
    expect(sent.statusCode).toBe(303);
    const review = String(sent.headers.location);
    const page = (await open(review)).body;
    for (const text of ["Tema de exemplo", "Pessoa Exemplo", "1.0.0", "MIT", "Tema novo"]) {
      expect(page).toContain(text);
    }
    const thumbnail = await open(`${review}/miniatura`);
    expect(thumbnail.headers["content-type"]).toBe("image/jpeg");
    expect(thumbnail.headers["cache-control"]).toBe("private, no-store");
    expect(thumbnail.rawPayload).toEqual(JPEG);
    // Só a confirmação instala.
    expect((await open("/painel/site")).body).not.toContain(`value="${ID}"`);

    const done = await post(`${review}/instalar`);
    expect(done.headers.location).toBe("/painel/site?aviso=tema-instalado");
    const after = (await open("/painel/site?aviso=tema-instalado")).body;
    expect(after).toContain(`value="${ID}"`);
    expect(after).toContain(`data-theme-installed="${ID}"`);
    expect(after).toContain("Tema instalado.");
    expect(await stylesheet()).toBeUndefined();
    expect((await post(`${review}/instalar`)).headers.location).toContain("tema-expirado");
  });

  it("atualiza o tema em uso, com a versão de antes e a nova na tela", async () => {
    await writeThemeFiles(folder, "exemplo");
    await start();
    await choose(ID);
    const before = await stylesheet();
    const review = String((await upload(await themeZip(V2))).headers.location);
    expect((await open(review)).body).toContain("A versão 1.0.0 será trocada pela 2.0.0.");
    expect(await stylesheet()).toBe(before);
    const done = await post(`${review}/instalar`);
    expect(done.headers.location).toContain("tema-atualizado");
    const after = await stylesheet();
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
    expect((await ctx.app.inject(String(after))).statusCode).toBe(200);
  });

  it("um envio recusado mostra os motivos e não muda o tema em uso", async () => {
    await writeThemeFiles(folder, "exemplo");
    await start();
    await choose(ID);
    const before = await stylesheet();
    const refused = await upload(
      await themeZip({ ...V2, "theme.css": '@import "https://exemplo.test/a.css";', "a.js": "x" }),
    );
    expect(refused.statusCode).toBe(400);
    expect(refused.body).toContain("a.js: Arquivo não aceito.");
    expect(refused.body).toContain("Nada mudou no site");
    expect((await upload(Buffer.alloc(11 * 1024 * 1024))).body).toContain("passa de 10 MB");
    expect((await upload(Buffer.alloc(0), owner, "")).body).toContain("Escolha o arquivo .zip");
    // Cancelar um envio aceito também não muda nada.
    const review = String((await upload(await themeZip(V2))).headers.location);
    expect((await post(`${review}/descartar`)).headers.location).toContain("tema-cancelado");
    expect(await stylesheet()).toBe(before);
    expect(await readdir(folder)).toEqual(["exemplo"]);
  });

  it("dois arquivos no envio ou um envio sem o token do formulário não passam", async () => {
    await start();
    const file = { field: "tema", filename: "a.zip", data: await themeZip() };
    const send = async (fields: Record<string, string>, files: (typeof file)[]) => {
      const { payload, contentType } = multipart(fields, files);
      return ctx.app.inject({
        method: "POST",
        url: `${BASE}/enviar`,
        payload,
        headers: { "content-type": contentType, cookie: owner.header() },
      });
    };
    expect((await send({ _csrf: await csrf() }, [file, file])).statusCode).toBe(413);
    expect((await send({}, [file])).statusCode).toBe(403);
    expect(await readdir(folder)).toEqual([]);
  });

  it("remove com confirmação, menos o tema escolhido", async () => {
    await writeThemeFiles(folder, "exemplo");
    await writeThemeFiles(folder, "pasta com espaço & acentuação", {
      "theme.json": sheetWith({ id: "outro", name: "Outro <tema>", fonts: {} }),
    });
    await start();
    await choose(ID);
    const page = (await open("/painel/site")).body;
    expect(page).toContain("É o tema escolhido.");
    const query = `pasta=${encodeURIComponent("pasta com espaço & acentuação")}`;
    expect(page).toContain(`href="${BASE}/excluir?${query}"`);
    expect(page).not.toContain(`href="${BASE}/excluir?pasta=exemplo"`);
    const confirm = (await open(`${BASE}/excluir?${query}`)).body;
    expect(confirm).toContain("Remover o tema Outro &lt;tema>?");
    expect(confirm).toContain(`action="${BASE}/remover?${query}"`);

    expect((await post(`${BASE}/remover?${query}`)).headers.location).toContain("tema-removido");
    const inUse = await post(`${BASE}/remover?pasta=exemplo`);
    expect(inUse.headers.location).toContain("tema-em-uso");
    expect(await readdir(folder)).toEqual(["exemplo"]);
    expect(await stylesheet()).toBeDefined();
    await choose("reto");
    await post(`${BASE}/remover?pasta=exemplo`);
    expect(await readdir(folder)).toEqual([]);
  });

  it("com THEMES_INSTALL=false, o servidor recusa as três ações, e a escolha funciona", async () => {
    await writeThemeFiles(folder, "exemplo");
    await start();
    const review = String((await upload(await themeZip(V2))).headers.location);
    await ctx.app.close();
    ctx = await createTestApp({ THEMES_DIR: folder, THEMES_INSTALL: "false" });

    const page = (await open("/painel/site")).body;
    expect(page).toContain('data-themes-closed="locked"');
    expect(page).not.toContain(BASE);
    expect((await open(`${BASE}/instalar`)).body).not.toContain('type="file"');
    for (const response of [
      await upload(await themeZip(V2)),
      await post(`${review}/instalar`),
      await post(`${BASE}/remover?pasta=exemplo`),
    ]) {
      expect(response.statusCode).toBe(403);
      expect(response.body).toContain('data-themes-closed="locked"');
    }
    expect(
      (await ctx.app.themes.reload()).themes.find((t) => t.sheet.id === ID)?.sheet.version,
    ).toBe("1.0.0");
    expect((await choose(ID)).statusCode).toBe(303);
    expect(await stylesheet()).toContain(`/temas/${ID}/`);
  });

  it("sem a pasta, a tela explica e não oferece o envio", async () => {
    await start({ THEMES_DIR: undefined });
    expect((await open("/painel/site")).body).not.toContain(BASE);
    const page = await open(`${BASE}/instalar`);
    expect(page.body).toContain('data-themes-closed="unset"');
    expect(page.body).not.toContain('type="file"');
    expect((await upload(await themeZip())).statusCode).toBe(409);
  });

  it("corretor e assistente não veem nem usam a instalação", async () => {
    await writeThemeFiles(folder, "exemplo");
    await start();
    const review = String((await upload(await themeZip(V2))).headers.location);
    const broker = await seedBroker(ctx.db);
    for (const email of [users.assistant.email, broker.email]) {
      const jar = await loginWithLink(ctx.app, ctx.mailer, email);
      for (const url of [`${BASE}/instalar`, review, `${review}/miniatura`, "/painel/site"]) {
        expect((await open(url, jar)).statusCode, url).toBe(403);
      }
      expect((await upload(await themeZip(V2), jar)).statusCode).toBe(403);
      expect((await post(`${review}/instalar`, {}, jar)).statusCode).toBe(403);
      expect((await post(`${BASE}/remover?pasta=exemplo`, {}, jar)).statusCode).toBe(403);
    }
    expect(
      (await ctx.app.themes.reload()).themes.find((t) => t.sheet.id === ID)?.sheet.version,
    ).toBe("1.0.0");
    const [stored] = await ctx.db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, SITE_KEYS.theme));
    expect(stored).toBeUndefined();
  });
});
