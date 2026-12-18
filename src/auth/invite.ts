import type { FastifyBaseLogger } from "fastify";
import { INVITE_TTL_DAYS } from "./invite-link.js";
import type { Mailer, MailMessage } from "./mailer.js";
import { normalizeEmail } from "./users.js";

/**
 * Convite para o painel (#274): um e-mail próprio, sem token. Ele diz quem
 * convidou e leva a /entrar, onde a pessoa pede o link de acesso na hora. Por
 * isso o convite não vence, e o prazo curto do link de acesso não muda.
 *
 * Com a entrada só pelo provedor de identidade (#414), não há link de acesso: o
 * convite leva um token de uso único (invite-link.ts), que liga a conta do
 * provedor ao acesso.
 */

export interface Invitation {
  /** E-mail, nome e quem convidou, como estão no cadastro de usuários. */
  to: string;
  name: string;
  inviterName: string;
  siteName: string;
  baseUrl: string;
  /** Entrada só pelo provedor de identidade: o nome dele e o token do convite. */
  provider?: { name: string; token: string } | undefined;
}

/** Página em que a pessoa aceita o convite com a conta do provedor (#414). */
export const INVITE_PATH = "/entrar/convite";

/** Nome numa linha só: um nome com quebra de linha não acrescenta texto ao e-mail. */
const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

export function invitationMessage(invitation: Invitation): MailMessage {
  const siteName = oneLine(invitation.siteName);
  const { provider } = invitation;
  const how = provider
    ? [
        `Para aceitar, abra o endereço abaixo e entre com a sua conta ${oneLine(provider.name)}. É com ela que você vai entrar no painel.`,
        "",
        `${new URL(INVITE_PATH, invitation.baseUrl)}?${new URLSearchParams({ token: provider.token })}`,
        "",
        `Este convite é só seu: não o encaminhe. Ele vale por ${INVITE_TTL_DAYS} dias e só pode ser usado uma vez. Se você não conhece quem convidou, ignore este e-mail.`,
      ]
    : [
        "Para entrar, abra a página abaixo e digite este e-mail. O link de acesso chega na hora.",
        "",
        new URL("/entrar", invitation.baseUrl).toString(),
        "",
        "Este convite não vence. Se você não conhece quem convidou, ignore este e-mail.",
      ];
  return {
    to: normalizeEmail(invitation.to),
    subject: `Convite para o painel de ${siteName}`,
    text: [
      `Olá, ${oneLine(invitation.name)}.`,
      "",
      `${oneLine(invitation.inviterName)} criou um acesso para você no painel de ${siteName}.`,
      "",
      ...how,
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
