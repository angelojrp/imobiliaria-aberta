/**
 * Origem da visita ao anúncio (lista fechada da #154). O código vai para o
 * banco; o rótulo, para o painel. Nada aqui identifica o visitante: só diz por
 * qual canal ele chegou.
 */
export const VISIT_ORIGINS = ["google", "qr", "wa", "ig", "direct"] as const;
export type VisitOrigin = (typeof VISIT_ORIGINS)[number];

export const VISIT_ORIGIN_LABELS: Record<VisitOrigin, string> = {
  google: "Busca do Google",
  qr: "QR Code da placa",
  wa: "Link no WhatsApp",
  ig: "Instagram",
  direct: "Direto no site",
};

/** Valor do parâmetro `o` do endereço do anúncio para cada origem; `direct` não leva parâmetro. */
const PARAM_VALUES: Record<string, VisitOrigin> = {
  google: "google",
  qr: "qr",
  wa: "wa",
  ig: "ig",
  direto: "direct",
};

/** Buscadores reconhecidos pelo referer: a origem vira "Busca do Google". */
const SEARCH_ENGINE = /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.com)$/i;

export function isVisitOrigin(value: string): value is VisitOrigin {
  return (VISIT_ORIGINS as readonly string[]).includes(value);
}

/**
 * Origem de quem abriu o anúncio: o parâmetro `o` vence (lista fechada; valor
 * desconhecido é ignorado); sem ele, um referer de buscador vira "google"; o
 * resto, "direct". O referer só é lido aqui, nunca guardado.
 */
export function visitOrigin(param: string | undefined, referer: string | undefined): VisitOrigin {
  const fromParam = param ? PARAM_VALUES[param.toLowerCase()] : undefined;
  if (fromParam) return fromParam;
  if (referer) {
    try {
      if (SEARCH_ENGINE.test(new URL(referer).hostname)) return "google";
    } catch {
      // Referer malformado: trata como acesso direto.
    }
  }
  return "direct";
}

/** Rótulo para o painel; um código fora da lista aparece como acesso direto. */
export function visitOriginLabel(code: string): string {
  return isVisitOrigin(code) ? VISIT_ORIGIN_LABELS[code] : VISIT_ORIGIN_LABELS.direct;
}
