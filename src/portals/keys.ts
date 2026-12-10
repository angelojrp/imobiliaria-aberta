import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { acceptedKeys, deriveKey } from "../auth/derived-keys.js";
import type { Database } from "../db/client.js";
import { portalFeedKeys } from "../db/schema.js";

/**
 * Endereço do feed dos portais (VRSync, #174), com a autorização revogável do
 * ADR-004: só quem tem o endereço com a chave lê o feed, e trocar a chave corta
 * quem tem o endereço antigo.
 *
 * Os portais só aceitam um endereço: não enviam cabeçalho de autorização. Por
 * isso a chave vai na querystring (que o log da aplicação descarta) e precisa
 * ser mostrada de novo ao dono a qualquer momento. Ela não é guardada: é o
 * HMAC-SHA256 do id aleatório da linha ativa, com uma chave derivada do
 * AUTH_SECRET. Quem lê só o banco não monta o endereço; trocar o AUTH_SECRET
 * muda o endereço (a tela mostra o novo).
 */

/** Caminho do feed; a chave vai em `?chave=`. */
export const PORTAL_FEED_PATH = "/feed/vrsync.xml";
/** Leituras por minuto aceitas de uma mesma chave (ou de um IP, sem chave). */
export const PORTAL_FEED_RATE_LIMIT_PER_MINUTE = 60;
/** Intervalo mínimo entre duas gravações de last_read_at, para não escrever a cada leitura. */
export const LAST_READ_RESOLUTION_MS = 5 * 60 * 1000;
/** Formato da chave: 32 bytes do HMAC em base64url. */
export const PORTAL_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

// Finalidade fixa da derivação. Mudar a finalidade ou o salt muda todos os endereços:
// desde a #327 a tela mostra a chave do salt novo, e a leitura também aceita a do
// salt antigo, que os portais configurados antes continuam usando.
const HKDF_INFO = "portal-feed-key";

/** Situação do feed mostrada ao dono. */
export interface PortalFeed {
  id: string;
  createdAt: Date;
  lastReadAt: Date | null;
  /** Endereço completo, com a chave: só para a tela do dono. */
  url: string;
}

export interface PortalKeys {
  /** Feed ligado, ou null quando desligado. */
  active(db: Database): Promise<PortalFeed | null>;
  /** Liga o feed ou troca a chave: a anterior deixa de valer na mesma transação. */
  rotate(db: Database, userId: string, now?: Date): Promise<PortalFeed>;
  /** Desliga o feed. Devolve false se já estava desligado. */
  disable(db: Database, now?: Date): Promise<boolean>;
  /**
   * Confere a chave da leitura. Só a do feed ligado passa; registra a leitura
   * em last_read_at, no máximo a cada LAST_READ_RESOLUTION_MS.
   */
  verify(db: Database, key: string, now?: Date): Promise<boolean>;
}

/**
 * Chaves do feed a partir do AUTH_SECRET da instalação. `baseUrl` é o endereço
 * público do site, para montar o endereço que o dono cola no portal.
 */
export function createPortalKeys(secret: string, baseUrl: string): PortalKeys {
  const derived = acceptedKeys(secret, HKDF_INFO);
  const keyOf = (id: string, key: Buffer = deriveKey(secret, HKDF_INFO)) =>
    createHmac("sha256", key).update(id, "utf8").digest("base64url");
  const urlOf = (id: string) => {
    const url = new URL(PORTAL_FEED_PATH, baseUrl);
    url.searchParams.set("chave", keyOf(id));
    return url.href;
  };

  async function activeRow(db: Database) {
    const [row] = await db
      .select({
        id: portalFeedKeys.id,
        createdAt: portalFeedKeys.createdAt,
        lastReadAt: portalFeedKeys.lastReadAt,
      })
      .from(portalFeedKeys)
      .where(isNull(portalFeedKeys.revokedAt))
      .orderBy(desc(portalFeedKeys.createdAt))
      .limit(1);
    return row;
  }

  return {
    async active(db) {
      const row = await activeRow(db);
      return row ? { ...row, url: urlOf(row.id) } : null;
    },

    async rotate(db, userId, now = new Date()) {
      const id = randomUUID();
      await db.transaction(async (tx) => {
        await tx
          .update(portalFeedKeys)
          .set({ revokedAt: now })
          .where(isNull(portalFeedKeys.revokedAt));
        await tx.insert(portalFeedKeys).values({ id, createdByUserId: userId, createdAt: now });
      });
      return { id, createdAt: now, lastReadAt: null, url: urlOf(id) };
    },

    async disable(db, now = new Date()) {
      const [result] = await db
        .update(portalFeedKeys)
        .set({ revokedAt: now })
        .where(isNull(portalFeedKeys.revokedAt));
      return result.affectedRows > 0;
    },

    async verify(db, key, now = new Date()) {
      if (!PORTAL_KEY_PATTERN.test(key)) return false;
      const row = await activeRow(db);
      if (!row) return false;
      const given = Buffer.from(key);
      const valid = derived.some((derivedKey) => {
        const expected = Buffer.from(keyOf(row.id, derivedKey));
        return given.length === expected.length && timingSafeEqual(given, expected);
      });
      if (!valid) return false;
      await db
        .update(portalFeedKeys)
        .set({ lastReadAt: now })
        .where(
          and(
            eq(portalFeedKeys.id, row.id),
            or(
              isNull(portalFeedKeys.lastReadAt),
              lt(portalFeedKeys.lastReadAt, new Date(now.getTime() - LAST_READ_RESOLUTION_MS)),
            ),
          ),
        );
      return true;
    },
  };
}
