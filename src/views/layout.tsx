import type { PropsWithChildren } from "@kitajs/html";
import { assetUrl } from "../routes/assets.js";

export type LayoutProps = PropsWithChildren<{ title: string; scripts?: string[] }>;

export function Layout({ title, scripts = [], children }: LayoutProps): JSX.Element {
  return (
    <>
      {"<!doctype html>"}
      <html lang="pt-BR">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title safe>{title}</title>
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
