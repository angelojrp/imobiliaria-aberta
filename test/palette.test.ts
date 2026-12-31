import { describe, expect, it } from "vitest";
import { themeCss } from "../src/routes/theme.js";
import {
  contrastRatio,
  mix,
  NEUTRALS,
  type Neutrals,
  NON_TEXT_CONTRAST,
  palette,
  STATE_COLORS,
  type StateColors,
  TEXT_CONTRAST,
  type ThemeNeutrals,
} from "../src/site/palette.js";
import { DEFAULT_COLOR } from "../src/site/settings.js";
import { readThemes } from "../src/themes/reader.js";
import { cssRules, SITE_CSS } from "./css-helpers.js";

/** Variável do CSS de cada neutro. */
const VARIABLES: Record<keyof Neutrals, string> = {
  bg: "--bg",
  surface: "--surface",
  surface2: "--surface-2",
  line: "--line",
  lineStrong: "--line-strong",
  field: "--field",
  text: "--text",
  text2: "--text-2",
  muted: "--muted",
};

/** Variável do CSS de cada cor de estado. */
const STATE_VARIABLES: Record<keyof StateColors, string> = {
  ok: "--ok",
  okSoft: "--ok-soft",
  warn: "--warn",
  warnSoft: "--warn-soft",
  err: "--err",
  errSoft: "--err-soft",
};

/** Cores difíceis para o contraste: extremos, cores puras e as que o projeto já corrigiu. */
const HARD_COLORS = [
  DEFAULT_COLOR,
  "#000000",
  "#ffffff",
  "#ff0000",
  "#00ff00",
  "#0000ff",
  "#ffff00",
  "#00ffff",
  "#ff00ff",
  "#777777",
  "#e3b23c",
  "#2f5aa8",
  "#3d7a45",
  "#7a3d6e",
  "#8b1e3f",
];

/** Declarações do CSS base no primeiro bloco com o seletor. */
function rootBlock(selector: string): Map<string, string> {
  const rule = cssRules(SITE_CSS).find((item) => item.selectors.includes(selector));
  if (!rule) throw new Error(`Bloco ${selector} fora do CSS base.`);
  return rule.declarations;
}

/** Toda combinação de texto e borda que usa a cor do corretor. */
function expectAccessible(color: string, neutrals: ThemeNeutrals = NEUTRALS) {
  const p = palette(color, neutrals);
  const { light, dark } = neutrals;
  const text: [string, string, string][] = [
    ["texto do botão", p.contrast, p.fill],
    ["texto do botão em hover", p.contrast, p.hover],
    ["link sobre cartão", p.ink, light.surface],
    ["link sobre o fundo", p.ink, light.bg],
    ["selo da cor", p.ink, p.soft],
    ["aba ativa e contador", p.ink, light.surface2],
    ["aba ativa no modo escuro", p.inkDark, dark.surface2],
    ["link no modo escuro", p.inkDark, dark.surface],
    ["link sobre o fundo escuro", p.inkDark, dark.bg],
    ["selo no modo escuro", p.inkDark, p.softDark],
  ];
  for (const [what, fg, bgColor] of text) {
    expect(
      contrastRatio(fg, bgColor),
      `${color}: ${what} (${fg} sobre ${bgColor})`,
    ).toBeGreaterThanOrEqual(TEXT_CONTRAST);
  }
  // Foco (--focus = --brand-ink) e bordas de destaque (.radio-card marcado) contra os fundos.
  const borders: [string, string, string][] = [
    ["foco sobre cartão", p.ink, light.surface],
    ["foco sobre o fundo", p.ink, light.bg],
    ["foco no modo escuro", p.inkDark, dark.surface],
    ["foco sobre o fundo escuro", p.inkDark, dark.bg],
    ["foco sobre o campo escuro", p.inkDark, dark.surface2],
  ];
  for (const [what, fg, bgColor] of borders) {
    expect(contrastRatio(fg, bgColor), `${color}: ${what}`).toBeGreaterThanOrEqual(
      NON_TEXT_CONTRAST,
    );
  }
}

describe("paleta derivada da cor", () => {
  it("calcula o contraste WCAG", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBe(1);
    expect(contrastRatio("#c4572b", "#ffffff")).toBeCloseTo(4.43, 2);
  });

  it("mistura em sRGB", () => {
    expect(mix("#000000", "#ffffff", 0)).toBe("#000000");
    expect(mix("#000000", "#ffffff", 1)).toBe("#ffffff");
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
  });

  it("não ajusta uma cor que já passa", () => {
    const p = palette("#16707a");
    expect(p.fill).toBe("#16707a");
    expect(p.ink).toBe("#16707a");
    expect(p.contrast).toBe("#ffffff");
  });

  it("escurece só o necessário a terracota", () => {
    const p = palette("#c4572b");
    expect(contrastRatio("#c4572b", "#ffffff")).toBeLessThan(TEXT_CONTRAST);
    expect(p.contrast).toBe("#ffffff");
    expect(p.fill).not.toBe("#c4572b");
    expect(contrastRatio(p.fill, "#ffffff")).toBeLessThan(5);
    expectAccessible("#c4572b");
  });

  it("usa texto escuro e escurece os links com a mostarda", () => {
    const p = palette("#d9a21b");
    expect(p.contrast).toBe("#111111");
    expect(p.fill).toBe("#d9a21b");
    expect(contrastRatio(p.ink, "#ffffff")).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    expect(p.ink).not.toBe("#d9a21b");
    expectAccessible("#d9a21b");
  });

  it.each(HARD_COLORS)("passa no AA com %s", (color) => {
    expectAccessible(color);
  });

  it("passa no AA em toda a grade de cores", () => {
    const steps = [0x00, 0x22, 0x44, 0x66, 0x88, 0xaa, 0xcc, 0xee, 0xff];
    const hex = (n: number) => n.toString(16).padStart(2, "0");
    for (const r of steps) {
      for (const g of steps) {
        for (const b of steps) expectAccessible(`#${hex(r)}${hex(g)}${hex(b)}`);
      }
    }
  });

  it("passa no AA com as cores difíceis em todos os temas do projeto", async () => {
    const { themes } = await readThemes({ themesDir: "", mediaDir: "", production: true });
    expect(themes.length).toBeGreaterThan(0);
    for (const { sheet } of themes) {
      for (const color of [...HARD_COLORS, "#c4572b", "#d9a21b"]) {
        expectAccessible(color, sheet.colors);
      }
    }
  });

  it("aceita maiúsculas e recusa outros formatos", () => {
    expect(palette("#C4572B").brand).toBe("#c4572b");
    expect(() => palette("red")).toThrow();
    expect(() => palette("#c4572b;}")).toThrow();
  });

  it("calcula o contraste contra os fundos do tema recebido", () => {
    // Fundos mais fechados que os do Reto: a cor precisa se afastar mais.
    const neutrals: ThemeNeutrals = {
      light: { ...NEUTRALS.light, bg: "#e6e8ee", surface: "#eef0f4", surface2: "#d9dce4" },
      dark: { ...NEUTRALS.dark, bg: "#22262e", surface: "#2a2f38", surface2: "#343a45" },
    };
    for (const color of [DEFAULT_COLOR, "#c4572b", "#d9a21b", "#777777", "#ffffff", "#000000"]) {
      expectAccessible(color, neutrals);
    }
    expect(palette("#c4572b", neutrals).ink).not.toBe(palette("#c4572b").ink);
    expect(palette("#c4572b", neutrals).inkDark).not.toBe(palette("#c4572b").inkDark);
  });
});

describe("neutros do Reto", () => {
  // O CSS desenha com os dele, e a paleta calcula o contraste com os dela.
  it.each([
    [":root", NEUTRALS.light],
    [':root[data-aparencia="escura"]', NEUTRALS.dark],
    [':root:not([data-aparencia="clara"])', NEUTRALS.dark],
  ])("são os mesmos no CSS (%s) e na paleta", (selector, neutrals) => {
    const block = rootBlock(selector);
    const css = Object.entries(VARIABLES).map(([key, name]) => [key, block.get(name)]);
    expect(Object.fromEntries(css)).toEqual(neutrals);
  });

  it("deixam as bordas de campo com 3:1", () => {
    const { light, dark } = NEUTRALS;
    for (const [field, background] of [
      [light.field, light.surface],
      [light.field, light.bg],
      [dark.field, dark.surface],
    ] as const) {
      expect(contrastRatio(field, background)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST);
    }
  });
});

describe("cores de estado", () => {
  it.each([
    [":root", STATE_COLORS.light],
    [':root[data-aparencia="escura"]', STATE_COLORS.dark],
    [':root:not([data-aparencia="clara"])', STATE_COLORS.dark],
  ])("são as mesmas no CSS (%s) e na conferência dos temas", (selector, colors) => {
    const block = rootBlock(selector);
    const css = Object.entries(STATE_VARIABLES).map(([key, name]) => [key, block.get(name)]);
    expect(Object.fromEntries(css)).toEqual(colors);
  });
});

describe("/tema.css", () => {
  it("emite só as variáveis da cor", () => {
    const css = themeCss("#c4572b");
    expect(css).toMatch(/^:root\{[^{}]+\}\n$/);
    for (const name of [
      "--brand",
      "--brand-fill",
      "--brand-hover",
      "--brand-contrast",
      "--brand-ink",
      "--brand-soft",
      "--brand-line",
      "--brand-ink-d",
      "--brand-soft-d",
    ]) {
      expect(css).toMatch(new RegExp(`${name}:#[0-9a-f]{6}[;}]`));
    }
    expect(css.length).toBeLessThan(400);
  });

  // Site que não escolhe tema: o arquivo é o mesmo de antes dos temas (#589).
  it.each([
    [
      DEFAULT_COLOR,
      ":root{--brand:#1f5f8b;--brand-fill:#1f5f8b;--brand-hover:#1b547a;--brand-contrast:#ffffff;--brand-ink:#1f5f8b;--brand-soft:#e9eff3;--brand-line:#bccfdc;--brand-ink-d:#6792b0;--brand-soft-d:#15222c}\n",
    ],
    [
      "#c4572b",
      ":root{--brand:#c4572b;--brand-fill:#c2562b;--brand-hover:#ab4c26;--brand-contrast:#ffffff;--brand-ink:#b04e27;--brand-soft:#f9eeea;--brand-line:#edcdbf;--brand-ink-d:#cf7551;--brand-soft-d:#362119}\n",
    ],
    [
      "#e3b23c",
      ":root{--brand:#e3b23c;--brand-fill:#e3b23c;--brand-hover:#e6bb53;--brand-contrast:#111111;--brand-ink:#846723;--brand-soft:#fcf7ec;--brand-line:#f7e8c5;--brand-ink-d:#e3b23c;--brand-soft-d:#3c331c}\n",
    ],
  ])("sai igual, byte a byte, com %s", (color, css) => {
    expect(themeCss(color)).toBe(css);
  });
});

describe("neutros do modo escuro", () => {
  const { bg, surface, text, text2, muted, field } = NEUTRALS.dark;
  const css = rootBlock(':root[data-aparencia="escura"]');
  const state = (name: string) => css.get(name) ?? "";
  const pairs: [string, string, string, number][] = [
    ["texto", text, surface, TEXT_CONTRAST],
    ["texto de apoio", text2, surface, TEXT_CONTRAST],
    ["rótulos", muted, bg, TEXT_CONTRAST],
    ["rótulos sobre cartão", muted, surface, TEXT_CONTRAST],
    ["OK no selo", state("--ok"), state("--ok-soft"), TEXT_CONTRAST],
    ["Atenção no selo", state("--warn"), state("--warn-soft"), TEXT_CONTRAST],
    ["Corrigir no selo", state("--err"), state("--err-soft"), TEXT_CONTRAST],
    ["texto do botão Excluir", state("--on-err"), state("--err"), TEXT_CONTRAST],
    ["borda de campo", field, surface, NON_TEXT_CONTRAST],
  ];
  it.each(pairs)("%s passa no AA", (_what, fg, bg, min) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(min);
  });
});
