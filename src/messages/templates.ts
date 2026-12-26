import { and, eq, inArray, sql } from "drizzle-orm";
import { dateToBrasilia, firstName } from "../agenda/model.js";
import type { CatalogActor } from "../catalog/access.js";
import type { PublicListing } from "../catalog/catalog.js";
import type { Database } from "../db/client.js";
import { messageTemplates, teamMembers, users } from "../db/schema.js";
import { shortLink } from "../share/texts.js";
import {
  DEFAULT_TEMPLATES,
  isMessageSituation,
  MESSAGE_SITUATIONS,
  type MessageSituation,
  renderTemplate,
} from "./model.js";

/**
 * Modelos gravados (#494). Só o que foi mudado fica no banco: o do corretor vale
 * sobre o do site, que vale sobre o modelo inicial do código.
 */

/** Escopo dos modelos do site; o do corretor é o id da pessoa da Equipe. */
const SITE_SCOPE = "";

export interface EffectiveTemplate {
  body: string;
  /** De onde vem o texto: da própria pessoa, do site ou do modelo inicial. */
  source: "own" | "site" | "default";
  /** O texto que vale se o da pessoa (ou o do site) sair. */
  inherited: string;
}

/** Os modelos que valem para a pessoa da Equipe; com null, os do site. */
export async function loadTemplates(
  db: Database,
  memberId: string | null,
): Promise<Record<MessageSituation, EffectiveTemplate>> {
  const scopes = memberId ? [SITE_SCOPE, memberId] : [SITE_SCOPE];
  const rows = await db
    .select()
    .from(messageTemplates)
    .where(inArray(messageTemplates.scope, scopes));
  const find = (scope: string, situation: MessageSituation) =>
    rows.find((row) => row.scope === scope && row.situation === situation)?.body;
  return Object.fromEntries(
    MESSAGE_SITUATIONS.map((situation) => {
      const site = find(SITE_SCOPE, situation);
      const own = memberId ? find(memberId, situation) : undefined;
      const inherited = memberId
        ? (site ?? DEFAULT_TEMPLATES[situation])
        : DEFAULT_TEMPLATES[situation];
      const source = own !== undefined ? "own" : site !== undefined ? "site" : ("default" as const);
      return [situation, { body: own ?? site ?? DEFAULT_TEMPLATES[situation], source, inherited }];
    }),
  ) as Record<MessageSituation, EffectiveTemplate>;
}

/** Volta ao texto herdado: o do site para o corretor, o inicial para o dono. */
export async function resetTemplate(
  db: Database,
  memberId: string | null,
  situation: MessageSituation,
): Promise<void> {
  await db
    .delete(messageTemplates)
    .where(
      and(
        eq(messageTemplates.scope, memberId ?? SITE_SCOPE),
        eq(messageTemplates.situation, situation),
      ),
    );
}

/** Grava o modelo; igual ao herdado, não guarda cópia, para seguir as próximas mudanças. */
export async function saveTemplate(
  db: Database,
  memberId: string | null,
  situation: MessageSituation,
  body: string,
): Promise<void> {
  const current = (await loadTemplates(db, memberId))[situation];
  if (body === current.inherited) return resetTemplate(db, memberId, situation);
  await db
    .insert(messageTemplates)
    .values({ scope: memberId ?? SITE_SCOPE, situation, memberId, body })
    .onDuplicateKeyUpdate({ set: { body, updatedAt: sql`now()` } });
}

/** Todos os modelos gravados, para a exportação. */
export async function listStoredTemplates(db: Database) {
  const rows = await db
    .select()
    .from(messageTemplates)
    .orderBy(messageTemplates.scope, messageTemplates.situation);
  return rows.flatMap(({ situation, memberId, body }) =>
    isMessageSituation(situation) ? [{ situation, memberId, text: body }] : [],
  );
}

/** Grava um modelo importado sem sobrescrever; false se já havia. */
export async function importTemplate(
  db: Database,
  memberId: string | null,
  situation: MessageSituation,
  body: string,
): Promise<boolean> {
  const [result] = await db
    .insert(messageTemplates)
    .ignore()
    .values({ scope: memberId ?? SITE_SCOPE, situation, memberId, body });
  return result.affectedRows === 1;
}

/** Quem está no painel: os modelos que usa e o nome que vai em {corretor}. */
export async function loadSender(db: Database, actor: CatalogActor) {
  const [[member], [user]] = await Promise.all([
    db
      .select({ name: teamMembers.name })
      .from(teamMembers)
      .where(eq(teamMembers.userId, actor.userId))
      .limit(1),
    db.select({ name: users.name }).from(users).where(eq(users.id, actor.userId)).limit(1),
  ]);
  const templates = await loadTemplates(db, actor.role === "broker" ? actor.memberId : null);
  return { templates, name: member?.name ?? user?.name ?? "" };
}
export type Sender = Awaited<ReturnType<typeof loadSender>>;

export interface MessageContext {
  siteName: string;
  /** Endereço público do site, para o link do anúncio. */
  origin: string;
  /** Nome do cliente; só o primeiro entra no texto. */
  client: string;
  /** Anúncio no ar. Fora do ar ou sem imóvel, o título e o link não entram. */
  listing: PublicListing | "gone" | null;
  /** Link do anúncio, quando não é o link curto. */
  link?: string;
  /** Dia e hora da visita. */
  visitAt?: Date | null | undefined;
}

/** Preenche um modelo com o que o painel sabe e o anúncio publica. */
export function fillMessage(
  body: string,
  senderName: string,
  { siteName, origin, client, listing, link, visitAt }: MessageContext,
): string {
  const ad = listing === "gone" ? null : listing;
  const visit = visitAt ? dateToBrasilia(visitAt) : null;
  return renderTemplate(body, {
    nome: firstName(client),
    titulo: ad?.property.title,
    link: ad ? (link ?? shortLink(origin, ad, "wa")) : undefined,
    dia: visit ? `${visit.day.slice(8, 10)}/${visit.day.slice(5, 7)}` : undefined,
    hora: visit?.time,
    corretor: senderName,
    imobiliaria: siteName,
  });
}

/** A mensagem da situação, com o modelo de quem envia. */
export const messageFor = (sender: Sender, situation: MessageSituation, context: MessageContext) =>
  fillMessage(sender.templates[situation].body, sender.name, context);
