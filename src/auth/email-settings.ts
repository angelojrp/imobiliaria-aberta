import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";
import { deriveKey, HKDF_SALT, LEGACY_HKDF_SALT } from "./derived-keys.js";

/**
 * Configuração do e-mail de envio feita pelo painel (issue #107), guardada numa
 * linha de app_settings. A senha vai cifrada com AES-256-GCM, com a chave
 * derivada do AUTH_SECRET por HKDF: quem lê o banco sem o AUTH_SECRET não lê a senha.
 */
export const EMAIL_SETTINGS_KEY = "email.smtp";

/** Portas aceitas: 465 (TLS desde a conexão) e 587 (STARTTLS obrigatório). */
export const SMTP_PORTS = [465, 587] as const;
export type SmtpPort = (typeof SMTP_PORTS)[number];

export function isSmtpPort(value: number): value is SmtpPort {
  return (SMTP_PORTS as readonly number[]).includes(value);
}

/** Dados completos de um SMTP autenticado, com a senha em claro (só em memória). */
export interface SmtpSettings {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
}

/** Linha gravada: os dados visíveis e a senha cifrada. */
export interface StoredEmailSettings {
  host: string;
  port: SmtpPort;
  user: string;
  from: string;
  /** Senha cifrada (formato de encryptSecret). */
  password: string;
}

// Parâmetros fixos da derivação e da cifra. Mudar qualquer um exige um formato novo.
// O v1 usava o nome antigo do projeto no salt e no AAD (ADR-015); desde a #327 o
// valor novo sai em v2, e o v1 já gravado continua sendo lido até ser salvo de novo.
const HKDF_INFO = "smtp-password";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Formato atual: o que encryptSecret grava. */
const FORMAT = "v2";
const CIPHERS: Record<string, { salt: string; aad: Buffer }> = {
  v2: { salt: HKDF_SALT, aad: Buffer.from(`imobiliaria-aberta:${EMAIL_SETTINGS_KEY}:v2`) },
  v1: { salt: LEGACY_HKDF_SALT, aad: Buffer.from(`open-real-estate:${EMAIL_SETTINGS_KEY}:v1`) },
};

/** Cifra a senha com AES-256-GCM e um IV aleatório: `v2.<iv>.<tag>.<cifra>` em base64url. */
export function encryptSecret(plain: string, secret: string): string {
  const { salt, aad } = CIPHERS[FORMAT] as { salt: string; aad: Buffer };
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(secret, HKDF_INFO, salt), iv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(aad);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [FORMAT, iv, cipher.getAuthTag(), data]
    .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
    .join(".");
}

/**
 * Decifra a senha, em v2 ou no v1 anterior à #327. Devolve null se o valor
 * estiver corrompido ou se o AUTH_SECRET mudou: a autenticação do GCM falha e o
 * painel pede a senha de novo.
 */
export function decryptSecret(value: string, secret: string): string | null {
  const [format, iv, tag, data, ...rest] = value.split(".");
  const params = format && Object.hasOwn(CIPHERS, format) ? CIPHERS[format] : undefined;
  if (!params || !iv || !tag || data === undefined || rest.length > 0) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      deriveKey(secret, HKDF_INFO, params.salt),
      Buffer.from(iv, "base64url"),
      { authTagLength: TAG_BYTES },
    );
    decipher.setAAD(params.aad);
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]);
    return plain.toString("utf8");
  } catch {
    return null;
  }
}

/** Interpreta a linha gravada; um valor que não tem o formato esperado é ignorado. */
export function parseStoredEmailSettings(json: string): StoredEmailSettings | null {
  try {
    const value = JSON.parse(json) as Partial<StoredEmailSettings>;
    const { host, port, user, from, password } = value;
    if (
      typeof host !== "string" ||
      typeof port !== "number" ||
      !isSmtpPort(port) ||
      typeof user !== "string" ||
      typeof from !== "string" ||
      typeof password !== "string"
    ) {
      return null;
    }
    return { host, port, user, from, password };
  } catch {
    return null;
  }
}

/** Configuração gravada pelo painel, ou null. */
export async function readEmailSettings(db: Database): Promise<StoredEmailSettings | null> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, EMAIL_SETTINGS_KEY))
    .limit(1);
  return row ? parseStoredEmailSettings(row.value) : null;
}

/** Grava a configuração com a senha cifrada e devolve a linha gravada. */
export async function writeEmailSettings(
  db: Database,
  settings: SmtpSettings,
  secret: string,
): Promise<StoredEmailSettings> {
  if (!isSmtpPort(settings.port)) throw new Error("Porta SMTP não aceita.");
  const stored: StoredEmailSettings = {
    host: settings.host,
    port: settings.port,
    user: settings.user,
    from: settings.from,
    password: encryptSecret(settings.password, secret),
  };
  const value = JSON.stringify(stored);
  await db
    .insert(appSettings)
    .values({ key: EMAIL_SETTINGS_KEY, value })
    .onDuplicateKeyUpdate({ set: { value } });
  return stored;
}
