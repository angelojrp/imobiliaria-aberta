import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import {
  type ContactDetail,
  type ContactFilter,
  countContacts,
  eraseContact,
  findContact,
  listContacts,
  setContactStatus,
} from "../../contacts/contacts.js";
import {
  CONTACT_STATUS_LABELS,
  CONTACT_STATUSES,
  type ContactStatus,
  isContactStatus,
  RETENTION_MONTHS,
  requestSummary,
} from "../../contacts/model.js";
import type { Database } from "../../db/client.js";
import { visitOriginLabel } from "../../site/origin.js";
import { formatWhatsapp, type SiteSettings, whatsappUrl } from "../../site/settings.js";
import { ContactStatusChip, contactTitle, whenText } from "../../views/contacts.js";
import { CsrfField, formatDate, Notice } from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import {
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
} from "../../views/panel.js";
import { listingCode } from "../listing.js";
import { catalogActorOf } from "./context.js";

export interface ContactPanelOptions {
  db: Database;
  site: SiteSettings;
}

const BASE = "/painel/contatos";

/** Abas da lista: chave da URL, filtro e rótulo. */
const TABS: { key: string; filter: ContactFilter; label: string }[] = [
  { key: "novos", filter: "new", label: "Novos" },
  { key: "conversa", filter: "talking", label: "Em conversa" },
  { key: "encerrados", filter: "closed", label: "Encerrados" },
  { key: "todos", filter: "all", label: "Todos" },
];

/** Avisos fixos depois de uma ação: nada da URL é refletido. */
const NOTICES: Record<string, string> = {
  situacao: "Situação atualizada.",
  apagado: "Contato apagado. Ficou só a contagem, sem nome nem telefone.",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const ListQuery = Type.Object(
  {
    situacao: Type.Optional(Type.String({ maxLength: 20 })),
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
  },
  { additionalProperties: false },
);
const Params = Type.Object({ id: Type.String({ maxLength: 60 }) }, { additionalProperties: false });
const DetailQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const StatusBody = Type.Object(
  { _csrf: Type.Optional(Type.String()), situacao: Type.String({ maxLength: 20 }) },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String()) },
  { additionalProperties: false },
);

/** Mensagem pronta do "Responder no WhatsApp". */
function replyMessage(contact: ContactDetail, siteName: string): string {
  const first = contact.name.split(" ")[0] ?? contact.name;
  return `Olá, ${first}! Aqui é de ${siteName}, sobre o seu pedido do imóvel "${contact.propertyTitle}" (cód. ${listingCode(contact.propertyId)}).`;
}

/**
 * Contatos do painel (/painel/contatos, #166, protótipo P06): pedidos de visita
 * e de informação feitos no anúncio, com a situação editável e o "Apagar
 * agora". Dono e assistente veem todos; o corretor, só os dos imóveis que ele
 * mantém (ADR-010 §2). Contato alheio, inexistente, apagado ou com id
 * malformado: o mesmo 404.
 */
export const contactPanelRoutes: FastifyPluginAsyncTypebox<ContactPanelOptions> = async (
  app,
  { db, site },
) => {
  const send = (reply: FastifyReply, html: string) =>
    reply.type("text/html; charset=utf-8").send(html);

  const hidden = async (reply: FastifyReply) => {
    const shell = panelShell(reply.request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title="Contato não encontrado" current="contatos">
        <PanelHead title="Contato não encontrado" back={{ href: BASE, label: "Contatos" }} />
        <p>Este contato não existe, já foi apagado ou não é de um imóvel seu.</p>
      </PanelPage>
    );
    return reply.code(404).type("text/html; charset=utf-8").send(html);
  };

  /** Contato da URL que o usuário vê, ou null (e a rota responde 404). */
  const load = (request: FastifyRequest, id: string) =>
    UUID.test(id) ? findContact(db, catalogActorOf(request), id) : Promise.resolve(null);

  app.get("/", { schema: { querystring: ListQuery } }, async (request, reply) => {
    const actor = catalogActorOf(request);
    const tab = TABS.find((item) => item.key === request.query.situacao) ?? TABS[0];
    if (!tab) throw new Error("Abas dos contatos vazias.");
    const now = new Date();
    const [identity, totals, list] = await Promise.all([
      site.identity(),
      countContacts(db, actor, now),
      listContacts(db, actor, tab.filter, now),
    ]);
    const notice = request.query.aviso ? NOTICES[request.query.aviso] : undefined;
    const shell = panelShell(request, reply, identity.name);
    const count = (filter: ContactFilter) =>
      filter === "all" ? totals.new + totals.talking + totals.closed : totals[filter];
    const html = await (
      <PanelPage shell={shell} title="Contatos" current="contatos">
        <PanelHead title="Contatos" />
        <p class="t2">
          Pedidos de visita e de informação feitos pelo site.
          {actor.role === "broker"
            ? " Você vê os contatos dos imóveis que atende e os que chegaram para você."
            : " Cada corretor vê os contatos dos próprios imóveis e os que chegaram para ele."}
          {actor.role === "owner" ? (
            <>
              {" "}
              <a href="/painel/site/contatos">Quem recebe os contatos do site</a>
            </>
          ) : (
            ""
          )}
        </p>
        <Notice message={notice} />
        <nav class="tabs" aria-label="Filtrar por situação">
          {TABS.map((item) => {
            const href = item.key === "novos" ? BASE : `${BASE}?situacao=${item.key}`;
            const label = (
              <>
                <span safe>{item.label}</span>
                <span class="n" safe>
                  {String(count(item.filter))}
                </span>
              </>
            );
            return item.key === tab.key ? (
              <a class="tab" href={href} aria-current="page">
                {label}
              </a>
            ) : (
              <a class="tab" href={href}>
                {label}
              </a>
            );
          })}
        </nav>
        {count(tab.filter) > list.length ? (
          <p class="small t2" role="status" safe>
            {`Mostrando os ${list.length} contatos mais recentes de ${count(tab.filter)}. Encerre os já atendidos para ver os mais antigos.`}
          </p>
        ) : (
          ""
        )}
        {list.length === 0 ? (
          <div class="empty">
            <span class="ic">
              <Icon name="chat" size={28} />
            </span>
            <h2>Nenhum contato nesta situação.</h2>
            <p>Os pedidos feitos no anúncio de um imóvel aparecem aqui.</p>
          </div>
        ) : (
          <ul class="box lead-list">
            {list.map((contact) => (
              <li class="lead-row" data-status={contact.status}>
                <span class="stack lead-main">
                  <a class="lead-name" href={`${BASE}/${contact.id}`} safe>
                    {contactTitle(contact)}
                  </a>
                  <span class="small t2" safe>
                    {contact.propertyTitle}
                  </span>
                </span>
                <span class="small t2 lead-who" safe>
                  {contact.assignedName ?? contact.responsibleName ?? "Sem responsável"}
                </span>
                <span class="lead-when">
                  <ContactStatusChip status={contact.status} />
                  <span class="small t2" safe>
                    {whenText(contact.createdAt, now)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </PanelPage>
    );
    return send(reply, await html);
  });

  app.get(
    "/:id",
    { schema: { params: Params, querystring: DetailQuery } },
    async (request, reply) => {
      const contact = await load(request, request.params.id);
      if (!contact) return hidden(reply);
      const identity = await site.identity();
      const shell = panelShell(request, reply, identity.name);
      const notice = request.query.aviso ? NOTICES[request.query.aviso] : undefined;
      const url = `${BASE}/${contact.id}`;
      const chat = `${whatsappUrl(contact.phone)}?text=${encodeURIComponent(replyMessage(contact, identity.name))}`;
      const now = new Date();
      const html = await (
        <PanelPage shell={shell} title={contact.name} current="contatos">
          <PanelHead title={contact.name} back={{ href: BASE, label: "Contatos" }} />
          <Notice message={notice} />
          <section class="box stack lead-detail" aria-label="Pedido">
            <div class="row">
              <ContactStatusChip status={contact.status} />
              <span class="small t2" safe>
                {`Chegou ${whenText(contact.createdAt, now)} (${formatDate(contact.createdAt)})`}
              </span>
            </div>
            <dl class="dl">
              <div>
                <dt>Pedido</dt>
                <dd safe>{requestSummary(contact.kind, contact.period)}</dd>
              </div>
              <div>
                <dt>Imóvel</dt>
                <dd>
                  <a href={`/painel/imoveis/${contact.propertyId}`} safe>
                    {`${contact.propertyTitle} (cód. ${listingCode(contact.propertyId)})`}
                  </a>
                </dd>
              </div>
              <div>
                <dt>Telefone</dt>
                <dd class="num" safe>
                  {formatWhatsapp(contact.phone)}
                </dd>
              </div>
              {contact.email ? (
                <div>
                  <dt>E-mail</dt>
                  <dd>
                    <a href={`mailto:${contact.email}`} safe>
                      {contact.email}
                    </a>
                  </dd>
                </div>
              ) : (
                ""
              )}
              {contact.message ? (
                <div>
                  <dt>Mensagem</dt>
                  <dd class="pre" safe>
                    {contact.message}
                  </dd>
                </div>
              ) : (
                ""
              )}
              <div>
                <dt>Veio de</dt>
                <dd safe>{visitOriginLabel(contact.origin)}</dd>
              </div>
              <div>
                <dt>Atendido por</dt>
                <dd safe>{contact.assignedName ?? "Número da imobiliária"}</dd>
              </div>
              <div>
                <dt>Responsável pelo imóvel</dt>
                <dd safe>{contact.responsibleName ?? "Sem responsável"}</dd>
              </div>
            </dl>
            <a class="btn btn-primary" href={chat} rel="noopener noreferrer">
              <Icon name="chat" />
              Responder no WhatsApp
            </a>
            <a class="btn btn-secondary" href={`/painel/agenda?contato=${contact.id}#marcar`}>
              <Icon name="calendar" />
              Marcar visita
            </a>
            <form class="stack lead-status" method="post" action={`${url}/situacao`}>
              <CsrfField token={shell.csrf} />
              <div class="field">
                <label class="label" for="situacao">
                  Situação
                </label>
                <select class="select" id="situacao" name="situacao">
                  {CONTACT_STATUSES.map((status) => (
                    <option value={status} selected={status === contact.status} safe>
                      {CONTACT_STATUS_LABELS[status]}
                    </option>
                  ))}
                </select>
              </div>
              <button class="btn btn-secondary" type="submit">
                Salvar situação
              </button>
            </form>
            <p class="small t2">
              {`Os dados de contato são apagados ${RETENTION_MONTHS} meses depois do encerramento.`}
            </p>
            <div class="row">
              <ConfirmLink
                href={`${url}/apagar`}
                action={`${url}/apagar`}
                csrf={shell.csrf}
                message="Apagar o nome, o telefone e a mensagem deste contato? Fica só a contagem."
                label="Apagar agora"
                confirmLabel="Apagar agora"
              />
            </div>
          </section>
        </PanelPage>
      );
      return send(reply, await html);
    },
  );

  app.post(
    "/:id/situacao",
    { schema: { params: Params, body: StatusBody } },
    async (request, reply) => {
      const contact = await load(request, request.params.id);
      if (!contact) return hidden(reply);
      const status = request.body.situacao;
      if (!isContactStatus(status)) return reply.redirect(`${BASE}/${contact.id}`, 303);
      await setContactStatus(db, contact.id, status as ContactStatus);
      return reply.redirect(`${BASE}/${contact.id}?aviso=situacao`, 303);
    },
  );

  app.get("/:id/apagar", { schema: { params: Params } }, async (request, reply) => {
    const contact = await load(request, request.params.id);
    if (!contact) return hidden(reply);
    const shell = panelShell(request, reply, (await site.identity()).name);
    const url = `${BASE}/${contact.id}`;
    const html = await (
      <PanelPage shell={shell} title="Apagar contato" current="contatos">
        <ConfirmContent
          title="Apagar este contato?"
          text="O nome, o telefone e a mensagem somem agora e não voltam. Fica só a contagem do pedido, sem identificação."
          action={`${url}/apagar`}
          csrf={shell.csrf}
          cancelHref={url}
          confirmLabel="Apagar agora"
        />
      </PanelPage>
    );
    return send(reply, await html);
  });

  app.post(
    "/:id/apagar",
    { schema: { params: Params, body: CsrfBody } },
    async (request, reply) => {
      const contact = await load(request, request.params.id);
      if (!contact) return hidden(reply);
      await eraseContact(db, contact.id);
      return reply.redirect(`${BASE}?aviso=apagado`, 303);
    },
  );
};
