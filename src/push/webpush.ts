import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";

/**
 * Criptografia do Web Push (#234, ADR-022), só com o módulo `crypto` do Node:
 *
 * - RFC 8292 (VAPID): o servidor se identifica ao serviço de notificação do
 *   navegador com um JWT assinado em ES256 pela chave de envio do site.
 * - RFC 8291 e RFC 8188 (`aes128gcm`): a mensagem vai cifrada para o aparelho;
 *   o serviço de notificação a entrega sem conseguir ler.
 *
 * Nada aqui fala com a rede nem com o banco. Os testes conferem a cifra com o
 * exemplo da RFC 8291 (Apêndice A) e o formato do JWT com o da RFC 8292 (§2.4).
 */

const CURVE = "prime256v1";
/** Chave pública P-256 sem compressão: 0x04, X e Y. */
const PUBLIC_KEY_BYTES = 65;
const PRIVATE_KEY_BYTES = 32;
const AUTH_BYTES = 16;
const SALT_BYTES = 16;
/** Tamanho do registro do `aes128gcm`; a mensagem cabe sempre num só. */
const RECORD_SIZE = 4096;
/** Texto mais longo que cabe no registro: sobram o delimitador e a marca do GCM. */
export const MAX_PLAINTEXT_BYTES = RECORD_SIZE - 1 - 16;

const base64url = (data: Buffer): string => data.toString("base64url");

/** Lê base64url estrito (sem `=`, `+` nem `/`); null para qualquer outra coisa. */
export function fromBase64url(text: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  return Buffer.from(text, "base64url");
}

/** Par de chaves de envio do site (VAPID), em base64url. */
export interface VapidKeys {
  /** Ponto P-256 sem compressão (65 bytes): é o `applicationServerKey` do navegador. */
  publicKey: string;
  /** Escalar de 32 bytes. Só em memória; no banco fica cifrado. */
  privateKey: string;
}

/** Completa com zeros à esquerda: o Node devolve o escalar sem os zeros iniciais. */
function leftPad(data: Buffer, size: number): Buffer {
  if (data.length >= size) return data;
  return Buffer.concat([Buffer.alloc(size - data.length), data]);
}

export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH(CURVE);
  ecdh.generateKeys();
  return {
    publicKey: base64url(ecdh.getPublicKey()),
    privateKey: base64url(leftPad(ecdh.getPrivateKey(), PRIVATE_KEY_BYTES)),
  };
}

/** As chaves têm o formato de {@link generateVapidKeys} e formam um par? */
export function isVapidKeyPair(keys: VapidKeys): boolean {
  const publicKey = fromBase64url(keys.publicKey);
  const privateKey = fromBase64url(keys.privateKey);
  if (publicKey?.length !== PUBLIC_KEY_BYTES || privateKey?.length !== PRIVATE_KEY_BYTES) {
    return false;
  }
  try {
    const ecdh = createECDH(CURVE);
    ecdh.setPrivateKey(privateKey);
    return ecdh.getPublicKey().equals(publicKey);
  } catch {
    return false;
  }
}

export interface VapidInput {
  /** Origem do serviço de notificação (`https://host`), o `aud` do JWT. */
  audience: string;
  /** Contato de quem envia (`https:` ou `mailto:`), o `sub` do JWT. */
  subject: string;
  keys: VapidKeys;
  /** Vencimento, em segundos desde 1970. A RFC aceita até 24 h à frente. */
  expiresAt: number;
}

/** Cabeçalho `Authorization` da RFC 8292: `vapid t=<JWT>, k=<chave pública>`. */
export function vapidAuthorization({ audience, subject, keys, expiresAt }: VapidInput): string {
  const publicKey = Buffer.from(keys.publicKey, "base64url");
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      d: keys.privateKey,
      x: base64url(publicKey.subarray(1, 33)),
      y: base64url(publicKey.subarray(33, 65)),
    },
  });
  const part = (value: object) => base64url(Buffer.from(JSON.stringify(value), "utf8"));
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: audience, exp: expiresAt, sub: subject })}`;
  // ES256 no formato do JWS: R e S lado a lado (IEEE P1363), e não em DER.
  const signature = sign("sha256", Buffer.from(unsigned, "ascii"), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${unsigned}.${base64url(signature)}, k=${keys.publicKey}`;
}

/** Chaves que o navegador entrega com a inscrição (`PushSubscription.toJSON().keys`). */
export interface SubscriptionKeys {
  /** Chave pública ECDH do aparelho (65 bytes). */
  p256dh: Buffer;
  /** Segredo de autenticação do aparelho (16 bytes). */
  auth: Buffer;
}

/**
 * Confere as chaves vindas do navegador: tamanhos exatos e um ponto que existe
 * na curva. Devolve null para qualquer outra coisa.
 */
export function parseSubscriptionKeys(p256dh: string, auth: string): SubscriptionKeys | null {
  const key = fromBase64url(p256dh);
  const secret = fromBase64url(auth);
  if (key?.length !== PUBLIC_KEY_BYTES || key[0] !== 0x04 || secret?.length !== AUTH_BYTES) {
    return null;
  }
  try {
    // Um ponto fora da curva é recusado aqui, e não na hora de enviar.
    const probe = createECDH(CURVE);
    probe.generateKeys();
    probe.computeSecret(key);
  } catch {
    return null;
  }
  return { p256dh: key, auth: secret };
}

export interface EncryptInput {
  plaintext: Buffer;
  keys: SubscriptionKeys;
  /** Só para os testes com o exemplo da RFC; em uso, é sorteado a cada mensagem. */
  salt?: Buffer;
  /** Só para os testes com o exemplo da RFC; em uso, é um par novo a cada mensagem. */
  senderPrivateKey?: Buffer;
}

const hmac = (key: Buffer, data: Buffer): Buffer => createHmac("sha256", key).update(data).digest();

/**
 * Cifra a mensagem para um aparelho (RFC 8291 §3.4) e devolve o corpo da
 * requisição no formato `aes128gcm` (RFC 8188 §2): sal, tamanho do registro,
 * chave pública de quem envia e o texto cifrado, num registro só.
 */
export function encryptPushPayload({
  plaintext,
  keys,
  salt = randomBytes(SALT_BYTES),
  senderPrivateKey,
}: EncryptInput): Buffer {
  if (plaintext.length > MAX_PLAINTEXT_BYTES) {
    throw new RangeError("push: mensagem maior que um registro");
  }
  if (salt.length !== SALT_BYTES) throw new RangeError("push: sal com tamanho errado");
  const sender = createECDH(CURVE);
  if (senderPrivateKey) sender.setPrivateKey(senderPrivateKey);
  else sender.generateKeys();
  const senderPublicKey = sender.getPublicKey();
  const shared = sender.computeSecret(keys.p256dh);

  // Combina o segredo ECDH com o segredo de autenticação do aparelho (§3.3).
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "ascii"),
    keys.p256dh,
    senderPublicKey,
  ]);
  const ikm = hmac(hmac(keys.auth, shared), Buffer.concat([keyInfo, Buffer.from([1])]));

  // Chave e nonce do conteúdo (RFC 8188 §2.2 e §2.3).
  const derive = (info: string, size: number) =>
    Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from(info, "ascii"), size));
  const contentKey = derive("Content-Encoding: aes128gcm\0", 16);
  const nonce = derive("Content-Encoding: nonce\0", 12);

  const cipher = createCipheriv("aes-128-gcm", contentKey, nonce);
  // 0x02 marca o último (e único) registro; sem preenchimento além dele.
  const sealed = Buffer.concat([
    cipher.update(plaintext),
    cipher.update(Buffer.from([2])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const header = Buffer.alloc(SALT_BYTES + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, SALT_BYTES);
  header.writeUInt8(senderPublicKey.length, SALT_BYTES + 4);
  return Buffer.concat([header, senderPublicKey, sealed]);
}
