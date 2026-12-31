// Leitura e conferência dos temas (ADR-030, #595): themes/ e THEMES_DIR.
import { readFileSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { contrastRatio, NEUTRALS, palette, TEXT_CONTRAST } from "../src/site/palette.js";
import { contrastProblems } from "../src/themes/contrast.js";
import { cssProblems } from "../src/themes/css.js";
import { sheetProblems, THEME_CONTRACT, type ThemeSheet } from "../src/themes/model.js";
import {
  createThemeLibrary,
  readTheme,
  readThemeFile,
  readThemes,
  THEME_LIMITS,
  THEMES_REFRESH_MS,
  type ThemeFolders,
} from "../src/themes/reader.js";
import { PNG, SVG } from "./fixtures/images.js";
import { createTestApp } from "./helpers.js";
import {
  CSS,
  EXAMPLE,
  SHEET,
  sheetWith,
  type ThemeFiles,
  writeThemeFiles,
} from "./theme-helpers.js";

let scratch: string;
let options: ThemeFolders;

beforeEach(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "imobiliaria-aberta-temas-")));
  await mkdir(join(scratch, "temas"));
  await mkdir(join(scratch, "app"));
  options = {
    themesDir: join(scratch, "temas"),
    mediaDir: join(scratch, "fotos"),
    production: true,
    appRoot: join(scratch, "app"),
  };
});
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** Grava uma pasta de tema; por padrão, em THEMES_DIR. */
const writeTheme = (folder: string, files: ThemeFiles = EXAMPLE, root = options.themesDir) =>
  writeThemeFiles(root, folder, files);

/** Motivos da recusa de um tema, como "arquivo: motivo". */
async function reasons(files: ThemeFiles): Promise<string[]> {
  const dir = await writeTheme("conferido", files, scratch);
  const result = await readTheme(dir, { origin: "external", folder: "conferido" });
  if (result.ok) return [];
  return result.problems.map(({ file, message }) => `${file}: ${message}`);
}

describe("tema de uma pasta", () => {
  it("lê e aceita o tema de exemplo", async () => {
    const dir = await writeTheme("exemplo");
    const { themes, refused, external } = await readThemes(options);
    expect(refused).toEqual([]);
    expect(external).toEqual({ status: "ready" });
    expect(themes).toHaveLength(1);
    expect(themes[0]).toMatchObject({
      origin: "external",
      folder: "exemplo",
      directory: dir,
      sheet: SHEET,
      css: CSS,
      preview: "preview.jpg",
    });
    expect(themes[0]?.files.map(({ path, kind }) => `${kind} ${path}`)).toEqual([
      "text LICENSE",
      "text README.md",
      "text fonts/OFL.txt",
      "font fonts/titulo.woff2",
      "image images/fundo.png",
      "image preview.jpg",
      "css theme.css",
      "sheet theme.json",
    ]);
  });

  it("aceita só a ficha e ignora os arquivos ocultos", async () => {
    const { fonts: _, ...sheet } = SHEET;
    expect(
      await reasons({
        "theme.json": JSON.stringify(sheet),
        ".git/hooks/exemplo.sh": "exit 0",
        ".gitignore": "x",
      }),
    ).toEqual([]);
  });

  it.each([
    ["script.js", "alert(1)"],
    ["index.html", "<h1>oi</h1>"],
    ["images/logo.svg", SVG],
    ["LICENSE.html", "<h1>oi</h1>"],
    ["fonts/titulo.ttf", "x"],
    ["images/theme.css", ""],
    ["outra/imagem.png", PNG],
  ])("recusa %s", async (path, content) => {
    const found = await reasons({ ...EXAMPLE, [path]: content });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^[\w./]+: (Arquivo não aceito|Pasta não aceita)\. Um tema só tem/);
    expect(path.startsWith(found[0]?.split(":")[0] ?? "?")).toBe(true);
  });

  it("confere o conteúdo das imagens e das fontes, e não só o nome", async () => {
    const wrong = "O conteúdo não é do tipo que o nome diz.";
    expect(
      await reasons({
        ...EXAMPLE,
        "images/fundo.png": SVG,
        "fonts/titulo.woff2": "<script></script>",
        "preview.jpg": PNG,
      }),
    ).toEqual([
      `fonts/titulo.woff2: ${wrong}`,
      `images/fundo.png: ${wrong}`,
      `preview.jpg: ${wrong}`,
    ]);
  });

  it("recusa nome de arquivo que não serve num endereço", async () => {
    const found = await reasons({ ...EXAMPLE, "images/meu fundo.png": PNG });
    expect(found).toEqual([expect.stringContaining("images/meu fundo.png: Nome não aceito.")]);
  });

  it("recusa arquivo grande demais, tema grande demais e arquivos demais", async () => {
    const dir = await writeTheme("grande", EXAMPLE, scratch);
    await truncate(join(dir, "theme.css"), 256 * 1024 + 1);
    const read = async () => {
      const result = await readTheme(dir, { origin: "external", folder: "grande" });
      return result.ok ? [] : result.problems;
    };
    expect(await read()).toEqual([
      { file: "theme.css", message: "Arquivo grande demais. O limite é 256 KB." },
    ]);

    await writeFile(join(dir, "theme.css"), "");
    for (let i = 0; i < 6; i++) {
      await writeFile(join(dir, `images/grande-${i}.png`), PNG);
      await truncate(join(dir, `images/grande-${i}.png`), 2 * 1024 * 1024);
    }
    expect(await read()).toEqual([
      { file: null, message: "Tema grande demais. O limite é 10 MB no total." },
    ]);

    for (let i = 0; i < 6; i++) await rm(join(dir, `images/grande-${i}.png`));
    for (let i = 0; i < THEME_LIMITS.files; i++) {
      await writeFile(join(dir, `images/n-${i}.png`), PNG);
    }
    expect(await read()).toContainEqual({ file: null, message: "Mais de 60 arquivos no tema." });
  });

  it("recusa link para fora e link quebrado, e ignora o link para dentro", async () => {
    await writeFile(join(scratch, "segredo.txt"), "segredo-ficticio");
    const dir = await writeTheme("links", EXAMPLE, scratch);
    const read = () => readTheme(dir, { origin: "external", folder: "links" });

    await symlink("fundo.png", join(dir, "images/igual.png"));
    const inside = await read();
    expect(inside.ok && inside.theme.files.map((file) => file.path)).not.toContain(
      "images/igual.png",
    );
    expect(inside.ok).toBe(true);

    await symlink(join(scratch, "segredo.txt"), join(dir, "NOTICE"));
    await symlink("../../segredo.txt", join(dir, "images/relativo.png"));
    await symlink("nada.png", join(dir, "images/quebrado.png"));
    await symlink(scratch, join(dir, "pasta"));
    const outside = await read();
    const link = "É um link para fora da pasta do tema.";
    expect(outside).toMatchObject({
      ok: false,
      problems: [
        { file: "NOTICE", message: link },
        { file: "images/quebrado.png", message: "É um link quebrado." },
        { file: "images/relativo.png", message: link },
        { file: "pasta", message: link },
      ],
    });
    expect(JSON.stringify(outside)).not.toContain(scratch);
  });

  it("não lê a ficha nem as pastas por um link para fora", async () => {
    const other = await writeTheme("outro", EXAMPLE, scratch);
    const dir = await writeTheme("links", { LICENSE: "x" }, scratch);
    await symlink(join(other, "theme.json"), join(dir, "theme.json"));
    await symlink(join(other, "fonts"), join(dir, "fonts"));
    const result = await readTheme(dir, { origin: "external", folder: "links" });
    expect(result).toMatchObject({ ok: false, id: null, name: null });
    expect(!result.ok && result.problems.map(({ file }) => file)).toEqual(["fonts", "theme.json"]);
  });

  it("aceita a própria pasta do tema como link", async () => {
    const target = await writeTheme("em-desenvolvimento", EXAMPLE, scratch);
    await symlink(target, join(options.themesDir, "exemplo"));
    const { themes } = await readThemes(options);
    expect(themes.map((theme) => [theme.folder, theme.directory])).toEqual([["exemplo", target]]);
  });
});

describe("ficha do tema", () => {
  it("usa a versão do contrato publicado", () => {
    const file = new URL("../config/theme-contract.json", import.meta.url);
    expect(THEME_CONTRACT).toBe(JSON.parse(readFileSync(file, "utf8")).version);
  });

  it("recusa outra versão do contrato, sem conferir o resto", async () => {
    const found = await reasons({ "theme.json": '{ "id": "novo", "contract": 2, "pages": [] }' });
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("feito para a versão 2 do contrato, e este site aceita a versão 1");
  });

  it("diz cada campo a corrigir", () => {
    const { name: _, ...rest } = SHEET;
    const problems = sheetProblems({
      ...rest,
      id: "Meu Tema",
      extra: 1,
      colors: { ...SHEET.colors, light: { ...SHEET.colors.light, bg: "red" } },
      corners: { ...SHEET.corners, md: "12px" },
      shadows: [],
      fonts: { title: { family: "A", fallback: "serif", files: [{ file: "../x.woff2" }] } },
    });
    expect(problems).toEqual([
      expect.stringMatching(/^id: precisa ser um identificador/),
      "name: falta este campo.",
      "colors.light.bg: precisa ser uma cor no formato #rrggbb.",
      "corners.md: precisa ser um número inteiro de pixels, de 0 a 999.",
      "shadows: precisa ser um objeto, entre { e }.",
      expect.stringMatching(/^fonts\.title\.files\[0\]\.file: precisa ser um arquivo \.woff2/),
      "fonts.title.files[0].weight: falta este campo.",
      "extra: campo desconhecido.",
    ]);
    expect(sheetProblems(null)).toEqual(["A ficha: precisa ser um objeto, entre { e }."]);
    expect(sheetProblems({ ...SHEET, contract: "1" })).toHaveLength(1);
    expect(sheetProblems(SHEET)).toEqual([]);
  });

  it.each([
    { shadows: { ...SHEET.shadows, dark: { small: "none;} body{display:none", large: "none" } } },
    { shadows: { ...SHEET.shadows, dark: { small: "0 0 0 url(//x.test)", large: "none" } } },
    { shadows: { ...SHEET.shadows, dark: { small: "0 1 2 #000000", large: "none" } } },
    { fonts: { text: { family: 'A"; } x{', fallback: "serif", files: [] } } },
    { fonts: { text: { family: "A", fallback: "cursive", files: [] } } },
    { colors: { ...SHEET.colors, dark: { ...SHEET.colors.dark, bg: "#000000\n" } } },
    { name: "Duas\nlinhas" },
    { name: "" },
    { version: "1.0" },
  ])("não aceita valor fora do formato: %j", (change) => {
    expect(sheetProblems({ ...SHEET, ...change })).toHaveLength(1);
  });

  it("recusa ficha ausente, quebrada, em outra codificação ou com fonte que falta", async () => {
    expect(await reasons({ LICENSE: "x" })).toEqual(["theme.json: Falta a ficha do tema."]);
    expect(await reasons({ "theme.json": "{" })).toEqual([
      "theme.json: A ficha não é um JSON válido.",
    ]);
    expect(await reasons({ "theme.json": Buffer.from([0x22, 0xe9, 0x22]) })).toEqual([
      "theme.json: O texto precisa estar em UTF-8.",
    ]);
    expect(await reasons({ "theme.json": JSON.stringify(SHEET) })).toEqual([
      "theme.json: fonts.title: falta o arquivo fonts/titulo.woff2 no tema.",
    ]);
  });

  it("limita a lista de motivos", async () => {
    const extra = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`x${i}`, i]));
    const found = await reasons({ ...EXAMPLE, "theme.json": sheetWith(extra) });
    expect(found).toHaveLength(THEME_LIMITS.problems + 1);
    expect(found.at(-1)).toBe("null: Há mais 30 problemas neste tema.");
  });
});

describe("contraste do tema", () => {
  const withColors = (mode: "light" | "dark", change: Partial<ThemeSheet["colors"]["light"]>) => ({
    ...SHEET.colors,
    [mode]: { ...SHEET.colors[mode], ...change },
  });

  it("aceita os neutros do Reto e os do exemplo", () => {
    expect(contrastProblems(NEUTRALS)).toEqual([]);
    expect(contrastProblems(SHEET.colors)).toEqual([]);
  });

  it.each(["light", "dark"] as const)("recusa texto e borda de campo fracos (%s)", (mode) => {
    const grey = mode === "light" ? "#bbbbbb" : "#444444";
    const problems = contrastProblems(withColors(mode, { muted: grey, field: grey })).join("\n");
    expect(problems).toMatch(
      new RegExp(
        `colors.${mode}.muted: contraste de \\d,\\d:1 com colors.${mode}.bg. O mínimo é 4,5:1`,
      ),
    );
    expect(problems).toMatch(new RegExp(`colors.${mode}.field: .* O mínimo é 3,0:1`));
  });

  it("recusa fundo em que as cores de estado não passam", () => {
    const problems = contrastProblems(
      withColors("light", { surface: "#d5d5d5", text2: "#20241f", muted: "#20241f" }),
    );
    expect(problems).toContainEqual(
      expect.stringMatching(/^Cor de estado OK: contraste de .* com colors.light.surface/),
    );
  });

  it("recusa texto que não passa sobre o fundo de um aviso", () => {
    // Passa nos fundos do tema, todos brancos, e não no fundo do aviso.
    const text = "#737373";
    const colors = withColors("light", { surface2: "#ffffff", text, text2: text, muted: text });
    const problems = contrastProblems(colors);
    expect(problems.length).toBeGreaterThan(0);
    for (const problem of problems) {
      expect(problem).toMatch(/text2?: .* com (?:o fundo do aviso|os fundos na cor do corretor)/);
    }
  });

  it("recusa texto que some sobre o fundo na cor do corretor", () => {
    // Passa em todos os fundos do tema, e não no convite de um corretor de cor branca.
    const problems = contrastProblems(
      withColors("dark", { text: "#a3a3a3", text2: "#a3a3a3", muted: "#a3a3a3" }),
    );
    expect(problems).toEqual(
      ["text", "text2"].map((name) =>
        expect.stringMatching(
          new RegExp(`^colors.dark.${name}: contraste de .* com os fundos na cor do corretor`),
        ),
      ),
    );
  });

  it("recusa fundo escuro no modo claro e claro no escuro, pela cor do corretor", () => {
    const swapped = { light: SHEET.colors.dark, dark: SHEET.colors.light };
    const problems = contrastProblems(swapped).join("\n");
    expect(problems).toContain("colors.light.bg: fundo escuro demais para este modo.");
    expect(problems).toContain("colors.dark.bg: fundo claro demais para este modo.");
  });

  it("um tema aceito passa com qualquer cor do corretor", () => {
    // No limite do que é aceito: um pouco mais claro, o modo escuro é recusado.
    const dark = { ...SHEET.colors.dark, bg: "#4e4e4e", surface: "#4e4e4e", surface2: "#4e4e4e" };
    const brandProblem = (bg: string) =>
      contrastProblems({ ...SHEET.colors, dark: { ...dark, bg } }).filter((problem) =>
        problem.includes("cor do corretor"),
      );
    let limit = 0x20;
    const grey = (n: number) => `#${n.toString(16).padStart(2, "0").repeat(3)}`;
    while (brandProblem(grey(limit + 1)).length === 0) limit++;
    const colors = { ...SHEET.colors, dark: { ...dark, bg: grey(limit) } };
    for (const r of [0, 0x55, 0xaa, 0xff]) {
      for (const g of [0, 0x55, 0xaa, 0xff]) {
        for (const b of [0, 0x55, 0xaa, 0xff]) {
          const color = `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
          const p = palette(color, colors);
          for (const bg of [p.softDark, colors.dark.bg, colors.dark.surface]) {
            expect(contrastRatio(p.inkDark, bg), color).toBeGreaterThanOrEqual(TEXT_CONTRAST);
          }
        }
      }
    }
  });

  it("chega à recusa do tema", async () => {
    const colors = withColors("dark", { text: "#333333" });
    const found = await reasons({ ...EXAMPLE, "theme.json": sheetWith({ colors }) });
    expect(found[0]).toMatch(/^theme.json: colors.dark.text: contraste de/);
  });
});

describe("CSS do tema", () => {
  const files = new Set(["images/fundo.png", "fonts/titulo.woff2"]);
  const check = (css: string) => cssProblems(css, { files });

  it.each([
    "a{background:url(images/fundo.png)}",
    "a{background:URL( './images/fundo.png' )}",
    "a{background:u\\72l(images/fundo\\.png)}",
    '@font-face{font-family:x;src:url("fonts/titulo.woff2") format("woff2")}',
    "@media (min-width: 40em){.card:hover{transform:translate(1px,calc(-1 * var(--x)))}}",
    '/* @import "x"; url(https://x.test) */ a{color:#fff}',
    'a::before{content:"url(https://x.test) @import"}',
    '@charset "utf-8"; .preço{width:50%}',
    "",
  ])("aceita %s", (css) => {
    expect(check(css)).toEqual([]);
  });

  it.each([
    ["@import", '@import "outro.css";'],
    ["@import com url", "@import url(https://x.test/a.css);"],
    ["@import em maiúsculas", '@IMPORT "a.css";'],
    ["@import com escape", '@\\69mport "a.css";'],
    ["@import com escape e espaço", '@\\000069 mport "a.css";'],
    ["@import depois de comentário", '/**/@import/**/"a.css";'],
    ["@import depois de marca do HTML", '<!--@import "a.css";'],
    ["endereço externo", "a{background:url(https://x.test/a.png)}"],
    ["endereço externo entre aspas", "a{background:url('https://x.test/a.png')}"],
    ["endereço sem protocolo", "a{background:url(//x.test/a.png)}"],
    ["endereço com barra invertida", "a{background:url('\\\\\\\\x.test/a.png')}"],
    ["protocolo com escape", "a{background:url(\\68ttps://x.test/a.png)}"],
    ["função com escape", "a{background:\\75rl(https://x.test/a.png)}"],
    ["função com escape no meio", "a{background:u\\000072\nl(https://x.test/a.png)}"],
    ["url depois de marca do HTML", "<!--url(https://x.test/a.png)"],
    ["url depois de símbolo", "a{background:×url(https://x.test/a.png)}"],
    ["url depois de porcentagem", "a{background:0%url(https://x.test/a.png)}"],
    ["comentário que não é comentário", "a{background:url(/*x*/images/fundo.png)}"],
    ["data:", "a{background:url(data:image/svg+xml,x)}"],
    ["caminho do site", "a{background:url(/assets/icones.svg)}"],
    ["caminho para fora", "a{background:url(images/../../x.png)}"],
    ["arquivo que falta", "a{background:url(images/outro.png)}"],
    ["url com variável", "a{background:url(var(--x))}"],
    ["src()", 'a{background:src("https://x.test/a.png")}'],
    ["image-set()", 'a{background:image-set("https://x.test/a.png" 1x)}'],
    ["image-set() com variável", 'a{--x:"https://x.test/a.png";background:image-set(var(--x) 1x)}'],
    ["-webkit-image-set()", 'a{background:-webkit-image-set("https://x.test/a.png" 1x)}'],
    ["image()", 'a{background:image("https://x.test/a.png")}'],
    ["aspas sem fechamento", 'a{content:"x\n}b{background:url(https://x.test)}'],
    ["comentário sem fechamento", "a{} /* x"],
    ["url sem fechamento", "a{background:url(images/fundo.png"],
  ])("recusa %s", (_what, css) => {
    expect(check(css).length).toBeGreaterThan(0);
  });

  it("diz a linha e o endereço", () => {
    expect(check("a{}\r\n\r\nb{background:url(https://x.test/a.png)}")).toEqual([
      "Linha 3: endereço fora do tema não é aceito: https://x.test/a.png",
    ]);
    expect(check("a{background:url(images/outro.png)}")).toEqual([
      "Linha 1: o arquivo não está entre as fontes e imagens do tema: images/outro.png",
    ]);
  });

  it("chega à recusa do tema", async () => {
    expect(await reasons({ ...EXAMPLE, "theme.css": '@import "x.css";' })).toEqual([
      "theme.css: Linha 1: @import não é aceito. Junte tudo no theme.css.",
    ]);
  });
});

describe("pastas dos temas", () => {
  const unusable = async (change: Partial<ThemeFolders>) => {
    const { external, themes } = await readThemes({ ...options, ...change });
    expect(themes.filter((theme) => theme.origin === "external")).toEqual([]);
    return external.status === "unusable" ? external.reason : external.status;
  };

  it("um tema recusado não impede os outros", async () => {
    await writeTheme("a-quebrado", { "theme.json": "{" });
    await writeTheme("b-exemplo");
    await writeTheme("c-sem-ficha", { LICENSE: "x" });
    await mkdir(join(options.themesDir, "lost+found"));
    await writeFile(join(options.themesDir, "solto.zip"), "x");
    await symlink("nada", join(options.themesDir, "d-link-quebrado"));
    const { themes, refused } = await readThemes(options);
    expect(themes.map((theme) => theme.folder)).toEqual(["b-exemplo"]);
    expect(refused.map(({ folder, problems }) => [folder, problems[0]?.message])).toEqual([
      ["a-quebrado", "A ficha não é um JSON válido."],
      ["c-sem-ficha", "Falta a ficha do tema."],
      ["d-link-quebrado", "O site não encontrou a pasta do tema."],
    ]);
  });

  it.skipIf(process.getuid?.() === 0)("segue sem permissão de leitura", async () => {
    await writeTheme("exemplo");
    const locked = await writeTheme("trancado", { "theme.json": sheetWith({ id: "trancado" }) });
    await chmod(locked, 0o000);
    try {
      const { themes, refused } = await readThemes(options);
      expect(themes.map((theme) => theme.folder)).toEqual(["exemplo"]);
      expect(refused.map(({ folder, problems }) => [folder, problems])).toEqual([
        ["trancado", [{ file: null, message: "O site não tem permissão para ler a pasta." }]],
      ]);
      await chmod(options.themesDir, 0o000);
      expect(await unusable({})).toBe("O site não tem permissão para ler a pasta de THEMES_DIR.");
    } finally {
      await chmod(options.themesDir, 0o700);
      await chmod(locked, 0o700);
    }
  });

  it("sem THEMES_DIR, ou com a pasta ausente, valem os temas do projeto", async () => {
    await writeTheme("do-projeto", EXAMPLE, join(scratch, "app/themes"));
    for (const [themesDir, status] of [
      ["", { status: "unset" }],
      ["  ", { status: "unset" }],
      [
        join(scratch, "nada"),
        { status: "unusable", reason: "O site não encontrou a pasta de THEMES_DIR." },
      ],
    ] as const) {
      const { themes, refused, external } = await readThemes({ ...options, themesDir });
      expect(themes.map((theme) => [theme.origin, theme.folder])).toEqual([
        ["project", "do-projeto"],
      ]);
      expect(refused).toEqual([]);
      expect(external).toEqual(status);
    }
    await writeFile(join(scratch, "arquivo"), "x");
    expect(await unusable({ themesDir: join(scratch, "arquivo") })).toContain("não é uma pasta");
  });

  it("em produção, recusa caminho relativo, dentro da aplicação ou das fotos", async () => {
    await writeTheme("exemplo", EXAMPLE, join(scratch, "app/temas"));
    await writeTheme("exemplo", EXAMPLE, join(scratch, "fotos/temas"));
    await symlink(join(scratch, "app/temas"), join(scratch, "atalho"));
    const app = "fora da pasta da aplicação";
    const media = "separada da pasta das fotos";
    for (const [themesDir, reason] of [
      ["temas", "caminho completo"],
      [join(scratch, "app/temas"), app],
      [join(scratch, "app"), app],
      [join(scratch, "atalho"), app],
      [scratch, app],
      [join(process.cwd(), "temas"), app],
      [join(scratch, "fotos/temas"), media],
      [join(scratch, "fotos"), media],
    ] as const) {
      expect(await unusable({ themesDir }), themesDir).toContain(reason);
    }
    // Um nome parecido não é a mesma pasta.
    await writeTheme("exemplo", EXAMPLE, join(scratch, "app-temas"));
    const { themes } = await readThemes({ ...options, themesDir: join(scratch, "app-temas") });
    expect(themes).toHaveLength(1);
  });

  it("fora de produção, aceita uma pasta dentro do projeto", async () => {
    await writeTheme("exemplo", EXAMPLE, join(scratch, "app/temas"));
    const themesDir = join(scratch, "app/temas");
    const { themes } = await readThemes({ ...options, production: false, themesDir });
    expect(themes).toHaveLength(1);
  });

  it("ignora o tema de fora com o id de um tema do projeto, do Reto ou repetido", async () => {
    const project = join(scratch, "app/themes");
    const plain = (id: string) => ({ ...EXAMPLE, "theme.json": sheetWith({ id }) });
    await writeTheme("um", plain("um"), project);
    // Recusado por outro motivo: o id continua sendo do projeto.
    await writeTheme("dois", { ...plain("dois"), "x.js": "" }, project);
    for (const [folder, id] of [
      ["a", "um"],
      ["b", "dois"],
      ["c", "reto"],
      ["d", "livre"],
      ["e", "livre"],
    ] as const) {
      await writeTheme(folder, plain(id));
    }
    const { themes, refused } = await readThemes(options);
    expect(themes.map((theme) => [theme.origin, theme.sheet.id])).toEqual([
      ["project", "um"],
      ["external", "livre"],
    ]);
    const ignored = refused.filter((theme) => theme.origin === "external");
    expect(ignored.map(({ folder, id, problems }) => [folder, id, problems[0]?.message])).toEqual([
      ["a", "um", expect.stringContaining('um tema do projeto já usa "um"')],
      ["b", "dois", expect.stringContaining('um tema do projeto já usa "dois"')],
      ["c", "reto", expect.stringContaining('um tema do projeto já usa "reto"')],
      ["e", "livre", expect.stringContaining('outro tema da pasta já usa "livre"')],
    ]);
  });

  it("lê de novo sem reiniciar", async () => {
    const library = createThemeLibrary(options);
    expect((await library.catalog()).themes).toEqual([]);
    const dir = await writeTheme("exemplo");
    expect((await library.catalog()).themes).toEqual([]);
    expect((await library.reload()).themes).toHaveLength(1);
    expect((await library.catalog()).themes).toHaveLength(1);
    await rename(dir, join(scratch, "fora"));
    expect((await library.reload()).themes).toEqual([]);
  });

  it("relê sozinho só depois do intervalo, e acha o tema que voltou", async () => {
    let clock = 0;
    const library = createThemeLibrary({ ...options, now: () => clock });
    expect(await library.find("tema-exemplo")).toBeUndefined();
    await writeTheme("exemplo");
    clock += THEMES_REFRESH_MS - 1;
    expect(await library.find("tema-exemplo")).toBeUndefined();
    clock += 1;
    expect((await library.find("tema-exemplo"))?.folder).toBe("exemplo");
  });

  it("troca a versão guardada depois do intervalo, sem segurar a página", async () => {
    let clock = 0;
    const library = createThemeLibrary({ ...options, now: () => clock });
    await writeTheme("exemplo");
    const old = (await library.find("tema-exemplo"))?.fingerprint;
    // Outro processo do site, ou uma cópia à mão, troca o tema.
    await writeTheme("exemplo", { "theme.css": ".card { color: red }" });
    clock += THEMES_REFRESH_MS - 1;
    expect((await library.find("tema-exemplo"))?.fingerprint).toBe(old);
    clock += 1;
    expect((await library.find("tema-exemplo"))?.fingerprint).toBe(old);
    // A leitura em segundo plano terminou.
    await library.refresh(THEMES_REFRESH_MS);
    expect((await library.find("tema-exemplo"))?.css).toBe(".card { color: red }");
  });

  it("em desenvolvimento, lê a cada busca", async () => {
    const library = createThemeLibrary({ ...options, alwaysReload: true });
    await writeTheme("exemplo");
    const before = await library.find("tema-exemplo");
    await writeTheme("exemplo", { "theme.css": ".card { color: red }" });
    const after = await library.find("tema-exemplo");
    expect(after?.css).toBe(".card { color: red }");
    expect(after?.fingerprint).not.toBe(before?.fingerprint);
  });

  it("só entrega o arquivo com o conteúdo que foi conferido", async () => {
    const dir = await writeTheme("exemplo");
    const [theme] = (await readThemes(options)).themes;
    const file = theme?.files.find(({ path }) => path === "images/fundo.png");
    const text = theme?.files.find(({ path }) => path === "README.md");
    if (!theme || !file || !text) throw new Error("tema de exemplo incompleto");
    expect(await readThemeFile(theme, file)).toEqual(PNG);
    // Textos fazem parte do tema, mas não têm o que servir.
    expect(await readThemeFile(theme, text)).toBeNull();
    await writeFile(join(scratch, "segredo.png"), "fora do tema");
    await rm(join(dir, "images"), { recursive: true });
    await symlink(scratch, join(dir, "images"));
    await rename(join(scratch, "segredo.png"), join(scratch, "fundo.png"));
    expect(await readThemeFile(theme, file)).toBeNull();
  });
});

describe("site com THEMES_DIR", () => {
  it.each([
    ["relativo", "temas"],
    ["dentro do projeto", join(process.cwd(), "temas")],
    ["ausente", "/nao-existe/temas-exemplo"],
  ])("sobe em produção com um caminho %s e guarda o motivo", async (_what, themesDir) => {
    const { app } = await createTestApp({ NODE_ENV: "production", THEMES_DIR: themesDir });
    try {
      expect((await app.inject("/tema.css")).statusCode).toBe(200);
      expect((await app.themes.catalog()).external.status).toBe("unusable");
    } finally {
      await app.close();
    }
  });

  it("sem tema escolhido, não muda o /tema.css nem as páginas", async () => {
    await writeTheme("exemplo");
    const pages: string[][] = [];
    for (const THEMES_DIR of [undefined, options.themesDir]) {
      const { app } = await createTestApp({ THEMES_DIR });
      try {
        const { themes, external } = await app.themes.catalog();
        expect(external.status).toBe(THEMES_DIR ? "ready" : "unset");
        expect(themes.some((theme) => theme.origin === "external")).toBe(Boolean(THEMES_DIR));
        const urls = ["/tema.css", "/", "/privacidade"];
        const replies = await Promise.all(urls.map((url) => app.inject(url)));
        pages.push(replies.map((reply) => `${reply.statusCode} ${reply.body}`));
      } finally {
        await app.close();
      }
    }
    expect(pages[1]).toEqual(pages[0]);
  });
});
