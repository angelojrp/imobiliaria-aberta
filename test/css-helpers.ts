import { readFileSync } from "node:fs";

/** Uma regra do CSS: os seletores e as declarações, sem o @media em volta. */
export interface CssRule {
  selectors: string[];
  declarations: Map<string, string>;
}

/** CSS base, compartilhado pelo site público e pelo painel. */
export const SITE_CSS = readFileSync(new URL("../assets/site.css", import.meta.url), "utf8");

/** Regras de um CSS sem aninhamento além de @media, na ordem do arquivo. */
export function cssRules(css: string): CssRule[] {
  const blocks = css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g);
  return [...blocks].map(([, selectors = "", body = ""]) => ({
    selectors: selectors.split(/,(?![^(]*\))/).map((item) => item.trim().replace(/\s+/g, " ")),
    // O ponto e vírgula dentro de url("data:...") não separa declarações.
    declarations: new Map(
      [...body.matchAll(/([\w-]+)\s*:\s*((?:"[^"]*"|[^;"])+)/g)].map(
        ([, name = "", value = ""]) => [name, value.trim()],
      ),
    ),
  }));
}

/** Classes citadas num seletor. */
export const classesOf = (selector: string): string[] =>
  [...selector.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(([, name = ""]) => name);
