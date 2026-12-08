import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import {
  type ContactDetail,
  type ContactFilter,
  type ContactSummary,
  countContacts,
  eraseContact,
  findContact,
  listContacts,
  monthSummary,
  setContactStage,
} from "../../contacts/contacts.js";
import {
  CONTACT_STATUSES,
  type ContactStatus,
  isContactStatus,
  isLostReason,
  type LostReason,
  RETENTION_MONTHS,
  requestSummary,
} from "../../contacts/model.js";
import {
  leadPurposeText,
  leadSizeText,
  OWNER_LEAD_PURPOSE_VALUES,
} from "../../contacts/owner-lead.js";
import { convertedProperty, convertOwnerLead } from "../../contacts/owner-leads.js";
import type { Database } from "../../db/client.js";
import { formatWhatsapp, type SiteSettings, whatsappUrl } from "../../site/settings.js";
import { trafficSourceLabel } from "../../stats/model.js";
import {
  ContactStatusChip,
  contactTitle,
  lostReasonText,
  MonthSummaryBox,
  nextStep,
  STAGE_FORM_MESSAGES,
  StageBoard,
  StageForm,
  type StageFormErrors,
  whenText,
} from "../../views/contacts.js";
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

/** Arrastar os cartões do quadro de etapas (melhoria progressiva, #170). */
const BOARD_SCRIPT = "/assets/etapas.js";

export interface ContactPanelOptions {
  db: Database;
  site: SiteSettings;
}

const BASE = "/painel/contatos";

/** Abas da lista: chave da URL, filtro e rótulo. */
const TABS: { key: string; filter: ContactFilter; label: string }[] = [
  { key: "novos", filter: "new", label: "Novos" },
  { key: "conversa", filter: "talking", label: "Em conversa" },
  { key: "visita", filter: "visit_scheduled", label: "Visita marcada" },
  { key: "proposta", filter: "proposal", label: "Proposta" },
  { key: "fechados", filter: "closed", label: "Fechados" },
  { key: "perdidos", filter: "lost", label: "Perdidos" },
  { key: "todos", filter: "all", label: "Todos" },
];

/** Contatos por coluna do quadro de etapas; a coluna avisa quando há mais. */
const BOARD_COLUMN_LIMIT = 30;

/** Avisos fixos depois de uma ação: nada da URL é refletido. */
const NOTICES: Record<string, string> = {
  etapa: "Etapa atualizada.",
  apagado: "Contato apagado. Ficou só a contagem, sem nome nem telefone.",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const ListQuery = Type.Object(
  {
    situacao: Type.Optional(Type.String({ maxLength: 20 })),
    vista: Type.Optional(Type.String({ maxLength: 10 })),
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
  },
  { additionalProperties: false },
);
const Params = Type.Object({ id: Type.String({ maxLength: 60 }) }, { additionalProperties: false });
const DetailQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const StageQuery = Type.Object(
  {
    etapa: Type.Optional(Type.String({ maxLength: 20 })),
    voltar: Type.Optional(Type.String({ maxLength: 10 })),
  },
  { additionalProperties: false },
);
const StageBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String()),
    etapa: Type.String({ maxLength: 20 }),
    motivo: Type.Optional(Type.String({ maxLength: 20 })),
    voltar: Type.Optional(Type.String({ maxLength: 10 })),
  },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String()) },
  { additionalProperties: false },
);

/** Mensagem pronta do "Responder no WhatsApp". */
function replyMessage(contact: ContactDetail, siteName: string): string {
  const first = contact.name.split(" ")[0] ?? contact.name;
  if (contact.lead) {
    return `Olá, ${first}! Aqui é de ${siteName}, sobre o imóvel que você quer ${OWNER_LEAD_PURPOSE_VALUES[contact.lead.purpose]}: ${contact.propertyTitle}.`;
  }
  if (!contact.propertyId) return `Olá, ${first}! Aqui é de ${siteName}, sobre o seu pedido.`;
  return `Olá, ${first}! Aqui é de ${siteName}, sobre o seu pedido do imóvel "${contact.propertyTitle}" (cód. ${listingCode(contact.propertyId)}).`;
}

/**
 * Contatos do painel (/painel/contatos, #166, protótipo P06): pedidos de visita
 * e de informação feitos no anúncio, acompanhados por etapa até o fechamento
 * (#170, protótipo P20), em lista ou em quadro, e o "Apagar agora". Dono e assistente veem todos; o corretor, só os dos imóveis que ele
 * mantém e os atribuídos a ele (ADR-011 §2). O pedido do proprietário (#210) é um
 * contato de captação, com o "Converter em imóvel". Contato alheio, inexistente, apagado ou com id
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

  /** Os contatos de cada etapa para o quadro, até BOARD_COLUMN_LIMIT por coluna. */
  const listColumns = async (actor: ReturnType<typeof catalogActorOf>, now: Date) => {
    const lists = await Promise.all(
      CONTACT_STATUSES.map((status) => listContacts(db, actor, status, now, BOARD_COLUMN_LIMIT)),
    );
    return Object.fromEntries(
      CONTACT_STATUSES.map((status, index) => [status, lists[index]]),
    ) as Record<ContactStatus, ContactSummary[]>;
  };

  /** Contato da URL que o usuário vê, ou null (e a rota responde 404). */
  const load = (request: FastifyRequest, id: string) =>
    UUID.test(id) ? findContact(db, catalogActorOf(request), id) : Promise.resolve(null);

  /** Contato já convertido em imóvel (#210): leva ao imóvel que o ator mantém; senão, o 404. */
  const convertedOrHidden = async (request: FastifyRequest, reply: FastifyReply, id: string) => {
    const propertyId = UUID.test(id)
      ? await convertedProperty(db, catalogActorOf(request), id)
      : null;
    return propertyId ? reply.redirect(`/painel/imoveis/${propertyId}`, 303) : hidden(reply);
  };

  app.get("/", { schema: { querystring: ListQuery } }, async (request, reply) => {
    const actor = catalogActorOf(request);
    const board = request.query.vista === "etapas";
    const tab = TABS.find((item) => item.key === request.query.situacao) ?? TABS[0];
    if (!tab) throw new Error("Abas dos contatos vazias.");
    const now = new Date();
    const [identity, totals, summary, list, columns] = await Promise.all([
      site.identity(),
      countContacts(db, actor, now),
      monthSummary(db, actor, now),
      board ? Promise.resolve([]) : listContacts(db, actor, tab.filter, now),
      board ? listColumns(actor, now) : Promise.resolve(null),
    ]);
    const notice = request.query.aviso ? NOTICES[request.query.aviso] : undefined;
    const shell = panelShell(request, reply, identity.name);
    const count = (filter: ContactFilter) =>
      filter === "all"
        ? CONTACT_STATUSES.reduce((sum, status) => sum + totals[status], 0)
        : totals[filter];
    const html = await (
      <PanelPage
        shell={shell}
        title="Contatos"
        current="contatos"
        scripts={board ? [BOARD_SCRIPT] : []}
      >
        <PanelHead title="Contatos" />
        <p class="t2">
          Pedidos de visita e de informação feitos pelo site e de proprietários que querem anunciar
          o imóvel (captação).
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
        <MonthSummaryBox summary={summary} />
        <nav class="seg" aria-label="Forma de ver os contatos">
          {board ? (
            <a class="seg-item" href={BASE}>
              <Icon name="list" size={18} />
              Lista
            </a>
          ) : (
            <a class="seg-item" href={BASE} aria-current="page">
              <Icon name="list" size={18} />
              Lista
            </a>
          )}
          {board ? (
            <a class="seg-item" href={`${BASE}?vista=etapas`} aria-current="page">
              <Icon name="tag" size={18} />
              Etapas
            </a>
          ) : (
            <a class="seg-item" href={`${BASE}?vista=etapas`}>
              <Icon name="tag" size={18} />
              Etapas
            </a>
          )}
        </nav>
        {columns ? (
          <StageBoard columns={columns} totals={totals} csrf={shell.csrf} now={now} />
        ) : (
          <>
            <nav class="tabs" aria-label="Filtrar por etapa">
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
                {`Mostrando os ${list.length} contatos mais recentes de ${count(tab.filter)}. Feche ou marque como perdidos os já atendidos para ver os mais antigos.`}
              </p>
            ) : (
              ""
            )}
            {list.length === 0 ? (
              <div class="empty">
                <span class="ic">
                  <Icon name="chat" size={28} />
                </span>
                <h2>Nenhum contato nesta etapa.</h2>
                <p>
                  Os pedidos feitos no anúncio de um imóvel e em Anuncie seu imóvel aparecem aqui.
                </p>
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
                        {lostReasonText(contact) ?? whenText(contact.createdAt, now)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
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
      if (!contact) return convertedOrHidden(request, reply, request.params.id);
      const identity = await site.identity();
      const shell = panelShell(request, reply, identity.name);
      const notice = request.query.aviso ? NOTICES[request.query.aviso] : undefined;
      const url = `${BASE}/${contact.id}`;
      const chat = `${whatsappUrl(contact.phone)}?text=${encodeURIComponent(replyMessage(contact, identity.name))}`;
      const now = new Date();
      const step = nextStep(contact, now);
      const lostReason = lostReasonText(contact);
      const html = await (
        <PanelPage shell={shell} title={contact.name} current="contatos">
          <PanelHead title={contact.name} back={{ href: BASE, label: "Contatos" }} />
          <Notice message={notice} />
          <section class="box stack lead-detail" aria-label="Pedido">
            <div class="row">
              <ContactStatusChip status={contact.status} />
              {lostReason ? (
                <span class="small t2" safe>
                  {lostReason}
                </span>
              ) : (
                ""
              )}
              <span class="small t2" safe>
                {`Chegou ${whenText(contact.createdAt, now)} (${formatDate(contact.createdAt)})`}
              </span>
            </div>
            <dl class="dl">
              <div>
                <dt>Pedido</dt>
                <dd safe>
                  {contact.lead
                    ? `Captação · ${leadPurposeText(contact.lead.purpose).toLocaleLowerCase("pt-BR")}`
                    : requestSummary(contact.kind, contact.period)}
                </dd>
              </div>
              <div>
                <dt>Imóvel</dt>
                {contact.propertyId ? (
                  <dd>
                    <a href={`/painel/imoveis/${contact.propertyId}`} safe>
                      {`${contact.propertyTitle} (cód. ${listingCode(contact.propertyId)})`}
                    </a>
                  </dd>
                ) : (
                  <dd safe>
                    {[contact.propertyTitle, contact.lead ? leadSizeText(contact.lead) : ""]
                      .filter(Boolean)
                      .join(" · ")}
                  </dd>
                )}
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
                <dd safe>{trafficSourceLabel(contact.origin)}</dd>
              </div>
              <div>
                <dt>Atendido por</dt>
                <dd safe>{contact.assignedName ?? "Número da imobiliária"}</dd>
              </div>
              {contact.lead ? (
                ""
              ) : (
                <div>
                  <dt>Responsável pelo imóvel</dt>
                  <dd safe>{contact.responsibleName ?? "Sem responsável"}</dd>
                </div>
              )}
            </dl>
            <a class="btn btn-primary" href={chat} rel="noopener noreferrer">
              <Icon name="chat" />
              Responder no WhatsApp
            </a>
            {contact.lead ? (
              <form class="stack" method="post" action={`${url}/converter`}>
                <CsrfField token={shell.csrf} />
                <button class="btn btn-secondary" type="submit">
                  <Icon name="house" />
                  Converter em imóvel
                </button>
                <span class="hint">
                  Cria o imóvel em rascunho e leva o nome, o telefone, o e-mail e a mensagem para a
                  seção Proprietário dele. O contato sai desta lista.
                </span>
              </form>
            ) : (
              <a class="btn btn-secondary" href={`/painel/agenda?contato=${contact.id}#marcar`}>
                <Icon name="calendar" />
                Marcar visita
              </a>
            )}
            {step ? (
              <p class="lead-next">
                <b>Próximo passo:</b> <span safe>{step}</span>
                {contact.status === "closed" &&
                contact.offerAvailable &&
                contact.canManageProperty ? (
                  <>
                    {" "}
                    <a href={`/painel/imoveis/${contact.propertyId}`}>Abrir o imóvel</a>
                  </>
                ) : (
                  ""
                )}
              </p>
            ) : (
              ""
            )}
            <a class="btn btn-secondary" href={`${url}/etapa`}>
              Mudar etapa
            </a>
            <p class="small t2">
              {contact.lead
                ? `Os dados de contato são apagados ${RETENTION_MONTHS} meses depois do encerramento, se o pedido não virar imóvel.`
                : `Os dados de contato são apagados ${RETENTION_MONTHS} meses depois do encerramento.`}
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

  /** Página do formulário de etapa (também a resposta 400 quando falta o motivo). */
  const stagePage = async (
    request: FastifyRequest,
    reply: FastifyReply,
    contact: ContactDetail,
    form: {
      status: ContactStatus;
      lostReason: LostReason | null;
      back: "etapas" | undefined;
      errors?: StageFormErrors;
    },
  ) => {
    const shell = panelShell(request, reply, (await site.identity()).name);
    const url = `${BASE}/${contact.id}`;
    const back = form.back ? `${BASE}?vista=etapas` : url;
    const html = await (
      <PanelPage shell={shell} title="Mudar etapa" current="contatos">
        <PanelHead
          title="Mudar etapa"
          back={{ href: back, label: form.back ? "Contatos" : contact.name }}
        />
        <section class="box stack lead-detail" aria-label="Mudar etapa">
          <p>
            <b safe>{contactTitle(contact)}</b>
            <br />
            <span class="small t2" safe>
              {contact.propertyTitle}
            </span>
          </p>
          <div class="row">
            <span class="small t2">Etapa atual:</span>
            <ContactStatusChip status={contact.status} />
          </div>
          <StageForm
            action={`${url}/etapa`}
            csrf={shell.csrf}
            kind={contact.kind}
            status={form.status}
            lostReason={form.lostReason}
            errors={form.errors ?? {}}
            back={form.back}
          />
        </section>
      </PanelPage>
    );
    return reply
      .code(form.errors ? 400 : 200)
      .type("text/html; charset=utf-8")
      .send(html);
  };

  app.get(
    "/:id/etapa",
    { schema: { params: Params, querystring: StageQuery } },
    async (request, reply) => {
      const contact = await load(request, request.params.id);
      if (!contact) return hidden(reply);
      const wanted = request.query.etapa ?? "";
      return stagePage(request, reply, contact, {
        status: isContactStatus(wanted) ? wanted : contact.status,
        lostReason: contact.lostReason,
        back: request.query.voltar === "etapas" ? "etapas" : undefined,
      });
    },
  );

  app.post(
    "/:id/etapa",
    { schema: { params: Params, body: StageBody } },
    async (request, reply) => {
      const contact = await load(request, request.params.id);
      if (!contact) return hidden(reply);
      const back = request.body.voltar === "etapas" ? "etapas" : undefined;
      const status = request.body.etapa;
      const motive = request.body.motivo ?? "";
      const lostReason = isLostReason(motive) ? motive : null;
      if (!isContactStatus(status)) {
        return stagePage(request, reply, contact, {
          status: contact.status,
          lostReason,
          back,
          errors: { stage: STAGE_FORM_MESSAGES.stage },
        });
      }
      const result = await setContactStage(db, contact.id, status, lostReason);
      if (result === "reason-required") {
        return stagePage(request, reply, contact, {
          status,
          lostReason: null,
          back,
          errors: { reason: STAGE_FORM_MESSAGES.reason },
        });
      }
      if (result === "not-found") return hidden(reply);
      return reply.redirect(
        back ? `${BASE}?vista=etapas&aviso=etapa` : `${BASE}/${contact.id}?aviso=etapa`,
        303,
      );
    },
  );

  // "Converter em imóvel" (#210): o segundo clique cai no imóvel já criado.
  app.post(
    "/:id/converter",
    { schema: { params: Params, body: CsrfBody } },
    async (request, reply) => {
      const { id } = request.params;
      const propertyId = UUID.test(id)
        ? await convertOwnerLead(db, catalogActorOf(request), id)
        : null;
      if (!propertyId) return convertedOrHidden(request, reply, id);
      request.log.info("catálogo: imóvel criado de um contato de captação");
      return reply.redirect(`/painel/imoveis/${propertyId}?aviso=captacao`, 303);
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
