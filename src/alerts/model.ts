import {
  formatPrice,
  isOfferPurpose,
  isPropertyType,
  LOCALITY_QUERY_MAX,
  NEIGHBORHOOD_SLUG_MAX,
  NEIGHBORHOOD_SLUG_PATTERN,
  normalizeSearchText,
  type OfferPurpose,
  PROPERTY_TYPE_LABELS,
  type PropertyType,
  parsePriceCents,
} from "../catalog/model.js";
import { normalizeEmail } from "../site/settings.js";

/**
 * Alerta de imóvel novo (#175, protótipo P07, ADR-011): vocabulário e
 * conferência do formulário, sem banco. O inscrito deixa o e-mail na busca sem
 * resultado; os critérios são os da busca.
 */

/** Versão do texto do consentimento gravada na linha (ADR-011 §1). Texto novo é versão nova. */
export const ALERT_CONSENT_VERSION = "alert-v1";
/** Texto da caixa do formulário, o do protótipo P07. */
export const ALERT_CONSENT_TEXT =
  "Quero receber por e-mail os imóveis novos com estes critérios. Posso cancelar a qualquer momento pelo link do próprio e-mail.";

/** Alerta não confirmado sai 7 dias depois da inscrição (ADR-011 §3). */
export const UNCONFIRMED_DAYS = 7;
/** A confirmação sai no máximo uma vez por endereço nesse intervalo (ADR-011 §7). */
export const CONFIRMATION_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** Ofertas mostradas num e-mail de aviso; as demais vão no próximo. */
export const MAX_OFFERS_PER_EMAIL = 10;
/** Teto global de alertas criados por hora (ADR-011 §7). */
export const ALERT_HOURLY_CAP = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Momento antes do qual um alerta não confirmado já venceu. */
export function unconfirmedCutoff(now: Date): Date {
  return new Date(now.getTime() - UNCONFIRMED_DAYS * DAY_MS);
}

/** Critérios guardados no alerta; null = qualquer. O bairro vem pelo id, resolvido na rota. */
export interface AlertCriteria {
  purpose: OfferPurpose | null;
  propertyType: PropertyType | null;
  /** Trecho de município, bairro ou referência, como digitado na busca. */
  locality: string | null;
  neighborhoodId: string | null;
  maxPriceCents: number | null;
}

/** Campos da busca que chegam com o formulário do alerta (os mesmos nomes da querystring). */
export interface AlertSearchInput {
  finalidade?: string | undefined;
  tipo?: string | undefined;
  local?: string | undefined;
  preco?: string | undefined;
}

/**
 * Critérios da busca, já conferidos, sem o bairro (que pede o banco). Valor
 * fora da lista devolve null: o formulário foi editado à mão.
 */
export function parseAlertSearch(
  input: AlertSearchInput,
): Omit<AlertCriteria, "neighborhoodId"> | null {
  const finalidade = input.finalidade ?? "";
  const tipo = input.tipo ?? "";
  const local = (input.local ?? "").replace(/\s+/g, " ").trim();
  const preco = (input.preco ?? "").trim();
  if (finalidade && !isOfferPurpose(finalidade)) return null;
  if (tipo && !isPropertyType(tipo)) return null;
  if (local.length > LOCALITY_QUERY_MAX) return null;
  const maxPriceCents = preco ? parsePriceCents(preco) : null;
  if (preco && maxPriceCents === null) return null;
  return {
    purpose: finalidade && isOfferPurpose(finalidade) ? finalidade : null,
    propertyType: tipo && isPropertyType(tipo) ? tipo : null,
    locality: normalizeSearchText(local) ? local : null,
    maxPriceCents,
  };
}

/**
 * Filtros da busca que o alerta não guarda (#235) e a ordem, que viajam com o
 * formulário do alerta para a página voltar à mesma busca depois de criá-lo.
 * Só estes nomes passam; o resto é descartado.
 */
const CARRY_COUNT = /^[1-9][0-9]{0,2}$/;
const CARRY_PRICE = /^[0-9.,]{1,20}$/;
const CARRY_SORTS = ["menor-preco", "maior-preco"];
/** Bairros marcados a mais de um: com só um, o alerta o guarda e ele não viaja aqui. */
const CARRY_MAX_NEIGHBORHOODS = 20;

/** Confere o texto de `carry` (querystring) e devolve só os campos válidos, ou "" se nenhum. */
export function parseAlertCarry(raw: string): string {
  const source = new URLSearchParams(raw.slice(0, 2000));
  const out = new URLSearchParams();
  for (const key of ["quartos", "vagas", "hospedes"]) {
    const value = source.get(key) ?? "";
    if (CARRY_COUNT.test(value)) out.set(key, value);
  }
  const min = source.get("preco_min") ?? "";
  if (CARRY_PRICE.test(min)) out.set("preco_min", min);
  const sort = source.get("ordem") ?? "";
  if (CARRY_SORTS.includes(sort)) out.set("ordem", sort);
  const slug = new RegExp(NEIGHBORHOOD_SLUG_PATTERN);
  const hoods = [...new Set(source.getAll("bairro"))].filter(
    (item) => item.length <= NEIGHBORHOOD_SLUG_MAX && slug.test(item),
  );
  if (hoods.length > 1 && hoods.length <= CARRY_MAX_NEIGHBORHOODS) {
    for (const item of hoods) out.append("bairro", item);
  }
  return out.toString();
}

/** Os filtros de `carry` que o alerta não guarda, em palavras, para a tela avisar (#235). */
export function unsavedFilterLabels(carry: string): string[] {
  const params = new URLSearchParams(carry);
  const labels: string[] = [];
  if (params.getAll("bairro").length > 1) labels.push("mais de um bairro");
  if (params.has("preco_min")) labels.push("preço a partir de");
  if (params.has("quartos")) labels.push("quartos");
  if (params.has("vagas")) labels.push("vagas");
  if (params.has("hospedes")) labels.push("hóspedes");
  return labels;
}

/** O alerta tem algum critério? Sem nenhum, ele avisaria todo imóvel novo: não é oferecido. */
export function hasCriteria(criteria: AlertCriteria): boolean {
  return (
    criteria.purpose !== null ||
    criteria.propertyType !== null ||
    criteria.locality !== null ||
    criteria.neighborhoodId !== null ||
    criteria.maxPriceCents !== null
  );
}

const PURPOSE_LABELS: Record<OfferPurpose, string> = {
  sale: "Venda",
  rent: "Aluguel",
  seasonal: "Temporada",
};

/**
 * Critérios em palavras, na ordem do protótipo: "Casa", "Venda", "Centro",
 * "Até R$ 450.000,00". `neighborhoodName` é o nome do bairro da lista, quando há.
 */
export function criteriaLabels(criteria: AlertCriteria, neighborhoodName?: string): string[] {
  const labels: string[] = [];
  if (criteria.propertyType) {
    labels.push(PROPERTY_TYPE_LABELS[criteria.propertyType].split(" (")[0] ?? "");
  }
  if (criteria.purpose) labels.push(PURPOSE_LABELS[criteria.purpose]);
  if (neighborhoodName) labels.push(neighborhoodName);
  if (criteria.locality) labels.push(criteria.locality);
  if (criteria.maxPriceCents !== null) {
    // Na temporada, o preço do alerta é a diária (#241).
    const unit = criteria.purpose === "seasonal" ? "/diária" : "";
    labels.push(`Até ${formatPrice(criteria.maxPriceCents)}${unit}`);
  }
  return labels.filter(Boolean);
}

/** O que a pessoa digitou no bloco do alerta. */
export interface AlertFormInput {
  email: string;
  consent: boolean;
}

export type AlertFormErrors = Partial<Record<"email" | "consent" | "form", string>>;

/** Mensagens fixas: nada digitado é refletido nelas. */
export const ALERT_FORM_MESSAGES = {
  email: "Informe um e-mail válido, como nome@exemplo.com.br.",
  consent: "Marque a caixa para receber os imóveis novos por e-mail.",
  stamp: "Confira os dados e envie de novo.",
} as const;

/** Confere o e-mail e o consentimento. Sem a caixa marcada, nada é gravado (ADR-011 §1). */
export function parseAlertForm(
  input: AlertFormInput,
): { ok: true; email: string } | { ok: false; errors: AlertFormErrors } {
  const errors: AlertFormErrors = {};
  const email = normalizeEmail(input.email);
  if (!email) errors.email = ALERT_FORM_MESSAGES.email;
  if (!input.consent) errors.consent = ALERT_FORM_MESSAGES.consent;
  if (!email || Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, email };
}
