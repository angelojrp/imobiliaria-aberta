import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, isNull, notInArray } from "drizzle-orm";
import { type CatalogActor, canManageProperty, findPropertyOwnership } from "../catalog/access.js";
import { insertOffer, insertProperty } from "../catalog/catalog.js";
import type { OfferInput } from "../catalog/forms.js";
import { normalizeSearchText } from "../catalog/model.js";
import { findNeighborhoodByName } from "../catalog/neighborhoods.js";
import type { Database } from "../db/client.js";
import { contacts, ownerLeads } from "../db/schema.js";
import { insertOwner } from "../owners/owners.js";
import type { Acceptance } from "../terms/terms.js";
import {
  acceptedMonths,
  anonymizeIn,
  findContact,
  REPEAT_WINDOW_MS,
  type SavedContact,
} from "./contacts.js";
import { chooseAssignee, lockIntake } from "./distribution.js";
import { ENDED_CONTACT_STATUSES } from "./model.js";
import { draftTitle, type OwnerLeadRequest, ownerNotes } from "./owner-lead.js";

/**
 * Contatos de captação (#210, ADR-011): gravar o pedido do proprietário e
 * converter em imóvel. O resto (acesso, etapas, prazo e exclusão) é o dos
 * demais contatos, em contacts.ts.
 */

/**
 * Grava o pedido do proprietário, atribuído pelo rodízio (#168). O mesmo
 * telefone e o mesmo e-mail, com o mesmo imóvel descrito, em 24 horas e com o
 * pedido ainda aberto, atualizam esse pedido. Qualquer diferença no imóvel é
 * outro pedido: a pessoa pode ter dois para anunciar, e um não apaga o outro.
 */
export async function saveOwnerLead(
  db: Database,
  request: OwnerLeadRequest,
  acceptance: Acceptance,
  now: Date = new Date(),
): Promise<Omit<SavedContact, "visit">> {
  return db.transaction(async (tx) => {
    await lockIntake(tx);
    const recent = await tx
      .select({
        id: contacts.id,
        assignedMemberId: contacts.assignedMemberId,
        neighborhood: ownerLeads.neighborhood,
        area: ownerLeads.area,
        bedrooms: ownerLeads.bedrooms,
      })
      .from(contacts)
      .innerJoin(ownerLeads, eq(ownerLeads.contactId, contacts.id))
      .where(
        and(
          eq(contacts.kind, "owner"),
          eq(contacts.phone, request.phone),
          request.email === null ? isNull(contacts.email) : eq(contacts.email, request.email),
          isNull(contacts.anonymizedAt),
          notInArray(contacts.status, [...ENDED_CONTACT_STATUSES]),
          gte(contacts.createdAt, new Date(now.getTime() - REPEAT_WINDOW_MS)),
          eq(ownerLeads.propertyType, request.propertyType),
          eq(ownerLeads.cityCode, request.city.ibgeCode),
        ),
      )
      .orderBy(desc(contacts.createdAt))
      .for("update");
    const open = recent.find(
      (row) =>
        normalizeSearchText(row.neighborhood) === normalizeSearchText(request.neighborhood) &&
        row.area === request.area &&
        row.bedrooms === request.bedrooms,
    );
    const fields = {
      name: request.name,
      message: request.message,
      ...acceptance,
      retentionMonths: acceptedMonths(acceptance),
      updatedAt: now,
    };
    if (open) {
      await tx.update(contacts).set(fields).where(eq(contacts.id, open.id));
      await tx
        .update(ownerLeads)
        .set({ purpose: request.purpose })
        .where(eq(ownerLeads.contactId, open.id));
      return { id: open.id, outcome: "updated", assignedMemberId: open.assignedMemberId };
    }
    const id = randomUUID();
    const assignedMemberId = await chooseAssignee(tx, null);
    await tx.insert(contacts).values({
      ...fields,
      id,
      assignedMemberId,
      offerId: null,
      kind: "owner",
      period: null,
      phone: request.phone,
      email: request.email,
      origin: request.origin,
      status: "new",
      createdAt: now,
    });
    await tx.insert(ownerLeads).values({
      contactId: id,
      purpose: request.purpose,
      propertyType: request.propertyType,
      cityCode: request.city.ibgeCode,
      neighborhood: request.neighborhood,
      area: request.area,
      bedrooms: request.bedrooms,
    });
    return { id, outcome: "created", assignedMemberId };
  });
}

/** O que a pessoa conferiu antes de converter (#274). */
export interface LeadChoices {
  neighborhoodId: string | null;
  /** Oferta em rascunho; null quando o preço ainda não foi combinado. */
  offer: OfferInput | null;
}

/**
 * "Converter em imóvel": cria o imóvel em rascunho, com o bairro e a oferta
 * conferidos em `choices`, leva o titular para a aba Proprietário e anonimiza o
 * contato, tudo na mesma transação. Assim os dados da pessoa ficam num lugar
 * só, e passa a valer a regra do caso "Proprietário" (ADR-011). Quem atendia o
 * pedido vira o responsável pelo imóvel, para o corretor continuar a vê-lo.
 *
 * Devolve o id do imóvel, ou null se o ator não vê o contato, se ele não é de
 * captação ou se outro clique já o converteu (convertedProperty acha o imóvel).
 */
export async function convertOwnerLead(
  db: Database,
  actor: CatalogActor,
  id: string,
  choices: LeadChoices,
  now: Date = new Date(),
): Promise<string | null> {
  return db.transaction(async (tx) => {
    // A trava vem antes da leitura: dois cliques não criam dois imóveis.
    await tx.select({ id: contacts.id }).from(contacts).where(eq(contacts.id, id)).for("update");
    const contact = await findContact(tx, actor, id, now);
    if (!contact?.lead) return null;
    const { lead } = contact;
    // O bairro como a pessoa escreveu só sai das observações se for o mesmo nome.
    const named = await findNeighborhoodByName(tx, lead.city.ibgeCode, lead.neighborhood);
    const kept = named !== undefined && named.id === choices.neighborhoodId;
    const isLand = lead.propertyType === "land" || lead.propertyType === "rural";
    const propertyId = await insertProperty(
      tx,
      {
        type: lead.propertyType,
        title: draftTitle(lead),
        description: "",
        bedrooms: lead.bedrooms,
        bathrooms: null,
        parkingSpaces: null,
        builtArea: isLand ? null : lead.area,
        landArea: isLand ? lead.area : null,
        cityCode: lead.city.ibgeCode,
        city: "",
        neighborhoodId: choices.neighborhoodId,
        reference: "",
        latitude: null,
        longitude: null,
        locationPrecision: "city",
      },
      { userId: actor.userId, responsibleMemberId: contact.assignedMemberId },
      now,
    );
    if (choices.offer) await insertOffer(tx, propertyId, choices.offer, now);
    await insertOwner(
      tx,
      propertyId,
      {
        name: contact.name,
        phone: contact.phone,
        email: contact.email,
        notes: ownerNotes(lead.purpose, kept ? null : lead.neighborhood, contact.message),
      },
      now,
    );
    await tx
      .update(contacts)
      .set({ status: "closed", lostReason: null, closedAt: now, convertedPropertyId: propertyId })
      .where(eq(contacts.id, id));
    await anonymizeIn(tx, [id], now);
    return propertyId;
  });
}

/** Imóvel criado de um contato já convertido, se o ator mantém esse imóvel; senão, null. */
export async function convertedProperty(
  db: Database,
  actor: CatalogActor,
  id: string,
): Promise<string | null> {
  const [row] = await db
    .select({ propertyId: contacts.convertedPropertyId })
    .from(contacts)
    .where(eq(contacts.id, id))
    .limit(1);
  if (!row?.propertyId) return null;
  const property = await findPropertyOwnership(db, row.propertyId);
  return property && canManageProperty(actor, property) ? row.propertyId : null;
}
