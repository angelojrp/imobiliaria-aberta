import type { FastifyInstance } from "fastify";
import { contrastColor, DEFAULT_COLOR, isValidColor, type SiteSettings } from "../site/settings.js";

export interface ThemeOptions {
  site: SiteSettings;
}

/** Endereço da folha de estilo do tema, ligada em todas as páginas pelo Layout. */
export const THEME_PATH = "/tema.css";

// Estilo base. A cor do site entra só pelas variáveis --brand e --brand-contrast.
const BASE_CSS = `
*,*::before,*::after{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.5;color:#1d1d1f;background:#fafafa}
main{max-width:48rem;margin:0 auto;padding:1rem}
a{color:var(--brand)}
h1,h2{line-height:1.2}
.site-header{background:var(--brand);color:var(--brand-contrast);padding:1.5rem 1rem}
.site-header h1{margin:0;max-width:48rem;margin-inline:auto}
.site-header p{margin:.25rem auto 0;max-width:48rem}
button,.button{background:var(--brand);color:var(--brand-contrast);border:0;border-radius:.375rem;padding:.5rem 1rem;font:inherit;cursor:pointer}
input{font:inherit;padding:.375rem;max-width:100%}
label{display:block}
form.inline{display:inline}
.checks{list-style:none;padding:0}
.checks li{border-left:.25rem solid #8a8a8a;padding:.25rem .75rem;margin:.5rem 0;background:#fff}
.checks .ok{border-color:#1e7d32}
.checks .warning{border-color:#b26a00}
.checks .error{border-color:#c62828}
[role=alert]{color:#c62828;font-weight:600}
`;

/** Folha de estilo com a cor do site, gerada a partir do banco (a CSP proíbe style inline). */
export function themeCss(color: string): string {
  // A cor já vem validada de loadSiteIdentity; conferir de novo evita injetar CSS.
  if (!isValidColor(color)) throw new Error("Cor inválida para o tema.");
  return `:root{--brand:${color};--brand-contrast:${contrastColor(color)}}${BASE_CSS}`;
}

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
    return reply
      .type("text/css; charset=utf-8")
      .header("cache-control", "no-cache")
      .send(themeCss(color));
  });
}
