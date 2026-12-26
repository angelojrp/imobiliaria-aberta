const URL_MAX = 500;

/** Só aceita um endereço do Instagram: o painel o mostra como link. */
export function postUrl(text: string | null | undefined): string | null {
  if (!text || text.length > URL_MAX || !URL.canParse(text)) return null;
  const url = new URL(text);
  const known = url.hostname === "instagram.com" || url.hostname.endsWith(".instagram.com");
  return url.protocol === "https:" && known ? url.href : null;
}
