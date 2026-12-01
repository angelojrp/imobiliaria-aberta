import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";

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

// Parâmetros fixos da derivação e da cifra. Mudar qualquer um exige um formato novo (v2).
const FORMAT = "v1";
const HKDF_SALT = "open-real-estate";
const HKDF_INFO = "smtp-password";
const AAD = Buffer.from(`open-real-estate:${EMAIL_SETTINGS_KEY}:${FORMAT}`);
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Chave AES-256 derivada do AUTH_SECRET (HKDF-SHA256). */
function deriveKey(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, HKDF_SALT, HKDF_INFO, 32));
}

/** Cifra a senha com AES-256-GCM e um IV aleatório: `v1.<iv>.<tag>.<cifra>` em base64url. */
export function encryptSecret(plain: string, secret: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(secret), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(AAD);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [FORMAT, iv, cipher.getAuthTag(), data]
    .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
    .join(".");
}

/**
 * Decifra a senha. Devolve null se o valor estiver corrompido ou se o
 * AUTH_SECRET mudou: a autenticação do GCM falha e o painel pede a senha de novo.
 */
export function decryptSecret(value: string, secret: string): string | null {
  const [format, iv, tag, data, ...rest] = value.split(".");
  if (format !== FORMAT || !iv || !tag || data === undefined || rest.length > 0) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      deriveKey(secret),
      Buffer.from(iv, "base64url"),
      { authTagLength: TAG_BYTES },
    );
    decipher.setAAD(AAD);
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
