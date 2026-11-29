import type { PropsWithChildren } from "@kitajs/html";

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
          {/* Cor do site: folha gerada em src/routes/theme.ts (a CSP proíbe style inline). */}
          <link rel="stylesheet" href="/tema.css" />
          {scripts.map((src) => (
            <script src={src} defer></script>
          ))}
        </head>
        <body>{children}</body>
      </html>
    </>
  );
}
