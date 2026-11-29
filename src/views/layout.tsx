import type { PropsWithChildren } from "@kitajs/html";
import { assetUrl } from "../routes/assets.js";
import type { Appearance } from "../site/settings.js";

export type LayoutProps = PropsWithChildren<{
  title: string;
  scripts?: string[];
  /** Endereço absoluto da imagem de compartilhamento (1200 × 630), para og:image. */
  ogImage?: string | undefined;
  /**
   * Aparência (#70): "auto" segue o aparelho; "clara" e "escura" fixam. O padrão
   * é "clara", para as telas do painel e do instalador; o site público passa a
   * escolha do dono.
   */
  appearance?: Appearance;
}>;

export function Layout({
  title,
  scripts = [],
  ogImage,
  appearance = "clara",
  children,
}: LayoutProps): JSX.Element {
  return (
    <>
      {"<!doctype html>"}
      <html lang="pt-BR" data-aparencia={appearance === "auto" ? undefined : appearance}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title safe>{title}</title>
          {ogImage ? (
            <>
              <meta property="og:title" content={title} />
              <meta property="og:image" content={ogImage} />
            </>
          ) : (
            ""
          )}
          <link
            rel="preload"
            href={assetUrl("/assets/fonts/figtree.woff2")}
            as="font"
            type="font/woff2"
            crossorigin="anonymous"
          />
          {/* Cor do site: variáveis geradas em src/routes/theme.ts (a CSP proíbe style inline). */}
          <link rel="stylesheet" href="/tema.css" />
          {/* Componentes do sistema visual (ADR-008), com cache longo. */}
          <link rel="stylesheet" href={assetUrl("/assets/site.css")} />
          {scripts.map((src) => (
            <script src={src} defer></script>
          ))}
        </head>
        <body>{children}</body>
      </html>
    </>
  );
}
