import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { dayTimeText } from "../../agenda/time.js";
import { findRequestedVisit, findVisit } from "../../agenda/visits.js";
import {
  cleanSearchTerm,
  openSearchTerm,
  SEALED_TERM_MAX,
  SEARCH_TERM_MAX,
  sealSearchTerm,
} from "../../auth/search-term.js";
import { type CatalogActor, canCreateNeighborhoods } from "../../catalog/access.js";
import { findPublicListing, offerWhatsapp } from "../../catalog/catalog.js";
import { type FieldErrors, type FormValues, parseOffer } from "../../catalog/forms.js";
import { OFFER_PURPOSE_LABELS, type OfferPurpose } from "../../catalog/model.js";
import { readNeighborhoodField } from "../../catalog/neighborhood-field.js";
import { listNeighborhoods, suggestNeighborhood } from "../../catalog/neighborhoods.js";
import {
  CONTACT_PAGE_SIZE,
  type ContactDetail,
  type ContactSummary,
  claimConfirmation,
  countByFunnel,
  eraseContact,
  findContact,
  listContactOffers,
  listContacts,
  monthSummary,
  reassignContact,
  saveManualContact,
  setContactStage,
} from "../../contacts/contacts.js";
import { assignedContact } from "../../contacts/distribution.js";
import {
  type ContactConfig,
  FUNNEL_LABELS,
  FUNNELS,
  type Funnel,
  funnelStages,
  readContactConfig,
  repliedStage,
  type StageGroup,
  stageGroups,
  stageOf,
} from "../../contacts/funnels.js";
import {
  CONTACT_CHANNEL_LABELS,
  ENDED_CONTACT_STATUSES,
  KIND_FORM_VALUES,
  MANUAL_CONTACT_MESSAGES,
  type ManualContact,
  type ManualContactErrors,
  type ManualContactInput,
  parseManualContact,
  requestSummary,
} from "../../contacts/model.js";
import { sendNewContactAlert } from "../../contacts/new-contact-alert.js";
import { sendConfirmation } from "../../contacts/notify.js";
import {
  leadPurposeText,
  leadSizeText,
  OWNER_LEAD_PURPOSE_VALUES,
  type OwnerLead,
} from "../../contacts/owner-lead.js";
import { convertedProperty, convertOwnerLead } from "../../contacts/owner-leads.js";
import { readStalledDays } from "../../contacts/stalled.js";
import { canCreateCustomer } from "../../customers/conditions.js";
import { loadCustomerLink } from "../../customers/customers.js";
import type { Database } from "../../db/client.js";
import { listDestinationNames } from "../../destinations/names.js";
import { addContactEntry, contactTimeline, undoReply } from "../../history/history.js";
import { type MessageSituation, SITUATION_LABELS } from "../../messages/model.js";
import { loadSender, messageFor } from "../../messages/templates.js";
import { findPartner } from "../../partners/partners.js";
import { retentionInForce } from "../../retention/settings.js";
import { listRecordTasks } from "../../service-tasks/tasks.js";
import { formatWhatsapp, phoneUrl, type SiteSettings, whatsappUrl } from "../../site/settings.js";
import { listTeam, type TeamMember } from "../../site/team.js";
import { trafficSourceLabel } from "../../stats/model.js";
import { monthsLabel } from "../../terms/model.js";
import { acceptedText } from "../../terms/terms.js";
import { NewContactForm } from "../../views/contact-new.js";
import {
  type BoardColumn,
  ContactStatusChip,
  contactTitle,
  LostReasonButtons,
  lostReasonText,
  MonthSummaryBox,
  nextStep,
  STAGE_FORM_MESSAGES,
  StageBoard,
  StageButtons,
  StalledChip,
  sendWhatsappPassage,
  whenText,
} from "../../views/contacts.js";
import { CustomerSection } from "../../views/customers.js";
import {
  CsrfField,
  FORM_ERROR,
  formatDate,
  INVALID_FORM,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  warn,
} from "../../views/forms.js";
import { HistorySection, type RefusedNote } from "../../views/history.js";
import { Icon } from "../../views/icons.js";
import { ConvertLeadForm } from "../../views/owner-lead-convert.js";
import { Pagination } from "../../views/pagination.js";
import {
  type Confirmation,
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  PanelTabs,
  panelShell,
} from "../../views/panel.js";
import { PrivateSearch } from "../../views/panel-search.js";
import { PartnerSection } from "../../views/partner.js";
import { TasksSection } from "../../views/service-tasks.js";
import { assetUrl } from "../assets.js";
import { listingCode, whatsappMessage } from "../listing.js";
import { catalogActorOf, denyBroker } from "./context.js";
import { FUNNEL_SLUGS, FUNNELS_PATH } from "./funnels.js";
import { HISTORY_NOTICES, historyPanelRoutes } from "./history.js";
import { MESSAGES_PATH } from "./messages.js";
import { PARTNER_NOTICES, partnerPanelRoutes } from "./partner.js";
import { TASK_NOTICES } from "./service-tasks.js";

const ERASE_CONTACT: Confirmation = {
  title: "Apagar este contato?",
  text: "O nome, o telefone, a mensagem, a parceria e o histórico, com as notas e as tarefas, somem agora e não voltam. Fica só a contagem do pedido, sem identificação.",
  confirmLabel: "Apagar agora",
};
/** Com ficha de cliente (#487), sai só o pedido: a pessoa continua na ficha. */
const eraseContactConfirmation = (contact: Pick<ContactDetail, "customerId">): Confirmation =>
  contact.customerId === null
    ? ERASE_CONTACT
    : {
        ...ERASE_CONTACT,
        text: `${ERASE_CONTACT.text} A ficha de cliente ligada continua. Para apagar tudo da pessoa, use Apagar agora na ficha.`,
      };

/** Arrastar os cartões do quadro de etapas (melhoria progressiva, #170). */
const BOARD_SCRIPT = assetUrl("/assets/etapas.js");
/** "Responder no WhatsApp" direto na conversa, sem a página de passagem (melhoria progressiva). */
const REPLY_SCRIPT = assetUrl("/assets/responder.js");

/**
 * Cookie com o id do último contato respondido: ao voltar do WhatsApp, a página
 * dele oferece "Desfazer". Só o id, por 15 minutos.
 */
const REPLIED_COOKIE = "imobiliaria-aberta.respondido";
const REPLIED_SECONDS = 15 * 60;

export interface ContactPanelOptions {
  db: Database;
  site: SiteSettings;
  /** Segredo de autenticação: cifra o termo da busca na URL e assina o link de apagar da confirmação. */
  secret: string;
  /** Endereço público do site, para os links do aviso a quem atende e da confirmação. */
  baseUrl: string;
}

const BASE = "/painel/contatos";

/** Nome da aba na lista: no plural, para as etapas fixas. */
const TAB_LABELS: Record<string, string> = {
  novos: "Novos",
  fechados: "Fechados",
  perdidos: "Perdidos",
};
const FIRST_TAB = "novos";
const ALL_TAB = "todos";

const funnelOfSlug = (slug: string | undefined): Funnel | undefined =>
  FUNNELS.find((funnel) => FUNNEL_SLUGS[funnel] === slug);

/** Endereço da tela de Contatos; o que é o padrão não entra. */
function contactsUrl(query: {
  busca?: string | undefined;
  vista?: "etapas";
  funil?: Funnel | undefined;
  situacao?: string;
  pagina?: number;
  aviso?: string;
}): string {
  const params = new URLSearchParams();
  if (query.busca) params.set("busca", query.busca);
  if (query.vista) params.set("vista", query.vista);
  if (query.funil) params.set("funil", FUNNEL_SLUGS[query.funil]);
  if (query.situacao) params.set("situacao", query.situacao);
  if (query.pagina && query.pagina > 1) params.set("pagina", String(query.pagina));
  if (query.aviso) params.set("aviso", query.aviso);
  return params.size > 0 ? `${BASE}?${params}` : BASE;
}

/** Valor de `voltar` do quadro: "etapas" ou, com o funil escolhido, "etapas-venda". */
const boardBack = (funnel: Funnel | undefined): string =>
  funnel ? `etapas-${FUNNEL_SLUGS[funnel]}` : "etapas";

/** O quadro de onde a pessoa veio; undefined para qualquer outro valor de `voltar`. */
function boardOf(
  back: string | undefined,
): { back: string; funnel: Funnel | undefined } | undefined {
  const funnel = FUNNELS.find((item) => boardBack(item) === back);
  return funnel || back === "etapas" ? { back: boardBack(funnel), funnel } : undefined;
}

/** Contatos por coluna do quadro de etapas; a coluna avisa quando há mais. */
const BOARD_COLUMN_LIMIT = 30;

/** Avisos fixos depois de uma ação: nada da URL é refletido. */
const NOTICES: Record<string, NoticeMessage> = {
  ...HISTORY_NOTICES,
  ...TASK_NOTICES,
  ...PARTNER_NOTICES,
  etapa: ok("Etapa atualizada."),
  desfeito: ok("O contato voltou para Novo."),
  apagado: ok("Contato apagado. Ficou só a contagem, sem nome nem telefone."),
  responsavel: ok("Responsável trocado. A pessoa recebe o aviso do contato."),
  registrado: ok("Contato registrado."),
  "registrado-email": ok("Contato registrado. A confirmação vai para o e-mail da pessoa."),
  "registrado-sem-email": warn(
    "Contato registrado. A confirmação não saiu: o anúncio está fora do site ou o endereço já recebeu uma nas últimas 24 horas.",
  ),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const ListQuery = Type.Object(
  {
    situacao: Type.Optional(Type.String({ maxLength: 20 })),
    funil: Type.Optional(Type.String({ maxLength: 20 })),
    vista: Type.Optional(Type.String({ maxLength: 10 })),
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    /** Termo cifrado por sealSearchTerm. */
    busca: Type.Optional(Type.String({ maxLength: SEALED_TERM_MAX })),
    pagina: Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,3}$" })),
  },
  { additionalProperties: false },
);
const SearchBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String()),
    termo: Type.String({ maxLength: SEARCH_TERM_MAX }),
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
    voltar: Type.Optional(Type.String({ maxLength: 20 })),
  },
  { additionalProperties: false },
);
const ConvertBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    purpose: Type.Optional(Type.String({ maxLength: 10 })),
    price: Type.Optional(Type.String({ maxLength: 30 })),
    neighborhoodId: Type.Optional(Type.String({ maxLength: 40 })),
    newNeighborhood: Type.Optional(Type.String({ maxLength: 200 })),
  },
  { additionalProperties: false },
);
const StageBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String()),
    etapa: Type.String({ maxLength: 20 }),
    motivo: Type.Optional(Type.String({ maxLength: 20 })),
    voltar: Type.Optional(Type.String({ maxLength: 20 })),
  },
  { additionalProperties: false },
);
const AssigneeBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String()),
    responsavel: Type.String({ maxLength: 60 }),
  },
  { additionalProperties: false },
);
const NewContactBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    oferta: Type.Optional(Type.String({ maxLength: 60 })),
    nome: Type.Optional(Type.String({ maxLength: 400 })),
    telefone: Type.Optional(Type.String({ maxLength: 60 })),
    email: Type.Optional(Type.String({ maxLength: 400 })),
    tipo: Type.Optional(Type.String({ maxLength: 20 })),
    canal: Type.Optional(Type.String({ maxLength: 20 })),
    portal: Type.Optional(Type.String({ maxLength: 60 })),
    confirmacao: Type.Optional(Type.String({ maxLength: 5 })),
    mesmo_assim: Type.Optional(Type.String({ maxLength: 5 })),
    ficha: Type.Optional(Type.String({ maxLength: 5 })),
  },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String()) },
  { additionalProperties: false },
);

/** A situação que o botão usa, pela etapa do contato. */
function suggestedSituation(contact: ContactDetail): MessageSituation {
  if (contact.status === "new") return "first_reply";
  if (contact.status !== "visit_scheduled") return "follow_up";
  return contact.nextVisit ? "visit_confirmation" : "after_visit";
}

/** As outras mensagens que fazem sentido para o contato já respondido. */
function otherSituations(contact: ContactDetail): MessageSituation[] {
  if (contact.status === "new" || contact.lead) return [];
  const options: MessageSituation[] = ["first_reply", "follow_up"];
  if (contact.nextVisit) options.push("visit_confirmation");
  if (contact.status === "visit_scheduled" || contact.status === "proposal") {
    options.push("after_visit");
  }
  return options.filter((situation) => situation !== suggestedSituation(contact));
}

/** Os links que abrem a conversa no WhatsApp com a mensagem pronta. */
async function contactChats(
  { db, baseUrl }: { db: Database; baseUrl: string },
  actor: CatalogActor,
  contact: ContactDetail,
  siteName: string,
  suggested: MessageSituation = suggestedSituation(contact),
) {
  const url = (text: string) => `${whatsappUrl(contact.phone)}?text=${encodeURIComponent(text)}`;
  // O pedido do proprietário não é sobre um anúncio: fica o texto de captação.
  if (contact.lead) {
    const first = contact.name.split(" ")[0] ?? contact.name;
    const text = `Olá, ${first}! Aqui é de ${siteName}, sobre o imóvel que você quer ${OWNER_LEAD_PURPOSE_VALUES[contact.lead.purpose]}: ${contact.propertyTitle}.`;
    return { main: url(text), others: [] };
  }
  const [sender, listing] = await Promise.all([
    loadSender(db, actor),
    contact.propertyId
      ? findPublicListing(db, contact.propertyId, contact.offer?.purpose)
      : Promise.resolve(null),
  ]);
  const chat = (situation: MessageSituation) =>
    url(
      messageFor(sender, situation, {
        siteName,
        origin: baseUrl,
        client: contact.name,
        listing,
        visitAt: contact.nextVisit?.startsAt,
      }),
    );
  return {
    main: chat(suggested),
    others: otherSituations(contact).map((situation) => ({
      label: SITUATION_LABELS[situation],
      href: chat(situation),
    })),
  };
}

/**
 * "Trocar responsável" (#490), para o dono e o assistente, no contato ainda
 * aberto. Quem não tem acesso ao painel vem marcado: o aviso vai aos donos.
 */
function AssigneeForm({
  url,
  csrf,
  team,
  assignedMemberId,
}: {
  url: string;
  csrf: string;
  team: TeamMember[];
  assignedMemberId: string | null;
}): JSX.Element {
  return (
    <section class="box stack lead-detail" aria-labelledby="responsavel-h">
      <h2 id="responsavel-h">Responsável pelo atendimento</h2>
      <form method="post" action={`${url}/responsavel`} class="pn-form">
        <CsrfField token={csrf} />
        <label class="field">
          <span class="label">Quem atende este contato</span>
          <select class="select" name="responsavel" required>
            {assignedMemberId === null ? (
              <option value="" selected>
                Número da imobiliária
              </option>
            ) : (
              ""
            )}
            {team.map((member) => (
              <option value={member.id} selected={member.id === assignedMemberId} safe>
                {member.userId ? member.name : `${member.name} (sem acesso ao painel)`}
              </option>
            ))}
          </select>
          <span class="hint">
            A pessoa escolhida recebe o aviso de contato novo. A vez do rodízio não muda.
          </span>
        </label>
        <button type="submit" class="btn btn-secondary btn-sm">
          Trocar responsável
        </button>
      </form>
    </section>
  );
}

/**
 * Contatos do painel (/painel/contatos, #166, protótipo P06): pedidos de visita
 * e de informação feitos no anúncio, acompanhados por etapa até o fechamento
 * (#170, protótipo P20), em lista ou em quadro, de um funil ou de todos (#491), e o
 * "Apagar agora". Dono e assistente veem todos; o corretor, só os dos imóveis que ele
 * mantém e os atribuídos a ele (ADR-011 §2). "Novo contato" (#488) registra quem
 * chegou por outro canal, num imóvel que a pessoa mantém. O pedido do proprietário (#210) é um
 * contato de captação, com o "Converter em imóvel". Contato alheio, inexistente, apagado ou com id
 * malformado: o mesmo 404.
 */
export const contactPanelRoutes: FastifyPluginAsyncTypebox<ContactPanelOptions> = async (
  app,
  { db, site, secret, baseUrl },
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
    const now = new Date();
    const search = board ? "" : openSearchTerm(request.query.busca, secret, actor.userId);
    // A busca olha todos os funis e todas as etapas.
    const funnel = search ? undefined : funnelOfSlug(request.query.funil);
    const [identity, byFunnel, summary, config, stalledDays] = await Promise.all([
      site.identity(),
      countByFunnel(db, actor, now, search),
      search ? Promise.resolve(null) : monthSummary(db, actor, now, funnel),
      readContactConfig(db),
      readStalledDays(db),
    ]);
    const notice = noticeFor(NOTICES, request.query.aviso);
    const shell = panelShell(request, reply, identity.name);
    const totalOf = ({ stages }: Pick<StageGroup, "stages">) =>
      stages.reduce((sum, stage) => sum + (byFunnel[stage.funnel][stage.code] ?? 0), 0);
    const everyone = (funnel ? [funnel] : FUNNELS)
      .flatMap((item) => Object.values(byFunnel[item]))
      .reduce<number>((sum, total) => sum + (total ?? 0), 0);
    // A etapa desativada só aparece enquanto houver contato nela.
    const groups = stageGroups(config, funnel ? [funnel] : FUNNELS).filter(
      (group) => group.active || totalOf(group) > 0,
    );
    const asked = search ? ALL_TAB : request.query.situacao;
    const tab =
      asked === ALL_TAB
        ? undefined
        : (groups.find((group) => group.key === asked) ??
          groups.find((group) => group.key === FIRST_TAB));
    const tabKey = tab?.key ?? ALL_TAB;
    const total = tab ? totalOf(tab) : everyone;
    const pages = Math.max(1, Math.ceil(total / CONTACT_PAGE_SIZE));
    const page = Math.min(Number(request.query.pagina ?? 1), pages);
    const columns: BoardColumn[] | null = board
      ? await Promise.all(
          groups.map(async (group) => ({
            group,
            total: totalOf(group),
            cards: await listContacts(db, actor, group.stages, now, BOARD_COLUMN_LIMIT),
          })),
        )
      : null;
    const list =
      board || total === 0
        ? []
        : await listContacts(db, actor, tab?.stages ?? "all", now, CONTACT_PAGE_SIZE, {
            offset: (page - 1) * CONTACT_PAGE_SIZE,
            search,
            funnel,
          });
    const tabUrl = (key: string) =>
      contactsUrl({ funil: funnel, ...(key === FIRST_TAB ? {} : { situacao: key }) });
    const pageUrl = (target: number) =>
      search
        ? contactsUrl({ busca: request.query.busca, pagina: target })
        : contactsUrl({
            funil: funnel,
            ...(tabKey === FIRST_TAB ? {} : { situacao: tabKey }),
            pagina: target,
          });
    const viewUrl = (item: Funnel | undefined) =>
      contactsUrl({ funil: item, ...(board ? { vista: "etapas" as const } : {}) });
    const listTabs = [
      ...groups.map((group) => ({
        key: group.key,
        label: TAB_LABELS[group.key] ?? group.label,
        active: group.active,
        total: totalOf(group),
      })),
      { key: ALL_TAB, label: "Todos", active: true, total: everyone },
    ];
    const html = await (
      <PanelPage
        shell={shell}
        title="Contatos"
        current="contatos"
        scripts={board ? [BOARD_SCRIPT] : []}
      >
        <PanelHead title="Contatos">
          <a class="btn btn-primary" href={`${BASE}/novo`}>
            <Icon name="plus" />
            Novo contato
          </a>
        </PanelHead>
        <p class="t2">
          {actor.role === "broker"
            ? "Pedidos dos imóveis que você atende e os que chegaram para você."
            : "Cada corretor vê só os contatos dos próprios imóveis e os que chegaram para ele."}
          {actor.role === "owner" ? (
            <>
              {" "}
              <a href="/painel/site/contatos">Quem recebe os contatos do site</a>{" "}
              <a href={FUNNELS_PATH}>Etapas do atendimento</a>
            </>
          ) : (
            ""
          )}
          {actor.role === "assistant" ? (
            ""
          ) : (
            <>
              {" "}
              <a href={MESSAGES_PATH}>Modelos de mensagem</a>
            </>
          )}
        </p>
        <Notice notice={notice} />
        {summary ? <MonthSummaryBox summary={summary} config={config} funnel={funnel} /> : ""}
        {search ? (
          ""
        ) : (
          <PanelTabs
            label="Funil"
            tabs={[
              { href: viewUrl(undefined), label: "Todos os funis" },
              ...FUNNELS.map((item) => ({ href: viewUrl(item), label: FUNNEL_LABELS[item] })),
            ]}
            current={viewUrl(funnel)}
          />
        )}
        <nav class="view-switch" aria-label="Forma de ver os contatos">
          {board ? (
            <a href={contactsUrl({ funil: funnel })}>
              <Icon name="list" size={18} />
              Lista
            </a>
          ) : (
            <a href={contactsUrl({ funil: funnel })} aria-current="page">
              <Icon name="list" size={18} />
              Lista
            </a>
          )}
          {board ? (
            <a href={contactsUrl({ vista: "etapas", funil: funnel })} aria-current="page">
              <Icon name="tag" size={18} />
              Etapas
            </a>
          ) : (
            <a href={contactsUrl({ vista: "etapas", funil: funnel })}>
              <Icon name="tag" size={18} />
              Etapas
            </a>
          )}
        </nav>
        {columns ? (
          <StageBoard
            columns={columns}
            config={config}
            csrf={shell.csrf}
            now={now}
            stalledDays={stalledDays}
            back={boardBack(funnel)}
            boardUrl={contactsUrl({ vista: "etapas", funil: funnel, aviso: "etapa" })}
            listUrl={(group) => contactsUrl({ funil: funnel, situacao: group.key })}
          />
        ) : (
          <>
            <PrivateSearch
              base={BASE}
              csrf={shell.csrf}
              value={search}
              name="Buscar contatos"
              fields="Nome ou telefone"
              found={
                total === 0
                  ? "Nenhum contato encontrado"
                  : `${total} ${total === 1 ? "contato encontrado" : "contatos encontrados"}`
              }
            />
            {search ? (
              ""
            ) : (
              <nav class="tabs" aria-label="Filtrar por etapa">
                {listTabs.map((item) => {
                  const href = tabUrl(item.key);
                  const label = (
                    <>
                      <span safe>{item.active ? item.label : `${item.label} (desativada)`}</span>
                      <span class="n" safe>
                        {String(item.total)}
                      </span>
                    </>
                  );
                  return item.key === tabKey ? (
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
            )}
            {list.length === 0 && search ? (
              ""
            ) : list.length === 0 ? (
              <div class="empty">
                <span class="ic">
                  <Icon name="chat" size={28} />
                </span>
                <h2>Nenhum contato nesta etapa.</h2>
                <p>
                  Os pedidos feitos no anúncio de um imóvel e em Anuncie seu imóvel aparecem aqui.
                  Quem ligou ou veio de um portal entra por Novo contato.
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
                      {tab ? "" : <ContactStatusChip stage={stageOf(config, contact)} />}
                      <StalledChip contact={contact} now={now} stalledDays={stalledDays} />
                      <span class="small t2" safe>
                        {lostReasonText(contact, config) ?? whenText(contact.createdAt, now)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Pagination page={page} pages={pages} href={pageUrl} label="Páginas de contatos" />
          </>
        )}
      </PanelPage>
    );
    return send(reply, await html);
  });

  app.post("/busca", { schema: { body: SearchBody } }, async (request, reply) => {
    const term = cleanSearchTerm(request.body.termo);
    if (!term) return reply.redirect(BASE, 303);
    const sealed = sealSearchTerm(term, secret, catalogActorOf(request).userId);
    return reply.redirect(`${BASE}?busca=${sealed}`, 303);
  });

  /** Página do "Novo contato" (também a resposta 400 ou 409, com o que foi digitado). */
  const newContactPage = async (
    request: FastifyRequest,
    reply: FastifyReply,
    form: {
      values: ManualContactInput;
      errors?: ManualContactErrors;
      samePhone?: ContactSummary[];
      notice?: NoticeMessage;
      code?: number;
    },
  ) => {
    const [identity, offers, destinations, months] = await Promise.all([
      site.identity(),
      listContactOffers(db, catalogActorOf(request)),
      listDestinationNames(db),
      retentionInForce(db, "contact"),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const html = await (
      <PanelPage shell={shell} title="Novo contato" current="contatos">
        <PanelHead title="Novo contato" back={{ href: BASE, label: "Contatos" }} />
        <Notice notice={form.notice ?? (form.errors ? FORM_ERROR : undefined)} />
        <p class="t2">
          Para quem ligou, chamou no WhatsApp ou veio de um portal. A pessoa ainda não escolheu um
          imóvel? <a href="/painel/demandas/nova">Anote o que ela procura</a>.
        </p>
        {offers.length === 0 ? (
          <div class="empty">
            <span class="ic">
              <Icon name="house" size={28} />
            </span>
            <h2>Nenhum imóvel para escolher.</h2>
            <p>O contato é sobre um imóvel que você mantém, com preço de venda ou de aluguel.</p>
          </div>
        ) : (
          <section class="box lead-detail" aria-label="Novo contato">
            <NewContactForm
              csrf={shell.csrf}
              values={form.values}
              errors={form.errors ?? {}}
              samePhone={form.samePhone ?? []}
              offers={offers}
              destinations={destinations}
              canConfirm={app.mailer.isConfigured()}
              canCreateCustomer={canCreateCustomer(catalogActorOf(request))}
              retention={monthsLabel(months)}
            />
          </section>
        )}
      </PanelPage>
    );
    return send(reply.code(form.code ?? 200), html);
  };

  const blankContact: ManualContactInput = {
    offerId: "",
    kind: KIND_FORM_VALUES.info,
    name: "",
    phone: "",
    email: "",
    channel: "",
    destination: "",
    sendConfirmation: false,
  };

  /**
   * Confirmação por e-mail do contato registrado, só com a marcação de quem
   * registrou (ADR-011, emenda da #488). Precisa do anúncio no ar, que é o que
   * a mensagem mostra. Devolve se ela vai sair.
   */
  const confirmManual = async (
    contactId: string,
    contact: ManualContact,
    assignedMemberId: string | null,
    offer: { propertyId: string; purpose: OfferPurpose },
  ): Promise<boolean> => {
    const listing = await findPublicListing(db, offer.propertyId, offer.purpose);
    if (!listing || listing === "gone" || listing.featured.id !== contact.offerId) return false;
    if (!app.mailer.isConfigured()) return false;
    const email = await claimConfirmation(db, contactId);
    if (!email) return false;
    const identity = await site.identity();
    const assigned = await assignedContact(db, assignedMemberId);
    const whatsapp = assigned?.phone ?? offerWhatsapp(listing, identity.whatsapp);
    const url = new URL(`/imoveis/${listing.id}`, baseUrl).href;
    app.backgroundTasks.run(() =>
      sendConfirmation(
        { db, mailer: app.mailer, log: app.log, secret, baseUrl },
        {
          contactId,
          email,
          request: { name: contact.name, kind: contact.kind, period: null },
          registered: true,
          listing,
          identity,
          assigned,
          chatUrl: whatsapp
            ? `${whatsappUrl(whatsapp)}?text=${encodeURIComponent(whatsappMessage(listing, url))}`
            : undefined,
        },
      ),
    );
    return true;
  };

  app.get("/novo", (request, reply) => newContactPage(request, reply, { values: blankContact }));

  app.post(
    "/novo",
    { schema: { body: NewContactBody }, attachValidation: true },
    async (request, reply) => {
      if (request.validationError) {
        return newContactPage(request, reply, {
          values: blankContact,
          notice: INVALID_FORM,
          code: 400,
        });
      }
      const { body } = request;
      const actor = catalogActorOf(request);
      const values: ManualContactInput = {
        offerId: body.oferta ?? "",
        kind: body.tipo ?? "",
        name: body.nome ?? "",
        phone: body.telefone ?? "",
        email: body.email ?? "",
        channel: body.canal ?? "",
        destination: body.portal ?? "",
        sendConfirmation: body.confirmacao === "1",
      };
      const [offers, destinations] = await Promise.all([
        listContactOffers(db, actor),
        listDestinationNames(db),
      ]);
      const parsed = parseManualContact(values, {
        offerIds: offers.map((offer) => offer.id),
        destinationIds: destinations.map((destination) => destination.id),
      });
      if (!parsed.ok) {
        return newContactPage(request, reply, { values, errors: parsed.errors, code: 400 });
      }
      const contact = parsed.value;
      const offer = offers.find((item) => item.id === contact.offerId);
      const saved = await saveManualContact(db, actor, contact, {
        allowSamePhone: body.mesmo_assim === "1",
      });
      if (!offer || saved.outcome === "not-found") {
        const errors = { offer: MANUAL_CONTACT_MESSAGES.offer };
        return newContactPage(request, reply, { values, errors, code: 400 });
      }
      if (saved.outcome === "same-phone") {
        return newContactPage(request, reply, { values, samePhone: saved.contacts, code: 409 });
      }
      // Quem atende é avisado, menos quem acabou de registrar.
      app.backgroundTasks.run(() =>
        sendNewContactAlert(
          { db, mailer: app.mailer, push: app.push, site, log: app.log, baseUrl },
          saved.id,
          actor.userId,
        ),
      );
      request.log.info("contatos: contato registrado no painel");
      let notice = "registrado";
      if (values.sendConfirmation) {
        const sent = await confirmManual(saved.id, contact, saved.assignedMemberId, offer);
        notice = sent ? "registrado-email" : "registrado-sem-email";
      }
      // A ficha pede a concordância no formulário dela, já preenchido com o contato (#487).
      // Se o e-mail pedido não saiu, o aviso vem antes: o contato também leva à ficha.
      if (body.ficha === "1" && canCreateCustomer(actor) && notice !== "registrado-sem-email") {
        return reply.redirect(`/painel/clientes/nova?contato=${saved.id}`, 303);
      }
      return reply.redirect(`${BASE}/${saved.id}?aviso=${notice}`, 303);
    },
  );

  /** A página do contato; com `refused`, a nota recusada volta ao campo. */
  const detailPage = async (
    request: FastifyRequest,
    reply: FastifyReply,
    contact: ContactDetail,
    { notice, refused }: { notice?: NoticeMessage | undefined; refused?: RefusedNote },
  ) => {
    const identity = await site.identity();
    const shell = panelShell(request, reply, identity.name);
    const url = `${BASE}/${contact.id}`;
    const chats = await contactChats(
      { db, baseUrl },
      catalogActorOf(request),
      contact,
      identity.name,
    );
    const chat = chats.main;
    const now = new Date();
    const { consent } = contact;
    const accepted = consent
      ? await acceptedText(
          db,
          contact.lead ? "owner-lead" : "contact",
          consent.version,
          consent.months,
        )
      : null;
    const config = await readContactConfig(db);
    const stage = stageOf(config, contact);
    const step = nextStep(contact, now, stage);
    const lostReason = lostReasonText(contact, config);
    const stalledDays = await readStalledDays(db);
    const tasks = await listRecordTasks(
      db,
      catalogActorOf(request),
      { contactIds: [contact.id] },
      now,
    );
    const history = await contactTimeline(db, catalogActorOf(request), contact, tasks, config, now);
    // Horário escolhido no anúncio (#495); a visita só abre para quem a vê na agenda.
    const requested = await findRequestedVisit(db, contact.id);
    const requestedUrl =
      requested && (await findVisit(db, catalogActorOf(request), requested.id))
        ? `/painel/agenda/${requested.id}`
        : null;
    // Só o dono e o assistente trocam o responsável, e só com o atendimento aberto.
    const team =
      catalogActorOf(request).role !== "broker" && !ENDED_CONTACT_STATUSES.includes(contact.status)
        ? await listTeam(db)
        : [];
    // O pedido do proprietário não vira ficha de cliente (ADR-011).
    const customer = contact.lead
      ? null
      : await loadCustomerLink(db, catalogActorOf(request), contact, now);
    const partner = contact.lead
      ? null
      : await findPartner(db, { kind: "contact", id: contact.id });
    const replied =
      contact.status === repliedStage(config, contact.funnel) &&
      request.cookies[REPLIED_COOKIE] === contact.id;
    // Negócio fechado com o anúncio no ar: oferece tirar, pela rota do catálogo, só a quem mantém o imóvel.
    const toRemove =
      contact.status === "closed" &&
      contact.canManageProperty &&
      contact.offerAvailable &&
      contact.offer?.published
        ? contact.offer
        : null;
    const html = await (
      <PanelPage
        shell={shell}
        title={contact.name}
        current="contatos"
        scripts={contact.status === "new" ? [REPLY_SCRIPT] : []}
      >
        <PanelHead title={contact.name} back={{ href: BASE, label: "Contatos" }} />
        <Notice notice={notice} />
        {replied ? (
          <form
            class="alert alert-ok alert-act lead-detail"
            method="post"
            action={`${url}/desfazer`}
          >
            <CsrfField token={shell.csrf} />
            <Icon name="check-circle" />
            <span role="status">Resposta registrada.</span>
            <button class="btn btn-secondary btn-sm" type="submit">
              Desfazer
            </button>
          </form>
        ) : (
          ""
        )}
        {toRemove ? (
          <form
            class="alert alert-warn alert-act lead-detail"
            method="post"
            action={`/painel/imoveis/${contact.propertyId}/ofertas/${toRemove.id}/indisponivel`}
          >
            <CsrfField token={shell.csrf} />
            <Icon name="house" />
            <span safe>
              {`Negócio fechado. A oferta de ${OFFER_PURPOSE_LABELS[toRemove.purpose].toLocaleLowerCase("pt-BR")} continua no site.`}
            </span>
            <button class="btn btn-secondary btn-sm" type="submit">
              Tirar do site
            </button>
          </form>
        ) : (
          ""
        )}
        <section class="box stack lead-detail" aria-label="Pedido">
          <div class="row">
            <ContactStatusChip stage={stage} />
            <StalledChip contact={contact} now={now} stalledDays={stalledDays} />
            {lostReason ? (
              <span class="small t2" safe>
                {lostReason}
              </span>
            ) : (
              ""
            )}
            <span class="small t2" safe>
              {`Chegou em ${formatDate(contact.createdAt)}`}
            </span>
          </div>
          <div class="act-grid">
            {contact.status === "new" ? (
              <form method="post" action={`${url}/responder`} data-reply={chat}>
                <CsrfField token={shell.csrf} />
                <button class="btn btn-primary btn-block" type="submit">
                  <Icon name="chat" />
                  Responder no WhatsApp
                </button>
              </form>
            ) : (
              <a class="btn btn-primary" href={chat} rel="noopener noreferrer">
                <Icon name="chat" />
                Abrir no WhatsApp
              </a>
            )}
            {contact.lead ? (
              <a class="btn btn-secondary" href={`${url}/converter`}>
                <Icon name="house" />
                Converter em imóvel
              </a>
            ) : requestedUrl ? (
              <a class="btn btn-secondary" href={requestedUrl}>
                <Icon name="calendar" />
                Confirmar horário
              </a>
            ) : (
              <a class="btn btn-secondary" href={`/painel/agenda/nova?contato=${contact.id}`}>
                <Icon name="calendar" />
                Marcar visita
              </a>
            )}
          </div>
          {chats.others.length > 0 ? (
            <details>
              <summary class="small">Outra mensagem no WhatsApp</summary>
              <div class="row">
                {chats.others.map((other) => (
                  <a class="btn btn-secondary btn-sm" href={other.href} rel="noopener noreferrer">
                    <Icon name="chat" size={18} />
                    <span safe>{other.label}</span>
                  </a>
                ))}
              </div>
            </details>
          ) : (
            ""
          )}
          <dl class="dl">
            <div>
              <dt>Telefone</dt>
              <dd>
                <a class="num" href={phoneUrl(contact.phone)} safe>
                  {formatWhatsapp(contact.phone)}
                </a>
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
            <div>
              <dt>Pedido</dt>
              <dd safe>
                {contact.lead
                  ? `Captação · ${leadPurposeText(contact.lead.purpose).toLocaleLowerCase("pt-BR")}`
                  : requestSummary(contact.kind, contact.period)}
              </dd>
            </div>
            {requested ? (
              <div>
                <dt>Horário pedido</dt>
                <dd safe>{`${dayTimeText(requested.startsAt)}, a confirmar`}</dd>
              </div>
            ) : (
              ""
            )}
            <div>
              <dt>Imóvel</dt>
              {contact.propertyId && contact.canManageProperty ? (
                <dd>
                  <a href={`/painel/imoveis/${contact.propertyId}`} safe>
                    {`${contact.propertyTitle} (cód. ${listingCode(contact.propertyId)})`}
                  </a>
                </dd>
              ) : (
                <dd safe>
                  {[
                    contact.propertyTitle,
                    contact.propertyId ? `cód. ${listingCode(contact.propertyId)}` : "",
                    contact.lead ? leadSizeText(contact.lead) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </dd>
              )}
            </div>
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
              <dt>Como chegou</dt>
              <dd safe>
                {[CONTACT_CHANNEL_LABELS[contact.channel], contact.destinationName]
                  .filter(Boolean)
                  .join(" · ")}
              </dd>
            </div>
            {contact.origin ? (
              <div>
                <dt>Veio de</dt>
                <dd safe>{trafficSourceLabel(contact.origin)}</dd>
              </div>
            ) : (
              ""
            )}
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
        </section>
        <TasksSection
          target={{ kind: "contact", id: contact.id }}
          tasks={tasks}
          now={now}
          csrf={shell.csrf}
        />
        <HistorySection
          url={url}
          csrf={shell.csrf}
          items={history}
          refused={refused}
          hint={
            contact.status === "new"
              ? "Liguei e Mandei mensagem tiram o contato de Novo. Não atendeu só registra a tentativa."
              : "O último retorno é a data que conta para a marca de contato parado."
          }
        />
        {team.length > 0 ? (
          <AssigneeForm
            url={url}
            csrf={shell.csrf}
            team={team}
            assignedMemberId={contact.assignedMemberId}
          />
        ) : (
          ""
        )}
        <section class="box stack lead-detail" aria-labelledby="etapa-h">
          <h2 id="etapa-h">Etapa</h2>
          <p class="small t2" safe>{`Funil: ${FUNNEL_LABELS[contact.funnel]}`}</p>
          <StageButtons
            url={url}
            csrf={shell.csrf}
            stages={funnelStages(config, contact.funnel)}
            status={contact.status}
          />
          {step && !toRemove ? (
            <p class="small lead-next">
              <b>Próximo passo:</b> <span safe>{step}</span>
            </p>
          ) : (
            ""
          )}
        </section>
        {customer ? (
          <CustomerSection
            link={customer}
            record={{ kind: "contact", id: contact.id }}
            csrf={shell.csrf}
          />
        ) : (
          ""
        )}
        {/* Quem traz o cliente (#528): o pedido do proprietário não tem um. */}
        {contact.lead ? (
          ""
        ) : (
          <PartnerSection kind="contact" url={`${url}/parceria`} partner={partner} />
        )}
        {consent ? (
          <section class="box stack lead-detail" aria-labelledby="aceite-h">
            <h2 id="aceite-h">Autorização aceita</h2>
            <blockquote class="term-text" data-accepted-term safe>
              {accepted ?? "O texto desta versão não está guardado."}
            </blockquote>
            <p class="small t2" safe>
              {`Aceita em ${formatDate(consent.at)} · versão ${consent.version}`}
            </p>
          </section>
        ) : (
          <section class="box stack lead-detail" aria-labelledby="registro-h">
            <h2 id="registro-h">Registrado no painel</h2>
            <p safe>
              {`${contact.registeredByName ?? "Alguém da equipe"} registrou este contato em ${formatDate(contact.createdAt)}, a pedido da pessoa. Ela não marcou a autorização do site.`}
            </p>
          </section>
        )}
        <div class="stack lead-detail">
          <p class="small t2" safe>
            {contact.customerId !== null
              ? "Os dados de contato seguem o prazo da ficha de cliente e são apagados junto com ela."
              : contact.lead
                ? `Os dados de contato são apagados ${monthsLabel(contact.retentionMonths)} depois do encerramento, se o pedido não virar imóvel.`
                : `Os dados de contato são apagados ${monthsLabel(contact.retentionMonths)} depois do encerramento.`}
          </p>
          <div class="row">
            <ConfirmLink
              {...eraseContactConfirmation(contact)}
              href={`${url}/apagar`}
              action={`${url}/apagar`}
              csrf={shell.csrf}
              label="Apagar agora"
            />
          </div>
        </div>
      </PanelPage>
    );
    return send(reply, await html);
  };

  app.get(
    "/:id",
    { schema: { params: Params, querystring: DetailQuery } },
    async (request, reply) => {
      const contact = await load(request, request.params.id);
      if (!contact) return convertedOrHidden(request, reply, request.params.id);
      return detailPage(request, reply, contact, {
        notice: noticeFor(NOTICES, request.query.aviso),
      });
    },
  );

  // Retorno de um toque, nota e apagar uma das duas (#498).
  await app.register(
    historyPanelRoutes<ContactDetail>({
      db,
      siteName: async () => (await site.identity()).name,
      base: BASE,
      current: "contatos",
      area: "contatos",
      load,
      hidden: (_request, reply) => hidden(reply),
      target: ({ id }) => ({ contactId: id }),
      add: (contact, entry, actor) => addContactEntry(db, contact, entry, actor.userId),
      detail: (request, reply, contact, refused) =>
        detailPage(request, reply, contact, { notice: FORM_ERROR, refused }),
    }),
  );

  // Corretor parceiro que trouxe o cliente (#528).
  await app.register(
    partnerPanelRoutes({
      db,
      siteName: async () => (await site.identity()).name,
      kind: "contact",
      base: BASE,
      current: "contatos",
      load: async (request, id) => {
        const contact = await load(request, id);
        return contact && contact.kind !== "owner" ? { id: contact.id, name: contact.name } : null;
      },
      hidden: (_request, reply) => hidden(reply),
    }),
  );

  // "Trocar responsável" (#490): o corretor não passa; o aviso sai depois da resposta.
  app.post(
    "/:id/responsavel",
    { schema: { params: Params, body: AssigneeBody }, onRequest: denyBroker },
    async (request, reply) => {
      const contact = await load(request, request.params.id);
      if (!contact) return hidden(reply);
      const result = await reassignContact(
        db,
        contact.id,
        request.body.responsavel,
        new Date(),
        catalogActorOf(request).userId,
      );
      const url = `${BASE}/${contact.id}`;
      if (result === "not-found") return hidden(reply);
      if (result !== "changed") return reply.redirect(url, 303);
      app.backgroundTasks.run(() =>
        sendNewContactAlert(
          { db, mailer: app.mailer, push: app.push, site, log: app.log, baseUrl },
          contact.id,
        ),
      );
      request.log.info("contatos: responsável trocado");
      return reply.redirect(`${url}?aviso=responsavel`, 303);
    },
  );

  // "Responder no WhatsApp" (#274): registra a resposta e leva à página de passagem.
  app.post(
    "/:id/responder",
    { schema: { params: Params, body: CsrfBody } },
    async (request, reply) => {
      const contact = await load(request, request.params.id);
      if (!contact) return hidden(reply);
      const { userId } = catalogActorOf(request);
      const entry = { kind: "messaged" } as const;
      const saved = await addContactEntry(db, contact, entry, userId, new Date(), {
        onlyNew: true,
      });
      if (saved === "added") {
        reply.setCookie(REPLIED_COOKIE, contact.id, {
          path: BASE,
          httpOnly: true,
          sameSite: "lax",
          secure: request.protocol === "https",
          maxAge: REPLIED_SECONDS,
        });
      }
      return reply.redirect(`${BASE}/${contact.id}/whatsapp`, 303);
    },
  );

  app.get("/:id/whatsapp", { schema: { params: Params } }, async (request, reply) => {
    const contact = await load(request, request.params.id);
    if (!contact) return hidden(reply);
    const { name } = await site.identity();
    // Só o "Responder" leva aqui, e ele já tirou o contato de Novo:
    // a situação é a do primeiro retorno, e não a da etapa nova.
    const { main: url } = await contactChats(
      { db, baseUrl },
      catalogActorOf(request),
      contact,
      name,
      "first_reply",
    );
    return sendWhatsappPassage(reply, { url, back: `${BASE}/${contact.id}` });
  });

  // "Desfazer" a resposta: só volta para Novo o contato que ainda está na etapa da resposta.
  app.post(
    "/:id/desfazer",
    { schema: { params: Params, body: CsrfBody } },
    async (request, reply) => {
      const contact = await load(request, request.params.id);
      if (!contact) return hidden(reply);
      const undone = await undoReply(db, contact.id, catalogActorOf(request));
      reply.clearCookie(REPLIED_COOKIE, { path: BASE });
      const url = `${BASE}/${contact.id}`;
      return reply.redirect(undone ? `${url}?aviso=desfeito` : url, 303);
    },
  );

  /**
   * Página da etapa, aberta pelo quadro e por "Perdido" (com `lost`, pede o
   * motivo). Também é a resposta 400 quando falta o motivo ou a etapa não serve.
   */
  const stagePage = async (
    request: FastifyRequest,
    reply: FastifyReply,
    contact: ContactDetail,
    form: { lost: boolean; board: ReturnType<typeof boardOf>; error?: string },
  ) => {
    const config: ContactConfig = await readContactConfig(db);
    const back = form.board?.back;
    const shell = panelShell(request, reply, (await site.identity()).name);
    const url = `${BASE}/${contact.id}`;
    const title = form.lost ? "Por que o contato foi perdido?" : "Mudar etapa";
    const html = await (
      <PanelPage shell={shell} title={title} current="contatos">
        <PanelHead
          title={title}
          back={
            form.board
              ? {
                  href: contactsUrl({ vista: "etapas", funil: form.board.funnel }),
                  label: "Contatos",
                }
              : { href: url, label: contact.name }
          }
        />
        {form.error ? (
          <div class="alert alert-err" role="alert">
            <Icon name="x-circle" />
            <span safe>{form.error}</span>
          </div>
        ) : (
          ""
        )}
        <section class="box stack lead-detail" aria-label={title}>
          <p>
            <b safe>{contactTitle(contact)}</b>
            <br />
            <span class="small t2" safe>
              {contact.propertyTitle}
            </span>
          </p>
          {form.lost ? (
            <LostReasonButtons
              url={url}
              csrf={shell.csrf}
              kind={contact.kind}
              config={config}
              back={back}
            />
          ) : (
            <StageButtons
              url={url}
              csrf={shell.csrf}
              stages={funnelStages(config, contact.funnel)}
              status={contact.status}
              back={back}
            />
          )}
        </section>
      </PanelPage>
    );
    return reply
      .code(form.error ? 400 : 200)
      .type("text/html; charset=utf-8")
      .send(html);
  };

  app.get(
    "/:id/etapa",
    { schema: { params: Params, querystring: StageQuery } },
    async (request, reply) => {
      const contact = await load(request, request.params.id);
      if (!contact) return hidden(reply);
      return stagePage(request, reply, contact, {
        lost: request.query.etapa === "lost",
        board: boardOf(request.query.voltar),
      });
    },
  );

  app.post(
    "/:id/etapa",
    { schema: { params: Params, body: StageBody } },
    async (request, reply) => {
      const contact = await load(request, request.params.id);
      if (!contact) return hidden(reply);
      const board = boardOf(request.body.voltar);
      const { etapa, motivo } = request.body;
      const result = await setContactStage(
        db,
        contact.id,
        etapa,
        motivo ?? null,
        new Date(),
        undefined,
        catalogActorOf(request).userId,
      );
      if (result === "unknown-stage") {
        const error = STAGE_FORM_MESSAGES.stage;
        return stagePage(request, reply, contact, { lost: false, board, error });
      }
      if (result === "reason-required") {
        const error = STAGE_FORM_MESSAGES.reason;
        return stagePage(request, reply, contact, { lost: true, board, error });
      }
      if (result === "not-found") return hidden(reply);
      return reply.redirect(
        board
          ? contactsUrl({ vista: "etapas", funil: board.funnel, aviso: "etapa" })
          : `${BASE}/${contact.id}?aviso=etapa`,
        303,
      );
    },
  );

  // "Converter em imóvel" (#210): confere a finalidade, o preço e o bairro (#274).
  const convertPage = async (
    request: FastifyRequest,
    reply: FastifyReply,
    contact: ContactDetail & { lead: OwnerLead },
    form?: { values: FormValues; errors: FieldErrors; notice?: NoticeMessage },
  ) => {
    const { lead } = contact;
    const shell = panelShell(request, reply, (await site.identity()).name);
    const url = `${BASE}/${contact.id}`;
    const neighborhoods = (await listNeighborhoods(db)).filter(
      (item) => item.cityCode === lead.city.ibgeCode,
    );
    const canCreate = canCreateNeighborhoods(shell.role);
    const suggested = suggestNeighborhood(neighborhoods, lead.neighborhood);
    const html = await (
      <PanelPage
        shell={shell}
        title="Converter em imóvel"
        current="contatos"
        scripts={[assetUrl("/assets/municipios.js")]}
      >
        <PanelHead title="Converter em imóvel" back={{ href: url, label: contact.name }} />
        <Notice notice={form?.notice} />
        <ConvertLeadForm
          lead={lead}
          url={url}
          csrf={shell.csrf}
          values={
            form?.values ?? {
              purpose: lead.purpose === "appraisal" ? "" : lead.purpose,
              neighborhoodId: suggested?.id ?? "",
              newNeighborhood: suggested || !canCreate ? "" : lead.neighborhood,
            }
          }
          errors={form?.errors ?? {}}
          neighborhoods={neighborhoods}
          createNeighborhoods={canCreate}
        />
      </PanelPage>
    );
    return send(reply.code(form ? 400 : 200), html);
  };

  app.get("/:id/converter", { schema: { params: Params } }, async (request, reply) => {
    const contact = await load(request, request.params.id);
    if (!contact?.lead) return convertedOrHidden(request, reply, request.params.id);
    return convertPage(request, reply, { ...contact, lead: contact.lead });
  });

  // O segundo clique cai no imóvel já criado.
  app.post(
    "/:id/converter",
    { schema: { params: Params, body: ConvertBody }, attachValidation: true },
    async (request, reply) => {
      const { id } = request.params;
      const actor = catalogActorOf(request);
      const contact = await load(request, id);
      if (!contact?.lead) return convertedOrHidden(request, reply, id);
      const { lead } = contact;
      const again = (values: FormValues, errors: FieldErrors, notice: NoticeMessage) =>
        convertPage(request, reply, { ...contact, lead }, { values, errors, notice });
      if (request.validationError) return again({}, {}, INVALID_FORM);
      const { _csrf, ...values } = request.body;
      const area = await readNeighborhoodField(db, actor.role, values, lead.city);
      const errors: FieldErrors = { ...area.errors };
      if (values.neighborhoodId && area.neighborhood?.cityCode !== lead.city.ibgeCode) {
        errors.neighborhoodId ??= "Escolha o bairro na lista.";
      }
      // Sem preço, o imóvel nasce sem oferta: ela se cria depois, na aba Preço e condições.
      // Como no cadastro do rascunho, a temporada nasce sem os hóspedes (#241).
      const offer = values.price?.trim() ? parseOffer(values, { draft: true }) : null;
      if (offer && !offer.ok) Object.assign(errors, offer.errors);
      if (Object.keys(errors).length > 0) return again(values, errors, FORM_ERROR);
      const propertyId = await convertOwnerLead(db, actor, id, {
        neighborhoodId: await area.save(),
        offer: offer?.ok ? offer.value : null,
      });
      if (!propertyId) return convertedOrHidden(request, reply, id);
      request.log.info("catálogo: imóvel criado de um contato de captação");
      return reply.redirect(
        offer
          ? `/painel/imoveis/${propertyId}/preco?aviso=captacao-oferta`
          : `/painel/imoveis/${propertyId}/preco?aviso=captacao`,
        303,
      );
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
          {...eraseContactConfirmation(contact)}
          action={`${url}/apagar`}
          csrf={shell.csrf}
          cancelHref={url}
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
