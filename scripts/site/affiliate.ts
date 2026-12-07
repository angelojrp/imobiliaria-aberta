/**
 * Link de afiliado da landing page (ADR-016). O que depende dele fica em
 * site/*.html entre os comentários `afiliado:inicio` e `afiliado:fim`, com o
 * marcador no lugar do endereço. A publicação troca o marcador ou, sem um
 * endereço válido, tira os blocos inteiros: link, nome do provedor e aviso.
 */
const BLOCK = /[ \t]*<!-- afiliado:inicio -->([\s\S]*?)<!-- afiliado:fim -->[ \t]*\n?/g;
const MARKER = "{{HOSTING_AFFILIATE_URL}}";

/** Endereço pronto para usar, ou null se estiver vazio ou não for https://. */
export function affiliateUrl(value: string | undefined): string | null {
  const text = value?.trim() ?? "";
  if (!/^https:\/\//i.test(text) || !URL.canParse(text)) return null;
  return new URL(text).href;
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function applyAffiliate(html: string, value: string | undefined): string {
  const url = affiliateUrl(value);
  if (!url) return html.replace(BLOCK, "");
  const href = escapeAttribute(url);
  return html.replace(BLOCK, (_, content: string) => content.replaceAll(MARKER, () => href));
}
