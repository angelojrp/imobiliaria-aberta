import { and, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Mailer } from "../auth/mailer.js";
import { type LocationData, publicLocation } from "../catalog/model.js";
import type { ReplyContact } from "../contacts/confirmation.js";
import { eraseLink } from "../contacts/notify.js";
import type { Database } from "../db/client.js";
import { teamMembers } from "../db/schema.js";
import { contrastColor, formatWhatsapp, type SiteIdentity } from "../site/settings.js";
import { locationText } from "../views/catalog.js";
import { logoImage } from "../views/images.js";
import { IDENTITY_PREFIX } from "../views/site.js";
import { buildCalendar } from "./ical.js";
import { firstName, visitEnd } from "./model.js";

/**
 * Convite da visita ao interessado (#169, ADR-011 §6 e §8): e-mail fixo, sem
 * IA, com dia, hora, imóvel, a localização permitida pela precisão do anúncio,
 * o nome e o telefone públicos de quem acompanha, o .ics da visita e o link
 * "Apagar meus dados". Sai só para o contato do site que deixou e-mail. O
 * horário escolhido no anúncio (#495) usa o mesmo e-mail: o corretor confirma,
 * com o .ics, ou propõe outro horário, sem o .ics, porque ainda não vale.
 */

/** O que aconteceu com a visita. */
export type InviteKind = "scheduled" | "rescheduled" | "confirmed" | "proposed";

const HEADLINES: Record<InviteKind, string> = {
  scheduled: "Sua visita está marcada",
  rescheduled: "Sua visita foi remarcada",
  confirmed: "Sua visita está confirmada",
  proposed: "Novo horário proposto para a sua visita",
};
const SUBJECTS: Record<InviteKind, string> = {
  scheduled: "Visita marcada",
  rescheduled: "Visita remarcada",
  confirmed: "Visita confirmada",
  proposed: "Novo horário proposto",
};

export interface InviteInput {
  identity: SiteIdentity;
  /** Endereço público do site: os links do e-mail são absolutos. */
  baseUrl: string;
  visitId: string;
  sequence: number;
  startsAt: Date;
  durationMinutes: number;
  /** Nome do interessado (só o primeiro vai no texto). */
  name: string;
  property: { title: string } & LocationData;
  /** Quem acompanha a visita, com o telefone público. */
  agent: ReplyContact;
  kind: InviteKind;
  /** Link "Apagar meus dados" do contato. */
  eraseUrl: string;
}

export interface InviteEmail {
  subject: string;
  text: string;
  html: string;
  /** Arquivo .ics da visita (METHOD:PUBLISH); null no horário só proposto. */
  calendar: string | null;
}

const dayFormat = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "America/Sao_Paulo",
});
const timeFormat = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Sao_Paulo",
});

/** "quinta-feira, 03/12/2026". */
export function visitDayText(date: Date): string {
  return dayFormat.format(date);
}

/** "10:00". */
export function visitTimeText(date: Date): string {
  return timeFormat.format(date);
}

/**
 * Quem acompanha, como aparece ao interessado: a pessoa da Equipe ligada ao
 * usuário, se ela está visível no site; senão, o próprio site e o telefone dele.
 */
export async function publicAgent(
  db: Database,
  agentUserId: string | null,
  identity: SiteIdentity,
): Promise<ReplyContact> {
  if (agentUserId !== null) {
    const [member] = await db
      .select({ name: teamMembers.name, whatsapp: teamMembers.whatsapp })
      .from(teamMembers)
      .where(and(eq(teamMembers.userId, agentUserId), eq(teamMembers.isPublic, true)))
      .limit(1);
    if (member) return { name: member.name, phone: member.whatsapp };
  }
  return { name: identity.name, phone: identity.whatsapp ?? identity.phone };
}

function agentLine(agent: ReplyContact): string {
  return agent.phone ? `${agent.name}, pelo telefone ${formatWhatsapp(agent.phone)}` : agent.name;
}

/** O que fazer com a mensagem: guardar o convite ou responder à proposta. */
function nextStepText(input: InviteInput): string {
  return input.kind === "proposed"
    ? `O corretor não pode no horário pedido e propõe este. Ele ainda não está confirmado: responda a ${agentLine(input.agent)}.`
    : "O convite de agenda vai anexo: abra-o para guardar a visita no seu calendário.";
}

function facts(input: InviteInput): [string, string][] {
  const place = locationText(publicLocation(input.property));
  return [
    ["Dia", visitDayText(input.startsAt)],
    ["Hora", `${visitTimeText(input.startsAt)} (horário de Brasília)`],
    ["Imóvel", input.property.title],
    ...(place ? ([["Local", place]] as [string, string][]) : []),
    ["Quem acompanha", agentLine(input.agent)],
  ];
}

function footer(input: InviteInput): string[] {
  return [
    `Esta é uma mensagem automática do site de ${input.identity.name}. Ela não foi escrita por uma pessoa: quem acompanha a visita é ${input.agent.name}.`,
    "Você recebeu este e-mail porque pediu uma visita a este imóvel. Se não foi você, ou se quiser apagar seus dados, use o link abaixo.",
  ];
}

function textVersion(input: InviteInput): string {
  const absolute = (path: string) => new URL(path, input.baseUrl).href;
  return [
    `Olá, ${firstName(input.name)}!`,
    "",
    `${HEADLINES[input.kind]} com ${input.identity.name}.`,
    "",
    ...facts(input).map(([label, value]) => `${label}: ${value}`),
    "",
    nextStepText(input),
    "",
    "--",
    ...footer(input),
    `Apagar meus dados: ${input.eraseUrl}`,
    `Como cuidamos dos seus dados: ${absolute("/privacidade")}`,
  ].join("\n");
}

const FONT = "font-family:Arial,Helvetica,sans-serif";
const INK = "#1c2430";
const MUTED = "#566070";

async function htmlVersion(input: InviteInput): Promise<string> {
  const { identity, baseUrl } = input;
  const absolute = (path: string) => new URL(path, baseUrl).href;
  const accent = identity.color;
  const logo = identity.logo ? logoImage(IDENTITY_PREFIX, identity.logo, 36) : undefined;
  const [notice, reason] = footer(input);
  return `<!doctype html>${await (
    <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title safe>{HEADLINES[input.kind]}</title>
      </head>
      <body style={`margin:0;padding:0;background:#f2f4f7;${FONT}`}>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td align="center" style="padding:16px">
              <table
                role="presentation"
                width="100%"
                cellpadding="0"
                cellspacing="0"
                style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden"
              >
                <tr>
                  <td
                    style={`background:${accent};padding:16px 24px;color:${contrastColor(accent)};${FONT}`}
                  >
                    {logo ? (
                      <img
                        src={absolute(logo.src)}
                        width={logo.width}
                        height={logo.height}
                        alt={identity.name}
                        style="display:block;border:0"
                      />
                    ) : (
                      <span style="font-size:20px;font-weight:bold" safe>
                        {identity.name}
                      </span>
                    )}
                  </td>
                </tr>
                <tr>
                  <td style={`padding:24px;color:${INK};${FONT}`}>
                    <h1 style="margin:0 0 8px;font-size:22px;line-height:1.3" safe>
                      {HEADLINES[input.kind]}
                    </h1>
                    <p style="margin:0 0 16px;font-size:15px;line-height:1.5" safe>
                      {`Olá, ${firstName(input.name)}! Confira os dados da visita com ${identity.name}.`}
                    </p>
                    <table role="presentation" cellpadding="0" cellspacing="0">
                      {facts(input).map(([label, value]) => (
                        <tr>
                          <td
                            style={`padding:4px 12px 4px 0;font-size:13px;color:${MUTED};${FONT}`}
                            valign="top"
                            safe
                          >
                            {label}
                          </td>
                          <td
                            style={`padding:4px 0;font-size:15px;font-weight:bold;color:${INK};${FONT}`}
                            safe
                          >
                            {value}
                          </td>
                        </tr>
                      ))}
                    </table>
                    <p style="margin:20px 0 0;font-size:15px;line-height:1.5" safe>
                      {nextStepText(input)}
                    </p>
                  </td>
                </tr>
                <tr>
                  <td
                    style={`padding:16px 24px 24px;border-top:1px solid #d9dee6;font-size:12px;line-height:1.6;color:${MUTED};${FONT}`}
                  >
                    <p style="margin:0 0 8px" safe>
                      {notice}
                    </p>
                    <p style="margin:0 0 8px">
                      <span safe>{reason}</span>{" "}
                      <a href={input.eraseUrl} style={`color:${INK}`}>
                        Apagar meus dados
                      </a>
                    </p>
                    <p style="margin:0">
                      <a href={absolute("/privacidade")} style={`color:${INK}`}>
                        Como cuidamos dos seus dados
                      </a>
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  )}`;
}

/** O .ics do convite: o mesmo UID em todas as versões, para o calendário trocar o evento. */
function inviteCalendar(input: InviteInput, now: Date): string {
  const place = locationText(publicLocation(input.property));
  return buildCalendar({
    name: input.identity.name,
    events: [
      {
        uid: `visita-${input.visitId}@${new URL(input.baseUrl).host}`,
        sequence: input.sequence,
        start: input.startsAt,
        end: visitEnd(input),
        stamp: now,
        summary: `Visita: ${input.property.title} · ${input.identity.name}`,
        description: [
          `Visita ao imóvel ${input.property.title} com ${input.identity.name}.`,
          `Quem acompanha: ${agentLine(input.agent)}`,
        ].join("\n"),
        location: place || undefined,
        status: "CONFIRMED",
      },
    ],
  });
}

/** Monta o assunto, o corpo (texto e HTML) e o .ics do convite. */
export async function buildInviteEmail(
  input: InviteInput,
  now: Date = new Date(),
): Promise<InviteEmail> {
  return {
    subject: `${SUBJECTS[input.kind]} · ${input.property.title}`,
    text: textVersion(input),
    html: await htmlVersion(input),
    calendar: input.kind === "proposed" ? null : inviteCalendar(input, now),
  };
}

export interface InviteDeps {
  db: Database;
  mailer: Mailer;
  log: FastifyBaseLogger;
  /** AUTH_SECRET: assina o link de apagar. */
  secret: string;
  baseUrl: string;
}

/**
 * Envia o convite. Falha de envio ou de montagem registra só o código do erro:
 * nunca o destinatário, o nome nem o texto (ADR-011 §8). A visita já está
 * gravada, então a falha não volta para o painel.
 */
export async function sendInvite(
  deps: InviteDeps,
  input: Omit<InviteInput, "eraseUrl" | "baseUrl" | "agent"> & {
    contactId: string;
    email: string;
    agentUserId: string | null;
  },
): Promise<void> {
  try {
    const agent = await publicAgent(deps.db, input.agentUserId, input.identity);
    const message = await buildInviteEmail({
      ...input,
      agent,
      baseUrl: deps.baseUrl,
      eraseUrl: eraseLink(deps.baseUrl, deps.secret, input.contactId),
    });
    await deps.mailer.send({
      to: input.email,
      subject: message.subject,
      text: message.text,
      html: message.html,
      ...(message.calendar === null
        ? {}
        : {
            icalEvent: { method: "PUBLISH", filename: "visita.ics", content: message.calendar },
          }),
    });
  } catch (error) {
    const { code } = (error ?? {}) as { code?: unknown };
    deps.log.warn(
      { code: typeof code === "string" ? code : "EUNKNOWN" },
      "convite da visita não enviado",
    );
  }
}
