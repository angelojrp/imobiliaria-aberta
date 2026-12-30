import { createHash } from "node:crypto";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import type { FastifyInstance } from "fastify";
import { Type } from "typebox";
import { palette, paletteVariables } from "../site/palette.js";
import { DEFAULT_COLOR, isValidColor, type SiteSettings } from "../site/settings.js";
import { readThemeFile, type Theme, type ThemeLibrary } from "../themes/reader.js";
import { stylesheetOf, THEME_STYLESHEET, THEMES_PATH } from "../themes/stylesheet.js";
import { ONE_YEAR } from "./assets.js";

export interface ThemeOptions {
  site: SiteSettings;
  themes: ThemeLibrary;
}

const ThemeFileParams = Type.Object({
  id: Type.String({ maxLength: 40 }),
  fingerprint: Type.String({ maxLength: 12 }),
  "*": Type.String({ maxLength: 120 }),
});
const ThemeFileQuery = Type.Object({ v: Type.Optional(Type.String({ maxLength: 12 })) });

const MIME_TYPES: Record<string, string> = {
  woff2: "font/woff2",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
/** Tipo de uma fonte ou imagem de tema, pela extensão já conferida. */
export const mimeOf = (path: string) =>
  MIME_TYPES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";

/** Depois de um arquivo ou de uma versão que mudou, os pedidos seguintes esperam para reler. */
const CHANGED_FILE_REFRESH_MS = 5_000;

/** Endereço de outra versão do tema: o conteúdo é o atual, e a versão certa pode chegar já. */
const ONE_MINUTE = "public, max-age=60";

/** Endereço das variáveis da cor do site, ligadas em todas as páginas pelo Layout. */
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

export async function themeRoutes(
  app: FastifyInstance,
  { site, themes }: ThemeOptions,
): Promise<void> {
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

  /**
   * Arquivos dos temas aceitos (ADR-030 §7): a folha do tema em uso, as fontes, as
   * imagens e a miniatura. Só sai o que está na lista da última conferência; o endereço
   * nunca vira caminho no disco. O de outra versão relê a pasta, porque outro processo do
   * site pode ter trocado o tema, e entrega a atual, sem o cache longo.
   */
  app
    .withTypeProvider<TypeBoxTypeProvider>()
    .get(
      `${THEMES_PATH}/:id/:fingerprint/*`,
      { schema: { params: ThemeFileParams, querystring: ThemeFileQuery } },
      async (request, reply) => {
        const { id, fingerprint, "*": path } = request.params;
        const isAsked = (theme: Theme) =>
          theme.sheet.id === id && theme.fingerprint === fingerprint;
        let { themes: accepted } = await themes.catalog();
        if (!accepted.some(isAsked)) {
          ({ themes: accepted } = await themes.refresh(CHANGED_FILE_REFRESH_MS));
        }
        if (path === THEME_STYLESHEET) {
          const identity = await site.identity();
          const theme = identity.theme?.id === id ? await themes.find(id) : undefined;
          if (!theme) return reply.callNotFound();
          const { css, version } = stylesheetOf(theme, identity.color);
          const current = fingerprint === theme.fingerprint && request.query.v === version;
          return reply
            .type("text/css; charset=utf-8")
            .header("cache-control", current ? ONE_YEAR : ONE_MINUTE)
            .send(css);
        }
        for (let attempt = 0; attempt < 2; attempt++) {
          const theme = accepted.find(({ sheet }) => sheet.id === id);
          const file = theme?.files.find((item) => item.path === path && item.hash !== undefined);
          if (!theme || !file) break;
          const data = await readThemeFile(theme, file);
          if (data) {
            return reply
              .type(mimeOf(path))
              .header("cache-control", fingerprint === theme.fingerprint ? ONE_YEAR : ONE_MINUTE)
              .send(data);
          }
          // A pasta mudou depois da conferência: lê e confere tudo de novo.
          ({ themes: accepted } = await themes.refresh(CHANGED_FILE_REFRESH_MS));
        }
        return reply.callNotFound();
      },
    );
}
