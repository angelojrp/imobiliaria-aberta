import type { PropsWithChildren } from "@kitajs/html";
import { APP_BASE, MANIFEST_PATH, TOUCH_ICON } from "../pwa/manifest.js";
import { assetUrl } from "../routes/assets.js";
import type { Appearance } from "../site/settings.js";
import type { PageTheme } from "../themes/stylesheet.js";

/**
 * Metadados de busca e de compartilhamento (Open Graph). Os endereços são
 * absolutos (BASE_URL). Sem `description`, nada disso é emitido.
 */
export interface PageMeta {
  description: string;
  siteName: string;
  /** Título da prévia; padrão: o título da página. */
  ogTitle?: string | undefined;
  canonical?: string | undefined;
  /** Imagem de compartilhamento (1200 × 630). */
  ogImage?: string | undefined;
  ogImageAlt?: string | undefined;
  /**
   * Dados estruturados já serializados por serializeJsonLd (src/seo/listing.ts).
   * Vão num bloco application/ld+json: dado, não script, compatível com a CSP.
   */
  jsonLd?: string | undefined;
  /** Código de verificação do Search Console (#152), emitido como meta na página inicial. */
  searchConsoleCode?: string | undefined;
}

export type LayoutProps = PropsWithChildren<{
  title: string;
  scripts?: string[] | undefined;
  /** Endereço absoluto da imagem de compartilhamento (1200 × 630), para og:image. */
  ogImage?: string | undefined;
  meta?: PageMeta | undefined;
  /**
   * Aparência (#70): "auto" segue o aparelho; "clara" e "escura" fixam. O padrão
   * é "clara", para as telas do painel e do instalador; o site público passa a
   * escolha do dono.
   */
  appearance?: Appearance;
  /**
   * Tema em uso (ADR-030), só nas páginas do site público. Painel, entrada, instalador e
   * erros sem menu não passam: ficam no Reto, e um tema com problema nunca os alcança.
   */
  theme?: PageTheme | undefined;
  /** Usa a tela toda nos celulares sem botão físico; o CSS reserva a área segura (#250). */
  edgeToEdge?: boolean;
  /**
   * Painel instalável (#233, ADR-021): o nome do aplicativo. Liga o manifesto, o
   * ícone do iPhone e o script que registra o service worker. Só o painel e a
   * entrada passam; as páginas públicas não oferecem instalação.
   */
  appName?: string | undefined;
}>;

/** Registra o service worker e cuida do botão "Instalar o painel" (melhoria progressiva). */
export const APP_SCRIPT = "/assets/aplicativo.js";

export function Layout({
  title,
  scripts = [],
  ogImage,
  meta,
  appearance = "clara",
  theme,
  edgeToEdge = false,
  appName,
  children,
}: LayoutProps): JSX.Element {
  const image = meta?.ogImage ?? ogImage;
  const allScripts = appName === undefined ? scripts : [...scripts, APP_SCRIPT];
  return (
    <>
      {"<!doctype html>"}
      <html lang="pt-BR" data-aparencia={appearance === "auto" ? undefined : appearance}>
        <head>
          <meta charset="utf-8" />
          <meta
            name="viewport"
            content={`width=device-width, initial-scale=1${edgeToEdge ? ", viewport-fit=cover" : ""}`}
          />
          <title safe>{title}</title>
          {meta ? (
            <>
              <meta name="description" content={meta.description} />
              {meta.canonical ? <link rel="canonical" href={meta.canonical} /> : ""}
              <meta property="og:type" content="website" />
              <meta property="og:site_name" content={meta.siteName} />
              <meta property="og:title" content={meta.ogTitle ?? title} />
              <meta property="og:description" content={meta.description} />
              {meta.canonical ? <meta property="og:url" content={meta.canonical} /> : ""}
            </>
          ) : image ? (
            <meta property="og:title" content={title} />
          ) : (
            ""
          )}
          {meta?.searchConsoleCode ? (
            <meta name="google-site-verification" content={meta.searchConsoleCode} />
          ) : (
            ""
          )}
          {meta?.jsonLd ? <script type="application/ld+json">{meta.jsonLd}</script> : ""}
          {image ? <meta property="og:image" content={image} /> : ""}
          {image && meta?.ogImageAlt ? (
            <meta property="og:image:alt" content={meta.ogImageAlt} />
          ) : (
            ""
          )}
          {theme?.ownTextFont ? (
            ""
          ) : (
            <link
              rel="preload"
              href={assetUrl("/assets/fonts/figtree.woff2")}
              as="font"
              type="font/woff2"
              crossorigin="anonymous"
            />
          )}
          {/* Cor do site: variáveis geradas em src/routes/theme.ts (a CSP proíbe style inline). */}
          <link rel="stylesheet" href="/tema.css" />
          {/* Componentes do sistema visual (ADR-008), com cache longo. */}
          <link rel="stylesheet" href={assetUrl("/assets/site.css")} />
          {/* Depois do CSS base: a ficha e o theme.css do tema em uso (src/themes/stylesheet.ts). */}
          {theme ? <link rel="stylesheet" href={theme.stylesheet} /> : ""}
          {appName === undefined ? (
            ""
          ) : (
            <>
              <link rel="manifest" href={MANIFEST_PATH} />
              <link rel="apple-touch-icon" href={`${APP_BASE}/icone-${TOUCH_ICON}.png`} />
              <meta name="apple-mobile-web-app-title" content={appName} />
              <meta name="mobile-web-app-capable" content="yes" />
              <meta name="apple-mobile-web-app-capable" content="yes" />
            </>
          )}
          {allScripts.map((src) => (
            <script src={src} defer></script>
          ))}
        </head>
        <body>{children}</body>
      </html>
    </>
  );
}
