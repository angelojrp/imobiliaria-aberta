import { and, eq } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "../auth/email-settings.js";
import type { Database } from "../db/client.js";
import { appSettings, pushSubscriptions } from "../db/schema.js";
import { generateVapidKeys, isVapidKeyPair, type VapidKeys } from "./webpush.js";

/**
 * Chaves de envio do site (VAPID, RFC 8292), numa linha de app_settings
 * (#234, ADR-022 §3). Cada instalação gera o próprio par, na primeira vez que
 * alguém abre a tela "Avisos no celular": a pública vai para o navegador; a
 * privada fica cifrada com encryptSecret (AES-256-GCM, chave do AUTH_SECRET).
 * Nenhuma das duas entra na exportação.
 *
 * A linha guarda também a origem do site. A inscrição de um aparelho vale só
 * para o par de chaves e para o endereço em que foi feita: trocar o AUTH_SECRET
 * (a chave privada não abre mais) ou o endereço do site apaga os aparelhos, e
 * cada pessoa ativa os avisos de novo.
 */
export const PUSH_KEYS_SETTING = "push.vapid";

interface StoredPushKeys {
  publicKey: string;
  /** Chave privada cifrada (formato de encryptSecret). */
  privateKey: string;
  /** Origem do site (`https://dominio`) em que os aparelhos se inscreveram. */
  origin: string;
}

function parseStored(json: string): StoredPushKeys | null {
  try {
    const value = JSON.parse(json) as Partial<StoredPushKeys>;
    const { publicKey, privateKey, origin } = value;
    if (
      typeof publicKey !== "string" ||
      typeof privateKey !== "string" ||
      typeof origin !== "string"
    ) {
      return null;
    }
    return { publicKey, privateKey, origin };
  } catch {
    return null;
  }
}

async function readRow(db: Database): Promise<string | null> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, PUSH_KEYS_SETTING))
    .limit(1);
  return row?.value ?? null;
}

/** As chaves da linha, se abrem com o segredo e valem para a origem atual. */
function usable(value: string | null, secret: string, origin: string): VapidKeys | null {
  const stored = value === null ? null : parseStored(value);
  if (!stored || stored.origin !== origin) return null;
  const privateKey = decryptSecret(stored.privateKey, secret);
  if (privateKey === null) return null;
  const keys = { publicKey: stored.publicKey, privateKey };
  return isVapidKeyPair(keys) ? keys : null;
}

/**
 * Chaves para enviar um aviso, ou null: ainda não geradas, ilegíveis (o
 * AUTH_SECRET mudou) ou de outro endereço do site. Não gera nem apaga nada.
 */
export async function readPushKeys(
  db: Database,
  secret: string,
  origin: string,
): Promise<VapidKeys | null> {
  return usable(await readRow(db), secret, origin);
}

/**
 * Chaves para a tela de ativação: as gravadas, se ainda valem; senão, um par
 * novo. Um par novo (ou o endereço novo do site) invalida as inscrições que
 * existiam, então os aparelhos são apagados na mesma hora. Duas requisições ao
 * mesmo tempo ficam com o mesmo par: só a primeira gravação vale.
 */
export async function ensurePushKeys(
  db: Database,
  secret: string,
  origin: string,
): Promise<VapidKeys> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await readRow(db);
    const keys = usable(current, secret, origin);
    if (keys) return keys;

    const fresh = generateVapidKeys();
    const value = JSON.stringify({
      publicKey: fresh.publicKey,
      privateKey: encryptSecret(fresh.privateKey, secret),
      origin,
    } satisfies StoredPushKeys);
    const written = await db.transaction(async (tx) => {
      if (current === null) {
        // Sem efeito se outra requisição gravou primeiro.
        const [result] = await tx
          .insert(appSettings)
          .ignore()
          .values({ key: PUSH_KEYS_SETTING, value });
        if (result.affectedRows !== 1) return false;
      } else {
        // Troca só a linha que foi lida: quem chegou depois fica com o par de quem trocou.
        const [result] = await tx
          .update(appSettings)
          .set({ value })
          .where(and(eq(appSettings.key, PUSH_KEYS_SETTING), eq(appSettings.value, current)));
        if (result.affectedRows !== 1) return false;
      }
      await tx.delete(pushSubscriptions);
      return true;
    });
    if (written) return fresh;
  }
  throw new Error("push: não foi possível gravar as chaves de envio.");
}
