import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Mailer, MailMessage } from "../auth/mailer.js";
import { OFFER_PURPOSE_LABELS, publicLocation } from "../catalog/model.js";
import type { Database } from "../db/client.js";
import {
  contactAlertPreferences,
  contacts,
  neighborhoods,
  offers,
  ownerLeads,
  properties,
  teamMembers,
  users,
} from "../db/schema.js";
import type { PushMessage, PushService } from "../push/service.js";
import { shortCode } from "../share/texts.js";
import type { SiteIdentity, SiteSettings } from "../site/settings.js";
import { absolute, Fact, INK } from "./confirmation.js";
import { EmailButton, emailShell } from "./email-shell.js";
import { CONTACT_ALERT_SECTION, type ContactKind } from "./model.js";
import { leadTypeName, OWNER_LEAD_PURPOSE_VALUES, type OwnerLeadPurpose } from "./owner-lead.js";

/**
 * Aviso de contato novo (#232, emenda ao ADR-011). Sai logo depois de gravar
 * um pedido novo, fora da resposta ao visitante, para quem atende: o corretor
 * atribuído, se tiver acesso ao painel; nos demais casos, os donos.
 *
 * Tem dois canais, independentes: o e-mail (#232) e a notificação nos
 * aparelhos em que a pessoa ativou os avisos (#234, ADR-022). Os dois levam só
 * o tipo do pedido e o imóvel, e abrem o contato no painel, que exige login.
 * Nome, telefone, e-mail e mensagem do interessado nunca vão no aviso: a caixa
 * de e-mail e a tela bloqueada do celular ficam fora do controle de acesso do
 * painel.
 */

export { CONTACT_ALERT_SECTION };
/** Seção em Minha conta, citada no rodapé do aviso. */
export const CONTACT_ALERT_SETTINGS_PATH = `/painel/seguranca#${CONTACT_ALERT_SECTION}`;

// ── Preferência ─────────────────────────────────────────────────────────────

/** A pessoa recebe o aviso por e-mail? Sem escolha gravada, sim. */
export async function readContactAlertPreference(db: Database, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ email: contactAlertPreferences.email })
    .from(contactAlertPreferences)
    .where(eq(contactAlertPreferences.userId, userId))
    .limit(1);
  return row?.email ?? true;
}

/** Grava a escolha da pessoa; vale só para ela. */
export async function writeContactAlertPreference(
  db: Database,
  userId: string,
  email: boolean,
): Promise<void> {
  const now = new Date();
  await db
    .insert(contactAlertPreferences)
    .values({ userId, email, updatedAt: now })
    .onDuplicateKeyUpdate({ set: { email, updatedAt: now } });
}

// ── Destinatários ───────────────────────────────────────────────────────────

export interface AlertRecipient {
  userId: string;
  email: string;
}

/** Quem atende o pedido, com a escolha de cada pessoa sobre o e-mail. */
interface AlertAudience extends AlertRecipient {
  /** Recebe o aviso por e-mail (sem escolha gravada, sim). */
  emailOn: boolean;
}

/**
 * Quem atende o pedido, nos dois canais. Pessoa atribuída com acesso ao painel:
 * só ela (o aviso não passa para os donos). Sem pessoa atribuída, ou com pessoa
 * sem acesso: os donos.
 */
async function alertAudience(
  db: Database,
  assignedMemberId: string | null,
): Promise<AlertAudience[]> {
  const pick = { userId: users.id, email: users.email, choice: contactAlertPreferences.email };
  let rows: { userId: string; email: string; choice: boolean | null }[] = [];
  if (assignedMemberId) {
    rows = await db
      .select(pick)
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .leftJoin(contactAlertPreferences, eq(contactAlertPreferences.userId, users.id))
      .where(eq(teamMembers.id, assignedMemberId))
      .limit(1);
  }
  if (rows.length === 0) {
    rows = await db
      .select(pick)
      .from(users)
      .leftJoin(contactAlertPreferences, eq(contactAlertPreferences.userId, users.id))
      .where(eq(users.role, "owner"));
  }
  return rows.map(({ userId, email, choice }) => ({ userId, email, emailOn: choice ?? true }));
}

/**
 * Quem recebe o aviso por e-mail: quem atende o pedido e não desligou o e-mail
 * em Minha conta. Se a pessoa atribuída desligou, nada sai.
 */
export async function alertRecipients(
  db: Database,
  assignedMemberId: string | null,
): Promise<AlertRecipient[]> {
  const audience = await alertAudience(db, assignedMemberId);
  return audience
    .filter((person) => person.emailOn)
    .map(({ userId, email }) => ({ userId, email }));
}

// ── Mensagem ────────────────────────────────────────────────────────────────

/** O que o aviso pode dizer do pedido: nada que identifique o interessado. */
export type AlertSubject =
  | {
      kind: Exclude<ContactKind, "owner">;
      propertyId: string;
      propertyTitle: string;
      purpose: keyof typeof OFFER_PURPOSE_LABELS;
      /** Bairro, só quando o anúncio o mostra (precisão pública); senão, null. */
      neighborhood: string | null;
      /** Registrado no painel por outra pessoa (#488), e não enviado pelo site. */
      registered?: boolean;
    }
  | {
      kind: "owner";
      purpose: OwnerLeadPurpose;
      propertyType: Parameters<typeof leadTypeName>[0];
    };

export interface NewContactAlertInput {
  identity: SiteIdentity;
  baseUrl: string;
  contactId: string;
  subject: AlertSubject;
}

function headline(subject: AlertSubject): string {
  if (subject.kind === "visit") return "Novo pedido de visita";
  if (subject.kind === "info") return "Novo pedido de informação";
  return "Novo pedido de proprietário";
}

/** Linhas "rótulo: valor" do pedido, só com dados do catálogo e listas fechadas. */
function facts(subject: AlertSubject): [string, string][] {
  if (subject.kind === "owner") {
    return [
      ["Pedido", `Proprietário quer ${OWNER_LEAD_PURPOSE_VALUES[subject.purpose]} o imóvel`],
      ["Imóvel", leadTypeName(subject.propertyType)],
    ];
  }
  return [
    ["Pedido", subject.kind === "visit" ? "Visita" : "Informação"],
    ["Imóvel", subject.propertyTitle],
    ["Finalidade", OFFER_PURPOSE_LABELS[subject.purpose]],
    ["Código", shortCode(subject.propertyId)],
  ];
}

/** Assunto, texto e HTML do aviso. */
export async function buildNewContactAlert(
  input: NewContactAlertInput,
): Promise<Omit<MailMessage, "to">> {
  const { identity, baseUrl, contactId, subject } = input;
  const title = headline(subject);
  const link = absolute(baseUrl, `/painel/contatos/${contactId}`);
  const settings = absolute(baseUrl, CONTACT_ALERT_SETTINGS_PATH);
  const lines = facts(subject);
  const why = `Você recebeu este aviso porque atende os contatos do site de ${identity.name}. Os dados de quem pediu ficam só no painel, que pede login.`;
  const where = subject.kind !== "owner" && subject.registered ? "registrado no painel" : "no site";
  const text = [
    `${title} ${where} de ${identity.name}.`,
    "",
    ...lines.map(([label, value]) => `${label}: ${value}`),
    "",
    `Ver contato: ${link}`,
    "",
    "--",
    why,
    `Para deixar de receber este aviso, desligue-o em Minha conta: ${settings}`,
  ].join("\n");
  const html = await emailShell({
    identity,
    baseUrl,
    title,
    body: (
      <>
        <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3" safe>
          {title}
        </h1>
        <table role="presentation" cellpadding="0" cellspacing="0">
          {lines.map(([label, value]) => (
            <Fact label={label} value={value} />
          ))}
        </table>
        <p style="margin:20px 0 0">
          <EmailButton href={link} label="Ver contato" accent={identity.color} />
        </p>
      </>
    ),
    footer: (
      <>
        <p style="margin:0 0 8px" safe>
          {why}
        </p>
        <p style="margin:0">
          <a href={settings} style={`color:${INK}`}>
            Desligar este aviso em Minha conta
          </a>
        </p>
      </>
    ),
  });
  const about =
    subject.kind === "owner" ? leadTypeName(subject.propertyType) : subject.propertyTitle;
  return { subject: `${title} · ${about}`, text, html };
}

// ── Notificação no celular (#234) ───────────────────────────────────────────

/** O bairro já está escrito no título do imóvel? Compara sem acento nem caixa. */
function mentions(title: string, neighborhood: string): boolean {
  const plain = (text: string) =>
    text
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase();
  return plain(title).includes(plain(neighborhood));
}

/**
 * A notificação do pedido: "Novo pedido de visita" e, embaixo, o imóvel com o
 * bairro que o anúncio mostra. Aparece na tela bloqueada, então leva ainda
 * menos que o e-mail: só o tipo do pedido e o imóvel, nunca um dado de quem
 * pediu. O toque abre o contato no painel, que pede login.
 */
export function buildNewContactPush(contactId: string, subject: AlertSubject): PushMessage {
  let body: string;
  if (subject.kind === "owner") {
    body = `${leadTypeName(subject.propertyType)} · quer ${OWNER_LEAD_PURPOSE_VALUES[subject.purpose]}`;
  } else {
    const { propertyTitle, neighborhood } = subject;
    body =
      neighborhood && !mentions(propertyTitle, neighborhood)
        ? `${propertyTitle} · ${neighborhood}`
        : propertyTitle;
  }
  return {
    title: headline(subject),
    body,
    path: `/painel/contatos/${contactId}`,
    tag: `contato-${contactId}`,
  };
}

// ── Envio ───────────────────────────────────────────────────────────────────

/** Lê do banco o que o aviso pode dizer do pedido e a pessoa atribuída. */
async function loadAlertSubject(
  db: Database,
  contactId: string,
): Promise<{ subject: AlertSubject; assignedMemberId: string | null } | null> {
  const [row] = await db
    .select({
      kind: contacts.kind,
      channel: contacts.channel,
      assignedMemberId: contacts.assignedMemberId,
      propertyId: properties.id,
      propertyTitle: properties.title,
      offerPurpose: offers.purpose,
      precision: properties.locationPrecision,
      legacyNeighborhood: properties.neighborhood,
      neighborhoodName: neighborhoods.name,
      leadPurpose: ownerLeads.purpose,
      leadType: ownerLeads.propertyType,
    })
    .from(contacts)
    .leftJoin(offers, eq(offers.id, contacts.offerId))
    .leftJoin(properties, eq(properties.id, offers.propertyId))
    .leftJoin(neighborhoods, eq(neighborhoods.id, properties.neighborhoodId))
    .leftJoin(ownerLeads, eq(ownerLeads.contactId, contacts.id))
    .where(eq(contacts.id, contactId))
    .limit(1);
  if (!row) return null;
  const { assignedMemberId } = row;
  if (row.kind === "owner") {
    if (!row.leadPurpose || !row.leadType) return null;
    return {
      assignedMemberId,
      subject: { kind: "owner", purpose: row.leadPurpose, propertyType: row.leadType },
    };
  }
  if (!row.propertyId || !row.propertyTitle || !row.offerPurpose) return null;
  // O bairro segue a precisão pública do anúncio: escondido no site, escondido no aviso.
  const neighborhood = row.precision
    ? (publicLocation({
        city: "",
        state: null,
        neighborhood: row.neighborhoodName || row.legacyNeighborhood || "",
        reference: "",
        latitude: null,
        longitude: null,
        locationPrecision: row.precision,
      }).neighborhood ?? null)
    : null;
  return {
    assignedMemberId,
    subject: {
      kind: row.kind,
      propertyId: row.propertyId,
      propertyTitle: row.propertyTitle,
      purpose: row.offerPurpose,
      neighborhood,
      registered: row.channel !== "site",
    },
  };
}

export interface NewContactAlertDeps {
  db: Database;
  mailer: Mailer;
  /** Avisos no celular (#234). */
  push: PushService;
  site: SiteSettings;
  log: FastifyBaseLogger;
  baseUrl: string;
}

/**
 * Avisa quem atende que chegou o pedido `contactId`, por e-mail e nos
 * aparelhos ativados. Roda por `app.backgroundTasks.run`, depois da resposta:
 * o pedido já está gravado, e nenhuma falha volta ao visitante. Os dois canais
 * não dependem um do outro: sem e-mail de envio, só a notificação sai; a falha
 * de um não impede o outro. Uma falha registra só o código do erro, nunca o
 * destinatário (ADR-011 §8). `exceptUserId` é quem registrou o contato no
 * painel (#488), que já sabe dele.
 */
export async function sendNewContactAlert(
  deps: NewContactAlertDeps,
  contactId: string,
  exceptUserId?: string,
): Promise<void> {
  let loaded: Awaited<ReturnType<typeof loadAlertSubject>>;
  let audience: AlertAudience[];
  try {
    loaded = await loadAlertSubject(deps.db, contactId);
    if (!loaded) return;
    audience = (await alertAudience(deps.db, loaded.assignedMemberId)).filter(
      (person) => person.userId !== exceptUserId,
    );
  } catch (error) {
    logFailure(deps.log, error);
    return;
  }
  if (audience.length === 0) return;
  const { subject } = loaded;
  await Promise.all([
    sendByEmail(
      deps,
      audience.filter((person) => person.emailOn),
      contactId,
      subject,
    ),
    // Não lança: registra só o status ou o código da falha.
    deps.push.notifyUsers(
      audience.map((person) => person.userId),
      buildNewContactPush(contactId, subject),
    ),
  ]);
}

async function sendByEmail(
  deps: NewContactAlertDeps,
  recipients: AlertRecipient[],
  contactId: string,
  subject: AlertSubject,
): Promise<void> {
  if (recipients.length === 0 || !deps.mailer.isConfigured()) return;
  try {
    const message = await buildNewContactAlert({
      identity: await deps.site.identity(),
      baseUrl: deps.baseUrl,
      contactId,
      subject,
    });
    for (const recipient of recipients) {
      await deps.mailer.send({ to: recipient.email, ...message }).catch((error: unknown) => {
        logFailure(deps.log, error);
      });
    }
  } catch (error) {
    logFailure(deps.log, error);
  }
}

function logFailure(log: FastifyBaseLogger, error: unknown): void {
  const { code } = (error ?? {}) as { code?: unknown };
  log.warn(
    { code: typeof code === "string" ? code : "EUNKNOWN" },
    "aviso de contato novo não enviado",
  );
}
