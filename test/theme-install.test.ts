// Instalar, atualizar e remover temas por ZIP (ADR-030 §7, #594), sem o painel.
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_THEME_ZIP_BYTES } from "../src/themes/archive.js";
import {
  createThemeInstaller,
  STAGED_MAX_AGE_MS,
  ThemeFolderError,
  type ThemeInstaller,
  type ThemeInstallerOptions,
} from "../src/themes/install.js";
import {
  createThemeLibrary,
  THEME_LIMITS,
  type ThemeFolders,
  type ThemeLibrary,
} from "../src/themes/reader.js";
import {
  EXAMPLE,
  SHEET,
  sheetWith,
  type ThemeFiles,
  themeZip,
  writeThemeFiles,
} from "./theme-helpers.js";

const ID = SHEET.id;
const V2 = { ...EXAMPLE, "theme.json": sheetWith({ version: "2.0.0" }) };

let scratch: string;
let folder: string;
let options: ThemeFolders;
let library: ThemeLibrary;
let installer: ThemeInstaller;

const create = (change: Partial<ThemeInstallerOptions> = {}) =>
  createThemeInstaller({ ...options, library, enabled: true, ...change });

beforeEach(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "imobiliaria-aberta-instala-")));
  folder = join(scratch, "temas");
  await mkdir(folder);
  await writeThemeFiles(join(scratch, "app/themes"), "do-projeto", {
    "theme.json": sheetWith({ id: "do-projeto", fonts: {} }),
  });
  options = {
    themesDir: folder,
    mediaDir: join(scratch, "fotos"),
    production: true,
    appRoot: join(scratch, "app"),
  };
  library = createThemeLibrary(options);
  installer = create();
});
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function send(data: Buffer) {
  const path = join(scratch, "envio.zip");
  await writeFile(path, data);
  return installer.receive(path);
}
/** Envia e devolve o código do envio aceito. */
async function stage(data: Buffer): Promise<string> {
  const result = await send(data);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.token;
}
const install = async (data: Buffer) => installer.confirm(await stage(data));
/** Motivos da recusa de um ZIP, que também não pode deixar nada na pasta. */
async function reasons(data: Buffer): Promise<string[]> {
  const before = await readdir(folder);
  const result = await send(data);
  expect(await readdir(folder)).toEqual(before);
  return result.ok
    ? []
    : result.problems.map(({ file, message }) => `${file ?? "tema"}: ${message}`);
}
const version = async (id = ID) =>
  (await library.reload()).themes.find((theme) => theme.sheet.id === id)?.sheet.version;
const none = async () => undefined;

/** Troca bytes do diretório central da primeira entrada com esse nome. */
function patchCentral(zip: Buffer, name: string, patch: (header: Buffer) => void): Buffer {
  const copy = Buffer.from(zip);
  for (let at = copy.indexOf("PK\x01\x02", 0, "latin1"); at >= 0; ) {
    const length = copy.readUInt16LE(at + 28);
    if (copy.toString("utf8", at + 46, at + 46 + length) === name) {
      patch(copy.subarray(at));
      return copy;
    }
    at = copy.indexOf("PK\x01\x02", at + 4, "latin1");
  }
  throw new Error(`entrada ausente: ${name}`);
}

describe("instalar um tema", () => {
  it("o resultado é igual ao de copiar a pasta, e só entra depois da confirmação", async () => {
    const token = await stage(await themeZip());
    expect((await library.reload()).themes.map(({ sheet }) => sheet.id)).toEqual(["do-projeto"]);
    expect((await library.reload()).refused).toEqual([]);
    const staged = await installer.staged(token);
    expect(staged?.theme.sheet).toEqual(SHEET);
    expect(staged?.installed).toBeNull();

    expect((await installer.confirm(token)).status).toBe("installed");
    // Sem reload: a lista da memória já mudou.
    expect((await library.find(ID))?.folder).toBe(ID);
    expect(await readdir(folder)).toEqual([ID]);
    for (const [path, content] of Object.entries(EXAMPLE)) {
      expect(await readFile(join(folder, ID, path)), path).toEqual(Buffer.from(content));
    }
    // O mesmo envio não vale duas vezes.
    expect((await installer.confirm(token)).status).toBe("missing");
  });

  it("aceita a pasta do tema dentro do ZIP e ignora os ocultos, como a do GitHub", async () => {
    const github = {
      ...EXAMPLE,
      ".gitignore": "*.zip",
      ".github/workflows/zip.yml": "on: push",
    };
    expect((await install(await themeZip(github, "tema-main/"))).status).toBe("installed");
    expect((await readdir(join(folder, ID))).sort()).toEqual(
      ["LICENSE", "README.md", "fonts", "images", "preview.jpg", "theme.css", "theme.json"].sort(),
    );
    await rm(join(folder, ID), { recursive: true });
    const mac = { "tema/theme.json": sheetWith({ fonts: {} }), "__MACOSX/tema/._theme.json": "x" };
    expect((await install(await themeZip(mac))).status).toBe("installed");
  });

  it("não usa por cima uma pasta que já existe com o nome do id", async () => {
    await writeThemeFiles(folder, ID, { "theme.json": "{" });
    await install(await themeZip());
    expect((await readdir(folder)).sort()).toEqual([ID, `${ID}-2`]);
    expect(await readFile(join(folder, ID, "theme.json"), "utf8")).toBe("{");
    expect(await version()).toBe("1.0.0");
  });

  it("recusa com o motivo, sem deixar nada na pasta", async () => {
    const zip = (change: Record<string, string | Buffer>) => themeZip({ ...EXAMPLE, ...change });
    for (const path of ["../fora.css", "images/../../fora.png", "/etc/fora.txt", "C:/fora.txt"]) {
      expect(await reasons(await zip({ [path]: "x" })), path).toEqual([
        `${path}: O caminho sai da pasta do tema.`,
      ]);
    }
    expect(await reasons(await zip({ "..\\fora.txt": "x" }))).toEqual([
      "..\\fora.txt: O caminho sai da pasta do tema.",
    ]);
    expect((await reasons(await zip({ "images\\fundo.png": "x" })))[0]).toContain(
      "Caminho não aceito num ZIP",
    );
    expect((await reasons(await zip({ "script.js": "alert(1)" })))[0]).toMatch(
      /^script\.js: Arquivo não aceito\./,
    );
    expect((await reasons(await zip({ "docs/a.md": "x" })))[0]).toMatch(
      /^docs\/a\.md: Pasta não aceita\./,
    );
    expect(
      await reasons(await zip({ "theme.css": "@import url(https://exemplo.test/a.css);" })),
    ).not.toEqual([]);
    expect(
      (
        await reasons(
          await zip({ "theme.css": ".card{background:url(https://exemplo.test/a.png)}" }),
        )
      )[0],
    ).toMatch(/^theme\.css: /);
    expect(await reasons(await zip({ "images/fundo.png": "<svg/>" }))).toEqual([
      "images/fundo.png: O conteúdo não é do tipo que o nome diz.",
    ]);
    expect(await reasons(await zip({ "theme.json": sheetWith({ id: "do-projeto" }) }))).toEqual([
      expect.stringContaining("um tema do projeto já usa"),
    ]);
    expect(await reasons(await themeZip({ "a/theme.json": "{}", "b/theme.json": "{}" }))).toEqual([
      expect.stringContaining("Falta a ficha do tema (theme.json)"),
    ]);
    expect(await reasons(Buffer.from("não sou um zip"))).toEqual(["tema: O arquivo não é um ZIP."]);
  });

  it("recusa pelo tamanho e pela quantidade antes de gravar", async () => {
    const many = Object.fromEntries(
      Array.from({ length: THEME_LIMITS.files }, (_, index) => [`images/${index}.txt`, "x"]),
    );
    expect(await reasons(await themeZip({ ...EXAMPLE, ...many }))).toEqual([
      `tema: Mais de ${THEME_LIMITS.files} arquivos no tema.`,
    ]);
    // Zeros compactam bem: um ZIP pequeno com um arquivo acima do limite, e outro com a soma.
    const css = await themeZip({ ...EXAMPLE, "theme.css": Buffer.alloc(300 * 1024) });
    expect(css.length).toBeLessThan(100 * 1024);
    expect(await reasons(css)).toEqual(["theme.css: Arquivo grande demais. O limite é 256 KB."]);
    const image = Buffer.alloc(2 * 1024 * 1024);
    const heavy = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`images/${n}.png`, image]));
    const sum = await themeZip({ ...EXAMPLE, ...heavy });
    expect(sum.length).toBeLessThan(MAX_THEME_ZIP_BYTES);
    expect(await reasons(sum)).toEqual(["tema: Tema grande demais. O limite é 10 MB no total."]);
  });

  it("recusa arquivo com senha, link, tamanho mentiroso e conteúdo corrompido", async () => {
    const zip = await themeZip();
    const locked = patchCentral(zip, "theme.css", (h) => h.writeUInt16LE(1, 8));
    expect(await reasons(locked)).toEqual([
      "theme.css: O arquivo tem senha ou uma compactação não aceita.",
    ]);
    const link = patchCentral(zip, "LICENSE", (h) => {
      h.writeUInt8(3, 5);
      h.writeUInt32LE(0o120777 * 0x10000, 38);
    });
    expect(await reasons(link)).toEqual(["LICENSE: É um link. Ponha no ZIP o próprio arquivo."]);
    const bomb = patchCentral(
      await themeZip({ ...EXAMPLE, "theme.css": Buffer.alloc(5_000_000) }),
      "theme.css",
      (h) => h.writeUInt32LE(10, 24),
    );
    expect(await reasons(bomb)).toEqual(["theme.css: O arquivo está corrompido no ZIP."]);
  });

  it("não passa do limite de temas da pasta", async () => {
    await writeThemeFiles(folder, "instalado");
    for (let index = 1; index < THEME_LIMITS.themes; index++) {
      await mkdir(join(folder, `vazio-${index}`));
    }
    const other = await themeZip({ ...EXAMPLE, "theme.json": sheetWith({ id: "outro" }) });
    expect(await reasons(other)).toEqual([expect.stringContaining("A pasta já tem 50 temas")]);
    // Atualizar não aumenta a pasta.
    expect((await install(await themeZip(V2))).status).toBe("updated");
  });
});

describe("atualizar um tema", () => {
  it("troca a versão na mesma subpasta, sem sobrar arquivo da anterior", async () => {
    await writeThemeFiles(folder, "copiado-a-mao");
    const { "theme.css": _css, "images/fundo.png": _image, ...rest } = V2 as ThemeFiles;
    const token = await stage(await themeZip(rest));
    expect((await installer.staged(token))?.installed).toEqual({
      folder: "copiado-a-mao",
      version: "1.0.0",
    });
    expect(await version()).toBe("1.0.0");
    expect((await installer.confirm(token)).status).toBe("updated");
    expect(await version()).toBe("2.0.0");
    expect(await readdir(folder)).toEqual(["copiado-a-mao"]);
    expect(await readdir(join(folder, "copiado-a-mao"))).not.toContain("theme.css");
  });

  it("conserta um tema que não passava na conferência", async () => {
    await writeThemeFiles(folder, "exemplo", { ...EXAMPLE, "script.js": "x" });
    const token = await stage(await themeZip(V2));
    expect((await installer.staged(token))?.installed).toEqual({
      folder: "exemplo",
      version: null,
    });
    await installer.confirm(token);
    expect(await version()).toBe("2.0.0");
    expect((await library.catalog()).refused).toEqual([]);
  });

  it("numa subpasta que é um link, troca o link e não toca no destino", async () => {
    const outside = await writeThemeFiles(scratch, "repositorio");
    await symlink(outside, join(folder, "exemplo"));
    expect((await install(await themeZip(V2))).status).toBe("updated");
    expect((await lstat(join(folder, "exemplo"))).isSymbolicLink()).toBe(false);
    expect((await readdir(outside)).length).toBeGreaterThan(5);
  });

  it("um envio recusado ou não confirmado não muda o tema que está lá", async () => {
    await writeThemeFiles(folder, "exemplo");
    await reasons(await themeZip({ ...V2, "script.js": "x" }));
    const token = await stage(await themeZip(V2));
    expect(await version()).toBe("1.0.0");
    await installer.discard(token);
    expect(await readdir(folder)).toEqual(["exemplo"]);
    expect((await installer.confirm(token)).status).toBe("missing");
  });

  it("confere de novo na confirmação", async () => {
    const token = await stage(await themeZip());
    await writeFile(join(folder, `.envio-${token}`, "script.js"), "x");
    expect((await installer.confirm(token)).status).toBe("refused");
    expect(await readdir(folder)).toEqual([]);
  });
});

describe("queda no meio e envios esquecidos", () => {
  /** A subpasta de trabalho parece parada há um minuto. */
  const age = async (path: string) => {
    const past = new Date(Date.now() - 60_000);
    await utimes(path, past, past);
  };

  it("devolve a versão anterior se o site caiu entre as duas trocas", async () => {
    await writeThemeFiles(folder, "exemplo");
    const aside = join(folder, `.troca-${"a".repeat(32)}`);
    await mkdir(aside);
    await rename(join(folder, "exemplo"), join(aside, "exemplo"));
    await age(aside);
    expect(await version()).toBeUndefined();
    await create().tidy();
    expect(await version()).toBe("1.0.0");
    expect(await readdir(folder)).toEqual(["exemplo"]);
  });

  it("desfaz a troca mesmo com a instalação desligada depois da queda", async () => {
    await writeThemeFiles(folder, "exemplo");
    const aside = join(folder, `.troca-${"a".repeat(32)}`);
    await mkdir(aside);
    await rename(join(folder, "exemplo"), join(aside, "exemplo"));
    await age(aside);
    await create({ enabled: false }).tidy();
    expect(await readdir(folder)).toEqual(["exemplo"]);
  });

  it("apaga a versão anterior se a nova já tinha chegado, e o que já foi removido", async () => {
    await writeThemeFiles(folder, "exemplo", V2);
    await writeThemeFiles(join(folder, `.troca-${"a".repeat(32)}`), "exemplo");
    await writeThemeFiles(join(folder, `.removido-${"b".repeat(32)}`), "outro");
    await mkdir(join(folder, ".git"));
    for (const name of await readdir(folder)) await age(join(folder, name));
    await installer.tidy();
    expect((await readdir(folder)).sort()).toEqual([".git", "exemplo"]);
    expect(await version()).toBe("2.0.0");
  });

  it("não mexe na troca que outro processo acabou de começar", async () => {
    await writeThemeFiles(folder, "exemplo");
    const swap = `.troca-${"a".repeat(32)}`;
    const removal = `.removido-${"b".repeat(32)}`;
    await mkdir(join(folder, swap));
    await mkdir(join(folder, removal));
    await installer.discard(await stage(await themeZip(V2)));
    expect((await readdir(folder)).sort()).toEqual([removal, swap, "exemplo"].sort());
  });

  it("na subida, espera o prazo de uma troca recente e a desfaz", async () => {
    await writeThemeFiles(folder, "exemplo");
    const aside = join(folder, `.troca-${"a".repeat(32)}`);
    await mkdir(aside);
    await rename(join(folder, "exemplo"), join(aside, "exemplo"));
    await create({ abandonedAfterMs: 50 }).tidy();
    expect(await readdir(folder)).toEqual(["exemplo"]);
    expect(await version()).toBe("1.0.0");
  });

  it("na subida, desfaz a troca mesmo com o relógio um pouco atrás da data do arquivo", async () => {
    await writeThemeFiles(folder, "exemplo");
    const aside = join(folder, `.troca-${"a".repeat(32)}`);
    await mkdir(aside);
    await rename(join(folder, "exemplo"), join(aside, "exemplo"));
    await create({ abandonedAfterMs: 50, now: () => Date.now() - 20 }).tidy();
    expect(await readdir(folder)).toEqual(["exemplo"]);
  });

  it("um envio vence depois do prazo, e só os mais novos ficam", async () => {
    const old = await stage(await themeZip());
    const past = new Date(Date.now() - STAGED_MAX_AGE_MS - 1000);
    await utimes(join(folder, `.envio-${old}`), past, past);
    expect(await installer.staged(old)).toBeNull();
    const recent = await stage(await themeZip());
    expect(await readdir(folder)).toEqual([`.envio-${recent}`]);
    for (let index = 0; index < 6; index++) await stage(await themeZip());
    expect((await readdir(folder)).length).toBeLessThanOrEqual(4);
  });

  it("um código que não é de envio não vira caminho", async () => {
    await writeThemeFiles(folder, "exemplo");
    for (const token of ["", "../exemplo", "exemplo", "A".repeat(32)]) {
      expect(await installer.staged(token), token).toBeNull();
      expect((await installer.confirm(token)).status).toBe("missing");
      await installer.discard(token);
    }
    expect(await version()).toBe("1.0.0");
  });

  it("duas confirmações ao mesmo tempo instalam uma vez só", async () => {
    const token = await stage(await themeZip());
    const results = await Promise.all([installer.confirm(token), installer.confirm(token)]);
    expect(results.map(({ status }) => status)).toEqual(["installed", "missing"]);
    expect(await readdir(folder)).toEqual([ID]);
  });
});

describe("remover um tema", () => {
  it("apaga o aceito e o recusado, mas nunca o escolhido", async () => {
    await writeThemeFiles(folder, "exemplo");
    await writeThemeFiles(folder, "quebrado", {
      "theme.json": sheetWith({ id: "quebrado" }),
      "script.js": "x",
    });
    expect(await installer.remove("exemplo", async () => ID)).toBe("chosen");
    expect(await installer.remove("quebrado", async () => "quebrado")).toBe("chosen");
    expect((await readdir(folder)).sort()).toEqual(["exemplo", "quebrado"]);
    expect(await installer.remove("quebrado", async () => ID)).toBe("removed");
    expect(await installer.remove("exemplo", none)).toBe("removed");
    expect(await readdir(folder)).toEqual([]);
    expect(await library.find(ID)).toBeUndefined();
  });

  it("a cópia ignorada de um tema em uso pode sair", async () => {
    await writeThemeFiles(folder, "a-exemplo");
    await writeThemeFiles(folder, "b-copia");
    expect(await installer.remove("a-exemplo", async () => ID)).toBe("chosen");
    expect(await installer.remove("b-copia", async () => ID)).toBe("removed");
  });

  it("não alcança nada fora das subpastas de temas", async () => {
    await writeThemeFiles(folder, "exemplo");
    await mkdir(join(folder, ".git"));
    for (const name of ["..", ".", ".git", "../app", "exemplo/fonts", "do-projeto", ""]) {
      expect(await installer.remove(name, none), name).toBe("missing");
    }
    expect((await readdir(folder)).sort()).toEqual([".git", "exemplo"]);
    expect(await readdir(join(scratch, "app/themes"))).toEqual(["do-projeto"]);
  });
});

describe("quando o painel não instala", () => {
  const cause = async (change: Partial<ThemeInstallerOptions>) => {
    const status = await create(change).status();
    return status.open ? "open" : status.cause;
  };

  it("diz o motivo, e nenhuma ação passa", async () => {
    expect(await cause({})).toBe("open");
    expect(await cause({ enabled: false })).toBe("locked");
    expect(await cause({ demo: true })).toBe("demo");
    expect(await cause({ themesDir: "" })).toBe("unset");
    expect(await cause({ themesDir: join(scratch, "falta") })).toBe("unusable");
    expect(await cause({ themesDir: join(scratch, "app/temas") })).toBe("unusable");

    await writeThemeFiles(folder, "exemplo");
    const token = await stage(await themeZip(V2));
    installer = create({ enabled: false });
    await expect(send(await themeZip())).rejects.toThrow(ThemeFolderError);
    await expect(installer.confirm(token)).rejects.toThrow(ThemeFolderError);
    await expect(installer.remove("exemplo", none)).rejects.toThrow(ThemeFolderError);
    expect(await version()).toBe("1.0.0");
  });

  it.skipIf(process.getuid?.() === 0)("com a pasta só para leitura", async () => {
    await writeThemeFiles(folder, "exemplo");
    const token = await stage(await themeZip(V2));
    try {
      await chmod(folder, 0o500);
      expect(await cause({})).toBe("readonly");
      await expect(installer.confirm(token)).rejects.toThrow(ThemeFolderError);
      // A pasta aceita gravação, mas a do tema é de outra pessoa: nada sai do lugar.
      await chmod(folder, 0o700);
      await chmod(join(folder, "exemplo"), 0o500);
      await expect(installer.confirm(token)).rejects.toThrow(ThemeFolderError);
      await expect(installer.remove("exemplo", none)).rejects.toThrow(ThemeFolderError);
      expect(await version()).toBe("1.0.0");
    } finally {
      await chmod(folder, 0o700);
      await chmod(join(folder, "exemplo"), 0o700);
    }
  });
});
