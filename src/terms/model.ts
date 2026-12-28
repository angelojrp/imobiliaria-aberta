import type { RetentionCase } from "../retention/model.js";
import { pageLinks, safePageLink } from "./page.js";

/**
 * Termos que o titular lê (#482, ADR-011, emenda da #481): vocabulário, campos
 * preenchidos pelo sistema e conferência do texto, sem banco. Os textos ficam só
 * na tabela `terms`, em versões; nenhum fica no código.
 */

interface TermDefinition {
  /** Nome do termo nas mensagens ao dono. */
  label: string;
  /** Onde o titular lê o termo, na tela do dono. */
  place: string;
  /** "consent": texto puro ao lado da caixa de aceite; "page": página com marcação limitada. */
  format: "consent" | "page";
  /** Caso cujo prazo em vigor preenche {prazo}; null: o termo não promete prazo. */
  retention: RetentionCase | null;
}

/**
 * Tipos de termo. Um caso novo de guarda de dados acrescenta uma linha aqui, com
 * o próprio prazo, e uma migração com o texto inicial (`<tipo>-v1`): a leitura, o
 * aceite, a tela do dono, a exportação e a importação já valem para ele.
 */
export const TERMS = {
  contact: {
    label: "Autorização do pedido do anúncio",
    place: "Caixa do formulário de visita ou informação, no anúncio",
    format: "consent",
    retention: "contact",
  },
  alert: {
    label: "Autorização do alerta de imóvel novo",
    place: "Caixa do alerta por e-mail, na busca sem resultado",
    format: "consent",
    retention: null,
  },
  "owner-lead": {
    label: "Autorização do pedido do proprietário",
    place: "Caixa do formulário Anuncie seu imóvel",
    format: "consent",
    retention: "contact",
  },
  customer: {
    label: "Concordância da ficha de cliente",
    place: "Tela Criar ficha, no painel: quem atende lê ou envia o texto à pessoa",
    format: "consent",
    retention: "customer",
  },
  privacy: {
    label: "Aviso de privacidade",
    place: "Página de privacidade do site, com link nos formulários e nos e-mails",
    format: "page",
    retention: "contact",
  },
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
const PAGE_FIELDS = ["nome", "creci", "contatos", "prazo-alerta", "prazo-ficha"];
/** Qualquer coisa entre chaves, menos a âncora de um título ({#prazo}). */
const FIELD = /\{(?!#)([^{}\n]*)\}/g;
/** Etiqueta ou comentário de HTML; "2 < 3" e "<nome@exemplo.test>" não são. */
const HTML = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>|<!--/i;

/** Campos que o texto do termo pode usar. */
export function termFields(kind: TermKind): string[] {
  const { format, retention } = TERMS[kind];
  return [...(retention === null ? [] : ["prazo"]), ...(format === "page" ? PAGE_FIELDS : [])];
}

/** Tamanho máximo do texto do termo. */
export const termTextMax = (kind: TermKind): number =>
  TERMS[kind].format === "consent" ? CONSENT_TEXT_MAX : PAGE_TEXT_MAX;

/**
 * Texto digitado na tela, pronto para a conferência: sem caracteres de controle
 * nem os que invertem a direção da escrita, e com as quebras de linha do
 * sistema. O consentimento vira uma linha só.
 */
export function cleanTermText(kind: TermKind, raw: string): string {
  const text = raw
    .replace(/\r\n?/g, "\n")
    .replace(/(?![\n\t])\p{Cc}|[\u202a-\u202e\u2066-\u2069]/gu, "");
  if (TERMS[kind].format === "consent") return text.replace(/\s+/g, " ").trim();
  // trimEnd por linha: uma expressão com \s+$ fica quadrática num texto só de espaços.
  const lines = text.split("\n").map((line) => line.trimEnd());
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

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
  const { format, retention } = TERMS[kind];
  const max = termTextMax(kind);
  if (!text.trim()) return "o texto está vazio.";
  if (text.length > max) return `o texto passa de ${max} caracteres.`;
  if (format === "consent" && /[\r\n]/.test(text)) return "o texto precisa ficar numa linha só.";
  if (HTML.test(text)) return "o texto não aceita HTML.";
  const used = new Set([...text.matchAll(FIELD)].map((match) => match[1] as string));
  if (retention !== null && !used.has("prazo")) return "falta o campo {prazo} no texto.";
  const allowed = termFields(kind);
  const unknown = [...used].find((field) => !allowed.includes(field));
  if (unknown !== undefined) return `o campo {${unknown}} não existe neste termo.`;
  const lines = text.split(/\r\n?|\n/).map((line) => line.trim());
  if (lines.some((line) => line.includes("{contatos}") && line !== "{contatos}")) {
    return "o campo {contatos} precisa ficar sozinho numa linha.";
  }
  if (format === "page" && pageLinks(text).some((href) => safePageLink(href) === null)) {
    return "um link do texto não é https, e-mail ou página do próprio site.";
  }
  return null;
}

/** Mensagem da caixa quando o texto em vigor não é o que a pessoa leu. */
export const TERM_CHANGED_MESSAGE =
  "O texto da autorização mudou. Leia o texto e marque de novo para enviar.";
