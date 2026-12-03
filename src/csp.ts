/**
 * Política de conteúdo (CSP) do site: só scripts e estilos do próprio site, sem
 * inline. A única exceção é a página do imóvel com vídeo ou tour 360° de um
 * serviço da lista fechada (`src/catalog/media-links.ts`): ela libera `frame-src`
 * só para a origem de cada serviço usado nesse anúncio, e só nessa resposta.
 *
 * Com o marketplace ligado (#37), os formulários "Entrar com Google" e
 * "Vincular" redirecionam para a autorização dele: `formOrigin` libera essa
 * origem no form-action, que vale também para o redirecionamento.
 */
export function contentSecurityPolicy(
  frameOrigins: readonly string[] = [],
  formOrigin: string | null = null,
): string {
  const directives = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    formOrigin ? `form-action 'self' ${new URL(formOrigin).origin}` : "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (frameOrigins.length > 0) directives.push(`frame-src ${frameOrigins.join(" ")}`);
  return directives.join("; ");
}
