import type { PropsWithChildren } from "@kitajs/html";

export type LayoutProps = PropsWithChildren<{ title: string }>;

export function Layout({ title, children }: LayoutProps): JSX.Element {
  return (
    <>
      {"<!doctype html>"}
      <html lang="pt-BR">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title safe>{title}</title>
        </head>
        <body>{children}</body>
      </html>
    </>
  );
}
