import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  max,
  ne,
  not,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { type AnyMySqlColumn, alias } from "drizzle-orm/mysql-core";
import { brasiliaToDate, dateToBrasilia } from "../agenda/model.js";
import { requestVisit } from "../agenda/schedule.js";
import {
  type CatalogActor,
  canManageProperty,
  managedPropertiesFilter,
} from "../catalog/access.js";
import type { OfferPurpose, OfferStatus } from "../catalog/model.js";
import { activeCustomer, linkedToActiveCustomer } from "../customers/conditions.js";
import type { Database } from "../db/client.js";
import {
  cities,
  contacts,
  customers,
  offers,
  ownerLeads,
  properties,
  teamMembers,
  users,
  visits,
} from "../db/schema.js";
import { destinationName } from "../destinations/names.js";
import {
  eraseContactEntries,
  insertEntry,
  lastPersonEntry,
  lastReturnAt,
} from "../history/entries.js";
import { eraseContactPartners } from "../partners/entries.js";
import { staleBefore } from "../pending/model.js";
import { RETENTION } from "../retention/model.js";
import { recordMonths, retentionCutoff, retentionInForce } from "../retention/settings.js";
import { eraseContactTasks, lastTaskFact } from "../service-tasks/entries.js";
import type { Transaction } from "../site/team.js";
import type { Acceptance } from "../terms/terms.js";
import { chooseAssignee, lockIntake } from "./distribution.js";
import { type Funnel, funnelOf, funnelStages, readContactConfig } from "./funnels.js";
import {
  CONTACT_CHANNELS,
  type CONTACT_STATUSES,
  type ContactChannel,
  type ContactKind,
  type ContactPeriod,
  type ContactRequest,
  type ContactStatus,
  ENDED_CONTACT_STATUSES,
  type LostReason,
  type ManualContact,
} from "./model.js";
import { leadTitle, type OwnerLead } from "./owner-lead.js";

/**
 * Contatos do anúncio (#166) e as regras do ADR-011: quem vê (a mesma regra
 * do catálogo, managedPropertiesFilter), prazo de guarda, anonimização e a
 * limpeza idempotente. Nenhuma consulta pública passa por aqui.
 */

const ENDED_STATUSES = [...ENDED_CONTACT_STATUSES];
/**
 * Atendimento aberto: o que não foi fechado nem perdido, qualquer que seja a
 * etapa (#491). O prazo de guarda não depende das etapas que o dono configurou.
 */
const isOpen = () => notInArray(contacts.status, ENDED_STATUSES);

/** O contato está no funil (funnelOf, em SQL). A consulta precisa da oferta. */
function inFunnel(funnel: Funnel): SQL {
  if (funnel === "owner") return eq(contacts.kind, "owner");
  // Sem oferta, a finalidade é nula: fica em locação, como em funnelOf.
  const purpose =
    funnel === "sale"
      ? eq(offers.purpose, "sale")
      : or(ne(offers.purpose, "sale"), isNull(offers.purpose));
  return and(ne(contacts.kind, "owner"), purpose) as SQL;
}

/** Janela em que o mesmo telefone na mesma oferta atualiza o pedido aberto (ADR-011 §7). */
export const REPEAT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Prazo de um contato, em meses: o menor entre o dele e o aplicado (ADR-011). */
const contactMonths = (applied?: number) =>
  recordMonths("contact", contacts.retentionMonths, applied);

/** Prazo a gravar com o aceite; sem prazo no termo, o padrão, que nunca passa do prometido. */
export const acceptedMonths = (acceptance: Acceptance): number =>
  acceptance.retentionMonths ?? RETENTION.contact.default;

/**
 * O contato ainda está no prazo dele: o do formulário, contado do encerramento ou,
 * no aberto, da última alteração. Só vale para o contato sem ficha de cliente.
 */
function withinOwnTerm(now: Date, applied?: number): SQL {
  const cutoff = retentionCutoff(now, contactMonths(applied));
  return or(
    and(inArray(contacts.status, ENDED_STATUSES), gte(contacts.closedAt, cutoff)),
    and(isOpen(), gte(contacts.updatedAt, cutoff)),
  ) as SQL;
}

/**
 * Só o dia, sem a hora (ADR-011 §5): o que fica de uma linha anonimizada. É a
 * meia-noite de Brasília (03:00 UTC), o mesmo relógio das contagens do mês
 * (monthSummary, monthStart): truncar em UTC levaria um contato do dia 1º
 * para o mês anterior.
 */
export function dayOf(date: Date): Date {
  const start = brasiliaToDate(dateToBrasilia(date).day, "00:00");
  if (!start) throw new Error("Dia inválido.");
  return start;
}

/**
 * Contato que o painel pode mostrar: ainda com os dados e dentro do prazo. As
 * consultas escondem o vencido mesmo antes da limpeza rodar (ADR-011 §3). A
 * agenda (#169) usa a mesma condição para mostrar o nome do interessado. O
 * contato ligado a uma ficha de cliente (#487) segue o prazo dela, no lugar do
 * próprio. `applied` simula outro prazo aplicado (countErasedByReduction).
 */
export function activeContact(now: Date, applied?: number): SQL {
  return and(
    isNull(contacts.anonymizedAt),
    or(
      and(isNull(contacts.customerId), withinOwnTerm(now, applied)),
      linkedToActiveCustomer(contacts.customerId, now),
    ),
  ) as SQL;
}

/**
 * Quem vê o contato (ADR-011 §2): dono e assistente, todos; o corretor, os de
 * imóveis que ele mantém e os atribuídos a ele (#168), mesmo de imóvel alheio.
 * O pedido do proprietário (#210) não tem imóvel: o corretor só vê o atribuído
 * a ele, porque a comparação com o imóvel ausente (NULL) nunca é verdadeira.
 */
export function contactAccess(actor: CatalogActor): SQL | undefined {
  const managed = managedPropertiesFilter(actor);
  if (!managed || actor.memberId === null) return managed;
  return or(managed, eq(contacts.assignedMemberId, actor.memberId));
}

/** Contatos visíveis para o ator, dentro do prazo. */
function visibleTo(actor: CatalogActor, now: Date): SQL {
  return and(activeContact(now), contactAccess(actor)) as SQL;
}

/** Pedido gravado: o contato e se ele é novo ou atualizou um pedido aberto. */
export interface SavedContact {
  id: string;
  outcome: "created" | "updated";
  /** Corretor que atende o pedido (#168); null: o número do site. */
  assignedMemberId: string | null;
  /** Horário pedido no anúncio (#495): pedido novo ao corretor, só a troca da hora ou nenhum. */
  visit: "created" | "updated" | null;
}

/**
 * Grava o pedido do anúncio. O mesmo telefone e o mesmo e-mail (ou os dois sem
 * e-mail) na mesma oferta em 24 horas, com o pedido ainda aberto, atualizam
 * esse pedido em vez de criar outro, e ele mantém quem já o atende. Com outro
 * e-mail, é um pedido novo: quem só sabe o telefone de alguém não troca o
 * e-mail do pedido dessa pessoa nem recebe o link "Apagar meus dados" dele. Um pedido novo é atribuído na mesma transação
 * (chooseAssignee, #168). `acceptance` é a prova do aceite (acceptConsent); o
 * pedido repetido é um aceite novo. O horário escolhido entra junto, como visita
 * a confirmar (requestVisit, #495); se ele não está mais livre, VisitSlotError
 * desfaz a transação e nada é gravado. Só um pedido do site é atualizado: o
 * contato registrado no painel (#488) fica como quem atende o escreveu.
 */
export async function saveContactRequest(
  db: Database,
  request: ContactRequest,
  acceptance: Acceptance,
  now: Date = new Date(),
): Promise<SavedContact> {
  return db.transaction(async (tx) => {
    await lockIntake(tx);
    const reserve = (contactId: string) =>
      request.visitAt
        ? requestVisit(
            tx,
            {
              id: randomUUID(),
              contactId,
              offerId: request.offerId,
              phone: request.phone,
              startsAt: request.visitAt,
            },
            now,
          )
        : null;
    const [open] = await tx
      .select({ id: contacts.id, assignedMemberId: contacts.assignedMemberId })
      .from(contacts)
      .where(
        and(
          eq(contacts.offerId, request.offerId),
          eq(contacts.phone, request.phone),
          request.email === null ? isNull(contacts.email) : eq(contacts.email, request.email),
          eq(contacts.channel, "site"),
          isNull(contacts.anonymizedAt),
          isOpen(),
          gte(contacts.createdAt, new Date(now.getTime() - REPEAT_WINDOW_MS)),
        ),
      )
      .orderBy(desc(contacts.createdAt))
      .limit(1)
      .for("update");
    const fields = {
      kind: request.kind,
      period: request.period,
      name: request.name,
      email: request.email,
      message: request.message,
      ...acceptance,
      retentionMonths: acceptedMonths(acceptance),
      updatedAt: now,
    };
    if (open) {
      await tx.update(contacts).set(fields).where(eq(contacts.id, open.id));
      return {
        id: open.id,
        outcome: "updated",
        assignedMemberId: open.assignedMemberId,
        visit: await reserve(open.id),
      };
    }
    const id = randomUUID();
    const assignedMemberId = await chooseAssignee(tx, request.offerId);
    await tx.insert(contacts).values({
      ...fields,
      id,
      assignedMemberId,
      offerId: request.offerId,
      phone: request.phone,
      origin: request.origin,
      status: "new",
      createdAt: now,
    });
    return { id, outcome: "created", assignedMemberId, visit: await reserve(id) };
  });
}

/** Oferta que pode receber um contato registrado no painel (#488). */
export interface ContactOfferChoice {
  id: string;
  propertyId: string;
  title: string;
  purpose: OfferPurpose;
  published: boolean;
}

/** As ofertas dos imóveis que o ator mantém, em ordem de título, no ar ou não. */
export async function listContactOffers(
  db: Database,
  actor: CatalogActor,
): Promise<ContactOfferChoice[]> {
  const rows = await db
    .select({
      id: offers.id,
      propertyId: properties.id,
      title: properties.title,
      purpose: offers.purpose,
      status: offers.status,
    })
    .from(offers)
    .innerJoin(properties, eq(offers.propertyId, properties.id))
    .where(managedPropertiesFilter(actor))
    .orderBy(asc(properties.title), asc(properties.id), asc(offers.purpose));
  return rows.map(({ status, ...row }) => ({ ...row, published: status === "published" }));
}

/** Contatos mostrados no aviso de telefone repetido (#488). */
const SAME_PHONE_LIMIT = 5;

/** Resultado de registrar um contato no painel (#488). */
export type ManualContactResult =
  | { outcome: "created"; id: string; assignedMemberId: string | null }
  /** Já há contato aberto com o telefone, entre os que o ator vê: nada foi gravado. */
  | { outcome: "same-phone"; contacts: ContactSummary[] }
  /** A oferta não existe ou é de um imóvel que o ator não mantém. */
  | { outcome: "not-found" };

/**
 * Registra no painel o contato que chegou por outro canal (#488, ADR-011). Sem
 * aceite nem origem de visita: ninguém marcou a caixa do site. O prazo é o em
 * vigor, e as etapas, a agenda e a exclusão são as dos demais contatos. O
 * corretor que registra é quem atende; dono e assistente deixam com o responsável
 * pelo imóvel, sem gastar a vez do rodízio. Com `allowSamePhone`, grava mesmo com
 * outro contato aberto do mesmo telefone.
 */
export async function saveManualContact(
  db: Database,
  actor: CatalogActor,
  contact: ManualContact,
  { allowSamePhone, now = new Date() }: { allowSamePhone: boolean; now?: Date },
): Promise<ManualContactResult> {
  return db.transaction(async (tx) => {
    await lockIntake(tx);
    const [property] = await tx
      .select({
        createdByUserId: properties.createdByUserId,
        responsibleMemberId: properties.responsibleMemberId,
      })
      .from(offers)
      .innerJoin(properties, eq(offers.propertyId, properties.id))
      .where(eq(offers.id, contact.offerId))
      .limit(1);
    if (!property || !canManageProperty(actor, property)) return { outcome: "not-found" };
    if (!allowSamePhone) {
      const open = (await baseQuery(tx, summaryColumns)
        .where(and(visibleTo(actor, now), isOpen(), eq(contacts.phone, contact.phone)))
        .orderBy(desc(contacts.createdAt), desc(contacts.id))
        .limit(SAME_PHONE_LIMIT)) as unknown as SummaryRow[];
      if (open.length > 0) {
        return { outcome: "same-phone", contacts: open.map((row) => toSummary(row, actor)) };
      }
    }
    const id = randomUUID();
    const assignedMemberId =
      (actor.role === "broker" ? actor.memberId : null) ?? property.responsibleMemberId;
    await tx.insert(contacts).values({
      ...contact,
      id,
      registeredByUserId: actor.userId,
      assignedMemberId,
      status: "new",
      retentionMonths: await retentionInForce(tx, "contact"),
      createdAt: now,
      updatedAt: now,
    });
    return { outcome: "created", id, assignedMemberId };
  });
}

/** Janela em que um endereço de e-mail recebe, no máximo, uma confirmação (ADR-011 §7). */
const CONFIRMATION_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Reserva o envio da confirmação por e-mail (#167). O mesmo endereço recebe no
 * máximo uma por 24 horas, para o formulário não servir para encher a caixa de
 * um terceiro. Devolve o e-mail a usar, ou null se não há e-mail, o contato já
 * foi apagado ou o endereço já recebeu uma confirmação na janela. A trava da
 * entrada (lockIntake) serializa as reservas: duas, ao mesmo tempo, para
 * contatos diferentes com o mesmo e-mail não passam as duas pela conferência.
 */
export async function claimConfirmation(
  db: Database,
  id: string,
  now: Date = new Date(),
): Promise<string | null> {
  return db.transaction(async (tx) => {
    await lockIntake(tx);
    const [row] = await tx
      .select({ email: contacts.email, sentAt: contacts.confirmationSentAt })
      .from(contacts)
      .where(and(eq(contacts.id, id), isNull(contacts.anonymizedAt)))
      .limit(1)
      .for("update");
    if (!row?.email) return null;
    const since = new Date(now.getTime() - CONFIRMATION_WINDOW_MS);
    const [recent] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(
          eq(contacts.email, row.email),
          isNull(contacts.anonymizedAt),
          gte(contacts.confirmationSentAt, since),
        ),
      )
      .limit(1);
    if (recent) return null;
    await tx.update(contacts).set({ confirmationSentAt: now }).where(eq(contacts.id, id));
    return row.email;
  });
}

/** Devolve a reserva quando o envio falhou, para uma nova tentativa não ser barrada. */
export async function releaseConfirmation(db: Database, id: string): Promise<void> {
  await db.update(contacts).set({ confirmationSentAt: null }).where(eq(contacts.id, id));
}

/**
 * Contato que o link "Apagar meus dados" do e-mail ainda pode apagar (#167):
 * existe e ainda tem dados pessoais. O link não passa pela matriz de acesso do
 * painel: quem autentica é o token (ADR-011 §4).
 */
export async function hasPersonalData(db: Database, id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.id, id), isNull(contacts.anonymizedAt)))
    .limit(1);
  return row !== undefined;
}

/** Linha da lista do painel e cartão do quadro por etapa (#170). */
export interface ContactSummary {
  id: string;
  name: string;
  kind: ContactKind;
  /** Funil do pedido (#491): venda, locação ou captação. */
  funnel: Funnel;
  status: ContactStatus;
  /** Motivo da perda; só com a etapa "Perdido". */
  lostReason: LostReason | null;
  createdAt: Date;
  /** Última alteração do contato. */
  updatedAt: Date;
  /** Último retorno registrado (#498): base do "Parado há N dias"; null sem nenhum. */
  lastReturnAt: Date | null;
  /** Última mudança de etapa feita por uma pessoa; null se não há registro dela. */
  stageChangedAt: Date | null;
  /** Como chegou (#488). */
  channel: ContactChannel;
  /** Imóvel do anúncio; null no pedido do proprietário (#210). */
  propertyId: string | null;
  /** Título do imóvel ou, no pedido do proprietário, o imóvel descrito ("Casa · Centro, ..."). */
  propertyTitle: string;
  /** Imóvel que o proprietário quer anunciar (#210); null nos pedidos do anúncio. */
  lead: OwnerLead | null;
  /** Pessoa da Equipe responsável pelo imóvel; null: "Sem responsável". */
  responsibleName: string | null;
  /** Corretor que atende o pedido (#168); null: o número do site. */
  assignedName: string | null;
  /** Oferta do anúncio de onde veio o pedido; null no pedido do proprietário. */
  offer: { id: string; purpose: OfferPurpose; published: boolean } | null;
  /** A oferta do pedido ainda está marcada como disponível (base do "marcar como indisponível"). */
  offerAvailable: boolean;
  /** O ator mantém o imóvel (canManageProperty): pode marcar a oferta como indisponível. */
  canManageProperty: boolean;
  /** Próxima visita ainda por fazer, para a etapa "Visita marcada"; null nas outras listas. */
  nextVisit: { startsAt: Date; confirmed: boolean } | null;
}

/** Contato aberto no detalhe do painel. */
export interface ContactDetail extends ContactSummary {
  phone: string;
  /** E-mail informado no pedido (#167), se houver. */
  email: string | null;
  period: ContactPeriod | null;
  message: string | null;
  /** Origem da visita ao site; null no contato registrado no painel (#488). */
  origin: string | null;
  /** Nome do destino de divulgação, com o canal "portal"; null: não informado. */
  destinationName: string | null;
  /** Quem registrou no painel; null no pedido do site ou sem o acesso da pessoa. */
  registeredByName: string | null;
  assignedMemberId: string | null;
  /** Ficha de cliente ligada (#487). Quem vê o contato pode não ver a ficha. */
  customerId: string | null;
  /** Meses até os dados serem apagados, depois do encerramento; sem efeito com uma ficha. */
  retentionMonths: number;
  /**
   * Aceite: a versão do termo, o momento e o prazo que o texto mostrava, em meses.
   * Null no contato registrado no painel (#488), que não passou pela caixa do site.
   */
  consent: { version: string; at: Date; months: number } | null;
}

/** A pessoa atribuída ao contato, ao lado da responsável pelo imóvel. */
const assignedMember = alias(teamMembers, "assigned_member");

const summaryColumns = {
  id: contacts.id,
  name: contacts.name,
  kind: contacts.kind,
  status: contacts.status,
  lostReason: contacts.lostReason,
  createdAt: contacts.createdAt,
  updatedAt: contacts.updatedAt,
  lastReturnAt: lastReturnAt(),
  stageChangedAt: contacts.stageChangedAt,
  channel: contacts.channel,
  propertyId: properties.id,
  propertyTitle: properties.title,
  responsibleName: teamMembers.name,
  assignedName: assignedMember.name,
  offerAvailable: offers.available,
  offerId: offers.id,
  offerPurpose: offers.purpose,
  offerStatus: offers.status,
  propertyAuthorId: properties.createdByUserId,
  propertyResponsibleId: properties.responsibleMemberId,
  leadPurpose: ownerLeads.purpose,
  leadType: ownerLeads.propertyType,
  leadNeighborhood: ownerLeads.neighborhood,
  leadArea: ownerLeads.area,
  leadBedrooms: ownerLeads.bedrooms,
  leadCityCode: cities.ibgeCode,
  leadCityName: cities.name,
  leadStateCode: cities.stateCode,
};

/** Filtro das abas do painel: uma etapa, as etapas de alguns funis (StageGroup) ou todas. */
export type ContactFilter =
  | ContactStatus
  | "all"
  | readonly { funnel: Funnel; code: ContactStatus }[];

function stageFilter(filter: ContactFilter): SQL | undefined {
  if (filter === "all") return undefined;
  if (typeof filter === "string") return eq(contacts.status, filter);
  return or(...filter.map(({ funnel, code }) => and(inFunnel(funnel), eq(contacts.status, code))));
}

function baseQuery<T extends Record<string, unknown>>(db: Database | Transaction, columns: T) {
  return db
    .select(columns as never)
    .from(contacts)
    .leftJoin(offers, eq(contacts.offerId, offers.id))
    .leftJoin(properties, eq(offers.propertyId, properties.id))
    .leftJoin(ownerLeads, eq(ownerLeads.contactId, contacts.id))
    .leftJoin(cities, eq(ownerLeads.cityCode, cities.ibgeCode))
    .leftJoin(teamMembers, eq(properties.responsibleMemberId, teamMembers.id))
    .leftJoin(assignedMember, eq(contacts.assignedMemberId, assignedMember.id));
}

/** Linha crua da consulta de resumo, antes de virar ContactSummary. */
type SummaryRow = Omit<
  ContactSummary,
  | "name"
  | "funnel"
  | "propertyTitle"
  | "offer"
  | "offerAvailable"
  | "lead"
  | "canManageProperty"
  | "nextVisit"
> & {
  name: string | null;
  propertyTitle: string | null;
  offerAvailable: boolean | null;
  offerId: string | null;
  offerPurpose: OfferPurpose | null;
  offerStatus: OfferStatus | null;
  propertyAuthorId: string | null;
  propertyResponsibleId: string | null;
  leadPurpose: OwnerLead["purpose"] | null;
  leadType: OwnerLead["propertyType"] | null;
  leadNeighborhood: string | null;
  leadArea: number | null;
  leadBedrooms: number | null;
  leadCityCode: number | null;
  leadCityName: string | null;
  leadStateCode: string | null;
};

/** Imóvel descrito no pedido do proprietário (#210), ou null nos pedidos do anúncio. */
function leadOf(row: SummaryRow): OwnerLead | null {
  if (
    row.leadPurpose === null ||
    row.leadType === null ||
    row.leadCityCode === null ||
    row.leadCityName === null ||
    row.leadStateCode === null
  ) {
    return null;
  }
  return {
    purpose: row.leadPurpose,
    propertyType: row.leadType,
    city: { ibgeCode: row.leadCityCode, name: row.leadCityName, stateCode: row.leadStateCode },
    neighborhood: row.leadNeighborhood ?? "",
    area: row.leadArea,
    bedrooms: row.leadBedrooms,
  };
}

/** Esconde o autor e o responsável do imóvel e calcula o que o ator pode fazer. */
function toSummary(row: SummaryRow, actor: CatalogActor): ContactSummary {
  const lead = leadOf(row);
  return {
    id: row.id,
    name: row.name ?? "",
    kind: row.kind,
    funnel: funnelOf(row.kind, row.offerPurpose),
    status: row.status,
    lostReason: row.lostReason,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastReturnAt: row.lastReturnAt,
    stageChangedAt: row.stageChangedAt,
    channel: row.channel,
    propertyId: row.propertyId,
    propertyTitle: row.propertyTitle ?? (lead ? leadTitle(lead) : ""),
    lead,
    responsibleName: row.responsibleName,
    assignedName: row.assignedName,
    offer:
      row.offerId !== null && row.offerPurpose !== null
        ? { id: row.offerId, purpose: row.offerPurpose, published: row.offerStatus === "published" }
        : null,
    offerAvailable: row.offerAvailable ?? false,
    canManageProperty:
      row.propertyId !== null &&
      canManageProperty(actor, {
        createdByUserId: row.propertyAuthorId,
        responsibleMemberId: row.propertyResponsibleId,
      }),
    nextVisit: null,
  };
}

/**
 * Próxima visita por fazer (a confirmar, aguardando resposta ou confirmada, ainda sem
 * passar) de cada contato da lista, sem olhar a matriz de acesso das visitas:
 * o ator já vê o contato, e só o dia entra no texto do cartão.
 */
async function withNextVisits(
  db: Database | Transaction,
  rows: ContactSummary[],
  now: Date,
): Promise<ContactSummary[]> {
  const ids = rows.filter((row) => row.status === "visit_scheduled").map((row) => row.id);
  if (ids.length === 0) return rows;
  const upcoming = await db
    .select({ contactId: visits.contactId, startsAt: visits.startsAt, status: visits.status })
    .from(visits)
    .where(
      and(
        inArray(visits.contactId, ids),
        inArray(visits.status, ["requested", "pending", "confirmed"]),
        gte(visits.startsAt, new Date(now.getTime() - VISIT_GRACE_MS)),
      ),
    )
    .orderBy(asc(visits.startsAt));
  const next = new Map<string, { startsAt: Date; confirmed: boolean }>();
  for (const visit of upcoming) {
    if (visit.contactId && !next.has(visit.contactId)) {
      next.set(visit.contactId, {
        startsAt: visit.startsAt,
        confirmed: visit.status === "confirmed",
      });
    }
  }
  return rows.map((row) => ({ ...row, nextVisit: next.get(row.id) ?? row.nextVisit }));
}

/** Tolerância depois do início: a visita de uma hora atrás ainda é "a de hoje". */
const VISIT_GRACE_MS = 60 * 60 * 1000;

/** Contatos por página da lista do painel (#274). */
export const CONTACT_PAGE_SIZE = 30;

/** Termo do LIKE em qualquer posição, sem os curingas que a pessoa digitou. */
const contains = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

/**
 * Busca dos contatos e das fichas de cliente, por nome (todas as palavras) ou, sem letras e com 3 dígitos ou mais,
 * por telefone, com ou sem pontuação e o zero do DDD. Acento e caixa seguem a
 * colação da tabela, que os ignora.
 */
export function personSearch(
  columns: { name: AnyMySqlColumn; phone: AnyMySqlColumn },
  search: string,
): SQL | undefined {
  if (!search) return undefined;
  const digits = search.replace(/\D/g, "").replace(/^0(?=\d{10})/, "");
  if (!/\p{L}/u.test(search) && digits.length >= 3) return like(columns.phone, contains(digits));
  return and(...search.split(" ").map((word) => like(columns.name, contains(word))));
}
const searchFilter = (search: string) => personSearch(contacts, search);

/** Contatos do ator numa aba, num funil ou numa busca, dos mais recentes aos mais antigos. */
export async function listContacts(
  db: Database,
  actor: CatalogActor,
  filter: ContactFilter,
  now: Date = new Date(),
  limit = CONTACT_PAGE_SIZE,
  {
    offset = 0,
    search = "",
    funnel,
  }: { offset?: number; search?: string; funnel?: Funnel | undefined } = {},
): Promise<ContactSummary[]> {
  const rows = (await baseQuery(db, summaryColumns)
    .where(
      and(
        visibleTo(actor, now),
        stageFilter(filter),
        funnel ? inFunnel(funnel) : undefined,
        searchFilter(search),
      ),
    )
    .orderBy(desc(contacts.createdAt), desc(contacts.id))
    .limit(limit)
    .offset(offset)) as unknown as SummaryRow[];
  return withNextVisits(
    db,
    rows.map((row) => toSummary(row, actor)),
    now,
  );
}

/** Contatos de uma ficha de cliente que o ator já podia ver (#487), dos mais recentes aos mais antigos. */
export async function listCustomerContacts(
  db: Database,
  actor: CatalogActor,
  customerId: string,
  now: Date = new Date(),
): Promise<ContactSummary[]> {
  const rows = (await baseQuery(db, summaryColumns)
    .where(and(eq(contacts.customerId, customerId), visibleTo(actor, now)))
    .orderBy(desc(contacts.createdAt), desc(contacts.id))) as unknown as SummaryRow[];
  return withNextVisits(
    db,
    rows.map((row) => toSummary(row, actor)),
    now,
  );
}

/** O contato já passou do prazo do formulário: sem a ficha, a limpeza seguinte o apaga (#487). */
export async function pastOwnTerm(
  db: Database | Transaction,
  id: string,
  now: Date,
): Promise<boolean> {
  const [row] = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.id, id), isNull(contacts.anonymizedAt), withinOwnTerm(now)))
    .limit(1);
  return row === undefined;
}

/**
 * Contatos novos do ator, de quem espera há mais tempo para o mais recente: a
 * pendência do Início (#274).
 */
export async function listWaitingContacts(
  db: Database,
  actor: CatalogActor,
  now: Date,
  limit: number,
): Promise<ContactSummary[]> {
  const rows = (await baseQuery(db, summaryColumns)
    .where(and(visibleTo(actor, now), eq(contacts.status, "new")))
    .orderBy(asc(contacts.createdAt), asc(contacts.id))
    .limit(limit)) as unknown as SummaryRow[];
  return rows.map((row) => toSummary(row, actor));
}

/**
 * Contatos já respondidos que o ator vê e estão parados há `days` dias ou mais (#490),
 * desde o último retorno ou, sem nenhum, desde a última alteração, do mais esquecido
 * para o mais recente: a pendência do Início e a contagem do resumo semanal. A mesma regra de stalledFor, em SQL. O contato
 * novo fica de fora: já está em "Contatos sem resposta".
 */
export async function listStalledContacts(
  db: Database,
  actor: CatalogActor,
  now: Date,
  days: number,
): Promise<ContactSummary[]> {
  const since = sql`coalesce(${lastReturnAt()}, ${contacts.updatedAt})`;
  const limit = sql.param(staleBefore(now, days), contacts.updatedAt);
  const rows = (await baseQuery(db, summaryColumns)
    .where(
      and(
        visibleTo(actor, now),
        notInArray(contacts.status, ["new", ...ENDED_STATUSES]),
        lte(since, limit),
      ),
    )
    .orderBy(asc(since), asc(contacts.id))) as unknown as SummaryRow[];
  return rows.map((row) => toSummary(row, actor));
}

/** Resultado de trocar o responsável pelo atendimento (#490). */
export type ReassignResult = "changed" | "unchanged" | "closed" | "invalid-member" | "not-found";

/**
 * Passa o atendimento de um contato aberto a outra pessoa da Equipe (#490).
 * Só muda quem atende e a data da alteração: o ponteiro do rodízio e o
 * responsável pelo imóvel ficam como estão. Quem chama já conferiu o papel.
 * A pessoa é travada antes do contato, na ordem da exclusão da Equipe (que
 * trava a pessoa e depois limpa os contatos dela).
 */
export async function reassignContact(
  db: Database,
  id: string,
  memberId: string,
  now: Date = new Date(),
  authorUserId: string | null = null,
): Promise<ReassignResult> {
  return db.transaction(async (tx) => {
    const [member] = await tx
      .select({ id: teamMembers.id })
      .from(teamMembers)
      .where(eq(teamMembers.id, memberId))
      .limit(1)
      .for("update");
    if (!member) return "invalid-member";
    const [current] = await tx
      .select({ status: contacts.status, assignedMemberId: contacts.assignedMemberId })
      .from(contacts)
      .where(and(eq(contacts.id, id), activeContact(now)))
      .limit(1)
      .for("update");
    if (!current) return "not-found";
    if (ENDED_STATUSES.includes(current.status)) return "closed";
    if (current.assignedMemberId === member.id) return "unchanged";
    await tx
      .update(contacts)
      .set({ assignedMemberId: member.id, updatedAt: now })
      .where(eq(contacts.id, id));
    await insertEntry(
      tx,
      { contactId: id },
      { kind: "assigned", memberId: member.id },
      authorUserId,
      now,
    );
    return "changed";
  });
}

/**
 * Telefones dos contatos que o ator vê, pela mesma regra da página do contato:
 * quem só faz a visita em imóvel alheio não recebe o telefone (ADR-011 §2).
 */
export async function contactPhones(
  db: Database,
  actor: CatalogActor,
  ids: string[],
  now: Date,
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: contacts.id, phone: contacts.phone })
    .from(contacts)
    .leftJoin(offers, eq(contacts.offerId, offers.id))
    .leftJoin(properties, eq(offers.propertyId, properties.id))
    .where(and(inArray(contacts.id, ids), visibleTo(actor, now)));
  return new Map(rows.flatMap((row) => (row.phone ? [[row.id, row.phone] as const] : [])));
}

/** Contatos de cada etapa: as iniciais sempre aparecem, e as criadas pelo dono, só com contato. */
export type StageTotals = Record<(typeof CONTACT_STATUSES)[number], number> &
  Partial<Record<ContactStatus, number>>;

const noTotals = (): StageTotals => ({
  new: 0,
  talking: 0,
  visit_scheduled: 0,
  proposal: 0,
  closed: 0,
  lost: 0,
});

/** Quantos contatos o ator vê em cada etapa de cada funil; com `search`, só os da busca. */
export async function countByFunnel(
  db: Database,
  actor: CatalogActor,
  now: Date = new Date(),
  search = "",
): Promise<Record<Funnel, StageTotals>> {
  const rows = await db
    .select({
      kind: contacts.kind,
      purpose: offers.purpose,
      status: contacts.status,
      total: count(),
    })
    .from(contacts)
    .leftJoin(offers, eq(contacts.offerId, offers.id))
    .leftJoin(properties, eq(offers.propertyId, properties.id))
    .where(and(visibleTo(actor, now), searchFilter(search)))
    .groupBy(contacts.kind, offers.purpose, contacts.status);
  const totals = { sale: noTotals(), rent: noTotals(), owner: noTotals() };
  for (const row of rows) {
    const funnel = totals[funnelOf(row.kind, row.purpose)];
    funnel[row.status] = (funnel[row.status] ?? 0) + Number(row.total);
  }
  return totals;
}

/** Quantos contatos o ator vê em cada etapa, somando os funis. */
export async function countContacts(
  db: Database,
  actor: CatalogActor,
  now: Date = new Date(),
): Promise<StageTotals> {
  const totals = noTotals();
  for (const funnel of Object.values(await countByFunnel(db, actor, now))) {
    for (const [status, total] of Object.entries(funnel) as [ContactStatus, number][]) {
      totals[status] = (totals[status] ?? 0) + total;
    }
  }
  return totals;
}

/**
 * Contatos novos que o ator vê, para o menu do painel (#249): a mesma regra de
 * countContacts, inclusive o pedido do proprietário. Roda em toda tela, então
 * lê só a etapa "new" (pelo índice) e só junta o imóvel para o corretor.
 */
export async function countNewContacts(
  db: Database,
  actor: CatalogActor,
  now: Date = new Date(),
): Promise<number> {
  const query = db.select({ total: count() }).from(contacts).$dynamic();
  if (managedPropertiesFilter(actor)) {
    query
      .leftJoin(offers, eq(contacts.offerId, offers.id))
      .leftJoin(properties, eq(offers.propertyId, properties.id));
  }
  const [row] = await query.where(and(eq(contacts.status, "new"), visibleTo(actor, now)));
  return Number(row?.total ?? 0);
}

/** Resumo do mês corrente (#170), no calendário de Brasília. */
export interface MonthSummary {
  /** Contatos que chegaram no mês. */
  total: number;
  /** Contatos fechados no mês. */
  closed: number;
  /** Contatos perdidos no mês. */
  lost: number;
  /** Motivo mais comum entre os perdidos do mês; null sem perdidos. */
  topReason: { reason: LostReason; count: number } | null;
  /** Como chegaram os contatos do mês (#488), na ordem da lista fixa, só os canais com contato. */
  byChannel: { channel: ContactChannel; count: number }[];
}

/**
 * Totais do mês do ator: contatos que chegaram, fechados e perdidos (pelo dia
 * do encerramento) e o motivo mais comum da perda. Só contagens: conta também
 * o contato já anonimizado, porque a linha guarda a etapa e o motivo sem
 * identificação (ADR-011 §5). A conta é pelo código da etapa e do motivo, que
 * não muda com o nome (#491). Empate no motivo vale o primeiro da lista do dono.
 * Com `funnel`, só os contatos dele.
 */
export async function monthSummary(
  db: Database,
  actor: CatalogActor,
  now: Date = new Date(),
  funnel?: Funnel,
): Promise<MonthSummary> {
  const today = dateToBrasilia(now).day;
  const [year, month] = today.split("-").map(Number) as [number, number];
  const monthKey = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}-01`;
  const start = brasiliaToDate(monthKey(year, month), "00:00");
  const end = brasiliaToDate(
    month === 12 ? monthKey(year + 1, 1) : monthKey(year, month + 1),
    "00:00",
  );
  if (!start || !end) throw new Error("Mês inválido.");
  const access = contactAccess(actor);
  const scoped = (...conditions: (SQL | undefined)[]) =>
    and(access, funnel ? inFunnel(funnel) : undefined, ...conditions);
  const from = () =>
    db
      .select({ total: count() })
      .from(contacts)
      .leftJoin(offers, eq(contacts.offerId, offers.id))
      .leftJoin(properties, eq(offers.propertyId, properties.id));
  const arrived = await db
    .select({ channel: contacts.channel, total: count() })
    .from(contacts)
    .leftJoin(offers, eq(contacts.offerId, offers.id))
    .leftJoin(properties, eq(offers.propertyId, properties.id))
    .where(scoped(gte(contacts.createdAt, start), lt(contacts.createdAt, end)))
    .groupBy(contacts.channel);
  const endedIn = (status: ContactStatus) =>
    and(eq(contacts.status, status), gte(contacts.closedAt, start), lt(contacts.closedAt, end));
  const [won] = await from().where(scoped(endedIn("closed")));
  const reasons = await db
    .select({ reason: contacts.lostReason, total: count() })
    .from(contacts)
    .leftJoin(offers, eq(contacts.offerId, offers.id))
    .leftJoin(properties, eq(offers.propertyId, properties.id))
    .where(scoped(endedIn("lost")))
    .groupBy(contacts.lostReason);
  let lost = 0;
  const byReason = new Map<LostReason, number>();
  for (const row of reasons) {
    const total = Number(row.total);
    lost += total;
    if (row.reason) byReason.set(row.reason, total);
  }
  let topReason: MonthSummary["topReason"] = null;
  for (const { code: reason } of (await readContactConfig(db)).reasons) {
    const total = byReason.get(reason) ?? 0;
    if (total > (topReason?.count ?? 0)) topReason = { reason, count: total };
  }
  return {
    total: arrived.reduce((sum, row) => sum + Number(row.total), 0),
    closed: Number(won?.total ?? 0),
    lost,
    topReason,
    byChannel: CONTACT_CHANNELS.flatMap((channel) => {
      const total = Number(arrived.find((row) => row.channel === channel)?.total ?? 0);
      return total > 0 ? [{ channel, count: total }] : [];
    }),
  };
}

/**
 * Pedidos de visita de um imóvel entre `from` (incluído) e `to` (excluído), do
 * anúncio ou registrados no painel (#488), para o relatório ao proprietário
 * (#177). Só a contagem:
 * conta também o pedido apagado, porque a linha anonimizada guarda o tipo e o
 * dia (ADR-011 §5). Nenhum campo do contato sai daqui.
 */
export async function countVisitRequests(
  db: Database,
  propertyId: string,
  { from, to }: { from: Date; to: Date },
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(contacts)
    .innerJoin(offers, eq(contacts.offerId, offers.id))
    .where(
      and(
        eq(offers.propertyId, propertyId),
        eq(contacts.kind, "visit"),
        gte(contacts.createdAt, from),
        lt(contacts.createdAt, to),
      ),
    );
  return Number(row?.total ?? 0);
}

/** Contato de um anúncio: tem imóvel, então pode ter visita na agenda (#169). */
export type ListingContact = ContactSummary & { propertyId: string };

export function isListingContact<T extends ContactSummary>(
  contact: T,
): contact is T & { propertyId: string } {
  return contact.propertyId !== null;
}

/** Máximo de pedidos abertos oferecidos no "Marcar visita" (#169). */
export const OPEN_CONTACT_CHOICES = 200;

/**
 * Pedidos abertos (nem fechados nem perdidos) que o ator vê, dos mais recentes
 * aos mais antigos: as opções de interessado do "Marcar visita" (#169). Quem já
 * tem visita ou proposta pode marcar outra.
 * O pedido do proprietário (#210) fica de fora: a visita é de um imóvel do painel.
 */
export async function listOpenContacts(
  db: Database,
  actor: CatalogActor,
  now: Date = new Date(),
  limit = OPEN_CONTACT_CHOICES,
): Promise<ListingContact[]> {
  const rows = (await baseQuery(db, summaryColumns)
    .where(and(visibleTo(actor, now), isOpen(), isNotNull(contacts.offerId)))
    .orderBy(desc(contacts.createdAt), desc(contacts.id))
    .limit(limit)) as unknown as SummaryRow[];
  return rows.map((row) => toSummary(row, actor)).filter(isListingContact);
}

/**
 * Um contato que o ator vê, ou null: o de imóvel alheio, o inexistente, o
 * apagado e o vencido dão o mesmo null, e a rota responde o mesmo 404.
 */
export async function findContact(
  db: Database | Transaction,
  actor: CatalogActor,
  id: string,
  now: Date = new Date(),
): Promise<ContactDetail | null> {
  const [row] = (await baseQuery(db, {
    ...summaryColumns,
    phone: contacts.phone,
    email: contacts.email,
    period: contacts.period,
    message: contacts.message,
    origin: contacts.origin,
    destinationId: contacts.destinationId,
    registeredByUserId: contacts.registeredByUserId,
    assignedMemberId: contacts.assignedMemberId,
    customerId: contacts.customerId,
    retentionMonths: contactMonths(),
    consentVersion: contacts.consentVersion,
    consentAt: contacts.consentAt,
    promisedMonths: contacts.retentionMonths,
  })
    .where(and(eq(contacts.id, id), visibleTo(actor, now)))
    .limit(1)) as unknown as (SummaryRow & {
    phone: string | null;
    email: string | null;
    period: ContactPeriod | null;
    message: string | null;
    origin: string | null;
    destinationId: string | null;
    registeredByUserId: string | null;
    assignedMemberId: string | null;
    customerId: string | null;
    retentionMonths: number;
    consentVersion: string | null;
    consentAt: Date | null;
    promisedMonths: number;
  })[];
  if (!row || row.name === null || row.phone === null) return null;
  const { phone, email, period, message, origin, assignedMemberId, retentionMonths } = row;
  const [detail] = await withNextVisits(db, [toSummary(row, actor)], now);
  if (!detail) return null;
  const consent =
    row.consentVersion !== null && row.consentAt !== null
      ? { version: row.consentVersion, at: row.consentAt, months: row.promisedMonths }
      : null;
  const [registeredBy] = row.registeredByUserId
    ? await db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, row.registeredByUserId))
        .limit(1)
    : [];
  return {
    ...detail,
    phone,
    email,
    period,
    message,
    origin,
    destinationName: row.destinationId ? await destinationName(db, row.destinationId) : null,
    registeredByName: registeredBy?.name ?? null,
    assignedMemberId,
    customerId: row.customerId,
    retentionMonths,
    consent,
  };
}

/** Trava o contato ainda com dados e devolve a etapa, o motivo e o funil dele; ou null. */
export async function lockContactStage(tx: Transaction, id: string) {
  const [row] = await tx
    .select({
      status: contacts.status,
      lostReason: contacts.lostReason,
      kind: contacts.kind,
      offerId: contacts.offerId,
    })
    .from(contacts)
    .where(and(eq(contacts.id, id), isNull(contacts.anonymizedAt)))
    .limit(1)
    .for("update");
  if (!row) return null;
  const [offer] = row.offerId
    ? await tx
        .select({ purpose: offers.purpose })
        .from(offers)
        .where(eq(offers.id, row.offerId))
        .limit(1)
    : [];
  const { status, lostReason } = row;
  return { status, lostReason, funnel: funnelOf(row.kind, offer?.purpose ?? null) };
}

/** Resultado de mudar a etapa: o motivo da perda é obrigatório em "Perdido". */
export type StageResult =
  | "changed"
  | "unchanged"
  | "reason-required"
  /** A etapa não existe no funil do contato ou está desativada. */
  | "unknown-stage"
  | "not-found";

/**
 * Muda a etapa (#170), para uma das ativas no funil do contato (#491). Encerrar
 * (fechado ou perdido) marca o início do prazo de guarda; reabrir o limpa, junto
 * com o motivo. "Perdido" exige um dos motivos ativos: sem ele, nada muda. O
 * motivo de outra etapa é descartado. Com `from`, só muda o contato que ainda
 * está nessa etapa. A mudança entra no histórico (#498), com quem a fez.
 */
export async function setContactStage(
  db: Database,
  id: string,
  status: string,
  lostReason: string | null,
  now: Date = new Date(),
  from?: ContactStatus,
  authorUserId: string | null = null,
): Promise<StageResult> {
  return db.transaction((tx) =>
    setContactStageIn(tx, id, status, lostReason, { now, from, authorUserId }),
  );
}

/** setContactStage dentro de uma transação já aberta. */
export async function setContactStageIn(
  tx: Transaction,
  id: string,
  status: string,
  lostReason: string | null,
  {
    now,
    from,
    authorUserId,
  }: { now: Date; from?: ContactStatus | undefined; authorUserId: string | null },
): Promise<StageResult> {
  const current = await lockContactStage(tx, id);
  if (!current) return "not-found";
  if (from && current.status !== from) return "unchanged";
  const config = await readContactConfig(tx);
  // A etapa e o motivo em que o contato já está valem mesmo desativados.
  const stage = funnelStages(config, current.funnel).find(
    ({ code, active }) => code === status && (active || code === current.status),
  );
  if (!stage) return "unknown-stage";
  let reason: LostReason | null = null;
  if (stage.code === "lost") {
    reason =
      config.reasons.find(
        ({ code, active }) => code === lostReason && (active || code === current.lostReason),
      )?.code ?? null;
    if (!reason) return "reason-required";
  }
  if (current.status === stage.code && current.lostReason === reason) return "unchanged";
  const ended = ENDED_STATUSES.includes(stage.code);
  const sameStage = current.status === stage.code;
  await tx
    .update(contacts)
    .set({
      status: stage.code,
      lostReason: reason,
      updatedAt: now,
      // Corrigir só o motivo não é mudança de etapa: o prazo não recomeça, nem o da ficha (#487).
      ...(sameStage ? {} : { closedAt: ended ? now : null, stageChangedAt: now }),
    })
    .where(eq(contacts.id, id));
  await insertEntry(
    tx,
    { contactId: id },
    { kind: "stage", stage: stage.code, lostReason: reason },
    authorUserId,
    now,
  );
  return "changed";
}

/**
 * Apaga a identificação de contatos (ADR-011 §5): nome, telefone, e-mail e
 * mensagem somem e as datas ficam só com o dia. O contato fechado ou perdido
 * mantém a etapa e o motivo; o que estava aberto passa a perdido, "sem
 * retorno". Ficam a oferta, o tipo, o período, a origem, como chegou, quem
 * registrou e os dias de chegada e de encerramento.
 * Nas visitas ligadas (#169), some o retorno; o nome delas já vem do contato.
 * O histórico do contato (#498), com as notas, as tarefas (#499) e a parceria (#528) saem
 * inteiros; do primeiro retorno fica o dia.
 * No pedido do proprietário (#210), sai a linha com o imóvel descrito.
 * A linha também deixa de apontar para a ficha de cliente (#487), que a
 * identificaria de novo; a ficha guarda só o dia da interação.
 */
async function anonymize(db: Database, ids: string[], now: Date): Promise<number> {
  return ids.length === 0 ? 0 : db.transaction((tx) => anonymizeIn(tx, ids, now));
}

/** A anonimização dentro de uma transação já aberta (a conversão em imóvel, #210). */
export async function anonymizeIn(tx: Transaction, ids: string[], now: Date): Promise<number> {
  const rows = await tx
    .select({
      id: contacts.id,
      createdAt: contacts.createdAt,
      consentAt: contacts.consentAt,
      closedAt: contacts.closedAt,
      firstReturnAt: contacts.firstReturnAt,
      status: contacts.status,
      lostReason: contacts.lostReason,
      customerId: contacts.customerId,
      stageChangedAt: contacts.stageChangedAt,
    })
    .from(contacts)
    .where(and(inArray(contacts.id, ids), isNull(contacts.anonymizedAt)))
    .for("update");
  const day = dayOf(now);
  for (const row of rows) {
    if (row.customerId) {
      await keepInteraction(tx, row.customerId, row.createdAt, row.stageChangedAt);
      const [visit] = await tx
        .select({ last: max(visits.startsAt) })
        .from(visits)
        .where(and(eq(visits.contactId, row.id), ne(visits.status, "canceled")));
      await keepInteraction(
        tx,
        row.customerId,
        visit?.last ?? null,
        await lastPersonEntry(tx, row.id),
        await lastTaskFact(tx, row.id),
      );
    }
    await tx
      .update(contacts)
      .set({
        customerId: null,
        stageChangedAt: null,
        name: null,
        phone: null,
        email: null,
        message: null,
        confirmationSentAt: null,
        ...(ENDED_STATUSES.includes(row.status)
          ? {}
          : { status: "lost" as const, lostReason: "no_reply" as const }),
        createdAt: dayOf(row.createdAt),
        consentAt: row.consentAt ? dayOf(row.consentAt) : null,
        closedAt: row.closedAt ? dayOf(row.closedAt) : day,
        firstReturnAt: row.firstReturnAt ? dayOf(row.firstReturnAt) : null,
        updatedAt: day,
        anonymizedAt: day,
      })
      .where(eq(contacts.id, row.id));
  }
  const erased = rows.map((row) => row.id);
  await eraseContactEntries(tx, erased);
  await eraseContactTasks(tx, erased);
  await eraseContactPartners(tx, erased);
  if (rows.length > 0) {
    await tx.delete(ownerLeads).where(
      inArray(
        ownerLeads.contactId,
        rows.map((row) => row.id),
      ),
    );
    const ofContacts = inArray(
      visits.contactId,
      rows.map((row) => row.id),
    );
    await tx.update(visits).set({ feedback: null, guestName: null }).where(ofContacts);
    // Sem o contato, ninguém confirma o horário pedido no site (#495): ele volta a ficar livre.
    await tx
      .update(visits)
      .set({ status: "canceled" })
      .where(and(ofContacts, eq(visits.status, "requested")));
  }
  return rows.length;
}

/**
 * Guarda na ficha o dia das interações de um registro que vai deixar de apontar
 * para ela por ter sido apagado (#487). Sem isso, apagar um contato poderia vencer
 * a ficha na mesma hora.
 */
export async function keepInteraction(
  tx: Transaction,
  customerId: string,
  ...dates: (Date | null)[]
): Promise<void> {
  const times = dates.flatMap((date) => (date ? [date.getTime()] : []));
  if (times.length === 0) return;
  const last = sql.param(dayOf(new Date(Math.max(...times))), customers.interactedAt);
  await tx
    .update(customers)
    .set({ interactedAt: sql`greatest(${customers.interactedAt}, ${last})` })
    .where(eq(customers.id, customerId));
}

/** Trava a ficha antes dos registros dela, na mesma ordem da exclusão da ficha. */
export async function lockCustomer(tx: Transaction, id: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: customers.id })
    .from(customers)
    .where(eq(customers.id, id))
    .limit(1)
    .for("update");
  return row !== undefined;
}

/**
 * Trava o contato, depois da ficha dele, na ordem da exclusão da ficha. Null se ele
 * já não pode ser mostrado: agir num registro vencido traria de volta uma ficha que a
 * limpeza ainda não apagou.
 */
export async function lockActiveContact(
  tx: Transaction,
  id: string,
  customerId: string | null,
  now: Date,
) {
  if (customerId !== null) await lockCustomer(tx, customerId);
  const locked = await lockContactStage(tx, id);
  if (!locked) return null;
  const [active] = await tx
    .select({ firstReturnAt: contacts.firstReturnAt })
    .from(contacts)
    .where(and(eq(contacts.id, id), activeContact(now)))
    .limit(1);
  return active ? { ...locked, ...active } : null;
}

/** Trava a ficha ainda no prazo; false se ela já venceu ou saiu. */
export async function lockActiveCustomer(tx: Transaction, id: string, now: Date): Promise<boolean> {
  if (!(await lockCustomer(tx, id))) return false;
  const [active] = await tx
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.id, id), activeCustomer(now)))
    .limit(1);
  return active !== undefined;
}

/**
 * "Apagar agora" do painel, só deste contato: a ficha de cliente ligada continua.
 * Quem chama já conferiu que o ator vê o contato. A trava da entrada (lockIntake) é a
 * mesma de quem liga o contato a uma ficha: a ligação lida aqui não muda no meio.
 */
export async function eraseContact(
  db: Database,
  id: string,
  now: Date = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockIntake(tx);
    const [row] = await tx
      .select({ customerId: contacts.customerId })
      .from(contacts)
      .where(eq(contacts.id, id))
      .limit(1);
    if (row?.customerId) await lockCustomer(tx, row.customerId);
    await anonymizeIn(tx, [id], now);
  });
}

/**
 * Aplica o prazo de guarda (ADR-011 §3), idempotente: anonimiza os contatos
 * fechados ou perdidos há mais tempo que o prazo e encerra e anonimiza os abertos sem
 * nenhuma alteração no mesmo prazo. O contato ligado a uma ficha de cliente sai
 * com ela (purgeExpiredCustomers). Devolve quantos foram apagados.
 */
export async function purgeExpiredContacts(db: Database, now: Date = new Date()): Promise<number> {
  const cutoff = retentionCutoff(now, contactMonths());
  const expired = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        isNull(contacts.anonymizedAt),
        isNull(contacts.customerId),
        or(
          and(
            inArray(contacts.status, ENDED_STATUSES),
            or(isNull(contacts.closedAt), lt(contacts.closedAt, cutoff)),
          ),
          and(isOpen(), lt(contacts.updatedAt, cutoff)),
        ),
      ),
    );
  return anonymize(
    db,
    expired.map((row) => row.id),
    now,
  );
}

/** Contatos e pedidos de proprietários ainda guardados que aceitaram uma versão do termo (#484). */
export async function countAcceptedContacts(
  db: Database,
  version: string,
  now: Date,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(contacts)
    .where(and(eq(contacts.consentVersion, version), activeContact(now)));
  return row?.total ?? 0;
}

/** Contatos que saem em `at` só porque o prazo aplicado passou a `months` (fim da carência). */
export async function countErasedByReduction(
  db: Database,
  months: number,
  at: Date,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(contacts)
    .where(and(activeContact(at), not(activeContact(at, months))));
  return row?.total ?? 0;
}
