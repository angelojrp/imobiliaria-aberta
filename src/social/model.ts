/**
 * Situações e prazos da postagem na rede social (ADR-028 §4, #465). Sem
 * dependências, para o esquema do banco e as telas usarem.
 */

/**
 * - `pending`: aguardando a aprovação do dono. Nada saiu da instalação;
 * - `dismissed`: dispensada pelo dono;
 * - `sending`: aprovada, a caminho ou à espera da confirmação do integrador;
 * - `posted`: o integrador confirmou a publicação, ou o dono conferiu na rede;
 * - `failed`: não saiu. O dono pode tentar de novo;
 * - `unconfirmed`: enviada sem resposta segura. Só o dono decide, depois de
 *   conferir a rede social.
 */
export const POST_STATUSES = [
  "pending",
  "dismissed",
  "sending",
  "posted",
  "failed",
  "unconfirmed",
] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

/** Motivo gravado, em código fixo: nunca o texto da resposta do integrador. */
export type PostFailure =
  /**
   * O anúncio mudou depois da aprovação. Em `pending`, a postagem voltou a esperar
   * o dono; em `unconfirmed`, um pedido de publicação já tinha saído sem resposta.
   */
  | "changed"
  | "invalid-key"
  | "missing-permission"
  | "plan-required"
  /** O limite de pedidos ou de postagens do plano acabou. */
  | "limit-reached"
  /** O integrador não respondeu até o fim do prazo. */
  | "unavailable"
  /** O integrador recusou o conteúdo ou a conta. */
  | "rejected"
  /** A rede social recusou, segundo o integrador. */
  | "not-published"
  /** Uma foto não pôde ser preparada ou aceita. */
  | "photo"
  | "not-connected"
  | "account-changed";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * Prazo das tentativas automáticas, contado do primeiro pedido. A proteção
 * contra duplicação do integrador vale 24 horas: a folga cobre a diferença entre
 * os relógios e a duração de um envio.
 */
export const RESEND_LIMIT_MS = 20 * HOUR;

/** Espera antes de cada nova tentativa; a última se repete até o prazo. */
const RETRY_DELAYS_MS = [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR, 3 * HOUR] as const;
export const retryDelay = (attempts: number): number =>
  RETRY_DELAYS_MS[Math.min(attempts, RETRY_DELAYS_MS.length - 1)] as number;

/** Espera antes de cada consulta da situação; depois da última, não confirmada. */
export const CHECK_DELAYS_MS: readonly number[] = [
  10_000,
  15_000,
  30_000,
  MINUTE,
  2 * MINUTE,
  5 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  2 * HOUR,
];

/** Consultas a mais por uma postagem publicada que ainda veio sem o link. */
export const URL_CHECKS = 5;

/**
 * Consultas por uma postagem que o integrador aceitou publicar e ainda diz ser
 * rascunho. Depois delas, não confirmada: o site não repete um pedido aceito.
 */
export const DRAFT_CHECKS = 4;

/** Reserva da linha por um processo, renovada a cada passo do envio. */
export const POST_CLAIM_MS = 5 * MINUTE;

/** Fotos por postagem, mesmo que a rede aceite mais. */
export const MAX_POST_PHOTOS = 10;

/** Mudança do anúncio depois de postado. */
export type ListingChange = "offline" | "price";
