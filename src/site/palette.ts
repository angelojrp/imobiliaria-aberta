import { contrastColor, isValidColor } from "./settings.js";

/**
 * Paleta do site derivada da cor do corretor (ADR-008 §1).
 *
 * Cada variável sai de uma mistura em sRGB da cor original com branco, preto ou
 * um fundo, na menor proporção que atinge o contraste WCAG 2.x exigido. O
 * contraste é conferido já no valor hexadecimal arredondado, que é o que vai
 * para o CSS. Qualquer cor #rrggbb produz uma paleta que passa no AA.
 */

type Rgb = readonly [number, number, number];

/** Contraste mínimo para texto (WCAG 2.x AA). */
export const TEXT_CONTRAST = 4.5;
/** Contraste mínimo de bordas e indicadores (WCAG 1.4.11). */
export const NON_TEXT_CONTRAST = 3;

const WHITE = "#ffffff";
const BLACK = "#000000";

/** Neutros de um tema em uma aparência, em #rrggbb. */
export interface Neutrals {
  /** --bg: fundo da página. */
  bg: string;
  /** --surface: cartões, campos e cabeçalho. */
  surface: string;
  /** --surface-2: abas, contadores e trilhos. */
  surface2: string;
  /** --line: divisórias decorativas. */
  line: string;
  /** --line-strong: borda do botão secundário. */
  lineStrong: string;
  /** --field: borda de campo. */
  field: string;
  /** --text: texto principal. */
  text: string;
  /** --text-2: texto de apoio. */
  text2: string;
  /** --muted: rótulos e notas. */
  muted: string;
}

/** Neutros de um tema (ADR-030): fundos claros no modo claro e escuros no escuro. */
export interface ThemeNeutrals {
  light: Neutrals;
  dark: Neutrals;
}

/** Neutros do Reto, os mesmos do CSS base (assets/site.css); test/palette.test.ts compara os dois. */
export const NEUTRALS: ThemeNeutrals = {
  light: {
    bg: "#f7f5f1",
    surface: "#ffffff",
    surface2: "#f0ede7",
    line: "#e4dfd6",
    lineStrong: "#cbc4b8",
    field: "#8f877b",
    text: "#1c1a17",
    text2: "#57524b",
    muted: "#6b655d",
  },
  dark: {
    bg: "#121314",
    surface: "#1b1d1f",
    surface2: "#24272a",
    line: "#2f3337",
    lineStrong: "#4a4f54",
    field: "#7f786e",
    text: "#f1efeb",
    text2: "#c9c4bc",
    muted: "#a8a298",
  },
};

/** Cores de estado de uma aparência: o texto e o fundo de cada selo ou aviso. */
export interface StateColors {
  ok: string;
  okSoft: string;
  warn: string;
  warnSoft: string;
  err: string;
  errSoft: string;
}

/**
 * Cores de estado (OK, Atenção, Corrigir), iguais em todos os temas e as mesmas do
 * CSS base; test/palette.test.ts compara as duas. Um tema é conferido contra elas.
 */
export const STATE_COLORS: { light: StateColors; dark: StateColors } = {
  light: {
    ok: "#1e7d32",
    okSoft: "#e5f2e7",
    warn: "#9a5b00",
    warnSoft: "#fbf0dc",
    err: "#b3261e",
    errSoft: "#fbe9e7",
  },
  dark: {
    ok: "#6cc47e",
    okSoft: "#1b2e20",
    warn: "#e8b25a",
    warnSoft: "#33281a",
    err: "#f08a80",
    errSoft: "#3a1f1c",
  },
};

export interface Palette {
  /** A cor escolhida, sem ajuste. */
  brand: string;
  /** Fundo do botão principal: ≥ 4,5:1 com `contrast`. */
  fill: string;
  /** Botão principal em hover. */
  hover: string;
  /** Texto sobre `fill`: branco ou quase preto. */
  contrast: string;
  /** Texto, links e ícones da cor no modo claro: ≥ 4,5:1 contra --surface, --bg, --surface-2 e `soft`. */
  ink: string;
  /** Fundo de selo e destaque no modo claro. */
  soft: string;
  /** Bordas e tracejados decorativos. */
  line: string;
  /** Texto da cor no modo escuro: ≥ 4,5:1 contra os fundos escuros e `softDark`. */
  inkDark: string;
  /** Fundo de selo e destaque no modo escuro. */
  softDark: string;
}

function fromHex(hex: string): Rgb {
  return [1, 3, 5].map((offset) =>
    Number.parseInt(hex.slice(offset, offset + 2), 16),
  ) as unknown as Rgb;
}

function toHex(rgb: Rgb): string {
  return `#${rgb
    .map((value) =>
      Math.round(Math.min(255, Math.max(0, value)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function channel(value: number): number {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** Luminância relativa (WCAG 2.x) de uma cor #rrggbb. */
export function luminance(hex: string): number {
  const [r, g, b] = fromHex(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Contraste WCAG 2.x entre duas cores #rrggbb, de 1 a 21. */
export function contrastRatio(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** Mistura `a` com `b` na proporção `t` (0 = só `a`, 1 = só `b`), já em hexadecimal. */
export function mix(a: string, b: string, t: number): string {
  const ca = fromHex(a);
  const cb = fromHex(b);
  return toHex(ca.map((value, i) => value + ((cb[i] as number) - value) * t) as unknown as Rgb);
}

/**
 * Menor mistura de `color` com `toward` que atinge `min` de contraste contra
 * todos os fundos. `backgrounds` pode depender da própria mistura (ex.: o selo
 * feito com a cor). Se nada passar, devolve `toward`, que o chamador escolhe
 * de modo a sempre passar.
 */
function until(
  color: string,
  toward: string,
  backgrounds: (candidate: string) => string[],
  min = TEXT_CONTRAST,
): string {
  for (let step = 0; step <= 100; step++) {
    const candidate = mix(color, toward, step / 100);
    if (backgrounds(candidate).every((bg) => contrastRatio(candidate, bg) >= min)) {
      return candidate;
    }
  }
  return toward;
}

/**
 * Deriva a paleta do site a partir da cor do corretor (#rrggbb), com o contraste
 * calculado contra os fundos do tema em uso.
 */
export function palette(color: string, { light, dark }: ThemeNeutrals = NEUTRALS): Palette {
  if (!isValidColor(color)) throw new Error("Cor inválida para a paleta.");
  const brand = color.toLowerCase();

  const contrast = contrastColor(brand);
  // Para o texto do botão passar, a cor se afasta do texto: escurece sob texto
  // branco e clareia sob texto escuro.
  const away = contrast === WHITE ? BLACK : WHITE;
  const fill = until(brand, away, () => [contrast]);
  const hover = mix(fill, away, 0.12);

  const soft = mix(brand, WHITE, 0.9);
  const line = mix(brand, WHITE, 0.7);
  const softDark = mix(brand, dark.bg, 0.8);

  // O texto da cor aparece sobre --surface, sobre --bg, sobre --surface-2 (abas e
  // contadores) e sobre o próprio selo.
  const ink = until(brand, BLACK, () => [light.surface, light.bg, light.surface2, soft]);
  const inkDark = until(brand, WHITE, () => [dark.surface, dark.bg, dark.surface2, softDark]);

  return { brand, fill, hover, contrast, ink, soft, line, inkDark, softDark };
}

/** Variáveis CSS da paleta, na ordem em que o /tema.css as emite. */
export function paletteVariables(p: Palette): [string, string][] {
  return [
    ["--brand", p.brand],
    ["--brand-fill", p.fill],
    ["--brand-hover", p.hover],
    ["--brand-contrast", p.contrast],
    ["--brand-ink", p.ink],
    ["--brand-soft", p.soft],
    ["--brand-line", p.line],
    ["--brand-ink-d", p.inkDark],
    ["--brand-soft-d", p.softDark],
  ];
}
