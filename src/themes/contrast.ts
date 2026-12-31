import {
  contrastRatio,
  NON_TEXT_CONTRAST,
  palette,
  STATE_COLORS,
  TEXT_CONTRAST,
  type ThemeNeutrals,
} from "../site/palette.js";

const MODES = [
  // A cor do corretor escurece até o preto no modo claro e clareia até o branco no
  // escuro (src/site/palette.ts). O selo é feito com a própria cor: a preta dá o mais
  // escuro dos claros, e a branca, o mais claro dos escuros. Se o extremo passa contra
  // esses fundos, toda cor passa.
  { mode: "light", extreme: "#000000", ink: "ink", soft: "soft", wrong: "escuro" },
  { mode: "dark", extreme: "#ffffff", ink: "inkDark", soft: "softDark", wrong: "claro" },
] as const;

const STATE_NAMES = { ok: "OK", warn: "Atenção", err: "Corrigir" } as const;

/** Contraste com uma casa, para baixo: 4,49 nunca aparece como 4,5. */
const show = (ratio: number) => (Math.floor(ratio * 10) / 10).toFixed(1).replace(".", ",");

/**
 * Pares da ficha que não passam no AA (ADR-030 §7), nos dois modos: os textos e a
 * borda de campo contra os fundos do tema, o texto contra o fundo dos avisos e os textos
 * contra o fundo na cor do corretor, as cores de estado contra a página e os cartões e
 * qualquer cor do corretor contra os fundos.
 */
export function contrastProblems(colors: ThemeNeutrals): string[] {
  const problems: string[] = [];
  for (const { mode, extreme, ink, soft, wrong } of MODES) {
    const neutrals = colors[mode];
    const states = STATE_COLORS[mode];
    const at = (key: string) => `colors.${mode}.${key}`;
    const check = (what: string, color: string, against: string, bg: string, min: number) => {
      const ratio = contrastRatio(color, bg);
      if (ratio >= min) return;
      problems.push(
        `${what}: contraste de ${show(ratio)}:1 com ${against}. O mínimo é ${show(min)}:1.`,
      );
    };

    for (const bg of ["bg", "surface", "surface2"] as const) {
      for (const text of ["text", "text2", "muted"] as const) {
        check(at(text), neutrals[text], at(bg), neutrals[bg], TEXT_CONTRAST);
      }
      check(at("field"), neutrals.field, at(bg), neutrals[bg], NON_TEXT_CONTRAST);
    }
    for (const state of ["ok", "warn", "err"] as const) {
      const name = STATE_NAMES[state];
      check(
        at("text"),
        neutrals.text,
        `o fundo do aviso ${name}`,
        states[`${state}Soft`],
        TEXT_CONTRAST,
      );
      // Sem surface2: nenhuma tela usa texto de estado sobre ele, e nem o Reto passaria.
      for (const bg of ["bg", "surface"] as const) {
        check(`Cor de estado ${name}`, states[state], at(bg), neutrals[bg], TEXT_CONTRAST);
      }
    }

    const brand = palette(extreme, colors);
    for (const bg of ["bg", "surface", "surface2"] as const) {
      if (contrastRatio(brand[ink], neutrals[bg]) < TEXT_CONTRAST) {
        problems.push(
          `${at(bg)}: fundo ${wrong} demais para este modo. A cor do corretor pode ficar ilegível sobre ele.`,
        );
      }
    }
    // Convites, avisos e a faixa do corretor: texto do tema sobre o fundo na cor dele. Sem
    // muted, que nenhuma página usa ali.
    for (const text of ["text", "text2"] as const) {
      check(at(text), neutrals[text], "os fundos na cor do corretor", brand[soft], TEXT_CONTRAST);
    }
    if (contrastRatio(brand[ink], brand[soft]) < TEXT_CONTRAST) {
      problems.push(
        `${at("bg")}: fundo ${wrong} demais para este modo. A cor do corretor pode ficar ilegível nos selos.`,
      );
    }
  }
  return problems;
}
