import type { FastifyBaseLogger } from "fastify";
import type { Mailer } from "../auth/mailer.js";
import type { PublicListing } from "../catalog/catalog.js";
import { findSimilarListings } from "../catalog/similar.js";
import type { Database } from "../db/client.js";
import type { SiteIdentity } from "../site/settings.js";
import {
  buildConfirmationEmail,
  type ConfirmationEmail,
  type ReplyContact,
} from "./confirmation.js";
import { releaseConfirmation } from "./contacts.js";
import { signLinkToken } from "./link-token.js";
import type { ContactRequest } from "./model.js";
import type { OwnerLeadRequest } from "./owner-lead.js";
import { buildOwnerLeadEmail } from "./owner-lead-email.js";

/** Endereço da página "Apagar meus dados" (GET mostra, POST apaga). */
export const ERASE_PATH = "/privacidade/apagar";

/** Link "Apagar meus dados" do e-mail: o id do contato e o token (ADR-011 §4), na querystring. */
export function eraseLink(baseUrl: string, secret: string, contactId: string): string {
  const url = new URL(ERASE_PATH, baseUrl);
  url.searchParams.set("c", contactId);
  url.searchParams.set("t", signLinkToken(secret, "contact-erase", contactId));
  return url.href;
}

/** Quem retorna o pedido: o corretor responsável visível no site ou, sem ele, o próprio site. */
export function replyContact(listing: PublicListing, identity: SiteIdentity): ReplyContact {
  if (listing.responsible) {
    return { name: listing.responsible.name, phone: listing.responsible.whatsapp };
  }
  return siteReply(identity);
}

/** O próprio site retorna: sem corretor do imóvel nem atribuído. */
function siteReply(identity: SiteIdentity): ReplyContact {
  return { name: identity.name, phone: identity.whatsapp ?? identity.phone };
}

export interface ConfirmationDeps {
  db: Database;
  mailer: Mailer;
  log: FastifyBaseLogger;
  /** AUTH_SECRET: assina o link de apagar. */
  secret: string;
  baseUrl: string;
}

export interface ConfirmationRequest {
  contactId: string;
  email: string;
  request: Pick<ContactRequest, "name" | "kind" | "visitAt"> & {
    period: ContactRequest["period"] | null;
  };
  /** Registrado no painel (#488): o texto não diz que o pedido veio do anúncio. */
  registered?: boolean;
  listing: PublicListing;
  identity: SiteIdentity;
  chatUrl: string | undefined;
  /** Quem retorna, quando o pedido foi atribuído a um corretor visível (#168); senão, replyContact. */
  assigned?: ReplyContact | undefined;
}

/**
 * Monta e envia a confirmação de um pedido (#167, #210). Falha de envio ou de montagem devolve a
 * reserva do contato e registra só o código do erro: nunca o destinatário, o
 * contato nem o texto (ADR-011 §8). O pedido já está gravado, então a falha não
 * volta para quem preencheu o formulário.
 */
async function deliver(
  deps: ConfirmationDeps,
  contactId: string,
  email: string,
  build: (eraseUrl: string) => Promise<ConfirmationEmail>,
): Promise<void> {
  try {
    const message = await build(eraseLink(deps.baseUrl, deps.secret, contactId));
    await deps.mailer.send({ to: email, ...message });
  } catch (error) {
    const { code } = (error ?? {}) as { code?: unknown };
    deps.log.warn(
      { code: typeof code === "string" ? code : "EUNKNOWN" },
      "confirmação do pedido não enviada",
    );
    await releaseConfirmation(deps.db, contactId).catch(() => undefined);
  }
}

/** Confirmação do pedido de visita ou de informação (#167). */
export function sendConfirmation(
  deps: ConfirmationDeps,
  {
    contactId,
    email,
    request,
    registered,
    listing,
    identity,
    chatUrl,
    assigned,
  }: ConfirmationRequest,
): Promise<void> {
  return deliver(deps, contactId, email, async (eraseUrl) =>
    buildConfirmationEmail({
      identity,
      baseUrl: deps.baseUrl,
      listing,
      similar: await findSimilarListings(deps.db, listing),
      name: request.name,
      kind: request.kind,
      period: request.period,
      visitAt: request.visitAt ?? null,
      registered,
      reply: assigned ?? replyContact(listing, identity),
      chatUrl,
      eraseUrl,
    }),
  );
}

/** Confirmação do pedido do proprietário (#210). */
export function sendOwnerLeadConfirmation(
  deps: ConfirmationDeps,
  {
    contactId,
    email,
    request,
    identity,
    chatUrl,
    assigned,
  }: Omit<ConfirmationRequest, "listing" | "request" | "registered"> & {
    request: OwnerLeadRequest;
  },
): Promise<void> {
  return deliver(deps, contactId, email, (eraseUrl) =>
    buildOwnerLeadEmail({
      identity,
      baseUrl: deps.baseUrl,
      lead: request,
      name: request.name,
      reply: assigned ?? siteReply(identity),
      chatUrl,
      eraseUrl,
    }),
  );
}
