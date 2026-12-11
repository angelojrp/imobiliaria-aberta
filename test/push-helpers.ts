import {
  createDecipheriv,
  createECDH,
  createHmac,
  createPublicKey,
  type ECDH,
  hkdfSync,
  randomBytes,
  verify,
} from "node:crypto";
import type { PushRequest, PushTransport } from "../src/push/service.js";

/**
 * Aparelho de teste para os avisos no celular (#234): faz o papel do navegador
 * na RFC 8291, com o próprio par de chaves e o segredo de autenticação, e
 * decifra a mensagem como o navegador faria. Se o servidor cifrar errado, a
 * marca do AES-GCM não confere e o teste falha.
 */
export class FakeDevice {
  private readonly ecdh: ECDH = createECDH("prime256v1");
  private readonly auth = randomBytes(16);
  readonly endpoint: string;

  constructor(endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString("hex")}`) {
    this.endpoint = endpoint;
    this.ecdh.generateKeys();
  }

  /** O que `PushSubscription.toJSON()` entrega ao painel. */
  subscription(): { endpoint: string; p256dh: string; auth: string } {
    return {
      endpoint: this.endpoint,
      p256dh: this.ecdh.getPublicKey().toString("base64url"),
      auth: this.auth.toString("base64url"),
    };
  }

  /** Decifra o corpo `aes128gcm` de um aviso e devolve o texto. */
  decrypt(body: Buffer): string {
    const salt = body.subarray(0, 16);
    const keyLength = body.readUInt8(20);
    const senderKey = body.subarray(21, 21 + keyLength);
    const sealed = body.subarray(21 + keyLength);
    const hmac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest();
    const shared = this.ecdh.computeSecret(senderKey);
    const info = Buffer.concat([
      Buffer.from("WebPush: info\0", "ascii"),
      this.ecdh.getPublicKey(),
      senderKey,
      Buffer.from([1]),
    ]);
    const ikm = hmac(hmac(this.auth, shared), info);
    const derive = (label: string, size: number) =>
      Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from(label, "ascii"), size));
    const decipher = createDecipheriv(
      "aes-128-gcm",
      derive("Content-Encoding: aes128gcm\0", 16),
      derive("Content-Encoding: nonce\0", 12),
    );
    decipher.setAuthTag(sealed.subarray(sealed.length - 16));
    const plain = Buffer.concat([
      decipher.update(sealed.subarray(0, sealed.length - 16)),
      decipher.final(),
    ]);
    // O último octeto é o delimitador 0x02 do registro final.
    if (plain[plain.length - 1] !== 2) throw new Error("Registro sem o delimitador final.");
    return plain.subarray(0, plain.length - 1).toString("utf8");
  }

  /** A notificação de um aviso enviado a este aparelho. */
  read(request: PushRequest): { title: string; body: string; path: string; tag: string } {
    return JSON.parse(this.decrypt(request.body));
  }
}

/** Serviço de notificação falso: guarda os pedidos e responde o status combinado. */
export class CapturingPush {
  readonly sent: PushRequest[] = [];
  /** Status da resposta, ou o erro a lançar, por pedido. O padrão é 201. */
  respond: (request: PushRequest) => number | Error = () => 201;

  readonly transport: PushTransport = async (request) => {
    this.sent.push(request);
    const answer = this.respond(request);
    if (answer instanceof Error) throw answer;
    return { status: answer };
  };

  /** Pedidos enviados ao endereço do aparelho. */
  to(device: FakeDevice): PushRequest[] {
    return this.sent.filter((request) => request.endpoint === device.endpoint);
  }
}

/** Partes do cabeçalho `Authorization: vapid t=..., k=...` (RFC 8292). */
export function readVapid(header: string | undefined) {
  const match = header?.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/);
  if (!match) throw new Error("Cabeçalho VAPID fora do formato.");
  const [, head = "", claims = "", signature = "", key = ""] = match;
  const json = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  const publicKey = Buffer.from(key, "base64url");
  const verified = verify(
    "sha256",
    Buffer.from(`${head}.${claims}`, "ascii"),
    {
      key: createPublicKey({
        format: "jwk",
        key: {
          kty: "EC",
          crv: "P-256",
          x: publicKey.subarray(1, 33).toString("base64url"),
          y: publicKey.subarray(33, 65).toString("base64url"),
        },
      }),
      dsaEncoding: "ieee-p1363",
    },
    Buffer.from(signature, "base64url"),
  );
  return {
    header: json(head) as { typ: string; alg: string },
    claims: json(claims) as { aud: string; exp: number; sub: string },
    key,
    verified,
  };
}
