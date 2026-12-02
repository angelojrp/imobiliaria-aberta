import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

/**
 * Proteção dos formulários públicos sem captcha de terceiros (ADR-010 §7):
 * campo isca, carimbo de horário assinado e teto global por hora. O limite por
 * IP fica no @fastify/rate-limit da rota, só na memória.
 */

/** Nome do campo isca: escondido pelo CSS, fora da ordem do teclado; pessoas não preenchem. */
export const HONEYPOT_FIELD = "site";

/** Envio mais rápido que isso não foi feito por uma pessoa. */
export const STAMP_MIN_AGE_MS = 3_000;
/** Formulário aberto há mais de um dia: o carimbo venceu. */
export const STAMP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Chave do carimbo, derivada do AUTH_SECRET (HKDF), separada das outras finalidades. */
function stampKey(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "open-real-estate", "form-stamp", 32));
}

function signature(secret: string, issuedAt: number): string {
  return createHmac("sha256", stampKey(secret))
    .update(`form-stamp:${issuedAt}`)
    .digest("base64url");
}

/** Carimbo `<ms>.<hmac>` do momento em que o formulário foi montado. */
export function signFormStamp(secret: string, issuedAt: Date): string {
  const ms = issuedAt.getTime();
  return `${ms}.${signature(secret, ms)}`;
}

/** O carimbo é válido, foi assinado por este site e tem entre 3 segundos e 24 horas? */
export function checkFormStamp(secret: string, stamp: string, now: Date): boolean {
  const match = /^(\d{1,15})\.([A-Za-z0-9_-]{43})$/.exec(stamp);
  if (!match?.[1] || !match[2]) return false;
  const issuedAt = Number(match[1]);
  const expected = Buffer.from(signature(secret, issuedAt));
  const given = Buffer.from(match[2]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  const age = now.getTime() - issuedAt;
  return age >= STAMP_MIN_AGE_MS && age <= STAMP_MAX_AGE_MS;
}

/**
 * Teto global de envios por hora de um formulário, em memória. Cobre a
 * hospedagem sem TRUST_PROXY, em que todos os visitantes têm o mesmo IP.
 * Atingido o teto, o formulário dá lugar ao link do WhatsApp.
 */
export interface GlobalCap {
  /** O teto foi atingido nesta hora? */
  reached(now?: Date): boolean;
  /** Conta um envio e diz se ele cabe no teto. */
  take(now?: Date): boolean;
}

export function createGlobalCap(max: number, windowMs = 60 * 60 * 1000): GlobalCap {
  let windowStart = 0;
  let used = 0;
  const roll = (now: Date) => {
    if (now.getTime() - windowStart >= windowMs) {
      windowStart = now.getTime();
      used = 0;
    }
  };
  return {
    reached(now = new Date()) {
      roll(now);
      return used >= max;
    },
    take(now = new Date()) {
      roll(now);
      if (used >= max) return false;
      used += 1;
      return true;
    },
  };
}
