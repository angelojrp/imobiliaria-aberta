/** Identidade do projeto na landing (site/, ADR-015): contraste dos tokens, SVGs em curvas e ZIP da release. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "../src/site/palette.js";

const css = readFileSync("site/tokens.css", "utf8");
const tokens = new Map(
  [...css.matchAll(/--site-([\w-]+):\s*([^;]+);/g)].map(([, name = "", value = ""]) => [
    name,
    value.trim(),
  ]),
);

function color(name: string): string {
  const value = tokens.get(name) ?? "";
  const alias = /^var\(--site-([\w-]+)\)$/.exec(value)?.[1];
  if (alias) return color(alias);
  expect(value, `--site-${name}`).toMatch(/^#[0-9a-f]{6}$/);
  return value;
}

const TEXT = 4.5;
// Texto grande (a partir de 24 px, ou 18,66 px em negrito), ícones e foco.
const LARGE = 3;

const PAIRS: [foreground: string, background: string, minimum: number][] = [
  ["text", "bg", TEXT],
  ["text", "surface", TEXT],
  ["text", "surface-alt", TEXT],
  ["text-soft", "bg", TEXT],
  ["text-soft", "surface", TEXT],
  ["text-soft", "surface-alt", TEXT],
  ["text-faint", "bg", TEXT],
  ["text-faint", "surface", TEXT],
  ["text-faint", "surface-alt", TEXT],
  ["brand", "bg", TEXT],
  ["brand", "surface", TEXT],
  ["link", "bg", TEXT],
  ["link", "surface", TEXT],
  ["link", "brand-soft", TEXT],
  ["link-hover", "bg", TEXT],
  ["brand-bright", "bg", LARGE],
  ["button-text", "button-from", TEXT],
  ["button-text", "button-to", TEXT],
  ["button-text", "button-hover", TEXT],
  ["brand-soft", "brand-strong", TEXT],
  ["brand-soft", "brand-deep", TEXT],
  ["button-text", "brand-strong", TEXT],
  ["button-text", "brand-deep", TEXT],
  ["brand-strong", "bg", LARGE],
  ["support", "bg", TEXT],
  ["support", "surface", TEXT],
  ["support", "support-soft", TEXT],
  ["band-title", "band", TEXT],
  ["band-title", "band-alt", TEXT],
  ["band-text", "band", TEXT],
  ["band-text", "band-alt", TEXT],
  ["band-accent", "band", TEXT],
  ["band-accent", "band-alt", TEXT],
  ["focus", "bg", LARGE],
  ["focus-on-dark", "band", LARGE],
];

describe("identidade do projeto (site/)", () => {
  it.each(PAIRS)("%s sobre %s passa no AA", (foreground, background, minimum) => {
    expect(contrastRatio(color(foreground), color(background))).toBeGreaterThanOrEqual(minimum);
  });

  it("os SVGs da marca têm o nome em curvas e nada externo", () => {
    const files = readdirSync("site/brand");
    expect(files).toHaveLength(12);
    for (const file of files) {
      const svg = readFileSync(`site/brand/${file}`, "utf8");
      expect(svg, file).toContain("<title>Imobiliária Aberta</title>");
      expect(svg, file).not.toMatch(/<text|font-family|href=|<style|<script/);
    }
  });

  it("a pasta site/ fica fora do ZIP da release", () => {
    expect(readFileSync(".gitattributes", "utf8")).toMatch(/^\/site\/ export-ignore$/m);
  });
});
