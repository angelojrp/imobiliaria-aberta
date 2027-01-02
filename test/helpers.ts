import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import { type AppDeps, buildApp } from "../src/app.js";
import type { SmtpSettings } from "../src/auth/email-settings.js";
import type {
  Mailer,
  MailMessage,
  SmtpTransport,
  SmtpTransportFactory,
} from "../src/auth/mailer.js";
import { createNeighborhood, listNeighborhoods } from "../src/catalog/neighborhoods.js";
import { findCity } from "../src/catalog/places.js";
import { type Config, loadConfig } from "../src/config.js";
import type { GlobalCap } from "../src/contacts/form-guard.js";
import { createDb, type Database } from "../src/db/client.js";
import {
  accounts,
  appSettings,
  contacts,
  customers,
  demands,
  messageTemplates,
  neighborhoods,
  offers,
  partnerships,
  passkeys,
  properties,
  propertyAttributes,
  propertyAttributeValues,
  propertyOwners,
  propertyPhotos,
  propertySelections,
  searchAlerts,
  serviceHistory,
  serviceTasks,
  sessions,
  teamMembers,
  users,
  verifications,
  visits,
} from "../src/db/schema.js";
import type { MediaStorage } from "../src/media/storage.js";
import type { safeFetchJson, safePostJson } from "../src/net/safe-fetch.js";
import type { NewsPublicKeys } from "../src/news/trust.js";
import type { PushTransport } from "../src/push/service.js";
import type { Acceptance } from "../src/terms/terms.js";

export const TEST_BASE_URL = "https://imobiliaria-exemplo.test";
export const TEST_INSTALL_CODE = "codigo-de-teste-9876";

/** Versão em vigor da autorização do pedido do anúncio, para as linhas montadas à mão. */
export const CONSENT_VERSION = "contact-v2";
/** Versão em vigor da concordância da ficha de cliente (#487). */
export const CUSTOMER_CONSENT_VERSION = "customer-v1";

/**
 * Data `months` meses antes de `from`, no calendário. Num mês mais curto, para no último
 * dia, como `retentionCutoff` no banco: seis meses antes de 31/12 é 30/06, e não 01/07.
 */
export function monthsAgo(months: number, from = new Date()): Date {
  const date = new Date(from);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() - months);
  // O dia mudou: o mês de destino é mais curto. O dia 0 é o último do mês anterior.
  if (date.getUTCDate() !== day) date.setUTCDate(0);
  return date;
}

/** Aceite pronto, para gravar um pedido ou um alerta sem passar pelo formulário. */
export const accepted = (
  consentVersion = CONSENT_VERSION,
  consentAt = new Date(),
  retentionMonths = 6,
): Acceptance => ({ consentVersion, consentAt, retentionMonths });

/** Campo oculto `termo` da página: a versão e o prazo do termo mostrado (#482). */
export function termFrom(html: string): string {
  const match = html.match(/name="termo" value="([^"]+)"/);
  if (!match?.[1]) throw new Error("Página sem o termo do formulário.");
  return match[1];
}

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

/**
 * Conexão SMTP falsa: guarda cada mensagem com os dados usados. `fail` simula a
 * recusa do servidor com o código do nodemailer (ex.: EAUTH).
 */
export class CapturingTransport {
  readonly sent: { settings: SmtpSettings; message: MailMessage & { from: string } }[] = [];
  fail: string | undefined;

  readonly factory: SmtpTransportFactory = (settings): SmtpTransport => ({
    sendMail: async (message) => {
      if (this.fail) {
        throw Object.assign(new Error(`Falha simulada para ${message.to}`), { code: this.fail });
      }
      this.sent.push({ settings: { ...settings }, message });
    },
  });

  /** Último link enviado para o endereço, ou undefined. */
  lastLinkTo(email: string): URL | undefined {
    const item = this.sent.filter((entry) => entry.message.to === email).at(-1);
    const match = item?.message.text.match(/https?:\/\/\S+/);
    return match ? new URL(match[0]) : undefined;
  }
}

export async function createTestApp(
  overrides: Partial<Record<keyof Config, string | undefined>> = {},
  deps: {
    migrationError?: unknown;
    fetch?: typeof fetch;
    /** Busca de JSON de terceiros (#337); os testes do OAuth (#323) levam os endereços a dublês locais. */
    safeFetch?: typeof safeFetchJson;
    /** Envio ao integrador de redes sociais (#465); os testes passam um simulado. */
    safePostJson?: typeof safePostJson;
    /** Serviço de notificação falso dos avisos no celular (#234): guarda os pedidos. */
    pushTransport?: PushTransport;
    /** false: o mailer falso diz que não há e-mail de envio. */
    emailConfigured?: boolean;
    /** true: usa o envio real da configuração (createMailer), e não o mailer falso. */
    configMailer?: boolean;
    /** Conexão SMTP falsa; implica configMailer (o e-mail de envio real da aplicação). */
    smtpTransport?: SmtpTransportFactory;
    /** Recebe o log da aplicação (o nível vem de LOG_LEVEL). */
    logStream?: NodeJS.WritableStream;
    /**
     * Limpeza dos dados de terceiros disparada por requisição (ADR-011). Desligada
     * por padrão: os testes chamam purgeExpiredContacts com relógio controlado.
     */
    retention?: boolean;
    /** Teto global de pedidos do anúncio por hora (src/contacts/form-guard.ts). */
    contactCap?: GlobalCap;
    /** Resumo semanal disparado pelo acesso, com o relógio do teste; desligado por padrão. */
    weeklyDigest?: { clock: () => Date };
    /** Lembretes das tarefas disparados pelo acesso (#499); desligados por padrão. */
    taskReminders?: { clock: () => Date };
    /** Teto global de pedidos de proprietários por hora (#210). */
    ownerLeadCap?: GlobalCap;
    /** Teto global de alertas por hora (#175). */
    alertCap?: GlobalCap;
    /** Avisos do alerta disparados pelas respostas (#175); desligado por padrão. */
    alertDispatch?: boolean | { clock: () => Date };
    /** Aviso de mudança ao marketplace (#374); desligado por padrão. */
    marketplaceNotices?: AppDeps["marketplaceNotices"];
    /** Envio das postagens aprovadas (#465); desligado por padrão. */
    socialPosts?: AppDeps["socialPosts"];
    /** Novidades (#204): chaves públicas de teste e relógio. */
    news?: { keys?: NewsPublicKeys; clock?: () => Date };
    /** Envio das estatísticas anônimas disparado pelo acesso (#205); desligado por padrão. */
    installStats?: boolean | { clock: () => Date };
    /** Aviso à lista de imobiliárias disparado pelo acesso (#418); desligado por padrão. */
    agencyDirectory?: boolean | { clock: () => Date };
    /** Relógio da restauração do site de demonstração (ADR-017), com DEMO_MODE. */
    demo?: { clock?: () => Date };
    /** Armazenamento das mídias; por padrão, o da configuração (createStorage). */
    storage?: MediaStorage;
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
    MEDIA_DIR: mkdtempSync(join(tmpdir(), "imobiliaria-aberta-media-")),
    // Sem temas de fora, qualquer que seja o .env (#595).
    THEMES_DIR: undefined,
    THEMES_INSTALL: undefined,
    // Mídias no disco, qualquer que seja o .env; os testes do S3 passam testS3Env() (#448).
    MEDIA_STORAGE: undefined,
    S3_ENDPOINT: undefined,
    S3_REGION: undefined,
    S3_BUCKET: undefined,
    S3_ACCESS_KEY_ID: undefined,
    S3_SECRET_ACCESS_KEY: undefined,
    S3_PREFIX: undefined,
    // Sem consulta de versões pela rede; os testes de atualização passam um fetch falso.
    UPDATE_CHECK_URL: "",
    // Sem link do assistente por padrão; os testes dele passam a URL.
    UPDATE_WIZARD_URL: "",
    // Sem Novidades pela rede; os testes delas passam o endereço, o fetch e as chaves.
    NEWS_FEED_URL: "",
    // Sem estatísticas anônimas pela rede; os testes delas passam o endereço e o fetch.
    STATS_URL: "",
    // Sem lista pública de imobiliárias; os testes dela passam o endereço do serviço.
    AGENCY_DIRECTORY_URL: "",
    INSTALL_METHOD: undefined,
    // Prazo de guarda padrão; os testes da mudança de prazo passam o valor (#483).
    CONTACT_RETENTION_MONTHS: undefined,
    CUSTOMER_RETENTION_MONTHS: undefined,
    // Sem SMTP_* do ambiente: cada teste diz se a hospedagem define o e-mail de envio.
    SMTP_HOST: undefined,
    SMTP_USER: undefined,
    SMTP_PASSWORD: undefined,
    SMTP_FROM: undefined,
    ...overrides,
  });
  const { db, close } = createDb(config.DATABASE_URL);
  const {
    emailConfigured = true,
    configMailer = false,
    logStream,
    retention = false,
    weeklyDigest = false,
    taskReminders = false,
    alertDispatch = false,
    marketplaceNotices = false,
    socialPosts = false,
    installStats = false,
    agencyDirectory = false,
    ...appDeps
  } = deps;
  const mailer = new CapturingMailer(emailConfigured);
  const useConfig = configMailer || appDeps.smtpTransport !== undefined;
  const app = await buildApp(
    {
      config,
      db,
      retention,
      ...(useConfig ? {} : { mailer }),
      weeklyDigest,
      taskReminders,
      alertDispatch,
      marketplaceNotices,
      socialPosts,
      installStats,
      agencyDirectory,
      ...appDeps,
    },
    logStream ? { logStream } : {},
  );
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

/** Apaga imóveis, ofertas, fotos, campos adicionais, bairros, demandas, seleções, alertas e os contatos dos anúncios do banco de testes. */
export async function resetCatalogData(db: Database): Promise<void> {
  await db.delete(searchAlerts);
  await db.delete(visits);
  await db.delete(contacts);
  await db.delete(propertyOwners);
  await db.delete(demands);
  await db.delete(customers);
  await db.delete(propertySelections);
  await db.delete(messageTemplates);
  await db.delete(propertyPhotos);
  await db.delete(propertyAttributeValues);
  await db.delete(propertyAttributes);
  await db.delete(offers);
  await db.delete(properties);
  await db.delete(neighborhoods);
}

/**
 * Bairro da lista do dono (#176) com esse nome no município: o existente ou um
 * novo. Devolve o id. O município padrão é Porto Seguro (BA), 2925303.
 */
export async function seedNeighborhood(
  db: Database,
  name: string,
  options: { cityCode?: number; description?: string } = {},
): Promise<string> {
  const cityCode = options.cityCode ?? 2925303;
  const existing = (await listNeighborhoods(db)).find(
    (item) => item.cityCode === cityCode && item.name === name,
  );
  if (existing) return existing.id;
  const city = await findCity(db, cityCode);
  if (!city) throw new Error("município de teste fora da lista do IBGE");
  return createNeighborhood(db, city, { name, description: options.description ?? "" });
}

/**
 * Teste-sentinela do ADR-011 (§8): grava um contato, a ficha de cliente dele
 * (#487), com uma visita, uma demanda, o histórico (#498) e as tarefas (#499) deles, e o proprietário
 * de um imóvel (com uma tarefa), mais o corretor parceiro (#528) dos três, com textos
 * marcados por `marker`, para conferir que uma resposta pública não os leva.
 * Telefone de todos: 5511987654321.
 */
export async function seedThirdPartyData(
  db: Database,
  ids: { propertyId: string; offerId: string },
  marker: string,
): Promise<void> {
  const now = new Date();
  const customerId = randomUUID();
  await db.insert(customers).values({
    id: customerId,
    name: `Cliente ${marker}`,
    phone: "5511987654321",
    email: `cliente-${marker.toLowerCase()}@exemplo.test`,
    notes: `Ficha ${marker}`,
    consentVersion: CUSTOMER_CONSENT_VERSION,
    consentOn: now.toISOString().slice(0, 10),
    retentionMonths: 24,
    interactedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(visits).values({
    id: randomUUID(),
    propertyId: ids.propertyId,
    customerId,
    guestName: `Visitante ${marker}`,
    startsAt: now,
    status: "pending",
    feedback: `Retorno ${marker}`,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(demands).values({
    id: randomUUID(),
    customerId,
    purpose: "sale",
    cityCode: 2925303,
    notes: `Demanda ${marker}`,
    visibility: "marketplace",
    status: "active",
    createdAt: now,
    updatedAt: now,
  });
  // Sem ficha (#574): o nome e o contato ficam na própria demanda.
  await db.insert(demands).values({
    id: randomUUID(),
    purpose: "sale",
    cityCode: 2925303,
    clientName: `Procura ${marker}`,
    clientContact: "5511987654321",
    notes: `Observação da procura ${marker}`,
    visibility: "marketplace",
    status: "active",
    createdAt: now,
    updatedAt: now,
  });
  const contactId = randomUUID();
  await db.insert(contacts).values({
    id: contactId,
    customerId,
    offerId: ids.offerId,
    kind: "visit",
    period: "morning",
    name: `Nome ${marker}`,
    phone: "5511987654321",
    email: `${marker.toLowerCase()}@exemplo.test`,
    message: `Mensagem ${marker}`,
    origin: "qr",
    status: "new",
    consentVersion: CONSENT_VERSION,
    consentAt: now,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(serviceHistory).values([
    { id: randomUUID(), contactId, kind: "note", note: `Nota ${marker}`, createdAt: now },
    { id: randomUUID(), customerId, kind: "note", note: `Nota da ficha ${marker}`, createdAt: now },
  ]);
  const task = { dueAt: now, createdAt: now };
  await db.insert(serviceTasks).values([
    { ...task, id: randomUUID(), contactId, text: `Tarefa ${marker}` },
    { ...task, id: randomUUID(), customerId, text: `Tarefa da ficha ${marker}` },
    { ...task, id: randomUUID(), propertyId: ids.propertyId, text: `Tarefa do imóvel ${marker}` },
  ]);
  await db.insert(propertyOwners).values({
    propertyId: ids.propertyId,
    name: `Proprietário ${marker}`,
    phone: "5511987654321",
    email: `dono-${marker.toLowerCase()}@exemplo.test`,
    notes: `Observação ${marker}`,
    createdAt: now,
    updatedAt: now,
  });
  const partner = {
    name: `Parceiro ${marker}`,
    creci: `CRECI ${marker}`,
    phone: "5511987654321",
    shareBp: 5000,
    notes: `Combinado ${marker}`,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(partnerships).values([
    { ...partner, id: randomUUID(), propertyId: ids.propertyId },
    { ...partner, id: randomUUID(), contactId },
    { ...partner, id: randomUUID(), customerId },
  ]);
}

/** Confere que o corpo não leva nada gravado por seedThirdPartyData. */
export function expectNoThirdPartyData(body: string, marker: string): void {
  expect(body).not.toContain(marker);
  expect(body).not.toContain(marker.toLowerCase());
  expect(body).not.toContain("987654321");
}
