import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../src/app.js";
import type { Mailer, MailMessage } from "../src/auth/mailer.js";
import { type Config, loadConfig } from "../src/config.js";
import { createDb, type Database } from "../src/db/client.js";
import {
  accounts,
  appSettings,
  offers,
  passkeys,
  properties,
  propertyAttributes,
  propertyAttributeValues,
  propertyPhotos,
  sessions,
  teamMembers,
  users,
  verifications,
} from "../src/db/schema.js";

export const TEST_BASE_URL = "https://imobiliaria-exemplo.test";
export const TEST_INSTALL_CODE = "codigo-de-teste-9876";

export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("Defina TEST_DATABASE_URL (veja .env.example).");
  return url;
}

/** Mailer falso: guarda as mensagens em vez de enviar. */
export class CapturingMailer implements Mailer {
  readonly messages: MailMessage[] = [];

  /** configured = false simula a instalação sem e-mail de envio (as mensagens são guardadas igual). */
  constructor(private readonly configured = true) {}

  isConfigured(): boolean {
    return this.configured;
  }

  async send(message: MailMessage): Promise<void> {
    this.messages.push(message);
  }

  /** Último link enviado para o endereço, ou undefined. */
  lastLinkTo(email: string): URL | undefined {
    const message = this.messages.filter((item) => item.to === email).at(-1);
    const match = message?.text.match(/https?:\/\/\S+/);
    return match ? new URL(match[0]) : undefined;
  }
}

export async function createTestApp(
  overrides: Partial<Record<keyof Config, string | undefined>> = {},
  deps: {
    migrationError?: unknown;
    fetch?: typeof fetch;
    /** false: o mailer falso diz que não há e-mail de envio. */
    emailConfigured?: boolean;
    /** true: usa o envio real da configuração (createMailer), e não o mailer falso. */
    configMailer?: boolean;
  } = {},
) {
  const config = loadConfig({
    ...process.env,
    DATABASE_URL: testDatabaseUrl(),
    LOG_LEVEL: "silent",
    BASE_URL: TEST_BASE_URL,
    AUTH_SECRET: "test-secret-0123456789abcdef0123456789",
    INSTALL_CODE: TEST_INSTALL_CODE,
    TRUST_PROXY: "",
    // Cada aplicação de teste grava fotos num diretório temporário próprio.
    MEDIA_DIR: mkdtempSync(join(tmpdir(), "ore-media-")),
    // Sem consulta de versões pela rede; os testes de atualização passam um fetch falso.
    UPDATE_CHECK_URL: "",
    ...overrides,
  });
  const { db, close } = createDb(config.DATABASE_URL);
  const { emailConfigured = true, configMailer = false, ...appDeps } = deps;
  const mailer = new CapturingMailer(emailConfigured);
  const app = await buildApp({ config, db, ...(configMailer ? {} : { mailer }), ...appDeps });
  app.addHook("onClose", async () => close());
  return { app, db, mailer, config };
}

/** Apaga usuários, sessões, passkeys e a marca de instalação do banco de testes. */
export async function resetAuthData(db: Database): Promise<void> {
  await db.delete(passkeys);
  await db.delete(sessions);
  await db.delete(accounts);
  await db.delete(verifications);
  await db.delete(users);
  await db.delete(appSettings);
  await db.delete(teamMembers);
}

/** Apaga imóveis, ofertas, fotos e campos adicionais do banco de testes. */
export async function resetCatalogData(db: Database): Promise<void> {
  await db.delete(propertyPhotos);
  await db.delete(propertyAttributeValues);
  await db.delete(propertyAttributes);
  await db.delete(offers);
  await db.delete(properties);
}
