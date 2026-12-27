import { brasiliaToDate, dateToBrasilia, weekdayOf } from "../agenda/time.js";
import { normalizeEmail, normalizeWhatsapp } from "../site/settings.js";
import { isTrafficSource, type TrafficSource } from "../stats/model.js";

/**
 * Vocabulário dos contatos (pedidos de visita e de informação, #166, ADR-011).
 * Os códigos (em inglês) vão para o banco; os rótulos, para as telas.
 */

/** Pedido de visita ou de mais informações, no anúncio, e o do proprietário (#210). */
export const CONTACT_KINDS = ["visit", "info", "owner"] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];
/** Pedidos feitos no anúncio de um imóvel. */
export type ListingContactKind = Exclude<ContactKind, "owner">;

export const CONTACT_KIND_LABELS: Record<ContactKind, string> = {
  visit: "visita",
  info: "informação",
  owner: "captação",
};

/**
 * Como o contato chegou (#488): pelo formulário do site ou, registrado no painel
 * por quem atende, por outro canal. É outra coisa que a origem da visita ao site
 * (TRAFFIC_SOURCES, ADR-010), que alimenta as estatísticas dos anúncios.
 */
export const CONTACT_CHANNELS = [
  "site",
  "phone",
  "whatsapp",
  "portal",
  "sign",
  "referral",
  "in_person",
] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];
/** Canais que quem atende escolhe no "Novo contato". */
export type ManualChannel = Exclude<ContactChannel, "site">;
export const MANUAL_CHANNELS = CONTACT_CHANNELS.filter(
  (channel): channel is ManualChannel => channel !== "site",
);

export const CONTACT_CHANNEL_LABELS: Record<ContactChannel, string> = {
  site: "Site",
  phone: "Telefone",
  whatsapp: "WhatsApp",
  portal: "Portal",
  sign: "Placa",
  referral: "Indicação",
  in_person: "Presencial",
};

/** Âncora da seção "Avisos de contato novo" (#232) em Minha conta. */
export const CONTACT_ALERT_SECTION = "avisos-de-contato";

/** Melhor período para a visita ou o retorno. */
export const CONTACT_PERIODS = ["morning", "afternoon", "saturday"] as const;
export type ContactPeriod = (typeof CONTACT_PERIODS)[number];

export const CONTACT_PERIOD_LABELS: Record<ContactPeriod, string> = {
  morning: "Manhã",
  afternoon: "Tarde",
  saturday: "Sábado",
};

/**
 * Etapa do contato no funil (#170), da chegada ao fechamento. O código
 * "closed" já existia na #166 (então "Encerrado"): hoje é o negócio fechado, e
 * o contato que não deu em nada vai para "lost", sempre com o motivo.
 */
export const CONTACT_STATUSES = [
  "new",
  "talking",
  "visit_scheduled",
  "proposal",
  "closed",
  "lost",
] as const;
export type ContactStatus = (typeof CONTACT_STATUSES)[number];

export const CONTACT_STATUS_LABELS: Record<ContactStatus, string> = {
  new: "Novo",
  talking: "Em conversa",
  visit_scheduled: "Visita marcada",
  proposal: "Proposta",
  closed: "Fechado",
  lost: "Perdido",
};

/** Etapas em que o atendimento segue aberto. */
export const OPEN_CONTACT_STATUSES: readonly ContactStatus[] = [
  "new",
  "talking",
  "visit_scheduled",
  "proposal",
];

/** Etapas que encerram o atendimento e iniciam o prazo de guarda (ADR-011 §3). */
export const ENDED_CONTACT_STATUSES: readonly ContactStatus[] = ["closed", "lost"];

/** Motivo da perda (#170): obrigatório ao marcar o contato como perdido. */
export const LOST_REASONS = ["price", "sold", "gave_up", "other_broker", "no_reply"] as const;
export type LostReason = (typeof LOST_REASONS)[number];

export const LOST_REASON_LABELS: Record<LostReason, string> = {
  price: "Preço",
  sold: "Imóvel vendido",
  gave_up: "Desistiu",
  other_broker: "Comprou com outro",
  no_reply: "Sem retorno",
};

/** Rótulo do motivo: quem quer anunciar (#210) fecha com outro corretor, não compra. */
export function lostReasonLabel(reason: LostReason, kind: ContactKind): string {
  return kind === "owner" && reason === "other_broker"
    ? "Fechou com outro corretor"
    : LOST_REASON_LABELS[reason];
}

export function isLostReason(value: string): value is LostReason {
  return (LOST_REASONS as readonly string[]).includes(value);
}

/** Valores do formulário público (em português) para os códigos do banco. */
const KIND_VALUES: Record<string, ListingContactKind> = { visita: "visit", informacao: "info" };
const PERIOD_VALUES: Record<string, ContactPeriod> = {
  manha: "morning",
  tarde: "afternoon",
  sabado: "saturday",
};
export const KIND_FORM_VALUES: Record<ListingContactKind, string> = {
  visit: "visita",
  info: "informacao",
};
export const PERIOD_FORM_VALUES: Record<ContactPeriod, string> = {
  morning: "manha",
  afternoon: "tarde",
  saturday: "sabado",
};

export function isContactStatus(value: string): value is ContactStatus {
  return (CONTACT_STATUSES as readonly string[]).includes(value);
}

/** Orientação junto de todo campo de texto livre (ADR-011 §1). */
export const FREE_TEXT_GUIDANCE =
  "Não anote documentos, dados bancários nem informações de saúde, religião ou política.";

export const NAME_MIN = 2;
export const NAME_MAX = 120;
export const MESSAGE_MAX = 500;

/** Campos do formulário público como chegaram, para devolver a página com o que foi digitado. */
export interface ContactFormInput {
  offerId: string;
  kind: string;
  name: string;
  phone: string;
  email: string;
  period: string;
  /** Horário escolhido para a visita (slotValue, #495); vazio: combinar com o corretor. */
  slot?: string;
  message: string;
  consent: boolean;
  origin: string;
}

export type ContactFormErrors = Partial<
  Record<
    "kind" | "name" | "phone" | "email" | "period" | "slot" | "message" | "consent" | "form",
    string
  >
>;

/** Pedido conferido, pronto para gravar. */
export interface ContactRequest {
  offerId: string;
  kind: ListingContactKind;
  name: string;
  /** Só dígitos, com o DDI 55. */
  phone: string;
  /** E-mail opcional, já normalizado; null quando não informado. */
  email: string | null;
  period: ContactPeriod;
  /** Início da visita pedida (#495); sem ele, o corretor combina o horário. */
  visitAt?: Date | null;
  message: string | null;
  /** Origem da visita (TRAFFIC_SOURCES, ADR-010). */
  origin: TrafficSource;
}

/** Mensagens fixas do formulário: nada digitado é refletido nelas. */
export const CONTACT_FORM_MESSAGES = {
  kind: "Escolha entre visita e mais informações.",
  name: `Informe seu nome (de ${NAME_MIN} a ${NAME_MAX} letras).`,
  phone: "Informe um telefone com DDD, por exemplo (11) 90000-0000.",
  email: "Informe um e-mail válido, como nome@exemplo.com.br, ou deixe o campo em branco.",
  period: "Escolha o melhor período.",
  slot: "Escolha um horário da lista.",
  slotTaken: "Este horário não está mais livre. Escolha outro ou combine com o corretor.",
  slotNone: "O horário não pôde ser reservado, e não há outro livre. Escolha o melhor período.",
  slotLimit:
    'Não foi possível pedir um horário agora. Escolha "Combinar com o corretor" e o melhor período.',
  message: `A mensagem pode ter até ${MESSAGE_MAX} caracteres.`,
  consent: "Marque a autorização para enviarmos o pedido.",
  stamp: "Confira os dados e envie de novo.",
} as const;

/** Nome, telefone e e-mail conferidos; a mensagem de cada campo recusado vai para `errors`. */
function parsePerson(
  input: Pick<ContactFormInput, "name" | "phone" | "email">,
  errors: Partial<Record<"name" | "phone" | "email", string>>,
) {
  const name = input.name.trim().replace(/\s+/g, " ");
  if ([...name].length < NAME_MIN || [...name].length > NAME_MAX) {
    errors.name = CONTACT_FORM_MESSAGES.name;
  }
  const phone = normalizeWhatsapp(input.phone.trim());
  if (!phone) errors.phone = CONTACT_FORM_MESSAGES.phone;
  const typedEmail = input.email.trim();
  const email = typedEmail ? normalizeEmail(typedEmail) : null;
  if (typedEmail && !email) errors.email = CONTACT_FORM_MESSAGES.email;
  return { name, phone, email };
}

/** Valor do horário no formulário: "2026-12-03T10:00", no horário de Brasília. */
export function slotValue(startsAt: Date): string {
  const { day, time } = dateToBrasilia(startsAt);
  return `${day}T${time}`;
}

/** Período do horário escolhido, para as telas e contagens que usam o período. */
function periodOf(startsAt: Date): ContactPeriod {
  const { day, time } = dateToBrasilia(startsAt);
  if (weekdayOf(day) === 6) return "saturday";
  return time < "12:00" ? "morning" : "afternoon";
}

/**
 * Confere o formulário do anúncio. Sem o consentimento marcado, o pedido não
 * é aceito (ADR-011 §1). O telefone usa a regra do WhatsApp do site (DDD e 8
 * ou 9 dígitos). O horário da visita (#495) dispensa o período; se ele está
 * livre, quem decide é a gravação.
 */
export function parseContactForm(
  input: ContactFormInput,
): { ok: true; value: ContactRequest } | { ok: false; errors: ContactFormErrors } {
  const errors: ContactFormErrors = {};
  const kind = KIND_VALUES[input.kind];
  if (!kind) errors.kind = CONTACT_FORM_MESSAGES.kind;
  const { name, phone, email } = parsePerson(input, errors);
  const [day = "", time = ""] = kind === "visit" ? (input.slot ?? "").split("T") : [];
  const visitAt = day ? brasiliaToDate(day, time) : null;
  if (day && !visitAt) errors.slot = CONTACT_FORM_MESSAGES.slot;
  const period = visitAt ? periodOf(visitAt) : PERIOD_VALUES[input.period];
  if (!period && !errors.slot) errors.period = CONTACT_FORM_MESSAGES.period;
  const message = input.message.trim().replace(/\r\n/g, "\n");
  if ([...message].length > MESSAGE_MAX) errors.message = CONTACT_FORM_MESSAGES.message;
  if (!input.consent) errors.consent = CONTACT_FORM_MESSAGES.consent;
  if (!kind || !phone || !period || Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      offerId: input.offerId,
      kind,
      name,
      phone,
      email,
      period,
      visitAt,
      message: message || null,
      origin: isTrafficSource(input.origin) ? input.origin : "direct",
    },
  };
}

/** Valor do campo "Qual portal" para o portal que não é um destino de Divulgação. */
export const OTHER_PORTAL = "outro";

/** Campos do "Novo contato" (#488) como chegaram. */
export interface ManualContactInput {
  offerId: string;
  kind: string;
  name: string;
  phone: string;
  email: string;
  channel: string;
  /** Id do destino ou OTHER_PORTAL; só vale com o canal "portal". */
  destination: string;
  /** A pessoa pediu a confirmação por e-mail. */
  sendConfirmation: boolean;
}

export type ManualContactErrors = Partial<
  Record<"offer" | "kind" | "name" | "phone" | "email" | "channel" | "destination", string>
>;

/** Contato registrado no painel, conferido; quem grava ainda confere o imóvel (saveManualContact). */
export interface ManualContact {
  offerId: string;
  kind: ListingContactKind;
  name: string;
  /** Só dígitos, com o DDI 55. */
  phone: string;
  email: string | null;
  channel: ManualChannel;
  destinationId: string | null;
}

export const MANUAL_CONTACT_MESSAGES = {
  offer: "Escolha um imóvel da lista.",
  kind: "Escolha entre visita e informação.",
  name: `Informe o nome (de ${NAME_MIN} a ${NAME_MAX} letras).`,
  channel: "Escolha como o contato chegou.",
  destination: "Escolha o portal.",
  confirmation: "Informe o e-mail para enviar a confirmação.",
} as const;

/**
 * Confere o "Novo contato". `offerIds` e `destinationIds` são as opções que a
 * tela oferece a quem registra: um valor de fora é recusado.
 */
export function parseManualContact(
  input: ManualContactInput,
  { offerIds, destinationIds }: { offerIds: string[]; destinationIds: string[] },
): { ok: true; value: ManualContact } | { ok: false; errors: ManualContactErrors } {
  const errors: ManualContactErrors = {};
  if (!offerIds.includes(input.offerId)) errors.offer = MANUAL_CONTACT_MESSAGES.offer;
  const kind = KIND_VALUES[input.kind];
  if (!kind) errors.kind = MANUAL_CONTACT_MESSAGES.kind;
  const { name, phone, email } = parsePerson(input, errors);
  if (errors.name) errors.name = MANUAL_CONTACT_MESSAGES.name;
  if (input.sendConfirmation && !input.email.trim()) {
    errors.email = MANUAL_CONTACT_MESSAGES.confirmation;
  }
  const channel = MANUAL_CHANNELS.find((item) => item === input.channel);
  if (!channel) errors.channel = MANUAL_CONTACT_MESSAGES.channel;
  let destinationId: string | null = null;
  if (channel === "portal" && input.destination !== OTHER_PORTAL) {
    if (destinationIds.includes(input.destination)) destinationId = input.destination;
    else errors.destination = MANUAL_CONTACT_MESSAGES.destination;
  }
  if (!kind || !phone || !channel || Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { offerId: input.offerId, kind, name, phone, email, channel, destinationId },
  };
}

/** "Visita · prefere manhã" ou "Informação · prefere sábado". */
export function requestSummary(kind: ContactKind, period: ContactPeriod | null): string {
  const label = CONTACT_KIND_LABELS[kind];
  const head = label.charAt(0).toLocaleUpperCase("pt-BR") + label.slice(1);
  return period
    ? `${head} · prefere ${CONTACT_PERIOD_LABELS[period].toLocaleLowerCase("pt-BR")}`
    : head;
}
