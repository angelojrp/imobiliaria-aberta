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
}

/**
 * Cria o envio por SMTP autenticado. Porta 465: TLS desde a conexão; outras
 * portas (587): STARTTLS obrigatório. Sem SMTP configurado, só o ambiente de
 * desenvolvimento segue, registrando no log que um e-mail seria enviado.
 */
export function createMailer(config: Config, log: FastifyBaseLogger): Mailer {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = config;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASSWORD || !SMTP_FROM) {
    if (config.NODE_ENV === "production") {
      throw new Error(
        "Configure SMTP_HOST, SMTP_USER, SMTP_PASSWORD e SMTP_FROM: o acesso ao painel depende do link por e-mail.",
      );
    }
    return createDevelopmentMailer(log);
  }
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
  };
}

/**
 * Só para desenvolvimento local: escreve a mensagem no log, inclusive o link.
 * Nunca é usado em produção (createMailer exige SMTP).
 */
function createDevelopmentMailer(log: FastifyBaseLogger): Mailer {
  return {
    async send(message) {
      log.warn({ subject: message.subject, text: message.text }, "SMTP não configurado: e-mail");
    },
  };
}
