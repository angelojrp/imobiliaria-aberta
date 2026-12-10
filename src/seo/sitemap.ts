import type { PublicNeighborhood, SitemapListing } from "../catalog/catalog.js";
import { OFFER_PURPOSES, type OfferPurpose } from "../catalog/model.js";
import type { SiteIdentity } from "../site/settings.js";
import { sitePages } from "../views/site.js";

/**
 * Mapa do site (sitemap.xml) e robots.txt (#152). O mapa lista o que o site
 * público mostra: início, buscas por finalidade, páginas institucionais, as
 * páginas de bairro (#176) e os imóveis com oferta publicada e disponível. Quem sai do ar sai do mapa na
 * próxima leitura: nada é guardado.
 */

/** Limite do protocolo: um arquivo de mapa tem no máximo 50.000 endereços. */
export const SITEMAP_MAX_URLS = 50_000;

/**
 * Caminhos que os buscadores não devem rastrear: as áreas internas e o
 * redirecionamento do clique no WhatsApp (ADR-010), que contaria cliques de robô.
 */
export const ROBOTS_DISALLOWED = ["/painel", "/entrar", "/instalar", "/whatsapp/"] as const;

export const SITEMAP_PATH = "/sitemap.xml";

export interface SitemapEntry {
  /** Endereço absoluto. */
  loc: string;
  lastmod?: Date | undefined;
}

const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

function xmlEscape(value: string): string {
  return value.replace(/[&<>"']/g, (char) => XML_ESCAPES[char] ?? char);
}

/** Buscas por finalidade no mapa, cada uma só quando tem imóvel no ar (temporada desde a #241). */
const SEARCH_PURPOSES: readonly OfferPurpose[] = OFFER_PURPOSES;

/** Endereço da página pública de um bairro (#176). */
export const neighborhoodPath = (slug: string) => `/bairros/${slug}`;

/**
 * Endereços do mapa, na ordem: início, buscas por finalidade (só as que têm
 * imóvel), páginas do menu que existem (institucionais e a lista de bairros),
 * as páginas de bairro com oferta no ar e os imóveis. A data de cada página de
 * lista é a do imóvel mais recente.
 */
export function sitemapEntries(
  baseUrl: string,
  identity: SiteIdentity,
  listings: SitemapListing[],
  neighborhoods: readonly Pick<PublicNeighborhood, "slug" | "updatedAt">[] = [],
): SitemapEntry[] {
  const abs = (path: string) => new URL(path, baseUrl).href;
  const latest = (items: SitemapListing[]) =>
    items.reduce<Date | undefined>(
      (max, item) => (!max || item.updatedAt > max ? item.updatedAt : max),
      undefined,
    );
  const entries: SitemapEntry[] = [{ loc: abs("/"), lastmod: latest(listings) }];
  for (const purpose of SEARCH_PURPOSES) {
    const found = listings.filter((listing) => listing.purposes.includes(purpose));
    if (found.length > 0) {
      entries.push({ loc: abs(`/?finalidade=${purpose}`), lastmod: latest(found) });
    }
  }
  for (const page of sitePages(identity)) {
    if (page.href !== "/") entries.push({ loc: abs(page.href) });
  }
  for (const neighborhood of neighborhoods) {
    entries.push({
      loc: abs(neighborhoodPath(neighborhood.slug)),
      lastmod: neighborhood.updatedAt,
    });
  }
  for (const listing of listings) {
    entries.push({ loc: abs(`/imoveis/${listing.id}`), lastmod: listing.updatedAt });
  }
  return entries.slice(0, SITEMAP_MAX_URLS);
}

/** Documento XML do mapa, no protocolo sitemaps.org. */
export function buildSitemap(entries: SitemapEntry[]): string {
  const urls = entries.map((entry) => {
    const lastmod = entry.lastmod ? `<lastmod>${entry.lastmod.toISOString()}</lastmod>` : "";
    return `<url><loc>${xmlEscape(entry.loc)}</loc>${lastmod}</url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}

/** robots.txt: libera o site público, bloqueia as áreas internas e aponta o mapa. */
export function buildRobots(baseUrl: string): string {
  return [
    "User-agent: *",
    ...ROBOTS_DISALLOWED.map((path) => `Disallow: ${path}`),
    "",
    `Sitemap: ${new URL(SITEMAP_PATH, baseUrl).href}`,
    "",
  ].join("\n");
}
