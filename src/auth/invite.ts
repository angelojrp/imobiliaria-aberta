import type { FastifyBaseLogger } from "fastify";
import type { Mailer, MailMessage } from "./mailer.js";
import { normalizeEmail } from "./users.js";

/**
 * Convite para o painel (#274): um e-mail próprio, sem token. Ele diz quem
 * convidou e leva a /entrar, onde a pessoa pede o link de acesso na hora. Por
 * isso o convite não vence, e o prazo curto do link de acesso não muda.
 */

export interface Invitation {
  /** E-mail, nome e quem convidou, como estão no cadastro de usuários. */
  to: string;
  name: string;
  inviterName: string;
  siteName: string;
  baseUrl: string;
}

/** Nome numa linha só: um nome com quebra de linha não acrescenta texto ao e-mail. */
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

export function invitationMessage(invitation: Invitation): MailMessage {
  const siteName = oneLine(invitation.siteName);
  return {
    to: normalizeEmail(invitation.to),
    subject: `Convite para o painel de ${siteName}`,
    text: [
      `Olá, ${oneLine(invitation.name)}.`,
      "",
      `${oneLine(invitation.inviterName)} criou um acesso para você no painel de ${siteName}.`,
      "",
      "Para entrar, abra a página abaixo e digite este e-mail. O link de acesso chega na hora.",
      "",
      new URL("/entrar", invitation.baseUrl).toString(),
      "",
      "Este convite não vence. Se você não conhece quem convidou, ignore este e-mail.",
    ].join("\n"),
  };
}

/** Envia o convite. A falha vai para o log só com o tipo e o código: a mensagem do SMTP traz o endereço. */
export async function sendInvitation(
  mailer: Mailer,
  log: FastifyBaseLogger,
  invitation: Invitation,
): Promise<boolean> {
  try {
    await mailer.send(invitationMessage(invitation));
    return true;
  } catch (error) {
    const { name, code } = error as { name?: string; code?: string };
    log.error({ error: name, code }, "falha ao enviar o convite");
    return false;
  }
}
