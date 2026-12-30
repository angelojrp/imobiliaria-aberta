// O que o projeto dá a quem faz temas (#593): o tema modelo, os comandos de conferência
// e de ZIP, o preparo do ambiente de prévia e os documentos gerados.
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { count, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CONTRACT_GUIDE,
  contractGuide,
  readContract,
  THEME_SCHEMA_FILE,
  themeSchemaFile,
} from "../scripts/themes/docs.js";
import { createOwnerLink } from "../src/auth/owner-link.js";
import { loadConfig } from "../src/config.js";
import { appSettings, cities, properties, states } from "../src/db/schema.js";
import { DEMO_CITY, DEMO_STATE } from "../src/demo/restore.js";
import { createStorage } from "../src/media/storage.js";
import { ZipReader } from "../src/portability/zip.js";
import { SITE_KEYS } from "../src/site/settings.js";
import { runThemeCli } from "../src/themes/cli.js";
import { ThemeSheet } from "../src/themes/model.js";
import { checkTheme } from "../src/themes/package.js";
import {
  choosePreviewTheme,
  loadPreviewData,
  PREVIEW_MARKER,
  PREVIEW_OWNER_EMAIL,
  PreviewRefused,
  preparePreview,
} from "../src/themes/preview.js";
import { readThemes } from "../src/themes/reader.js";
import { seedUsers } from "./auth-helpers.js";
import { classesOf, cssRules } from "./css-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";
import { EXAMPLE, SHEET, sheetWith, writeThemeFiles } from "./theme-helpers.js";

const MODEL = fileURLToPath(new URL("../theme-kit/meu-tema", import.meta.url));

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "imobiliaria-aberta-kit-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function cli(...args: string[]) {
  const out: string[] = [];
  const errors: string[] = [];
  const code = await runThemeCli(args, {
    log: (line) => out.push(line),
    error: (line) => errors.push(line),
    cwd: root,
  });
  return { code, out: out.join("\n"), errors: errors.join("\n") };
}

describe("tema modelo", () => {
  it("passa na conferência", async () => {
    const result = await checkTheme(MODEL);
    expect(result.ok ? [] : result.problems).toEqual([]);
  });

  it("só usa variáveis e classes do contrato", async () => {
    const contract = readContract();
    const variables = new Set(contract.variables.map((item) => item.name));
    const classes = new Set(contract.classes.map((item) => item.name));
    const css = await readFile(join(MODEL, "theme.css"), "utf8");
    const used = [...css.matchAll(/var\((--[\w-]+)/g)].map(([, name = ""]) => name);
    expect(used.filter((name) => !variables.has(name))).toEqual([]);
    const selected = cssRules(css).flatMap((rule) => rule.selectors.flatMap(classesOf));
    expect(selected.filter((name) => !classes.has(name))).toEqual([]);
  });
});

describe("comando de conferência", () => {
  it("aprova um tema que o painel aceita, pelo caminho relativo", async () => {
    await writeThemeFiles(root, "exemplo");
    const { code, out, errors } = await cli("check", "exemplo");
    expect({ code, errors }).toEqual({ code: 0, errors: "" });
    expect(out).toContain("Tema aprovado: Tema de exemplo 1.0.0 (tema-exemplo), contrato 1.");
  });

  it("aponta o arquivo e o motivo de cada problema", async () => {
    await writeThemeFiles(root, "exemplo", {
      ...EXAMPLE,
      "theme.css": '@import "x.css";',
      "script.js": "alert(1)",
      "images/fundo.png": "não é imagem",
    });
    const { code, errors } = await cli("check", "exemplo");
    expect(code).toBe(1);
    expect(errors).toContain("Tema recusado: 3 problemas para corrigir.");
    expect(errors).toContain("- script.js: Arquivo não aceito.");
    expect(errors).toContain("- images/fundo.png: O conteúdo não é do tipo que o nome diz.");
    expect(errors).toContain("- theme.css: Linha 1: @import não é aceito.");
  });

  // O leitor das pastas ignora um id de tema do projeto: o comando tem de avisar antes.
  it.each(["reto", "suave"])("recusa o id %s, que o painel ignoraria", async (id) => {
    await writeThemeFiles(root, "exemplo", { ...EXAMPLE, "theme.json": sheetWith({ id }) });
    const { code, errors } = await cli("check", "exemplo");
    expect(code).toBe(1);
    expect(errors).toContain(`- theme.json: id: um tema do projeto já usa "${id}"`);
  });

  it("diz quando a pasta não existe", async () => {
    const { code, errors } = await cli("check", "nada");
    expect(code).toBe(1);
    expect(errors).toContain("- tema: O site não encontrou a pasta do tema.");
  });

  it.each([[[]], [["check"]], [["check", "a", "b"]], [["apagar", "a"]], [["zip", "a", "b", "c"]]])(
    "mostra o uso com %j",
    async (args) => {
      const { code, errors } = await cli(...args);
      expect(code).toBe(2);
      expect(errors).toContain("zip <pasta do tema>");
    },
  );
});

describe("comando do ZIP", () => {
  it("gera uma pasta com o id e só os arquivos do tema", async () => {
    const folder = await writeThemeFiles(root, "exemplo", {
      ...EXAMPLE,
      ".git/config": "segredo",
      ".gitignore": "x",
    });
    await symlink(join(folder, "README.md"), join(folder, "atalho.md"));
    const { code, out } = await cli("zip", "exemplo");
    expect(code).toBe(0);
    expect(out).toContain("tema-exemplo-1.0.0.zip");
    const zip = await ZipReader.open(join(root, "tema-exemplo-1.0.0.zip"));
    try {
      const names = [...zip.entries.keys()].sort();
      expect(names).toEqual(
        Object.keys(EXAMPLE)
          .map((path) => `tema-exemplo/${path}`)
          .sort(),
      );
      const sheet = await zip.read("tema-exemplo/theme.json", 64 * 1024);
      expect(sheet?.toString()).toBe(JSON.stringify(SHEET));
    } finally {
      await zip.close();
    }
  });

  it("o ZIP extraído na pasta dos temas vale no painel", async () => {
    await writeThemeFiles(root, "exemplo");
    await cli("zip", "exemplo");
    const themesDir = join(root, "temas");
    const zip = await ZipReader.open(join(root, "tema-exemplo-1.0.0.zip"));
    try {
      for (const name of zip.entries.keys()) {
        const data = await zip.read(name, 1024 * 1024);
        await writeThemeFiles(themesDir, "", { [name]: data ?? "" });
      }
    } finally {
      await zip.close();
    }
    const catalog = await readThemes({ themesDir, mediaDir: root, production: false });
    expect(catalog.themes.map((theme) => theme.sheet.id)).toContain("tema-exemplo");
  });

  it("não gera o ZIP de um tema recusado", async () => {
    await writeThemeFiles(root, "exemplo", { ...EXAMPLE, "app.js": "x" });
    expect((await cli("zip", "exemplo")).code).toBe(1);
    expect(await readdir(root)).toEqual(["exemplo"]);
  });

  it("não grava o ZIP dentro do tema nem numa pasta que não existe", async () => {
    await writeThemeFiles(root, "exemplo");
    const inside = await cli("zip", "exemplo", "exemplo/images");
    expect(inside).toMatchObject({ code: 2 });
    expect(inside.errors).toContain("fora da pasta do tema");
    expect((await cli("zip", "exemplo", "nada")).code).toBe(2);
    expect((await checkTheme(join(root, "exemplo"))).ok).toBe(true);
  });
});

describe("documentos gerados", () => {
  const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

  // A referência sai da lista que test/theme-contract.test.ts confere contra as páginas.
  it("a referência do contrato está em dia (npm run theme:docs)", async () => {
    expect(await read(CONTRACT_GUIDE)).toBe(contractGuide(readContract()));
  });

  it("o JSON Schema do theme.json está em dia (npm run theme:docs)", async () => {
    expect(JSON.parse(await read(THEME_SCHEMA_FILE))).toEqual(JSON.parse(themeSchemaFile()));
  });

  it("o guia explica cada campo da ficha", async () => {
    const guide = await read("docs/guides/criar-um-tema.md");
    for (const field of Object.keys(ThemeSheet.properties)) {
      expect(guide, field).toMatch(new RegExp(`\`${field}[\`.]`));
    }
    for (const color of Object.keys(SHEET.colors.light)) expect(guide).toContain(`\`${color}\``);
  });
});

describe("preparo do ambiente de prévia", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await resetAuthData(ctx.db);
    await resetCatalogData(ctx.db);
  });
  afterAll(async () => {
    const { app, db } = ctx;
    await resetAuthData(db);
    await resetCatalogData(db);
    // As outras suítes contam só as UFs e os municípios do IBGE.
    await db.delete(cities).where(eq(cities.ibgeCode, DEMO_CITY.ibgeCode));
    await db.delete(states).where(eq(states.code, DEMO_STATE.code));
    await app.close();
  });

  const load = () => loadPreviewData(ctx.db, createStorage(ctx.config));
  const total = async () => (await ctx.db.select({ total: count() }).from(properties))[0]?.total;
  const setting = async (key: string) =>
    (await ctx.db.select().from(appSettings).where(eq(appSettings.key, key)))[0]?.value;
  const catalog = (themesDir: string) =>
    readThemes({ themesDir, mediaDir: ctx.config.MEDIA_DIR, production: false });

  it("carrega os dados fictícios uma vez só, num banco vazio", async () => {
    expect(await load()).toBe(true);
    const loaded = await total();
    expect(loaded).toBeGreaterThan(0);
    expect(await setting(PREVIEW_MARKER)).toBeDefined();
    // O autor entra no painel com o link de acesso deste dono.
    const link = await createOwnerLink(ctx.config, ctx.db, PREVIEW_OWNER_EMAIL);
    expect(link.pathname).toBe("/entrar/confirmar");
    expect(await load()).toBe(false);
    expect(await total()).toBe(loaded);
  });

  it("não muda um banco que já tem um site", async () => {
    await seedUsers(ctx.db);
    await expect(load()).rejects.toThrow(PreviewRefused);
    expect(await total()).toBe(0);
    expect(await setting(PREVIEW_MARKER)).toBeUndefined();
  });

  it("não roda em produção", async () => {
    const config = loadConfig({
      ...process.env,
      NODE_ENV: "production",
      BASE_URL: "https://imobiliaria-exemplo.test",
      DATABASE_URL: "mysql://ninguem@banco.invalid/nada",
      MEDIA_DIR: root,
    });
    await expect(preparePreview(config)).rejects.toThrow(PreviewRefused);
  });

  it("escolhe o tema da pasta", async () => {
    await writeThemeFiles(root, "em-teste");
    const lines = await choosePreviewTheme(ctx.db, await catalog(root));
    expect(lines).toEqual(["Tema em uso: Tema de exemplo (tema-exemplo)."]);
    expect(await setting(SITE_KEYS.theme)).toBe("tema-exemplo");
  });

  it("escolhe o tema com problema, para ele aparecer quando for corrigido", async () => {
    const folder = await writeThemeFiles(root, "em-teste");
    await writeFile(join(folder, "theme.css"), "@import 'x';");
    const lines = await choosePreviewTheme(ctx.db, await catalog(root));
    expect(lines.join("\n")).toContain("- theme.css: Linha 1: @import");
    expect(await setting(SITE_KEYS.theme)).toBe("tema-exemplo");
  });

  it("não troca pelo Suave um tema recusado que usa o id dele", async () => {
    await writeThemeFiles(root, "em-teste", {
      ...EXAMPLE,
      "theme.json": sheetWith({ id: "suave" }),
    });
    const lines = await choosePreviewTheme(ctx.db, await catalog(root));
    expect(lines.join("\n")).toContain("docker compose restart app");
    expect(await setting(SITE_KEYS.theme)).toBeUndefined();
  });

  it("avisa quando não há tema nem pasta", async () => {
    const empty = await choosePreviewTheme(ctx.db, await catalog(root));
    expect(empty.join()).toContain("Nenhum tema na pasta");
    const unset = await choosePreviewTheme(ctx.db, await catalog(""));
    expect(unset.join()).toContain("THEMES_DIR não foi definida");
  });
});
