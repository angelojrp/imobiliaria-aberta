import { describe, expect, it } from "vitest";
import { themeCss } from "../src/routes/theme.js";
import { contrastRatio, mix, NEUTRALS, palette, TEXT_CONTRAST } from "../src/site/palette.js";
import { DEFAULT_COLOR } from "../src/site/settings.js";

/** Contraste mínimo de bordas e indicadores (WCAG 1.4.11). */
const NON_TEXT_CONTRAST = 3;

/** Neutros fixos do CSS base que também precisam passar (assets/site.css). */
const FIELD = "#8f877b";
const FIELD_DARK = "#7f786e";
const SURFACE_DARK_2 = "#24272a";

/** Toda combinação de texto e borda que usa a cor do corretor. */
function expectAccessible(color: string) {
  const p = palette(color);
  const { white, bg, surface2, bgDark, surfaceDark, surface2Dark } = NEUTRALS;
  const text: [string, string, string][] = [
    ["texto do botão", p.contrast, p.fill],
    ["texto do botão em hover", p.contrast, p.hover],
    ["link sobre branco", p.ink, white],
    ["link sobre o fundo", p.ink, bg],
    ["selo da cor", p.ink, p.soft],
    ["aba ativa e contador", p.ink, surface2],
    ["aba ativa no modo escuro", p.inkDark, surface2Dark],
    ["link no modo escuro", p.inkDark, surfaceDark],
    ["link sobre o fundo escuro", p.inkDark, bgDark],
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
    ["foco sobre branco", p.ink, white],
    ["foco sobre o fundo", p.ink, bg],
    ["foco no modo escuro", p.inkDark, surfaceDark],
    ["foco sobre o fundo escuro", p.inkDark, bgDark],
    ["foco sobre o campo escuro", p.inkDark, SURFACE_DARK_2],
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

  it.each([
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
  ])("passa no AA com %s", (color) => {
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

  it("aceita maiúsculas e recusa outros formatos", () => {
    expect(palette("#C4572B").brand).toBe("#c4572b");
    expect(() => palette("red")).toThrow();
    expect(() => palette("#c4572b;}")).toThrow();
  });

  it("deixa as bordas de campo fixas com 3:1", () => {
    expect(contrastRatio(FIELD, "#ffffff")).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST);
    expect(contrastRatio(FIELD, NEUTRALS.bg)).toBeGreaterThanOrEqual(NON_TEXT_CONTRAST);
    expect(contrastRatio(FIELD_DARK, NEUTRALS.surfaceDark)).toBeGreaterThanOrEqual(
      NON_TEXT_CONTRAST,
    );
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
});

describe("neutros do modo escuro", () => {
  // Valores de :root[data-aparencia="escura"] em assets/site.css.
  const BG = "#121314";
  const SURFACE = "#1b1d1f";
  const pairs: [string, string, string, number][] = [
    ["texto", "#f1efeb", SURFACE, TEXT_CONTRAST],
    ["texto de apoio", "#c9c4bc", SURFACE, TEXT_CONTRAST],
    ["rótulos", "#a8a298", BG, TEXT_CONTRAST],
    ["rótulos sobre cartão", "#a8a298", SURFACE, TEXT_CONTRAST],
    ["OK no selo", "#6cc47e", "#1b2e20", TEXT_CONTRAST],
    ["Atenção no selo", "#e8b25a", "#33281a", TEXT_CONTRAST],
    ["Corrigir no selo", "#f08a80", "#3a1f1c", TEXT_CONTRAST],
    ["texto do botão Excluir", "#1b0d0b", "#f08a80", TEXT_CONTRAST],
    ["borda de campo", "#7f786e", SURFACE, NON_TEXT_CONTRAST],
  ];
  it.each(pairs)("%s passa no AA", (_what, fg, bg, min) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(min);
  });
});
