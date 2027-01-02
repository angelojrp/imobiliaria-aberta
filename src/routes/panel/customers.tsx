import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { type Static, Type } from "typebox";
import { dateToBrasilia, dayTimeText } from "../../agenda/time.js";
import { listCustomerVisits } from "../../agenda/visits.js";
import {
  cleanSearchTerm,
  openSearchTerm,
  SEALED_TERM_MAX,
  SEARCH_TERM_MAX,
  sealSearchTerm,
} from "../../auth/search-term.js";
import { listCustomerContacts } from "../../contacts/contacts.js";
import { readContactConfig, stageOf } from "../../contacts/funnels.js";
import { canCreateCustomer, type LinkedRecord, type LinkKind } from "../../customers/conditions.js";
import {
  CUSTOMER_PAGE_SIZE,
  type CustomerDetail,
  countCustomers,
  createCustomer,
  eraseCustomer,
  findCustomer,
  findLinkSource,
  type LinkSource,
  linkToCustomer,
  listCustomers,
  listSamePhone,
  reassignCustomer,
  unlinkEffect,
  unlinkFromCustomer,
  updateCustomer,
} from "../../customers/customers.js";
import {
  CUSTOMER_FORM_MESSAGES,
  CUSTOMER_NOTES_MAX,
  type CustomerFields,
  type CustomerFormErrors,
  type CustomerFormInput,
  isConsentDay,
  LINK_PARAMS,
  type LinkParam,
  parseCustomerData,
} from "../../customers/model.js";
import type { Database } from "../../db/client.js";
import { listCustomerDemands } from "../../demands/demands.js";
import { addCustomerEntry, customerTimeline } from "../../history/history.js";
import { findPartner } from "../../partners/partners.js";
import { listRecordTasks } from "../../service-tasks/tasks.js";
import {
  formatWhatsapp,
  normalizeWhatsapp,
  phoneUrl,
  type SiteSettings,
  whatsappUrl,
} from "../../site/settings.js";
import { listTeam } from "../../site/team.js";
import { monthsLabel } from "../../terms/model.js";
import { acceptConsent, acceptedText, consentInForce } from "../../terms/terms.js";
import { VisitStatusChip } from "../../views/agenda.js";
import { ContactStatusChip } from "../../views/contacts.js";
import {
  CUSTOMERS_PATH as BASE,
  CustomerAssigneeForm,
  customerUrl,
  EditCustomerForm,
  ERASE_CUSTOMER,
  NewCustomerForm,
  RECORD_NAMES,
  recordUrl,
} from "../../views/customers.js";
import { demandTitle, regionText } from "../../views/demand-matches.js";
import {
  err,
  FORM_ERROR,
  formatDate,
  INVALID_FORM,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
} from "../../views/forms.js";
import { HistorySection, type RefusedNote } from "../../views/history.js";
import { Icon } from "../../views/icons.js";
import { dayText } from "../../views/owner.js";
import { Pagination } from "../../views/pagination.js";
import {
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
} from "../../views/panel.js";
import { PrivateSearch } from "../../views/panel-search.js";
import { PartnerSection } from "../../views/partner.js";
import { TasksSection } from "../../views/service-tasks.js";
import { catalogActorOf, denyBroker } from "./context.js";
import { HISTORY_NOTICES, historyPanelRoutes } from "./history.js";
import { PARTNER_NOTICES, partnerPanelRoutes } from "./partner.js";
import { TASK_NOTICES } from "./service-tasks.js";

/** Avisos por código fixo; nunca refletidos da URL. */
const NOTICES: Record<string, NoticeMessage> = {
  ...HISTORY_NOTICES,
  ...TASK_NOTICES,
  ...PARTNER_NOTICES,
  criada: ok("Ficha criada."),
  salva: ok("Ficha salva."),
  ligada: ok("Ligado à ficha."),
  desligado: ok("Desligado da ficha."),
  responsavel: ok("Responsável trocado."),
  apagada: ok("Ficha apagada, com os dados da pessoa em tudo o que estava ligado a ela."),
  "nao-ligado": err(
    "Não deu para ligar: o registro mudou nesse meio-tempo. Confira e tente de novo.",
  ),
};

/** O que muda para o registro desligado da ficha. */
const UNLINK_TEXTS: Record<LinkKind, string> = {
  contact: "O contato volta ao prazo de guarda do próprio pedido, no lugar do prazo da ficha.",
  visit: "A visita volta ao prazo de guarda dela, no lugar do prazo da ficha.",
  demand:
    "A procura fica sem o nome e o contato da pessoa, que são da ficha, e as observações passam ao prazo de guarda da própria procura.",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const id = Type.Optional(Type.String({ maxLength: 60 }));
/** O registro de origem ou ligado, em `?contato=`, `?demanda=` ou `?visita=`. */
const recordFields = { contato: id, demanda: id, visita: id };
const csrf = { _csrf: Type.Optional(Type.String({ maxLength: 200 })) };
const personFields = {
  nome: Type.Optional(Type.String({ maxLength: 400 })),
  telefone: Type.Optional(Type.String({ maxLength: 60 })),
  email: Type.Optional(Type.String({ maxLength: 400 })),
  observacoes: Type.Optional(Type.String({ maxLength: CUSTOMER_NOTES_MAX * 2 })),
};

const strict = { additionalProperties: false } as const;
const ListQuery = Type.Object(
  {
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    /** Termo cifrado por sealSearchTerm. */
    busca: Type.Optional(Type.String({ maxLength: SEALED_TERM_MAX })),
    pagina: Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,3}$" })),
  },
  strict,
);
const SearchBody = Type.Object(
  { ...csrf, termo: Type.String({ maxLength: SEARCH_TERM_MAX }) },
  strict,
);
const Params = Type.Object({ id: Type.String({ maxLength: 60 }) }, strict);
const DetailQuery = Type.Object({ aviso: Type.Optional(Type.String({ maxLength: 40 })) }, strict);
const RecordQuery = Type.Object(recordFields, strict);
const RecordBody = Type.Object({ ...csrf, ...recordFields }, strict);
const LinkBody = Type.Object({ ...csrf, ...recordFields, ficha: id }, strict);
const NewBody = Type.Object(
  {
    ...csrf,
    ...recordFields,
    ...personFields,
    responsavel: id,
    /** Versão e prazo do texto que a tela mostrou (acceptConsent). */
    termo: Type.Optional(Type.String({ maxLength: 40 })),
    concordancia: Type.Optional(Type.String({ maxLength: 5 })),
    dia: Type.Optional(Type.String({ maxLength: 20 })),
    mesmo_assim: Type.Optional(Type.String({ maxLength: 5 })),
  },
  strict,
);
const EditBody = Type.Object({ ...csrf, ...personFields }, strict);
const AssigneeBody = Type.Object({ ...csrf, responsavel: id }, strict);
const CsrfBody = Type.Object(csrf, strict);

/**
 * O registro citado na requisição: undefined sem nenhum, null com mais de um ou com
 * o id malformado, que caem no mesmo 404 do inexistente.
 */
function recordOf(fields: Static<typeof RecordQuery>): LinkedRecord | null | undefined {
  const given = (Object.keys(LINK_PARAMS) as LinkParam[]).flatMap((param) => {
    const value = fields[param];
    return value ? [{ kind: LINK_PARAMS[param], id: value }] : [];
  });
  const [record] = given;
  if (!record) return undefined;
  return given.length === 1 && UUID.test(record.id) ? record : null;
}

const personOf = (body: Static<typeof EditBody>): CustomerFields => ({
  name: body.nome ?? "",
  phone: body.telefone ?? "",
  email: body.email ?? "",
  notes: body.observacoes ?? "",
});

export interface CustomerPanelOptions {
  db: Database;
  site: SiteSettings;
  /** Segredo de autenticação, para cifrar o termo da busca na URL. */
  secret: string;
}

/**
 * Fichas de cliente (/painel/clientes, #487, ADR-011). Todos os papéis criam; dono e
 * assistente veem todas, e o corretor, só as que têm ele como responsável. A ficha
 * de outro, a inexistente, a vencida e a de id malformado dão o mesmo 404. Cada
 * registro ligado só aparece para quem já podia vê-lo.
 */
export const customerPanelRoutes: FastifyPluginAsyncTypebox<CustomerPanelOptions> = async (
  app,
  { db, site, secret },
) => {
  const send = (reply: FastifyReply, html: string) =>
    reply.type("text/html; charset=utf-8").send(html);

  const page = async (
    request: FastifyRequest,
    reply: FastifyReply,
    title: string,
    body: (shell: ReturnType<typeof panelShell>) => JSX.Element,
  ) => {
    const shell = panelShell(request, reply, (await site.identity()).name);
    return send(
      reply,
      await (
        <PanelPage shell={shell} title={title} current="clientes">
          {body(shell)}
        </PanelPage>
      ),
    );
  };

  const hidden = (request: FastifyRequest, reply: FastifyReply) =>
    page(request, reply.code(404), "Ficha não encontrada", () => (
      <>
        <PanelHead title="Ficha não encontrada" back={{ href: BASE, label: "Clientes" }} />
        <p>Esta ficha ou este registro não existe, já foi apagado ou não está entre os seus.</p>
      </>
    ));

  /** Ficha da URL que o usuário vê, ou null (e a rota responde 404). */
  const load = (request: FastifyRequest, customerId: string | undefined) =>
    customerId && UUID.test(customerId)
      ? findCustomer(db, catalogActorOf(request), customerId, new Date())
      : Promise.resolve(null);

  app.get("/", { schema: { querystring: ListQuery } }, async (request, reply) => {
    const actor = catalogActorOf(request);
    const now = new Date();
    const search = openSearchTerm(request.query.busca, secret, actor.userId);
    const total = await countCustomers(db, actor, now, search);
    const pages = Math.max(1, Math.ceil(total / CUSTOMER_PAGE_SIZE));
    const current = Math.min(Number(request.query.pagina ?? 1), pages);
    const items = await listCustomers(db, actor, now, {
      search,
      limit: CUSTOMER_PAGE_SIZE,
      offset: (current - 1) * CUSTOMER_PAGE_SIZE,
    });
    const pageUrl = (target: number) => {
      const query = new URLSearchParams();
      if (search && request.query.busca) query.set("busca", request.query.busca);
      if (target > 1) query.set("pagina", String(target));
      return query.size > 0 ? `${BASE}?${query.toString()}` : BASE;
    };
    return page(request, reply, "Clientes", (shell) => (
      <>
        <PanelHead title="Clientes">
          <a class="btn btn-primary" href={`${BASE}/nova`}>
            <Icon name="plus" />
            Criar ficha
          </a>
        </PanelHead>
        <p class="t2">
          {actor.role === "broker"
            ? "Quem procura um imóvel com você e concordou em ter uma ficha. Só as suas aparecem aqui."
            : "Quem procura um imóvel e concordou em ter uma ficha. Cada corretor vê só as dele."}
        </p>
        <Notice notice={noticeFor(NOTICES, request.query.aviso)} />
        {search || total > 0 ? (
          <PrivateSearch
            base={BASE}
            csrf={shell.csrf}
            value={search}
            name="Buscar clientes"
            fields="Nome ou telefone"
            found={
              total === 0
                ? "Nenhuma ficha encontrada"
                : `${total} ${total === 1 ? "ficha encontrada" : "fichas encontradas"}`
            }
          />
        ) : (
          <div class="empty">
            <span class="ic">
              <Icon name="users" size={28} />
            </span>
            <h2>Nenhuma ficha de cliente.</h2>
            <p>
              A ficha reúne os contatos, as visitas e as procuras de uma pessoa. Crie pelo contato,
              pela procura ou aqui, com a concordância dela.
            </p>
          </div>
        )}
        {items.length > 0 ? (
          <ul class="box lead-list">
            {items.map((customer) => (
              <li class="lead-row" data-customer={customer.id}>
                <span class="stack lead-main">
                  <a class="lead-name" href={customerUrl(customer.id)} safe>
                    {customer.name}
                  </a>
                  <span class="small t2 num" safe>
                    {formatWhatsapp(customer.phone)}
                  </span>
                </span>
                <span class="small t2 lead-who" safe>
                  {customer.assignedName ?? "Sem corretor"}
                </span>
                <span class="lead-when">
                  <span class="small t2" safe>
                    {`Último atendimento: ${formatDate(customer.lastInteraction)}`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          ""
        )}
        <Pagination page={current} pages={pages} href={pageUrl} label="Páginas de clientes" />
      </>
    ));
  });

  app.post("/busca", { schema: { body: SearchBody } }, async (request, reply) => {
    const term = cleanSearchTerm(request.body.termo);
    if (!term) return reply.redirect(BASE, 303);
    const sealed = sealSearchTerm(term, secret, catalogActorOf(request).userId);
    return reply.redirect(`${BASE}?busca=${sealed}`, 303);
  });

  // ── Criar ───────────────────────────────────────────────────────────────────

  const cannotCreate = (request: FastifyRequest) => !canCreateCustomer(catalogActorOf(request));
  const withoutMember = (request: FastifyRequest, reply: FastifyReply) =>
    page(request, reply, "Criar ficha", () => (
      <>
        <PanelHead title="Criar ficha" back={{ href: BASE, label: "Clientes" }} />
        <div class="alert alert-warn" role="status">
          <Icon name="alert" />
          <span>
            Seu acesso ainda não está ligado a uma pessoa da Equipe, e a ficha precisa de um
            responsável. Peça ao dono do site para fazer essa ligação em Equipe.
          </span>
        </div>
      </>
    ));

  /**
   * Origem da ficha: `source` null é a ficha em branco. Quando a resposta já saiu
   * (404 ou volta ao registro que já tem ficha), devolve null.
   */
  const readSource = async (
    request: FastifyRequest,
    reply: FastifyReply,
    fields: Static<typeof RecordQuery>,
  ): Promise<{ source: LinkSource | null } | null> => {
    const record = recordOf(fields);
    if (record === undefined) return { source: null };
    const found = record && (await findLinkSource(db, catalogActorOf(request), record, new Date()));
    if (!found) await hidden(request, reply);
    else if (found.state === "open") return { source: found.source };
    else if (record) await reply.redirect(`${recordUrl(record)}#ficha`, 303);
    return null;
  };

  const newPage = async (
    request: FastifyRequest,
    reply: FastifyReply,
    form: {
      source: LinkSource | null;
      values: CustomerFormInput;
      errors?: CustomerFormErrors;
      notice?: NoticeMessage;
      confirmSamePhone?: boolean;
    },
  ) => {
    const actor = catalogActorOf(request);
    const now = new Date();
    const phone = normalizeWhatsapp(form.values.phone);
    const [team, consent, samePhone] = await Promise.all([
      actor.role === "broker" ? null : listTeam(db),
      consentInForce(db, "customer"),
      phone ? listSamePhone(db, actor, phone, now) : [],
    ]);
    const { source } = form;
    const back = source
      ? { href: recordUrl(source), label: RECORD_NAMES[source.kind].label }
      : { href: BASE, label: "Clientes" };
    return page(request, reply, "Criar ficha", (shell) => (
      <>
        <PanelHead title="Criar ficha" back={back} />
        <Notice notice={form.notice ?? (form.errors ? FORM_ERROR : undefined)} />
        <NewCustomerForm
          csrf={shell.csrf}
          values={form.values}
          errors={form.errors ?? {}}
          source={source}
          samePhone={samePhone}
          confirmSamePhone={form.confirmSamePhone ?? false}
          team={team}
          consent={consent}
          today={dateToBrasilia(now).day}
        />
      </>
    ));
  };

  const initialValues = (source: LinkSource | null): CustomerFormInput => ({
    name: source?.name ?? "",
    phone: source?.phone ? formatWhatsapp(source.phone) : "",
    email: source?.email ?? "",
    notes: "",
    assignee: source?.assignedMemberId ?? "",
    consentOn: dateToBrasilia(new Date()).day,
  });

  app.get("/nova", { schema: { querystring: RecordQuery } }, async (request, reply) => {
    const origin = await readSource(request, reply, request.query);
    if (!origin) return reply;
    if (cannotCreate(request)) return withoutMember(request, reply);
    return newPage(request, reply, {
      source: origin.source,
      values: initialValues(origin.source),
    });
  });

  app.post(
    "/nova",
    { schema: { body: NewBody }, attachValidation: true },
    async (request, reply) => {
      if (cannotCreate(request)) return withoutMember(request, reply.code(403));
      if (request.validationError) {
        return newPage(request, reply.code(400), {
          source: null,
          values: initialValues(null),
          notice: INVALID_FORM,
        });
      }
      const { body } = request;
      const actor = catalogActorOf(request);
      const now = new Date();
      const origin = await readSource(request, reply, body);
      if (!origin) return reply;
      const { source } = origin;
      const values: CustomerFormInput = {
        ...personOf(body),
        assignee: body.responsavel ?? "",
        consentOn: body.dia ?? "",
      };
      const errors: CustomerFormErrors = {};
      const data = parseCustomerData(values, errors);
      if (!isConsentDay(values.consentOn, now)) {
        errors.consentOn = CUSTOMER_FORM_MESSAGES.consentOn;
      }
      const consent = await consentInForce(db, "customer");
      const { acceptance, errors: refused } = acceptConsent(
        consent,
        { checked: body.concordancia === "1", shown: body.termo },
        now,
      );
      if (!acceptance) errors.consent = refused.consent ?? CUSTOMER_FORM_MESSAGES.consent;
      // O corretor não escolhe: a ficha que ele cria é dele, mesmo com o campo no envio.
      const assignedMemberId = actor.role === "broker" ? actor.memberId : values.assignee || null;
      if (assignedMemberId !== null && !UUID.test(assignedMemberId)) {
        errors.assignee = CUSTOMER_FORM_MESSAGES.assignee;
      }
      if (!data || !acceptance || consent.months === null || Object.keys(errors).length > 0) {
        return newPage(request, reply.code(400), { source, values, errors });
      }
      const result = await createCustomer(
        db,
        actor,
        {
          ...data,
          assignedMemberId,
          consentVersion: acceptance.consentVersion,
          consentOn: values.consentOn,
          retentionMonths: consent.months,
        },
        { source, allowSamePhone: body.mesmo_assim === "1", now },
      );
      if (result.outcome === "same-phone") {
        return newPage(request, reply.code(409), { source, values, confirmSamePhone: true });
      }
      if (result.outcome === "invalid-member") {
        const invalid = { assignee: CUSTOMER_FORM_MESSAGES.assignee };
        return newPage(request, reply.code(400), { source, values, errors: invalid });
      }
      if (result.outcome === "source-changed") {
        return source ? reply.redirect(`${recordUrl(source)}#ficha`, 303) : hidden(request, reply);
      }
      request.log.info("clientes: ficha criada");
      return reply.redirect(`${customerUrl(result.id)}?aviso=criada`, 303);
    },
  );

  // ── Ligar e desligar ────────────────────────────────────────────────────────

  app.post("/ligar", { schema: { body: LinkBody } }, async (request, reply) => {
    const customer = await load(request, request.body.ficha);
    if (!customer) return hidden(request, reply);
    const origin = await readSource(request, reply, request.body);
    if (!origin) return reply;
    if (!origin.source) return hidden(request, reply);
    const linked = await linkToCustomer(db, customer.id, origin.source);
    if (linked) request.log.info("clientes: registro ligado a uma ficha");
    return reply.redirect(
      `${customerUrl(customer.id)}?aviso=${linked ? "ligada" : "nao-ligado"}`,
      303,
    );
  });

  /** A ficha e o registro ligado a ela, os dois visíveis para o usuário; ou null. */
  const loadLinked = async (
    request: FastifyRequest,
    customerId: string,
    fields: Static<typeof RecordQuery>,
  ): Promise<{ customer: CustomerDetail; record: LinkedRecord } | null> => {
    const record = recordOf(fields);
    const customer = record ? await load(request, customerId) : null;
    if (!record || !customer) return null;
    const actor = catalogActorOf(request);
    const now = new Date();
    const linked =
      record.kind === "contact"
        ? await listCustomerContacts(db, actor, customer.id, now)
        : record.kind === "demand"
          ? await listCustomerDemands(db, actor, customer.id, now)
          : // A visita de um contato se desliga pelo contato.
            (await listCustomerVisits(db, actor, customer.id, now)).filter(
              (visit) => visit.customerId === customer.id,
            );
    return linked.some((item) => item.id === record.id) ? { customer, record } : null;
  };

  app.get(
    "/:id/desligar",
    { schema: { params: Params, querystring: RecordQuery } },
    async (request, reply) => {
      const found = await loadLinked(request, request.params.id, request.query);
      if (!found) return hidden(request, reply);
      const { customer, record } = found;
      const effect = await unlinkEffect(db, customer.id, record, new Date());
      const text = [
        UNLINK_TEXTS[record.kind],
        effect.recordExpires
          ? "Esse prazo já passou: os dados da pessoa somem do painel agora e são apagados na próxima limpeza."
          : "",
        effect.customerExpires
          ? "Sem este registro, a ficha fica sem atendimento dentro do prazo dela: ela também some agora e é apagada na próxima limpeza."
          : "",
      ]
        .filter(Boolean)
        .join(" ");
      return page(request, reply, "Desligar da ficha", (shell) => (
        <ConfirmContent
          title={`Desligar ${RECORD_NAMES[record.kind].this} da ficha?`}
          text={text}
          confirmLabel="Desligar"
          icon="x-circle"
          action={`${customerUrl(customer.id)}/desligar?${new URLSearchParams(
            Object.entries(request.query).filter(([, value]) => value),
          ).toString()}`}
          csrf={shell.csrf}
          cancelHref={customerUrl(customer.id)}
        />
      ));
    },
  );

  app.post(
    "/:id/desligar",
    { schema: { params: Params, querystring: RecordQuery, body: RecordBody } },
    async (request, reply) => {
      const found = await loadLinked(request, request.params.id, request.query);
      if (!found) return hidden(request, reply);
      await unlinkFromCustomer(db, found.customer.id, found.record);
      request.log.info("clientes: registro desligado de uma ficha");
      // Sem o registro, a ficha pode ter vencido: aí ela já não abre.
      const left = await load(request, found.customer.id);
      return reply.redirect(`${left ? customerUrl(left.id) : BASE}?aviso=desligado`, 303);
    },
  );

  // ── A ficha ─────────────────────────────────────────────────────────────────

  /** A página da ficha; com `refused`, a nota recusada volta ao campo. */
  const detailPage = async (
    request: FastifyRequest,
    reply: FastifyReply,
    customer: CustomerDetail,
    { notice, refused }: { notice?: NoticeMessage | undefined; refused?: RefusedNote },
  ) => {
    const actor = catalogActorOf(request);
    const now = new Date();
    const url = customerUrl(customer.id);
    const [contacts, visits, demands, config, team, accepted, partner] = await Promise.all([
      listCustomerContacts(db, actor, customer.id, now),
      listCustomerVisits(db, actor, customer.id, now),
      listCustomerDemands(db, actor, customer.id, now),
      readContactConfig(db),
      actor.role === "broker" ? null : listTeam(db),
      acceptedText(db, "customer", customer.consentVersion, customer.promisedMonths),
      findPartner(db, { kind: "customer", id: customer.id }),
    ]);
    const tasks = await listRecordTasks(
      db,
      actor,
      { customerId: customer.id, contactIds: contacts.map((contact) => contact.id) },
      now,
    );
    const linked = {
      contacts,
      tasks,
      visits,
      demands: demands.map((demand) => ({ demand, title: demandTitle(demand) })),
    };
    const history = await customerTimeline(db, actor, customer, linked, config);
    /** "Desligar" de um registro: só nos ligados direto à ficha. */
    const unlink = (param: LinkParam, recordId: string, about: string) => (
      <a
        class="btn btn-secondary btn-sm"
        href={`${url}/desligar?${param}=${recordId}`}
        aria-label={`Desligar da ficha: ${about}`}
      >
        Desligar
      </a>
    );
    return page(request, reply, customer.name, (shell) => (
      <>
        <PanelHead title={customer.name} back={{ href: BASE, label: "Clientes" }} />
        <Notice notice={notice} />
        <section class="box stack lead-detail" aria-label="Ficha">
          <div class="act-grid act-pairs">
            <a class="btn btn-primary" href={whatsappUrl(customer.phone)} rel="noopener noreferrer">
              <Icon name="chat" />
              WhatsApp
            </a>
            <a class="btn btn-secondary" href={phoneUrl(customer.phone)}>
              <Icon name="phone" />
              Ligar
            </a>
          </div>
          <dl class="dl">
            <div>
              <dt>Telefone</dt>
              <dd class="num" safe>
                {formatWhatsapp(customer.phone)}
              </dd>
            </div>
            {customer.email ? (
              <div>
                <dt>E-mail</dt>
                <dd>
                  <a href={`mailto:${customer.email}`} safe>
                    {customer.email}
                  </a>
                </dd>
              </div>
            ) : (
              ""
            )}
            <div>
              <dt>Responsável</dt>
              <dd safe>{customer.assignedName ?? "Sem corretor"}</dd>
            </div>
            <div>
              <dt>Último atendimento</dt>
              <dd safe>{formatDate(customer.lastInteraction)}</dd>
            </div>
          </dl>
          {customer.notes ? (
            <p class="pre" safe>
              {customer.notes}
            </p>
          ) : (
            ""
          )}
          <div class="row">
            <a class="btn btn-secondary btn-sm" href={`${url}/editar`}>
              <Icon name="edit" size={18} />
              Editar
            </a>
            <a
              class="btn btn-secondary btn-sm"
              href={`/painel/demandas/nova?cliente=${customer.id}`}
            >
              <Icon name="plus" size={18} />
              Nova procura
            </a>
            {/* A seleção não guarda ligação com a pessoa: o endereço não leva a ficha (#493). */}
            <a class="btn btn-secondary btn-sm" href="/painel/selecoes/nova">
              <Icon name="plus" size={18} />
              Nova seleção
            </a>
          </div>
        </section>
        <TasksSection
          target={{ kind: "customer", id: customer.id }}
          tasks={tasks}
          now={now}
          csrf={shell.csrf}
        />
        <HistorySection
          url={url}
          csrf={shell.csrf}
          items={history}
          refused={refused}
          hint="Vale como atendimento desta ficha. A marca de parado de um contato só muda com o retorno registrado nele."
        />
        <section class="box stack lead-detail" aria-labelledby="contatos-h">
          <h2 id="contatos-h">Contatos</h2>
          {contacts.length === 0 ? <p class="t2">Nenhum contato para mostrar.</p> : ""}
          <ul class="pending-list">
            {contacts.map((contact) => (
              <li class="pending-item">
                <span class="stack pending-text">
                  <a href={`/painel/contatos/${contact.id}`} safe>
                    {contact.propertyTitle}
                  </a>
                  <span class="row small t2">
                    <ContactStatusChip stage={stageOf(config, contact)} />
                    <span safe>{`Chegou em ${formatDate(contact.createdAt)}`}</span>
                  </span>
                </span>
                {unlink("contato", contact.id, contact.propertyTitle)}
              </li>
            ))}
          </ul>
        </section>
        <section class="box stack lead-detail" aria-labelledby="visitas-h">
          <h2 id="visitas-h">Visitas</h2>
          {visits.length === 0 ? <p class="t2">Nenhuma visita para mostrar.</p> : ""}
          <ul class="pending-list">
            {visits.map((visit) => (
              <li class="pending-item">
                <span class="stack pending-text">
                  <a href={`/painel/agenda/${visit.id}`} safe>
                    {visit.propertyTitle}
                  </a>
                  <span class="row small t2">
                    <VisitStatusChip status={visit.status} />
                    <span safe>{dayTimeText(visit.startsAt)}</span>
                  </span>
                </span>
                {visit.customerId === customer.id
                  ? unlink("visita", visit.id, visit.propertyTitle)
                  : ""}
              </li>
            ))}
          </ul>
        </section>
        <section class="box stack lead-detail" aria-labelledby="demandas-h">
          <h2 id="demandas-h">Procuras</h2>
          {demands.length === 0 ? <p class="t2">Nenhuma procura para mostrar.</p> : ""}
          <ul class="pending-list">
            {demands.map((demand) => (
              <li class="pending-item">
                <span class="stack pending-text">
                  <a href={`/painel/demandas/${demand.id}`} safe>
                    {demandTitle(demand)}
                  </a>
                  <span class="small t2" safe>
                    {`${regionText(demand)} · ${demand.status === "active" ? "Ativa" : "Encerrada"}`}
                  </span>
                </span>
                {unlink("demanda", demand.id, demandTitle(demand))}
              </li>
            ))}
          </ul>
        </section>
        <PartnerSection kind="customer" url={`${url}/parceria`} partner={partner} />
        {team ? <CustomerAssigneeForm customer={customer} team={team} csrf={shell.csrf} /> : ""}
        <section class="box stack lead-detail" aria-labelledby="concordancia-h">
          <h2 id="concordancia-h">Concordância</h2>
          <blockquote class="term-text" data-accepted-term safe>
            {accepted ?? "O texto desta versão não está guardado."}
          </blockquote>
          <p class="small t2" safe>
            {`Concordou em ${dayText(customer.consentOn)} · versão ${customer.consentVersion} · registrado por ${customer.registeredByName ?? "alguém da equipe"}`}
          </p>
        </section>
        <div class="stack lead-detail">
          <p class="small t2" safe>
            {`Os dados são apagados ${monthsLabel(customer.months)} depois do último atendimento: em ${formatDate(customer.expiresAt)}, se não houver outro. Os contatos e as visitas ligados seguem este prazo.`}
          </p>
          <div class="row">
            <ConfirmLink
              {...ERASE_CUSTOMER}
              href={`${url}/apagar`}
              action={`${url}/apagar`}
              csrf={shell.csrf}
              label="Apagar agora"
            />
          </div>
        </div>
      </>
    ));
  };

  app.get(
    "/:id",
    { schema: { params: Params, querystring: DetailQuery } },
    async (request, reply) => {
      const customer = await load(request, request.params.id);
      if (!customer) return hidden(request, reply);
      return detailPage(request, reply, customer, {
        notice: noticeFor(NOTICES, request.query.aviso),
      });
    },
  );

  // Retorno de um toque, nota e apagar uma das duas (#498).
  await app.register(
    historyPanelRoutes<CustomerDetail>({
      db,
      siteName: async () => (await site.identity()).name,
      base: BASE,
      current: "clientes",
      area: "clientes",
      load,
      hidden,
      target: ({ id }) => ({ customerId: id }),
      add: (customer, entry, actor) => addCustomerEntry(db, customer.id, entry, actor.userId),
      detail: (request, reply, customer, refused) =>
        detailPage(request, reply, customer, { notice: FORM_ERROR, refused }),
    }),
  );

  // Corretor parceiro que trouxe o cliente (#528).
  await app.register(
    partnerPanelRoutes({
      db,
      siteName: async () => (await site.identity()).name,
      kind: "customer",
      base: BASE,
      current: "clientes",
      load,
      hidden,
    }),
  );

  const editPage = (
    request: FastifyRequest,
    reply: FastifyReply,
    customer: CustomerDetail,
    form: { values: CustomerFields; errors?: CustomerFormErrors; notice?: NoticeMessage },
  ) =>
    page(request, reply, "Editar ficha", (shell) => (
      <>
        <PanelHead
          title="Editar ficha"
          back={{ href: customerUrl(customer.id), label: customer.name }}
        />
        <Notice notice={form.notice ?? (form.errors ? FORM_ERROR : undefined)} />
        <EditCustomerForm
          id={customer.id}
          csrf={shell.csrf}
          values={form.values}
          errors={form.errors ?? {}}
        />
      </>
    ));

  const savedValues = (customer: CustomerDetail): CustomerFields => ({
    name: customer.name,
    phone: formatWhatsapp(customer.phone),
    email: customer.email ?? "",
    notes: customer.notes,
  });

  app.get("/:id/editar", { schema: { params: Params } }, async (request, reply) => {
    const customer = await load(request, request.params.id);
    if (!customer) return hidden(request, reply);
    return editPage(request, reply, customer, { values: savedValues(customer) });
  });

  app.post(
    "/:id/editar",
    { schema: { params: Params, body: EditBody }, attachValidation: true },
    async (request, reply) => {
      const customer = await load(request, request.params.id);
      if (!customer) return hidden(request, reply);
      if (request.validationError) {
        return editPage(request, reply.code(400), customer, {
          values: savedValues(customer),
          notice: INVALID_FORM,
        });
      }
      const values = personOf(request.body);
      const errors: CustomerFormErrors = {};
      const data = parseCustomerData(values, errors);
      if (!data) return editPage(request, reply.code(400), customer, { values, errors });
      await updateCustomer(db, customer.id, data, new Date());
      request.log.info("clientes: ficha salva");
      return reply.redirect(`${customerUrl(customer.id)}?aviso=salva`, 303);
    },
  );

  app.post(
    "/:id/responsavel",
    { schema: { params: Params, body: AssigneeBody }, onRequest: denyBroker },
    async (request, reply) => {
      const customer = await load(request, request.params.id);
      if (!customer) return hidden(request, reply);
      const memberId = request.body.responsavel || null;
      const url = customerUrl(customer.id);
      // Pessoa que saiu da Equipe com a tela aberta: a lista nova já não a traz.
      if (memberId !== null && !UUID.test(memberId)) return reply.redirect(url, 303);
      const result = await reassignCustomer(
        db,
        customer.id,
        memberId,
        new Date(),
        catalogActorOf(request).userId,
      );
      if (result === "not-found") return hidden(request, reply);
      if (result === "invalid-member") return reply.redirect(url, 303);
      request.log.info("clientes: responsável trocado");
      return reply.redirect(`${url}?aviso=responsavel`, 303);
    },
  );

  app.get("/:id/apagar", { schema: { params: Params } }, async (request, reply) => {
    const customer = await load(request, request.params.id);
    if (!customer) return hidden(request, reply);
    const url = customerUrl(customer.id);
    return page(request, reply, "Apagar ficha", (shell) => (
      <ConfirmContent
        {...ERASE_CUSTOMER}
        action={`${url}/apagar`}
        csrf={shell.csrf}
        cancelHref={url}
      />
    ));
  });

  app.post(
    "/:id/apagar",
    { schema: { params: Params, body: CsrfBody } },
    async (request, reply) => {
      const customer = await load(request, request.params.id);
      if (!customer) return hidden(request, reply);
      await eraseCustomer(db, customer.id, new Date());
      request.log.info("clientes: ficha apagada");
      return reply.redirect(`${BASE}?aviso=apagada`, 303);
    },
  );
};
