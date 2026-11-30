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

/** Neutros fixos do CSS base (assets/site.css) usados como fundo no cálculo. */
export const NEUTRALS = {
  white: "#ffffff",
  black: "#000000",
  /** --bg: fundo da página no modo claro. */
  bg: "#f7f5f1",
  /** --surface-2: abas, contadores e trilhos no modo claro. */
  surface2: "#f0ede7",
  /** --bg no modo escuro. */
  bgDark: "#121314",
  /** --surface no modo escuro (cartões e campos). */
  surfaceDark: "#1b1d1f",
  /** --surface-2 no modo escuro. */
  surface2Dark: "#24272a",
} as const;

export interface Palette {
  /** A cor escolhida, sem ajuste. */
  brand: string;
  /** Fundo do botão principal: ≥ 4,5:1 com `contrast`. */
  fill: string;
  /** Botão principal em hover. */
  hover: string;
  /** Texto sobre `fill`: branco ou quase preto. */
  contrast: string;
  /** Texto, links e ícones da cor no modo claro: ≥ 4,5:1 contra branco, --bg, --surface-2 e `soft`. */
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

/** Deriva a paleta do site a partir da cor do corretor (#rrggbb). */
export function palette(color: string): Palette {
  if (!isValidColor(color)) throw new Error("Cor inválida para a paleta.");
  const brand = color.toLowerCase();
  const { white, black, bg, surface2, bgDark, surfaceDark, surface2Dark } = NEUTRALS;

  const contrast = contrastColor(brand);
  // Para o texto do botão passar, a cor se afasta do texto: escurece sob texto
  // branco e clareia sob texto escuro.
  const away = contrast === white ? black : white;
  const fill = until(brand, away, () => [contrast]);
  const hover = mix(fill, away, 0.12);

  const soft = mix(brand, white, 0.9);
  const line = mix(brand, white, 0.7);
  const softDark = mix(brand, bgDark, 0.8);

  // O texto da cor aparece sobre branco, sobre --bg, sobre --surface-2 (abas e
  // contadores) e sobre o próprio selo.
  const ink = until(brand, black, () => [white, bg, surface2, soft]);
  const inkDark = until(brand, white, () => [surfaceDark, bgDark, surface2Dark, softDark]);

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
