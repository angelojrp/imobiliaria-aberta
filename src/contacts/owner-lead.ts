import { AREA_MAX, COUNT_MAX, optionalArea, optionalInteger } from "../catalog/forms.js";
import { isPropertyType, PROPERTY_TYPE_LABELS, type PropertyType } from "../catalog/model.js";
import { type City, cityLabel } from "../catalog/places.js";
import { normalizeEmail, normalizeWhatsapp } from "../site/settings.js";
import { isTrafficSource, type TrafficSource } from "../stats/model.js";
import { CONTACT_FORM_MESSAGES, MESSAGE_MAX, NAME_MAX, NAME_MIN } from "./model.js";

/**
 * Pedido do proprietário feito no site (#210, ADR-011): quem quer vender,
 * alugar ou avaliar o próprio imóvel. Vira um contato de captação no painel.
 * Nada de endereço, matrícula ou documento: só o que basta para o retorno.
 */

/** Página pública "Anuncie seu imóvel". */
export const OWNER_LEAD_PATH = "/anuncie-seu-imovel";

export const OWNER_LEAD_PURPOSES = ["sale", "rent", "appraisal"] as const;
export type OwnerLeadPurpose = (typeof OWNER_LEAD_PURPOSES)[number];

/** Verbo da finalidade: "Vender", nas opções do formulário; "quer vender", nas frases. */
export const OWNER_LEAD_PURPOSE_LABELS: Record<OwnerLeadPurpose, string> = {
  sale: "Vender",
  rent: "Alugar",
  appraisal: "Avaliar",
};

/** Valores do formulário público (em português). */
export const OWNER_LEAD_PURPOSE_VALUES: Record<OwnerLeadPurpose, string> = {
  sale: "vender",
  rent: "alugar",
  appraisal: "avaliar",
};

/** Texto do consentimento, versionado (ADR-011 §1): texto novo é versão nova. */
export const OWNER_LEAD_CONSENT_VERSION = "owner-lead-v1";
export const OWNER_LEAD_CONSENT_TEXT =
  "Autorizo o uso do meu nome, telefone e e-mail (se informado) só para o contato sobre este imóvel. Se ele não for cadastrado para anúncio, os dados são apagados 6 meses depois do atendimento.";

export const OWNER_LEAD_NEIGHBORHOOD_MIN = 2;
export const OWNER_LEAD_NEIGHBORHOOD_MAX = 100;

/** O imóvel descrito no pedido. */
export interface OwnerLead {
  purpose: OwnerLeadPurpose;
  propertyType: PropertyType;
  city: City;
  /** Bairro ou localidade, como a pessoa digitou. */
  neighborhood: string;
  /** Área aproximada, em m². */
  area: number | null;
  bedrooms: number | null;
}

/** Campos do formulário como chegaram, para devolver a página com o que foi digitado. */
export interface OwnerLeadFormInput {
  purpose: string;
  propertyType: string;
  state: string;
  cityCode: string;
  neighborhood: string;
  area: string;
  bedrooms: string;
  name: string;
  phone: string;
  email: string;
  message: string;
  consent: boolean;
  origin: string;
}

export type OwnerLeadFormErrors = Partial<
  Record<Exclude<keyof OwnerLeadFormInput, "origin"> | "form", string>
>;

/** Pedido conferido, pronto para gravar. */
export interface OwnerLeadRequest extends OwnerLead {
  name: string;
  /** Só dígitos, com o DDI 55. */
  phone: string;
  email: string | null;
  message: string | null;
  origin: TrafficSource;
}

/** Mensagens fixas: nada digitado é refletido nelas. */
export const OWNER_LEAD_MESSAGES = {
  purpose: "Escolha entre vender, alugar e avaliar.",
  propertyType: "Escolha o tipo do imóvel.",
  state: "Escolha o estado.",
  cityCode: "Escolha o município na lista.",
  neighborhood: `Informe o bairro ou a localidade (de ${OWNER_LEAD_NEIGHBORHOOD_MIN} a ${OWNER_LEAD_NEIGHBORHOOD_MAX} letras).`,
  area: "Informe a área em m², por exemplo 120, ou deixe o campo em branco.",
  bedrooms: `Informe de 0 a ${COUNT_MAX} quartos, ou deixe o campo em branco.`,
} as const;

const oneLine = (raw: string) => raw.trim().replace(/\s+/g, " ");

/**
 * Confere o formulário. `city` é o município do código enviado, já lido do
 * banco (findCity). Sem o consentimento marcado, o pedido não é aceito.
 */
export function parseOwnerLeadForm(
  input: OwnerLeadFormInput,
  city: City | undefined,
): { ok: true; value: OwnerLeadRequest } | { ok: false; errors: OwnerLeadFormErrors } {
  const errors: OwnerLeadFormErrors = {};
  const purpose = OWNER_LEAD_PURPOSES.find(
    (item) => OWNER_LEAD_PURPOSE_VALUES[item] === input.purpose,
  );
  if (!purpose) errors.purpose = OWNER_LEAD_MESSAGES.purpose;
  const propertyType = isPropertyType(input.propertyType) ? input.propertyType : undefined;
  if (!propertyType) errors.propertyType = OWNER_LEAD_MESSAGES.propertyType;
  if (!input.state) errors.state = OWNER_LEAD_MESSAGES.state;
  else if (city?.stateCode !== input.state) errors.cityCode = OWNER_LEAD_MESSAGES.cityCode;
  const neighborhood = oneLine(input.neighborhood);
  if (
    [...neighborhood].length < OWNER_LEAD_NEIGHBORHOOD_MIN ||
    [...neighborhood].length > OWNER_LEAD_NEIGHBORHOOD_MAX
  ) {
    errors.neighborhood = OWNER_LEAD_MESSAGES.neighborhood;
  }
  const area = optionalArea(input.area, AREA_MAX);
  if (area === undefined) errors.area = OWNER_LEAD_MESSAGES.area;
  const bedrooms = optionalInteger(input.bedrooms, 0, COUNT_MAX);
  if (bedrooms === undefined) errors.bedrooms = OWNER_LEAD_MESSAGES.bedrooms;
  const name = oneLine(input.name);
  if ([...name].length < NAME_MIN || [...name].length > NAME_MAX) {
    errors.name = CONTACT_FORM_MESSAGES.name;
  }
  const phone = normalizeWhatsapp(input.phone.trim());
  if (!phone) errors.phone = CONTACT_FORM_MESSAGES.phone;
  const typedEmail = input.email.trim();
  const email = typedEmail ? normalizeEmail(typedEmail) : null;
  if (typedEmail && !email) errors.email = CONTACT_FORM_MESSAGES.email;
  const message = input.message.trim().replace(/\r\n/g, "\n");
  if ([...message].length > MESSAGE_MAX) errors.message = CONTACT_FORM_MESSAGES.message;
  if (!input.consent) errors.consent = CONTACT_FORM_MESSAGES.consent;
  if (
    Object.keys(errors).length > 0 ||
    !purpose ||
    !propertyType ||
    !city ||
    !phone ||
    area === undefined ||
    bedrooms === undefined
  ) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      purpose,
      propertyType,
      city,
      neighborhood,
      area,
      bedrooms,
      name,
      phone,
      email,
      message: message || null,
      origin: isTrafficSource(input.origin) ? input.origin : "direct",
    },
  };
}

/** "Casa", "Terreno ou lote", "Imóvel comercial", "Imóvel rural". */
export function leadTypeName(type: PropertyType): string {
  if (type === "commercial") return "Imóvel comercial";
  if (type === "rural") return "Imóvel rural";
  return PROPERTY_TYPE_LABELS[type];
}

/** "Casa · Centro, Porto Seguro – BA": o lugar do título do imóvel nas telas do painel. */
export function leadTitle(lead: Pick<OwnerLead, "propertyType" | "neighborhood" | "city">): string {
  return `${leadTypeName(lead.propertyType)} · ${lead.neighborhood}, ${cityLabel(lead.city)}`;
}

/** "Quer vender", "Quer alugar", "Quer avaliar". */
export function leadPurposeText(purpose: OwnerLeadPurpose): string {
  return `Quer ${OWNER_LEAD_PURPOSE_VALUES[purpose]}`;
}

const bedroomsText = (count: number) => `${count} ${count === 1 ? "quarto" : "quartos"}`;

/** "120 m² · 3 quartos", ou vazio sem nenhum dos dois. */
export function leadSizeText({ area, bedrooms }: Pick<OwnerLead, "area" | "bedrooms">): string {
  return [
    area === null ? "" : `${area.toLocaleString("pt-BR")} m²`,
    bedrooms === null ? "" : bedroomsText(bedrooms),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Título do rascunho criado pela conversão: "Casa com 3 quartos em Porto Seguro". */
export function draftTitle(lead: OwnerLead): string {
  const rooms = lead.bedrooms ? ` com ${bedroomsText(lead.bedrooms)}` : "";
  return `${leadTypeName(lead.propertyType)}${rooms} em ${lead.city.name}`;
}

/**
 * Observações do proprietário depois da conversão: a finalidade, o bairro que
 * não está na lista do site (só quando `neighborhood` vem preenchido) e a
 * mensagem. Cabe em OWNER_NOTES_MAX com a mensagem e o bairro no tamanho máximo.
 */
export function ownerNotes(
  purpose: OwnerLeadPurpose,
  neighborhood: string | null,
  message: string | null,
): string {
  const head = [`Pedido pelo site: ${leadPurposeText(purpose).toLocaleLowerCase("pt-BR")}.`];
  if (neighborhood) head.push(`Bairro informado: ${neighborhood}.`);
  return message ? `${head.join(" ")}\n${message}` : head.join(" ");
}
