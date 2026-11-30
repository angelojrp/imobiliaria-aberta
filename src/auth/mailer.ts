import type { FastifyBaseLogger } from "fastify";
import nodemailer from "nodemailer";
import type { Config } from "../config.js";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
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

/** As quatro variáveis obrigatórias do SMTP estão definidas (a porta tem padrão). */
export function smtpConfigured(config: Config): boolean {
  const { SMTP_HOST, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = config;
  return Boolean(SMTP_HOST && SMTP_USER && SMTP_PASSWORD && SMTP_FROM);
}

/**
 * Cria o envio por SMTP autenticado. Porta 465: TLS desde a conexão; outras
 * portas (587): STARTTLS obrigatório. O SMTP é opcional (ADR-003): sem ele, o
 * desenvolvimento registra a mensagem no log e a produção não envia nada.
 */
export function createMailer(config: Config, log: FastifyBaseLogger): Mailer {
  if (!smtpConfigured(config)) {
    if (config.NODE_ENV === "production") return createDisabledMailer(log);
    return createDevelopmentMailer(log);
  }
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = config;
  const transport = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    requireTLS: SMTP_PORT !== 465,
    auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
  });
  return {
    async send(message) {
      await transport.sendMail({ from: SMTP_FROM, ...message });
    },
    isConfigured: () => true,
  };
}

/**
 * Produção sem SMTP: a mensagem é descartada. O log registra só o aviso, nunca o
 * texto, porque ele leva o link de acesso.
 */
function createDisabledMailer(log: FastifyBaseLogger): Mailer {
  log.warn(
    "E-mail de envio não configurado: sem link de acesso nem recuperação por e-mail. Defina SMTP_HOST, SMTP_USER, SMTP_PASSWORD e SMTP_FROM.",
  );
  return {
    async send() {
      log.warn("E-mail de envio não configurado: mensagem não enviada");
    },
    isConfigured: () => false,
  };
}

/**
 * Só para desenvolvimento local: escreve a mensagem no log, inclusive o link.
 * Nunca é usado em produção (createMailer usa o envio desligado).
 */
function createDevelopmentMailer(log: FastifyBaseLogger): Mailer {
  return {
    async send(message) {
      log.warn({ subject: message.subject, text: message.text }, "SMTP não configurado: e-mail");
    },
    isConfigured: () => false,
  };
}
