import { createHash, randomUUID } from "node:crypto";
import { and, asc, count, eq, inArray, ne, or } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "../auth/email-settings.js";
import type { Database } from "../db/client.js";
import { pushSubscriptions, sessions } from "../db/schema.js";
import { parsePushEndpoint } from "./endpoints.js";
import { parseSubscriptionKeys, type SubscriptionKeys } from "./webpush.js";

/**
 * Aparelhos que recebem avisos (#234, ADR-022 §4): gravação, lista e remoção.
 *
 * Um aparelho é a inscrição do navegador presa à sessão do painel em que a
 * pessoa a ativou. Sair, encerrar a sessão ou remover o acesso apaga a linha
 * (chave estrangeira em cascata). Uma sessão tem no máximo um aparelho, e um
 * endereço de aparelho tem uma linha só: quem ativa por último fica com ele.
 */

/** Aparelhos por pessoa: mais do que isso, a tela pede para remover um. */
export const MAX_DEVICES_PER_USER = 10;

const hashEndpoint = (endpoint: string): string =>
  createHash("sha256").update(endpoint, "utf8").digest("hex");

/** O que o navegador envia ao ativar: `PushSubscription.toJSON()`. */
export interface DeviceInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface ParsedDevice {
  endpoint: string;
  endpointHash: string;
  p256dh: string;
  authEncrypted: string;
}

/** Confere o endereço (lista fechada de serviços) e as chaves; null se algo não serve. */
function parseDevice(input: DeviceInput, secret: string): ParsedDevice | null {
  const url = parsePushEndpoint(input.endpoint);
  const keys = parseSubscriptionKeys(input.p256dh, input.auth);
  if (!url || !keys) return null;
  const endpoint = url.href;
  return {
    endpoint,
    endpointHash: hashEndpoint(endpoint),
    p256dh: keys.p256dh.toString("base64url"),
    authEncrypted: encryptSecret(keys.auth.toString("base64url"), secret),
  };
}

export interface DeviceOwner {
  userId: string;
  sessionId: string;
}

export type SaveDeviceResult = "saved" | "invalid" | "limit";

/**
 * Ativa os avisos no aparelho desta sessão. Substitui o que a sessão tinha e o
 * que existia para o mesmo endereço, de quem fosse: um aparelho nunca avisa
 * duas pessoas.
 */
export async function saveDevice(
  db: Database,
  secret: string,
  owner: DeviceOwner,
  input: DeviceInput,
  now: Date = new Date(),
): Promise<SaveDeviceResult> {
  const device = parseDevice(input, secret);
  if (!device) return "invalid";
  return db.transaction(async (tx) => {
    // O limite conta os outros aparelhos da pessoa; reativar o mesmo sempre cabe.
    const [others] = await tx
      .select({ value: count() })
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, owner.userId),
          ne(pushSubscriptions.endpointHash, device.endpointHash),
          ne(pushSubscriptions.sessionId, owner.sessionId),
        ),
      );
    if ((others?.value ?? 0) >= MAX_DEVICES_PER_USER) return "limit";
    await tx
      .delete(pushSubscriptions)
      .where(
        or(
          eq(pushSubscriptions.endpointHash, device.endpointHash),
          eq(pushSubscriptions.sessionId, owner.sessionId),
        ),
      );
    await tx.insert(pushSubscriptions).values({
      id: randomUUID(),
      userId: owner.userId,
      sessionId: owner.sessionId,
      ...device,
      createdAt: now,
    });
    return "saved";
  });
}

/**
 * Conferência que o painel faz ao abrir num aparelho que já tem inscrição no
 * navegador. Nunca ativa um aparelho: só acompanha o que a pessoa já ativou.
 *
 * - O endereço é de um aparelho da própria pessoa: passa a valer para a sessão
 *   atual (ela entrou de novo depois que a sessão antiga venceu) e as chaves
 *   são atualizadas.
 * - O endereço é de um aparelho de outra pessoa: o aparelho mudou de mãos, e a
 *   linha sai.
 * - O endereço é desconhecido, mas a sessão atual tem um aparelho: o navegador
 *   trocou a inscrição, e a linha da sessão recebe o endereço novo.
 * - Nada disso: não faz nada (a pessoa saiu ou removeu o aparelho).
 */
export async function syncDevice(
  db: Database,
  secret: string,
  owner: DeviceOwner,
  input: DeviceInput,
): Promise<void> {
  const device = parseDevice(input, secret);
  if (!device) return;
  await db.transaction(async (tx) => {
    const [known] = await tx
      .select({ id: pushSubscriptions.id, userId: pushSubscriptions.userId })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpointHash, device.endpointHash))
      .limit(1)
      .for("update");
    if (known && known.userId !== owner.userId) {
      await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.id, known.id));
      return;
    }
    if (known) {
      // Outro aparelho que a sessão atual tivesse cede o lugar a este.
      await tx
        .delete(pushSubscriptions)
        .where(
          and(eq(pushSubscriptions.sessionId, owner.sessionId), ne(pushSubscriptions.id, known.id)),
        );
      await tx
        .update(pushSubscriptions)
        .set({
          sessionId: owner.sessionId,
          p256dh: device.p256dh,
          authEncrypted: device.authEncrypted,
        })
        .where(eq(pushSubscriptions.id, known.id));
      return;
    }
    await tx
      .update(pushSubscriptions)
      .set(device)
      .where(
        and(
          eq(pushSubscriptions.sessionId, owner.sessionId),
          eq(pushSubscriptions.userId, owner.userId),
        ),
      );
  });
}

/** Aparelho na lista de Minha conta: nada que identifique o endereço ou as chaves. */
export interface ListedDevice {
  id: string;
  sessionId: string;
  /** User-Agent da sessão; a tela mostra por describeUserAgent, nunca o texto bruto. */
  userAgent: string | null;
  createdAt: Date;
}

export async function listDevices(db: Database, userId: string): Promise<ListedDevice[]> {
  return db
    .select({
      id: pushSubscriptions.id,
      sessionId: pushSubscriptions.sessionId,
      userAgent: sessions.userAgent,
      createdAt: pushSubscriptions.createdAt,
    })
    .from(pushSubscriptions)
    .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
    .where(eq(pushSubscriptions.userId, userId))
    .orderBy(asc(pushSubscriptions.createdAt));
}

export async function countDevices(db: Database, userId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));
  return row?.value ?? 0;
}

/** Remove um aparelho da própria pessoa. Retorna false se ele não existir ou for de outra. */
export async function removeDevice(db: Database, userId: string, id: string): Promise<boolean> {
  const [result] = await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.id, id), eq(pushSubscriptions.userId, userId)));
  return result.affectedRows > 0;
}

/** Remove o aparelho que o serviço de notificação informou como inativo. */
export async function dropDevice(db: Database, id: string): Promise<void> {
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, id));
}

/** Aparelho pronto para o envio, com as chaves abertas. Só em memória. */
export interface DeviceTarget {
  id: string;
  endpoint: string;
  keys: SubscriptionKeys;
}

/**
 * Aparelhos das pessoas indicadas (ou um só, pelo id), prontos para o envio.
 * O endereço é conferido de novo pela lista de serviços, e a linha cujo segredo
 * não abre (o AUTH_SECRET mudou) fica de fora.
 */
export async function loadTargets(
  db: Database,
  secret: string,
  filter: { userIds: string[] } | { userId: string; id: string },
): Promise<DeviceTarget[]> {
  if ("userIds" in filter && filter.userIds.length === 0) return [];
  const rows = await db
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      authEncrypted: pushSubscriptions.authEncrypted,
    })
    .from(pushSubscriptions)
    .where(
      "userIds" in filter
        ? inArray(pushSubscriptions.userId, filter.userIds)
        : and(eq(pushSubscriptions.id, filter.id), eq(pushSubscriptions.userId, filter.userId)),
    );
  const targets: DeviceTarget[] = [];
  for (const row of rows) {
    const auth = decryptSecret(row.authEncrypted, secret);
    const keys = auth === null ? null : parseSubscriptionKeys(row.p256dh, auth);
    if (keys && parsePushEndpoint(row.endpoint)) {
      targets.push({ id: row.id, endpoint: row.endpoint, keys });
    }
  }
  return targets;
}
