import type { FastifyBaseLogger } from "fastify";
import nodemailer from "nodemailer";
import type { Config } from "../config.js";
import type { Database } from "../db/client.js";
import {
  decryptSecret,
  readEmailSettings,
  type SmtpPort,
  type SmtpSettings,
  type StoredEmailSettings,
  writeEmailSettings,
} from "./email-settings.js";

export interface MailMessage {
  to: string;
  subject: string;
  /** Texto simples: sempre presente, também como alternativa ao HTML. */
  text: string;
  /** Versão com a marca do site, só nas mensagens que a têm (#167). */
  html?: string | undefined;
  /**
   * Convite de calendário (.ics) da visita (#169). O nodemailer o envia como a
   * parte text/calendar e como anexo, que os aplicativos de e-mail mostram como evento.
   */
  icalEvent?: { method: "PUBLISH"; filename: string; content: string } | undefined;
  /**
   * Cabeçalhos a mais, como o descadastro de um clique do alerta (#175):
   * `List-Unsubscribe` e `List-Unsubscribe-Post` (RFC 8058).
   */
  headers?: Record<string, string> | undefined;
}

/** Envio de e-mail. Os testes usam uma implementação que só guarda as mensagens. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
  /**
   * O e-mail de envio está configurado: o link de acesso e a recuperação por
   * e-mail funcionam. Sem ele, o painel avisa o dono e o /entrar só oferece a passkey.
   */
  isConfigured(): boolean;
}

declare module "fastify" {
  interface FastifyInstance {
    /** Envio de e-mail da aplicação, decorado em buildApp. */
    mailer: Mailer;
  }
}

/** Conexão SMTP que envia uma mensagem. Os testes passam uma que só guarda as mensagens. */
export interface SmtpTransport {
  sendMail(message: MailMessage & { from: string }): Promise<unknown>;
}

/** Cria a conexão SMTP a partir dos dados; o padrão é o nodemailer. */
export type SmtpTransportFactory = (settings: SmtpSettings) => SmtpTransport;

/** Tempo máximo de um envio, do início da conexão ao fim da mensagem. */
export const SMTP_TIMEOUT_MS = 30_000;

/**
 * SMTP autenticado pelo nodemailer. Porta 465: TLS desde a conexão; 587:
 * STARTTLS obrigatório. Os tempos limite evitam que um servidor que não
 * responde prenda a requisição.
 */
export const nodemailerTransport: SmtpTransportFactory = (settings) =>
  nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.port === 465,
    requireTLS: settings.port !== 465,
    auth: { user: settings.user, pass: settings.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

/** As quatro variáveis obrigatórias do SMTP estão definidas (a porta tem padrão). */
export function smtpConfigured(config: Config): boolean {
  const { SMTP_HOST, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = config;
  return Boolean(SMTP_HOST && SMTP_USER && SMTP_PASSWORD && SMTP_FROM);
}

/**
 * De onde vem o e-mail de envio: das variáveis SMTP_* da hospedagem (têm
 * precedência), da tela do painel, ou de lugar nenhum.
 */
export type EmailSource = "hosting" | "panel" | "none";

/** Situação do e-mail de envio para a tela do painel. Nunca leva a senha. */
export interface EmailStatus {
  source: EmailSource;
  /** Servidor, porta, usuário e remetente em uso ou gravados pelo painel. */
  settings?: { host: string; port: number; user: string; from: string };
  /** Há senha guardada e legível com o AUTH_SECRET atual. */
  passwordSet: boolean;
  /** Há configuração gravada cuja senha não abre com o AUTH_SECRET atual. */
  passwordUnreadable: boolean;
}

/** Erro de envio com o código do nodemailer (ex.: EAUTH, ETIMEDOUT), sem a mensagem. */
export class SmtpError extends Error {
  constructor(
    readonly code: string,
    readonly responseCode?: number,
  ) {
    super(`Falha no envio SMTP (${code})`);
    this.name = "SmtpError";
  }
}

/** Envia com tempo limite e converte qualquer falha em SmtpError, sem a mensagem original. */
async function sendWithTimeout(
  transport: SmtpTransport,
  message: MailMessage & { from: string },
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SmtpError("ETIMEDOUT")), SMTP_TIMEOUT_MS);
  });
  try {
    await Promise.race([transport.sendMail(message), timeout]);
  } catch (error) {
    if (error instanceof SmtpError) throw error;
    // A mensagem do servidor pode trazer endereços ou a resposta do SMTP: só o código segue.
    const { code, responseCode } = (error ?? {}) as { code?: unknown; responseCode?: unknown };
    throw new SmtpError(
      typeof code === "string" ? code : "EUNKNOWN",
      typeof responseCode === "number" ? responseCode : undefined,
    );
  } finally {
    clearTimeout(timer);
  }
}

export interface MailerDeps {
  config: Config;
  log: FastifyBaseLogger;
  /** Banco com a configuração gravada pelo painel. */
  db: Database;
  /** Conexão SMTP; o padrão é o nodemailer. */
  transport?: SmtpTransportFactory;
}

/**
 * E-mail de envio da aplicação (ADR-003). O SMTP é opcional: sem ele, o
 * desenvolvimento registra a mensagem no log e a produção não envia nada.
 *
 * Com as variáveis SMTP_* completas, elas valem e a tela do painel fica só
 * para leitura. Sem elas, vale a configuração gravada pelo painel, lida em
 * load() e trocada em memória por save(): o link de acesso passa a funcionar
 * sem reiniciar a aplicação.
 */
export class AppMailer implements Mailer {
  private readonly config: Config;
  private readonly log: FastifyBaseLogger;
  private readonly db: Database;
  private readonly transport: SmtpTransportFactory;
  private readonly hosting: SmtpSettings | null;
  /** Configuração gravada pelo painel (senha cifrada). */
  private stored: StoredEmailSettings | null = null;
  /** Configuração do painel com a senha decifrada, se ela abriu com o AUTH_SECRET atual. */
  private panel: SmtpSettings | null = null;

  constructor({ config, log, db, transport = nodemailerTransport }: MailerDeps) {
    this.config = config;
    this.log = log;
    this.db = db;
    this.transport = transport;
    const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = config;
    this.hosting =
      SMTP_HOST && SMTP_USER && SMTP_PASSWORD && SMTP_FROM
        ? {
            host: SMTP_HOST,
            port: SMTP_PORT,
            user: SMTP_USER,
            password: SMTP_PASSWORD,
            from: SMTP_FROM,
          }
        : null;
  }

  /** Lê a configuração do painel. Sem banco (modo de manutenção), segue sem ela. */
  async load(): Promise<void> {
    if (!this.hosting) {
      try {
        this.useStored(await readEmailSettings(this.db));
      } catch (error) {
        const { name } = error as { name?: string };
        this.log.warn({ error: name }, "e-mail de envio: configuração do painel não lida");
      }
      if (this.stored && !this.panel) {
        this.log.warn(
          "E-mail de envio: a senha gravada não abre com o AUTH_SECRET atual. Informe a senha de novo em Painel › Configurações › E-mails e avisos.",
        );
      }
    }
    if (!this.isConfigured() && this.config.NODE_ENV === "production") {
      this.log.warn(
        "E-mail de envio não configurado: o cliente não recebe confirmação, o corretor não recebe aviso e o link de acesso não sai. Configure em Painel › Configurações › E-mails e avisos ou defina SMTP_HOST, SMTP_USER, SMTP_PASSWORD e SMTP_FROM.",
      );
    }
  }

  private useStored(stored: StoredEmailSettings | null): void {
    this.stored = stored;
    const password = stored ? decryptSecret(stored.password, this.config.AUTH_SECRET) : null;
    this.panel =
      stored && password !== null
        ? { host: stored.host, port: stored.port, user: stored.user, from: stored.from, password }
        : null;
  }

  private active(): SmtpSettings | null {
    return this.hosting ?? this.panel;
  }

  isConfigured(): boolean {
    return this.active() !== null;
  }

  source(): EmailSource {
    if (this.hosting) return "hosting";
    return this.panel ? "panel" : "none";
  }

  status(): EmailStatus {
    if (this.hosting) {
      const { host, port, user, from } = this.hosting;
      return {
        source: "hosting",
        settings: { host, port, user, from },
        passwordSet: true,
        passwordUnreadable: false,
      };
    }
    const stored = this.stored;
    return {
      source: this.source(),
      ...(stored
        ? {
            settings: {
              host: stored.host,
              port: stored.port,
              user: stored.user,
              from: stored.from,
            },
          }
        : {}),
      passwordSet: this.panel !== null,
      passwordUnreadable: stored !== null && this.panel === null,
    };
  }

  /**
   * Senha gravada pelo painel, para o campo "só de escrita" deixado em branco.
   * Só vale para o mesmo servidor e usuário: trocar um deles exige digitar a
   * senha, para a gravada não ser enviada a outro servidor.
   */
  storedPassword(host: string, user: string): string | null {
    const panel = this.panel;
    if (!panel || panel.host !== host || panel.user !== user) return null;
    return panel.password;
  }

  async send(message: MailMessage): Promise<void> {
    const settings = this.active();
    if (settings) {
      await sendWithTimeout(this.transport(settings), { from: settings.from, ...message });
      return;
    }
    if (this.config.NODE_ENV === "production") {
      // O texto leva o link de acesso: em produção, nunca vai para o log.
      this.log.warn("E-mail de envio não configurado: mensagem não enviada");
      return;
    }
    // Só para desenvolvimento local: a mensagem, inclusive o link, vai para o log.
    this.log.warn({ subject: message.subject, text: message.text }, "SMTP não configurado: e-mail");
  }

  /** Envia uma mensagem com os dados informados, ainda não gravados. Falha com SmtpError. */
  async sendWith(settings: SmtpSettings, message: MailMessage): Promise<void> {
    await sendWithTimeout(this.transport(settings), { from: settings.from, ...message });
  }

  /**
   * Grava a configuração do painel e passa a usá-la na hora. Só depois do envio
   * de teste. Com as SMTP_* definidas, a hospedagem tem precedência e nada é gravado.
   */
  async save(settings: SmtpSettings & { port: SmtpPort }): Promise<void> {
    if (this.hosting) throw new Error("E-mail de envio definido pela hospedagem.");
    const stored = await writeEmailSettings(this.db, settings, this.config.AUTH_SECRET);
    this.stored = stored;
    this.panel = { ...settings };
  }
}

/** Cria o e-mail de envio e lê a configuração gravada pelo painel. */
export async function createMailer(deps: MailerDeps): Promise<AppMailer> {
  const mailer = new AppMailer(deps);
  await mailer.load();
  return mailer;
}
