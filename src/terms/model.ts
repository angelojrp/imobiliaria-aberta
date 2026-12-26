import { RETENTION_MONTHS } from "../contacts/model.js";
import { pageLinks, safePageLink } from "./page.js";

/**
 * Termos que o titular lê (#482, ADR-011, emenda da #481): vocabulário, campos
 * preenchidos pelo sistema e conferência do texto, sem banco. Os textos ficam só
 * na tabela `terms`, em versões; nenhum fica no código.
 */

interface TermDefinition {
  /** Nome do termo nas mensagens ao dono. */
  label: string;
  /** "consent": texto puro ao lado da caixa de aceite; "page": página com marcação limitada. */
  format: "consent" | "page";
  /** Prazo, em meses, que preenche {prazo}; null: o termo não promete prazo. */
  retentionMonths: number | null;
}

/**
 * Tipos de termo. Um caso novo de guarda de dados acrescenta uma linha aqui, com
 * o próprio prazo, e uma migração com o texto inicial (`<tipo>-v1`): a leitura, o
 * aceite, a exportação e a importação já valem para ele.
 */
export const TERMS = {
  contact: {
    label: "Autorização do pedido do anúncio",
    format: "consent",
    retentionMonths: RETENTION_MONTHS,
  },
  alert: {
    label: "Autorização do alerta de imóvel novo",
    format: "consent",
    retentionMonths: null,
  },
  "owner-lead": {
    label: "Autorização do pedido do proprietário",
    format: "consent",
    retentionMonths: RETENTION_MONTHS,
  },
  privacy: { label: "Aviso de privacidade", format: "page", retentionMonths: RETENTION_MONTHS },
} as const satisfies Record<string, TermDefinition>;

export type TermKind = keyof typeof TERMS;
/** Termos aceitos numa caixa de formulário. */
export type ConsentKind = {
  [K in TermKind]: (typeof TERMS)[K]["format"] extends "consent" ? K : never;
}[TermKind];

export function isTermKind(value: string): value is TermKind {
  return Object.hasOwn(TERMS, value);
}

/** De onde vem a versão: do projeto (`<tipo>-v<n>`) ou do dono (`<tipo>-local-<n>`). */
export const TERM_ORIGINS = ["project", "owner"] as const;
export type TermOrigin = (typeof TERM_ORIGINS)[number];

/** Tamanho das colunas que guardam o identificador (terms.version e consent_version). */
export const TERM_VERSION_MAX = 20;

/**
 * Número da versão no fim do identificador; 0 se ele não segue o padrão do tipo
 * e da origem ou não cabe na coluna.
 */
export function versionNumber(kind: TermKind, origin: TermOrigin, version: string): number {
  if (version.length > TERM_VERSION_MAX) return 0;
  const prefix = origin === "project" ? `${kind}-v` : `${kind}-local-`;
  const digits = version.startsWith(prefix) ? version.slice(prefix.length) : "";
  return /^[1-9]\d{0,5}$/.test(digits) ? Number(digits) : 0;
}

export const CONSENT_TEXT_MAX = 500;
/** Até 4 bytes por caractere: 15.000 cabem nos 64 KiB da coluna. */
export const PAGE_TEXT_MAX = 15_000;

/** Campos aceitos em cada formato, além de {prazo}, que depende do tipo. */
const PAGE_FIELDS = ["nome", "creci", "contatos", "prazo-alerta"];
const FIELD = /\{([a-z][a-z-]*)\}/g;

/** "6 meses": o que entra no lugar de {prazo}. */
export function monthsLabel(months: number): string {
  return `${months} ${months === 1 ? "mês" : "meses"}`;
}

/** Texto de um consentimento com {prazo} preenchido. */
export function fillConsent(text: string, months: number | null): string {
  return months === null ? text : text.replaceAll("{prazo}", monthsLabel(months));
}

/**
 * Confere um texto antes de guardá-lo como versão. Devolve a mensagem do erro,
 * ou null. Texto e prazo andam juntos: o termo que promete um prazo precisa do
 * campo {prazo}.
 */
export function termTextError(kind: TermKind, text: string): string | null {
  const { format, retentionMonths } = TERMS[kind];
  const max = format === "consent" ? CONSENT_TEXT_MAX : PAGE_TEXT_MAX;
  if (!text.trim()) return "o texto está vazio.";
  if (text.length > max) return `o texto passa de ${max} caracteres.`;
  if (format === "consent" && /[\r\n]/.test(text)) return "o texto precisa ficar numa linha só.";
  const used = new Set([...text.matchAll(FIELD)].map((match) => match[1] as string));
  if (retentionMonths !== null && !used.has("prazo")) return "falta o campo {prazo} no texto.";
  const allowed = [
    ...(retentionMonths === null ? [] : ["prazo"]),
    ...(format === "page" ? PAGE_FIELDS : []),
  ];
  const unknown = [...used].find((field) => !allowed.includes(field));
  if (unknown) return `o campo {${unknown}} não existe neste termo.`;
  if (format === "page" && pageLinks(text).some((href) => safePageLink(href) === null)) {
    return "um link do texto não é https, e-mail ou página do próprio site.";
  }
  return null;
}

/** Mensagem da caixa quando o texto em vigor não é o que a pessoa leu. */
export const TERM_CHANGED_MESSAGE =
  "O texto da autorização mudou. Leia o texto e marque de novo para enviar.";
