import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { palette, paletteVariables } from "../site/palette.js";
import { DEFAULT_COLOR, isValidColor, type SiteSettings } from "../site/settings.js";

export interface ThemeOptions {
  site: SiteSettings;
}

/** Endereço da folha de estilo do tema, ligada em todas as páginas pelo Layout. */
export const THEME_PATH = "/tema.css";

/**
 * Variáveis da cor do site, geradas a partir do banco (a CSP proíbe style
 * inline). O CSS dos componentes fica no arquivo estático /assets/site.css.
 */
export function themeCss(color: string): string {
  // A cor já vem validada de loadSiteIdentity; conferir de novo evita injetar CSS.
  if (!isValidColor(color)) throw new Error("Cor inválida para o tema.");
  const variables = paletteVariables(palette(color))
    .map(([name, value]) => `${name}:${value}`)
    .join(";");
  return `:root{${variables}}\n`;
}

/** ETag forte: para a mesma cor, o conteúdo é o mesmo byte a byte. */
const etagOf = (css: string) => `"${createHash("sha256").update(css).digest("hex").slice(0, 16)}"`;

export async function themeRoutes(app: FastifyInstance, { site }: ThemeOptions): Promise<void> {
  app.get(THEME_PATH, async (request, reply) => {
    // Com o banco fora do ar (ex.: durante a instalação), a página continua legível.
    const color = await site.identity().then(
      (identity) => identity.color,
      (error: unknown) => {
        request.log.warn({ err: error }, "tema: identidade indisponível, usando a cor padrão");
        return DEFAULT_COLOR;
      },
    );
    const css = themeCss(color);
    const etag = etagOf(css);
    // no-cache: o navegador sempre revalida, e a troca da cor aparece na hora.
    reply.header("cache-control", "no-cache").header("etag", etag);
    if (request.headers["if-none-match"] === etag) return reply.code(304).send();
    return reply.type("text/css; charset=utf-8").send(css);
  });
}
