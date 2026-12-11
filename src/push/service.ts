import type { FastifyBaseLogger } from "fastify";
import type { Database } from "../db/client.js";
import { SafeFetchError } from "../net/safe-fetch.js";
import { type DeviceTarget, dropDevice, loadTargets } from "./devices.js";
import { ensurePushKeys, readPushKeys } from "./keys.js";
import { encryptPushPayload, type VapidKeys, vapidAuthorization } from "./webpush.js";

/**
 * Envio dos avisos aos aparelhos (#234, ADR-022 §5). Sem fila: cada aviso é
 * uma tentativa por aparelho, depois da resposta à requisição que o gerou. O
 * serviço de notificação do navegador guarda a mensagem enquanto o aparelho
 * está sem rede (até `TTL`).
 */

/** O que aparece na notificação. Nunca um dado do interessado (ADR-011). */
export interface PushMessage {
  title: string;
  body: string;
  /** Página do painel aberta pelo toque; o painel pede login. */
  path: string;
  /** Avisos com a mesma marca se substituem na tela, em vez de empilhar. */
  tag: string;
}

/** Uma requisição ao serviço de notificação. */
export interface PushRequest {
  endpoint: string;
  headers: Record<string, string>;
  body: Buffer;
}

/**
 * Faz o POST ao serviço de notificação e devolve o status. Em uso, é o
 * `safePost` (src/net/safe-fetch.ts); os testes passam um que guarda os pedidos.
 */
export type PushTransport = (request: PushRequest) => Promise<{ status: number }>;

/** Resultado de um envio a um aparelho. */
export type PushOutcome = "sent" | "gone" | "failed";

export interface PushService {
  /** Chave pública de envio para o navegador se inscrever; gera o par na primeira vez. */
  publicKey(): Promise<string>;
  /** Avisa todos os aparelhos das pessoas indicadas. Nunca lança. */
  notifyUsers(userIds: string[], message: PushMessage): Promise<void>;
  /** Aviso a um aparelho da própria pessoa (o "aviso de teste"). `null`: aparelho desconhecido. */
  notifyDevice(userId: string, deviceId: string, message: PushMessage): Promise<PushOutcome | null>;
}

/** O serviço guarda a mensagem por um dia se o aparelho estiver sem rede. */
const TTL_SECONDS = 24 * 60 * 60;
/** Validade do JWT de identificação; a RFC 8292 aceita até 24 h. */
const VAPID_TTL_SECONDS = 12 * 60 * 60;
/** Texto mais longo que isso é cortado: a notificação é uma linha na tela bloqueada. */
const MAX_TEXT = 120;

const clip = (text: string): string =>
  text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1).trimEnd()}…` : text;

export interface PushServiceDeps {
  db: Database;
  /** AUTH_SECRET: abre a chave privada de envio e o segredo de cada aparelho. */
  secret: string;
  /** Endereço público do site (BASE_URL). */
  baseUrl: string;
  log: FastifyBaseLogger;
  transport: PushTransport;
  now?: () => Date;
}

export function createPushService({
  db,
  secret,
  baseUrl,
  log,
  transport,
  now = () => new Date(),
}: PushServiceDeps): PushService {
  const origin = new URL(baseUrl).origin;

  async function deliver(
    keys: VapidKeys,
    target: DeviceTarget,
    message: PushMessage,
  ): Promise<PushOutcome> {
    try {
      const payload = JSON.stringify({
        title: clip(message.title),
        body: clip(message.body),
        path: message.path,
        tag: message.tag,
      });
      const { status } = await transport({
        endpoint: target.endpoint,
        headers: {
          // O serviço de notificação só recebe a origem do site, sem e-mail de ninguém.
          authorization: vapidAuthorization({
            audience: new URL(target.endpoint).origin,
            subject: origin,
            keys,
            expiresAt: Math.floor(now().getTime() / 1000) + VAPID_TTL_SECONDS,
          }),
          "content-encoding": "aes128gcm",
          "content-type": "application/octet-stream",
          ttl: String(TTL_SECONDS),
          urgency: "high",
        },
        body: encryptPushPayload({ plaintext: Buffer.from(payload, "utf8"), keys: target.keys }),
      });
      if (status >= 200 && status < 300) return "sent";
      // 404 e 410: o serviço diz que a inscrição não existe mais (RFC 8030 §7.3).
      if (status === 404 || status === 410) {
        await dropDevice(db, target.id);
        return "gone";
      }
      // Só o status: o endereço do aparelho nunca vai para o log.
      log.warn({ status }, "aviso no celular recusado pelo serviço de notificação");
      return "failed";
    } catch (error) {
      const code = error instanceof SafeFetchError ? error.code : "EUNKNOWN";
      log.warn({ code }, "aviso no celular não enviado");
      return "failed";
    }
  }

  return {
    async publicKey() {
      return (await ensurePushKeys(db, secret, origin)).publicKey;
    },

    async notifyUsers(userIds, message) {
      try {
        const targets = await loadTargets(db, secret, { userIds });
        if (targets.length === 0) return;
        const keys = await readPushKeys(db, secret, origin);
        if (!keys) return;
        await Promise.all(targets.map((target) => deliver(keys, target, message)));
      } catch {
        log.warn({ code: "EUNKNOWN" }, "aviso no celular não enviado");
      }
    },

    async notifyDevice(userId, deviceId, message) {
      const [target] = await loadTargets(db, secret, { userId, id: deviceId });
      if (!target) return null;
      const keys = await readPushKeys(db, secret, origin);
      if (!keys) return "failed";
      return deliver(keys, target, message);
    },
  };
}
