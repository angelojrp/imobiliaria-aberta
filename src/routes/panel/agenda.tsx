import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { type Static, Type } from "typebox";
import {
  FEED_FUTURE_DAYS,
  FEED_PAST_DAYS,
  feedUrl,
  readFeedKey,
  removeFeedKey,
  renewFeedKey,
  webcalUrl,
} from "../../agenda/feeds.js";
import { type InviteKind, sendInvite } from "../../agenda/invite.js";
import {
  addDays,
  brasiliaToDate,
  dateToBrasilia,
  FEEDBACK_MAX,
  isDay,
  isVisitStatus,
  parseVisitForm,
  VISIT_FORM_MESSAGES,
  type VisitFormErrors,
  type VisitFormInput,
  type VisitStatus,
} from "../../agenda/model.js";
import { shortDay } from "../../agenda/time.js";
import {
  type CheckedVisit,
  checkVisitDraft,
  confirmRequestedVisit,
  createVisit,
  eraseVisitName,
  findVisit,
  findVisitPlace,
  isProposal,
  listAgentChoices,
  listPropertyChoices,
  listVisits,
  type PropertyChoice,
  rescheduleVisit,
  setVisitStatus,
  userName,
  VisitConflictError,
  type VisitSummary,
} from "../../agenda/visits.js";
import type { CatalogActor } from "../../catalog/access.js";
import { findPublicListing } from "../../catalog/catalog.js";
import type { PublicLocation } from "../../catalog/model.js";
import { findContact, isListingContact, listOpenContacts } from "../../contacts/contacts.js";
import { FREE_TEXT_GUIDANCE } from "../../contacts/model.js";
import { loadCustomerLink, settleVisitCustomer } from "../../customers/customers.js";
import type { Database } from "../../db/client.js";
import { loadSender } from "../../messages/templates.js";
import { retentionInForce } from "../../retention/settings.js";
import {
  addressGeoUrl,
  addressMapUrl,
  phoneUrl,
  type SiteSettings,
  whatsappUrl,
} from "../../site/settings.js";
import { monthsLabel } from "../../terms/model.js";
import {
  type ContactChoice,
  conflictText,
  dayLabel,
  VisitForm,
  VisitPeriod,
  VisitStatusChip,
  visitCount,
  visitMessage,
  visitName,
} from "../../views/agenda.js";
import { locationText, pointGeoUrl, pointMapUrl } from "../../views/catalog.js";
import { CustomerSection } from "../../views/customers.js";
import {
  CsrfField,
  err,
  FORM_ERROR,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  warn,
} from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import {
  type Confirmation,
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  type PanelShell,
  panelShell,
} from "../../views/panel.js";
import { listingCode } from "../listing.js";
import { catalogActorOf, panelOf } from "./context.js";
import { VISIT_HOURS_PATH } from "./visit-hours.js";

/** Quando o retorno da visita é apagado: a ficha de cliente vale no lugar do prazo da visita. */
const feedbackTerm = (visit: VisitSummary): string =>
  visit.customerId === null
    ? `Apagado com o contato, ou ${monthsLabel(visit.retentionMonths)} depois da visita.`
    : "Apagado com a ficha de cliente.";

const RENEW_FEED: Confirmation = {
  title: "Trocar o endereço da agenda?",
  text: "O endereço atual para de funcionar agora. Depois, assine o endereço novo no celular.",
  confirmLabel: "Trocar endereço",
  icon: "refresh",
};
const DISABLE_FEED: Confirmation = {
  title: "Desligar o endereço da agenda?",
  text: "O calendário do celular para de receber as visitas. Você pode criar outro endereço depois.",
  confirmLabel: "Desligar",
  icon: "x-circle",
};
const ERASE_VISIT: Confirmation = {
  title: "Apagar o nome desta visita?",
  text: "O nome e o retorno somem agora e não voltam. Ficam o dia, a hora, o imóvel e a situação, sem identificação.",
  confirmLabel: "Apagar agora",
};
/** Com ficha de cliente (#487), sai só a visita: a pessoa continua na ficha. */
const eraseVisitConfirmation = (visit: Pick<VisitSummary, "customerId">): Confirmation =>
  visit.customerId === null
    ? ERASE_VISIT
    : {
        ...ERASE_VISIT,
        text: `${ERASE_VISIT.text} A ficha de cliente ligada continua. Para apagar tudo da pessoa, use Apagar agora na ficha.`,
      };

export interface AgendaPanelOptions {
  db: Database;
  site: SiteSettings;
  /** Endereço público do site: o da assinatura e os links do convite. */
  baseUrl: string;
  /** AUTH_SECRET: cifra a chave da assinatura e assina o link de apagar do convite. */
  secret: string;
}

const BASE = "/painel/agenda";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Avisos fixos depois de uma ação: nada da URL é refletido. */
const NOTICES: Record<string, NoticeMessage> = {
  marcada: ok("Visita marcada."),
  "marcada-convite": ok("Visita marcada. O convite vai para o e-mail do interessado."),
  "marcada-sem-email": warn("Visita marcada. O convite não saiu: o interessado não deixou e-mail."),
  "marcada-sem-envio": warn(
    "Visita marcada. O convite não saiu: o e-mail de envio do site não está configurado.",
  ),
  remarcada: ok("Visita remarcada."),
  "remarcada-convite": ok("Visita remarcada. O convite novo vai para o e-mail do interessado."),
  "remarcada-sem-email": warn(
    "Visita remarcada. O convite não saiu: o interessado não deixou e-mail.",
  ),
  "remarcada-sem-envio": warn(
    "Visita remarcada. O convite não saiu: o e-mail de envio do site não está configurado.",
  ),
  // Horário escolhido no anúncio (#495): o corretor confirma ou propõe outro.
  atualizada: ok("Visita atualizada. O horário continua a confirmar."),
  proposta: ok("Novo horário salvo. Avise o interessado."),
  "proposta-convite": ok("Novo horário salvo. A proposta vai para o e-mail do interessado."),
  "proposta-sem-email": warn(
    "Novo horário salvo. O interessado não deixou e-mail: avise pelo WhatsApp.",
  ),
  "proposta-sem-envio": warn(
    "Novo horário salvo. O e-mail de envio do site não está configurado: avise pelo WhatsApp.",
  ),
  "confirmada-convite": ok("Visita confirmada. O convite vai para o e-mail do interessado."),
  "confirmada-sem-email": warn(
    "Visita confirmada. O interessado não deixou e-mail: avise pelo WhatsApp.",
  ),
  "confirmada-sem-envio": warn(
    "Visita confirmada. O e-mail de envio do site não está configurado: avise pelo WhatsApp.",
  ),
  "horario-ocupado": err(
    "A visita não foi confirmada: outra visita pedida no site já está confirmada nesse horário. Proponha outro.",
  ),
  "horario-mudou": warn("A visita mudou enquanto a página estava aberta. Confira e tente de novo."),
  situacao: ok("Situação da visita atualizada."),
  confirmada: ok("Visita confirmada."),
  feita: ok("Visita feita. Anote o retorno para não esquecer."),
  cancelada: warn("Visita cancelada. O sistema não avisa o interessado."),
  retorno: ok("Retorno salvo."),
  apagado: ok("Nome apagado. A visita ficou só para a contagem."),
};

const FEED_NOTICES: Record<string, NoticeMessage> = {
  criado: ok("Endereço criado. Abra-o no celular para assinar a agenda."),
  trocado: ok("Endereço trocado. O endereço antigo parou de funcionar."),
  desligado: ok("Endereço desligado. O calendário do celular para de receber as visitas."),
};

const ListQuery = Type.Object(
  {
    semana: Type.Optional(Type.String({ maxLength: 20 })),
    contato: Type.Optional(Type.String({ maxLength: 60 })),
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
  },
  { additionalProperties: false },
);
const NoticeQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const Params = Type.Object({ id: Type.String({ maxLength: 60 }) }, { additionalProperties: false });
const VisitBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String()),
    contato: Type.Optional(Type.String({ maxLength: 60 })),
    nome: Type.Optional(Type.String({ maxLength: 400 })),
    imovel: Type.Optional(Type.String({ maxLength: 60 })),
    corretor: Type.Optional(Type.String({ maxLength: 60 })),
    dia: Type.Optional(Type.String({ maxLength: 20 })),
    hora: Type.Optional(Type.String({ maxLength: 10 })),
    /** O interessado veio do contato e não muda na tela. */
    fixo: Type.Optional(Type.String({ maxLength: 5 })),
    convite: Type.Optional(Type.String({ maxLength: 5 })),
    mesmo_assim: Type.Optional(Type.String({ maxLength: 5 })),
    /** Horário da visita quando a página de remarcar abriu, como em StatusBody. */
    inicio: Type.Optional(Type.String({ maxLength: 30 })),
  },
  { additionalProperties: false },
);
const StatusBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String()),
    /** Ausente: salva só o retorno. */
    situacao: Type.Optional(Type.String({ maxLength: 20 })),
    /** Horário que a página mostrava: o interessado pode trocá-lo no anúncio (#495). */
    inicio: Type.Optional(Type.String({ maxLength: 30 })),
    retorno: Type.Optional(Type.String({ maxLength: 2000 })),
  },
  { additionalProperties: false },
);
const NewQuery = Type.Object(
  { contato: Type.Optional(Type.String({ maxLength: 60 })) },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String()) },
  { additionalProperties: false },
);

type VisitBodyType = Static<typeof VisitBody>;

/** Hoje, no horário de Brasília ("2026-12-02"). */
function todayOf(now: Date): string {
  return dateToBrasilia(now).day;
}

/** Dias mostrados de cada vez. */
const PERIOD_DAYS = 7;

/** O dia está nos sete que começam em `start`? */
const inPeriod = (day: string, start: string) => day >= start && day < addDays(start, PERIOD_DAYS);

/** Agenda com o dia à vista: a de hoje ou a que começa nele. */
function agendaUrl(day: string, today: string): string {
  return inPeriod(day, today) ? BASE : `${BASE}?semana=${day}`;
}

/** Valores do formulário como chegaram. */
function formInput(body: VisitBodyType, actor: CatalogActor): VisitFormInput {
  return {
    contact: body.contato ?? "",
    guestName: body.nome ?? "",
    property: body.imovel ?? "",
    // O corretor marca só para si: o campo nem aparece para ele.
    agent: actor.role === "broker" ? actor.userId : (body.corretor ?? ""),
    day: body.dia ?? "",
    time: body.hora ?? "",
    sendInvite: body.convite === "1",
  };
}

/** Erro de acesso da gravação no campo certo, com a mensagem fixa. */
function rejectionErrors(reason: "contact" | "property" | "agent"): VisitFormErrors {
  return { [reason]: VISIT_FORM_MESSAGES[reason] };
}

/** Estado do formulário a mostrar de novo: valores, erros e o aviso de horário ocupado. */
interface FormState {
  values: VisitFormInput;
  errors?: VisitFormErrors;
  conflict?: { text: string };
}

/** "Como chegar": o ponto do mapa ou, sem ele, a busca pela referência; null sem nenhum dos dois. */
function directions(location: PublicLocation): { web: string; app: string } | null {
  if (location.point) {
    return { web: pointMapUrl(location.point), app: pointGeoUrl(location.point) };
  }
  if (!location.reference) return null;
  const address = [location.reference, location.neighborhood, location.city, location.state]
    .filter(Boolean)
    .join(", ");
  return { web: addressMapUrl(address), app: addressGeoUrl(address) };
}

/** Avisos de cada mudança de situação. */
const STATUS_NOTICES: Record<VisitStatus, string> = {
  requested: "situacao",
  pending: "situacao",
  confirmed: "confirmada",
  done: "feita",
  canceled: "cancelada",
};

/**
 * Agenda de visitas do painel (/painel/agenda, #169, protótipo P19): de hoje em
 * diante, agrupada por dia, com os dias anteriores recolhidos (#274); marcar,
 * remarcar e mudar a situação da visita, cada um na própria página, e o
 * endereço da agenda para assinar no celular. Dono e assistente veem todas as
 * visitas; o corretor, as dos imóveis que mantém e as que ele faz (ADR-011 §2).
 * Visita alheia, inexistente ou com id malformado: o mesmo 404.
 */
export const agendaPanelRoutes: FastifyPluginAsyncTypebox<AgendaPanelOptions> = async (
  app,
  { db, site, baseUrl, secret },
) => {
  const send = (reply: FastifyReply, html: string, code = 200) =>
    reply.code(code).type("text/html; charset=utf-8").send(html);

  const hidden = async (reply: FastifyReply) => {
    const shell = panelShell(reply.request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title="Visita não encontrada" current="agenda">
        <PanelHead title="Visita não encontrada" back={{ href: BASE, label: "Agenda" }} />
        <p>Esta visita não existe ou não é de um imóvel seu.</p>
      </PanelPage>
    );
    return send(reply, html, 404);
  };

  /** Visita da URL que o usuário vê, ou null (e a rota responde 404). */
  const load = (request: FastifyRequest, id: string) =>
    UUID.test(id) ? findVisit(db, catalogActorOf(request), id) : Promise.resolve(null);

  /**
   * Opções do formulário: pedidos abertos, imóveis que o ator mantém (mais o
   * imóvel de cada pedido e o da visita remarcada) e quem pode fazer a visita.
   */
  async function formOptions(
    actor: CatalogActor,
    now: Date,
    extra: { contact?: ContactChoice & { propertyId: string; propertyTitle: string } } & {
      property?: PropertyChoice;
    } = {},
  ) {
    const [open, managed, agents] = await Promise.all([
      listOpenContacts(db, actor, now),
      listPropertyChoices(db, actor),
      listAgentChoices(db, actor),
    ]);
    // O pedido vindo do contato (?contato=) entra mesmo se já não estiver aberto.
    const list: (ContactChoice & { propertyId: string; propertyTitle: string })[] = open.map(
      ({ id, name, kind, propertyId, propertyTitle }) => ({
        id,
        name,
        kind,
        propertyId,
        propertyTitle,
      }),
    );
    if (extra.contact && !list.some((item) => item.id === extra.contact?.id)) {
      list.unshift(extra.contact);
    }
    const contacts: ContactChoice[] = list.map(({ id, name, kind }) => ({ id, name, kind }));
    const properties = new Map(managed.map((property) => [property.id, property]));
    const add = (property: PropertyChoice) => {
      if (!properties.has(property.id)) properties.set(property.id, property);
    };
    for (const contact of list) add({ id: contact.propertyId, title: contact.propertyTitle });
    if (extra.property) add(extra.property);
    const sorted = [...properties.values()].sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
    return { contacts, properties: sorted, agents: actor.role === "broker" ? null : agents };
  }

  /** Página do "Marcar visita" (também a resposta 400 ou 409, com o que foi digitado). */
  async function renderNew(
    request: FastifyRequest,
    reply: FastifyReply,
    state: FormState,
    options: {
      code?: number;
      preset?: Awaited<ReturnType<typeof presetContact>>;
      /** O interessado veio do contato: aparece fixo, sem a lista de pedidos. */
      fixed?: boolean;
    } = {},
  ) {
    const { preset } = options;
    const [identity, choices, months] = await Promise.all([
      site.identity(),
      formOptions(catalogActorOf(request), new Date(), preset ? { contact: preset } : {}),
      retentionInForce(db, "contact"),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const fixed = options.fixed && preset ? preset : null;
    const html = await (
      <PanelPage shell={shell} title="Marcar visita" current="agenda">
        <PanelHead
          title="Marcar visita"
          back={
            fixed
              ? { href: `/painel/contatos/${fixed.id}`, label: fixed.name }
              : { href: BASE, label: "Agenda" }
          }
        />
        <Notice notice={state.errors ? FORM_ERROR : undefined} />
        <section class="box visit-detail" aria-label="Marcar visita">
          <VisitForm
            action={`${BASE}/nova`}
            csrf={shell.csrf}
            mode="create"
            values={state.values}
            errors={state.errors}
            conflict={state.conflict}
            contacts={choices.contacts}
            properties={choices.properties}
            agents={choices.agents}
            fixedName={fixed?.name}
            retentionMonths={months}
            canInvite={fixed ? fixed.hasEmail : choices.contacts.length > 0}
          />
        </section>
      </PanelPage>
    );
    return send(reply, html, options.code);
  }

  /** O pedido do "Marcar visita" vindo do contato (?contato=), se o ator o vê. */
  async function presetContact(actor: CatalogActor, id: string | undefined) {
    if (!id || !UUID.test(id)) return undefined;
    const contact = await findContact(db, actor, id);
    if (!contact || !isListingContact(contact)) return undefined;
    return {
      id: contact.id,
      name: contact.name,
      kind: contact.kind,
      propertyId: contact.propertyId,
      propertyTitle: contact.propertyTitle,
      hasEmail: contact.email !== null,
    };
  }

  /** Valores iniciais do "Marcar visita": amanhã às 10:00, com o convite marcado. */
  function blankForm(actor: CatalogActor, now: Date): VisitFormInput {
    return {
      contact: "",
      guestName: "",
      property: "",
      agent: actor.userId,
      day: addDays(todayOf(now), 1),
      time: "10:00",
      sendInvite: true,
    };
  }

  app.get("/", { schema: { querystring: ListQuery } }, async (request, reply) => {
    const { contato, semana, aviso } = request.query;
    // Endereço antigo do "Marcar visita", quando o formulário ficava nesta página.
    if (contato) {
      return reply.redirect(UUID.test(contato) ? `${BASE}/nova?contato=${contato}` : BASE, 303);
    }
    const actor = catalogActorOf(request);
    const now = new Date();
    const today = todayOf(now);
    const asked = semana && isDay(semana) ? semana : today;
    // O período que inclui hoje começa hoje; os dias antes dele ficam recolhidos.
    const start = inPeriod(today, asked) ? today : asked;
    const current = start === today;
    const from = current ? addDays(start, -PERIOD_DAYS) : start;
    const [identity, list] = await Promise.all([
      site.identity(),
      listVisits(
        db,
        actor,
        brasiliaToDate(from, "00:00") as Date,
        brasiliaToDate(addDays(start, PERIOD_DAYS), "00:00") as Date,
        now,
      ),
    ]);
    const starting = brasiliaToDate(start, "00:00") as Date;
    const visits = list.filter((visit) => visit.startsAt >= starting);
    const past = current ? list.filter((visit) => visit.startsAt < starting) : null;
    const label = (day: string) => `${shortDay(day)} a ${shortDay(addDays(day, PERIOD_DAYS - 1))}`;
    const previous = addDays(from, -PERIOD_DAYS);
    const next = addDays(start, PERIOD_DAYS);
    const periodUrl = (day: string) => (inPeriod(today, day) ? BASE : `${BASE}?semana=${day}`);
    const shell = panelShell(request, reply, identity.name);
    const html = await (
      <PanelPage shell={shell} title="Agenda de visitas" current="agenda">
        <PanelHead title="Agenda de visitas">
          <a class="btn btn-primary" href={`${BASE}/nova`}>
            <Icon name="plus" />
            Marcar visita
          </a>
        </PanelHead>
        <Notice notice={noticeFor(NOTICES, aviso)} />
        <p class="t2">
          <span safe>
            {`${current ? "Hoje e próximos 6 dias" : label(start)} · ${visitCount(visits)}`}
          </span>
          {current ? (
            ""
          ) : (
            <>
              {" · "}
              <a href={BASE}>Voltar para hoje</a>
            </>
          )}
        </p>
        <VisitPeriod visits={visits} past={past} openPast={asked < today} today={today} />
        <nav class="week-nav" aria-label="Outros dias">
          <a class="btn btn-secondary btn-sm" href={periodUrl(previous)}>
            <Icon name="chevron-left" size={18} />
            <span safe>{label(inPeriod(today, previous) ? today : previous)}</span>
          </a>
          <a class="btn btn-secondary btn-sm" href={periodUrl(next)}>
            <span safe>{label(inPeriod(today, next) ? today : next)}</span>
            <Icon name="chevron-right" size={18} />
          </a>
        </nav>
        <p>
          <a href={`${BASE}/assinatura`}>Ver as visitas no calendário do celular</a>
        </p>
        {actor.role === "assistant" ? (
          ""
        ) : (
          <p>
            <a href={VISIT_HOURS_PATH}>Meus horários de visita no anúncio</a>
          </p>
        )}
      </PanelPage>
    );
    return send(reply, html);
  });

  app.get("/nova", { schema: { querystring: NewQuery } }, async (request, reply) => {
    const actor = catalogActorOf(request);
    const preset = await presetContact(actor, request.query.contato);
    const values = blankForm(actor, new Date());
    if (preset) {
      values.contact = preset.id;
      values.property = preset.propertyId;
    }
    return renderNew(request, reply, { values }, { preset, fixed: true });
  });

  /**
   * Confere o formulário e o acesso. Devolve a visita pronta para gravar ou o
   * estado para mostrar a tela de novo, com o código da resposta. O horário
   * ocupado é conferido na gravação (saveOrConflict).
   */
  async function checkForm(
    request: FastifyRequest,
    values: VisitFormInput,
    current?: VisitSummary,
  ): Promise<{ ok: true; checked: CheckedVisit } | { ok: false; state: FormState; code: number }> {
    const actor = catalogActorOf(request);
    const parsed = parseVisitForm(values);
    if (!parsed.ok) return { ok: false, state: { values, errors: parsed.errors }, code: 400 };
    const checked = await checkVisitDraft(db, actor, parsed.value, current);
    if (!checked.ok) {
      return { ok: false, state: { values, errors: rejectionErrors(checked.reason) }, code: 400 };
    }
    return { ok: true, checked: checked.value };
  }

  /** Grava a visita; com o horário ocupado, devolve o estado do aviso para a tela de novo. */
  async function saveOrConflict<T>(
    request: FastifyRequest,
    values: VisitFormInput,
    { draft }: CheckedVisit,
    save: () => Promise<T>,
  ): Promise<{ ok: true; saved: T } | { ok: false; state: FormState }> {
    try {
      return { ok: true, saved: await save() };
    } catch (error) {
      if (!(error instanceof VisitConflictError)) throw error;
      const { conflict } = error;
      const actor = catalogActorOf(request);
      const own = draft.agentUserId === actor.userId;
      // Hora e imóvel da outra visita só aparecem se o ator a vê (ADR-011 §2).
      const visible = (await findVisit(db, actor, conflict.id)) !== null;
      const agentName = own ? null : await userName(db, draft.agentUserId);
      const text = conflictText(visible ? conflict : null, own, agentName);
      return { ok: false, state: { values, conflict: { text } } };
    }
  }

  /**
   * Dispara o convite, se pedido e possível, e devolve o sufixo do aviso:
   * "-convite", "-sem-email" (pedido sem e-mail), "-sem-envio" (site sem e-mail
   * de envio) ou "" (caixa desmarcada ou nome avulso, que nunca recebe convite).
   */
  async function maybeInvite(
    request: FastifyRequest,
    checked: CheckedVisit,
    visit: { id: string; sequence: number; agentUserId: string | null },
    kind: InviteKind,
  ): Promise<string> {
    const { draft, contact, property, durationMinutes } = checked;
    if (!draft.sendInvite || !contact) return "";
    if (!contact.email) return "-sem-email";
    if (!request.server.mailer.isConfigured()) return "-sem-envio";
    const identity = await site.identity();
    const email = contact.email;
    request.server.backgroundTasks.run(() =>
      sendInvite(
        { db, mailer: request.server.mailer, log: request.log, secret, baseUrl },
        {
          identity,
          visitId: visit.id,
          sequence: visit.sequence,
          startsAt: draft.startsAt,
          durationMinutes,
          name: contact.name,
          property,
          kind,
          contactId: contact.id,
          email,
          agentUserId: visit.agentUserId,
        },
      ),
    );
    return "-convite";
  }

  app.post("/nova", { schema: { body: VisitBody } }, async (request, reply) => {
    const actor = catalogActorOf(request);
    const values = formInput(request.body, actor);
    const again = async (state: FormState, code: number) =>
      renderNew(request, reply, state, {
        code,
        // O contato escolhido continua na lista mesmo se já não estiver aberto (veio de ?contato=).
        preset: await presetContact(actor, values.contact),
        fixed: request.body.fixo === "1",
      });
    const result = await checkForm(request, values);
    if (!result.ok) return again(result.state, result.code);
    const allowConflict = request.body.mesmo_assim === "1";
    const visit = await saveOrConflict(request, values, result.checked, () =>
      createVisit(db, actor, result.checked, new Date(), { allowConflict }),
    );
    if (!visit.ok) return again(visit.state, 409);
    const id = visit.saved;
    const suffix = await maybeInvite(
      request,
      result.checked,
      { id, sequence: 0, agentUserId: result.checked.draft.agentUserId },
      "scheduled",
    );
    return reply.redirect(`${BASE}/${id}?aviso=marcada${suffix}`, 303);
  });

  /** Página da assinatura: o endereço, como assinar, trocar e desligar. */
  async function renderFeed(request: FastifyRequest, reply: FastifyReply, notice?: NoticeMessage) {
    const { user } = panelOf(request);
    const [identity, feed] = await Promise.all([site.identity(), readFeedKey(db, user.id, secret)]);
    const shell = panelShell(request, reply, identity.name);
    const url = feed.state === "ok" ? feedUrl(baseUrl, feed.key) : "";
    const html = await (
      <PanelPage shell={shell} title="Assinar a agenda no celular" current="agenda">
        <PanelHead title="Assinar a agenda no celular" back={{ href: BASE, label: "Agenda" }} />
        <Notice notice={notice} />
        <section class="box stack feed" aria-label="Endereço da agenda">
          <p>
            {`O calendário do celular lê este endereço e mostra as visitas que você faz, de ${FEED_PAST_DAYS} dias atrás a ${FEED_FUTURE_DAYS} dias à frente, e se atualiza sozinho.`}
          </p>
          <p class="small t2">
            Cada visita aparece com o dia, a hora, o imóvel, a localização do anúncio e o primeiro
            nome do interessado. Telefone, e-mail e o retorno ficam só no painel. Quem tiver o
            endereço vê essas visitas: não o compartilhe. Se ele vazar, troque-o.
          </p>
          {feed.state === "none" ? (
            <form method="post" action={`${BASE}/assinatura`}>
              <CsrfField token={shell.csrf} />
              <button class="btn btn-primary" type="submit">
                <Icon name="calendar" />
                Criar endereço
              </button>
            </form>
          ) : feed.state === "unreadable" ? (
            <div class="alert alert-warn" role="status">
              <Icon name="alert" />
              <span>
                O endereço continua valendo, mas não pode ser mostrado de novo porque a chave
                secreta do site mudou. Troque o endereço para ver o novo e assine de novo no
                celular.
              </span>
            </div>
          ) : (
            <>
              <div class="field">
                <label class="label" for="endereco">
                  Endereço da agenda
                </label>
                <input
                  class="input"
                  id="endereco"
                  readonly
                  value={url}
                  aria-describedby="endereco-dica"
                />
                <span class="hint" id="endereco-dica">
                  No iPhone, toque em "Abrir no celular". No Android, no Google Agenda pelo
                  computador: Outras agendas › Do URL, e cole o endereço.
                </span>
              </div>
              <div class="row">
                <a class="btn btn-primary" href={webcalUrl(url)}>
                  <Icon name="calendar" />
                  Abrir no celular
                </a>
              </div>
            </>
          )}
          {feed.state === "none" ? (
            ""
          ) : (
            <div class="row">
              <ConfirmLink
                {...RENEW_FEED}
                href={`${BASE}/assinatura/trocar`}
                action={`${BASE}/assinatura/trocar`}
                csrf={shell.csrf}
                label="Trocar endereço"
              />
              <ConfirmLink
                {...DISABLE_FEED}
                href={`${BASE}/assinatura/desligar`}
                action={`${BASE}/assinatura/desligar`}
                csrf={shell.csrf}
                label="Desligar endereço"
              />
            </div>
          )}
        </section>
      </PanelPage>
    );
    return send(reply, html);
  }

  app.get("/assinatura", { schema: { querystring: NoticeQuery } }, async (request, reply) => {
    const notice = noticeFor(FEED_NOTICES, request.query.aviso);
    return renderFeed(request, reply, notice);
  });

  app.post("/assinatura", { schema: { body: CsrfBody } }, async (request, reply) => {
    const { user } = panelOf(request);
    const feed = await readFeedKey(db, user.id, secret);
    // Com o endereço já criado, o botão repetido não troca a chave.
    if (feed.state === "none") await renewFeedKey(db, user.id, secret);
    return reply.redirect(`${BASE}/assinatura?aviso=criado`, 303);
  });

  const confirmPage = async (
    request: FastifyRequest,
    reply: FastifyReply,
    action: string,
    confirmation: Confirmation,
  ) => {
    const shell: PanelShell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title={confirmation.title} current="agenda">
        <ConfirmContent
          {...confirmation}
          action={action}
          csrf={shell.csrf}
          cancelHref={`${BASE}/assinatura`}
        />
      </PanelPage>
    );
    return send(reply, html);
  };

  app.get("/assinatura/trocar", async (request, reply) =>
    confirmPage(request, reply, `${BASE}/assinatura/trocar`, RENEW_FEED),
  );

  app.post("/assinatura/trocar", { schema: { body: CsrfBody } }, async (request, reply) => {
    await renewFeedKey(db, panelOf(request).user.id, secret);
    return reply.redirect(`${BASE}/assinatura?aviso=trocado`, 303);
  });

  app.get("/assinatura/desligar", async (request, reply) =>
    confirmPage(request, reply, `${BASE}/assinatura/desligar`, DISABLE_FEED),
  );

  app.post("/assinatura/desligar", { schema: { body: CsrfBody } }, async (request, reply) => {
    await removeFeedKey(db, panelOf(request).user.id);
    return reply.redirect(`${BASE}/assinatura?aviso=desligado`, 303);
  });

  /** A visita com nome avulso já apagado (prazo) fica só para as contagens: não se remarca. */
  const reschedulable = (visit: VisitSummary) => visit.contactId !== null || visit.name !== null;

  /** Detalhe da visita: o que se usa na rua no topo, a situação em botões e o retorno. */
  async function renderDetail(
    request: FastifyRequest,
    reply: FastifyReply,
    visit: VisitSummary,
    notice: NoticeMessage | undefined,
  ) {
    const actor = catalogActorOf(request);
    const now = new Date();
    const [identity, contact, place, listing, sender] = await Promise.all([
      site.identity(),
      // O telefone só aparece para quem vê o contato (ADR-011 §2).
      visit.contactId && visit.name !== null
        ? findContact(db, actor, visit.contactId, now)
        : Promise.resolve(null),
      findVisitPlace(db, actor, visit.propertyId),
      findPublicListing(db, visit.propertyId),
      loadSender(db, actor),
    ]);
    // A ficha de cliente da visita de um contato fica na página do contato (#487).
    const customer =
      visit.contactId === null && visit.name !== null
        ? await loadCustomerLink(db, actor, { customerId: visit.customerId, phone: null }, now)
        : null;
    const shell = panelShell(request, reply, identity.name);
    const url = `${BASE}/${visit.id}`;
    const when = dateToBrasilia(visit.startsAt);
    const today = todayOf(now);
    const map = place ? directions(place.location) : null;
    // Quem não mantém o imóvel abre o anúncio, se ele estiver no ar.
    const propertyUrl = place?.canManage
      ? `/painel/imoveis/${visit.propertyId}`
      : listing && listing !== "gone"
        ? `/imoveis/${visit.propertyId}`
        : null;
    const canceledAhead = visit.status === "canceled" && visit.startsAt > now;
    // "Amanhã, 09/12 às 10:00": com "hoje" ou "amanhã", o dia da semana sobra no título.
    const title = `${dayLabel(when.day, today).replace(/ · [^,]+/, "")} às ${when.time}`;
    const setStatus = (status: VisitStatus, label: string, danger = false) => (
      <button
        class={`btn btn-secondary${danger ? " btn-danger-text" : ""}`}
        type="submit"
        name="situacao"
        value={status}
        safe
      >
        {label}
      </button>
    );
    const html = await (
      <PanelPage shell={shell} title={`Visita · ${visit.propertyTitle}`} current="agenda">
        <PanelHead title={title} back={{ href: agendaUrl(when.day, today), label: "Agenda" }} />
        <Notice notice={notice} />
        <section class="box stack visit-detail" aria-label="Visita">
          <div class="row">
            <VisitStatusChip status={visit.status} />
            {visit.status === "requested" ? (
              <span class="small t2">
                O interessado escolheu este horário no anúncio e espera a sua confirmação.
              </span>
            ) : (
              ""
            )}
          </div>
          {contact || map || propertyUrl ? (
            <div class="act-grid act-pairs">
              {contact ? (
                <>
                  <a
                    class={`btn btn-primary${canceledAhead ? " act-wide" : ""}`}
                    href={`${whatsappUrl(contact.phone)}?text=${encodeURIComponent(visitMessage(visit, sender, { siteName: identity.name, origin: baseUrl, client: contact.name, listing }, now))}`}
                    rel="noopener noreferrer"
                  >
                    <Icon name="chat" />
                    {canceledAhead ? "Avisar no WhatsApp" : "WhatsApp"}
                  </a>
                  <a class="btn btn-secondary" href={phoneUrl(contact.phone)}>
                    <Icon name="phone" />
                    Ligar
                  </a>
                </>
              ) : (
                ""
              )}
              {map ? (
                <a
                  class="btn btn-secondary"
                  href={map.web}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon name="map" />
                  Como chegar
                </a>
              ) : (
                ""
              )}
              {propertyUrl ? (
                <a class="btn btn-secondary" href={propertyUrl}>
                  <Icon name="house" />
                  Abrir imóvel
                </a>
              ) : (
                ""
              )}
            </div>
          ) : (
            ""
          )}
          <dl class="dl">
            <div>
              <dt>Interessado</dt>
              <dd>
                {contact ? (
                  <a href={`/painel/contatos/${contact.id}`} safe>
                    {contact.name}
                  </a>
                ) : (
                  <span safe>{visitName(visit)}</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Imóvel</dt>
              <dd safe>{`${visit.propertyTitle} (cód. ${listingCode(visit.propertyId)})`}</dd>
            </div>
            {place ? (
              <div>
                <dt>Local</dt>
                <dd>
                  <span safe>{locationText(place.location)}</span>
                  {map ? (
                    <>
                      <br />
                      <a class="small" href={map.app}>
                        Abrir no aplicativo de mapas
                      </a>
                    </>
                  ) : (
                    ""
                  )}
                </dd>
              </div>
            ) : (
              ""
            )}
            <div>
              <dt>Quem faz a visita</dt>
              <dd safe>{visit.agentName ?? "Corretor removido"}</dd>
            </div>
          </dl>
          <form class="visit-acts" method="post" action={`${url}/situacao`}>
            <CsrfField token={shell.csrf} />
            <input type="hidden" name="inicio" value={visit.startsAt.toISOString()} />
            {visit.status === "pending" || visit.status === "requested"
              ? setStatus("confirmed", "Confirmar")
              : ""}
            {visit.status === "done" || visit.status === "canceled" ? (
              setStatus(visit.fromSite ? "requested" : "pending", "Reabrir visita")
            ) : (
              <>
                {/* O pedido ainda não combinado (#495) só pode ter sido feito depois da hora. */}
                {visit.status === "requested" && visit.startsAt > now
                  ? ""
                  : setStatus("done", "Feita")}
                {setStatus("canceled", "Cancelar", true)}
              </>
            )}
          </form>
        </section>
        {visit.name !== null && (visit.status === "done" || visit.feedback !== null) ? (
          <section class="box visit-detail" id="retorno" aria-label="Retorno da visita">
            <form class="stack" method="post" action={`${url}/situacao`}>
              <CsrfField token={shell.csrf} />
              <div class="field">
                <label class="label" for="retorno-texto">
                  Retorno da visita
                </label>
                <textarea
                  class="textarea"
                  id="retorno-texto"
                  name="retorno"
                  maxlength={String(FEEDBACK_MAX)}
                  aria-describedby="retorno-dica"
                  safe
                >
                  {visit.feedback ?? ""}
                </textarea>
                <span class="hint" id="retorno-dica" safe>
                  {`O que o interessado achou e o próximo passo. ${FREE_TEXT_GUIDANCE} ${feedbackTerm(visit)}`}
                </span>
              </div>
              <button class="btn btn-primary" type="submit">
                Salvar retorno
              </button>
            </form>
          </section>
        ) : (
          ""
        )}
        {customer ? (
          <CustomerSection
            link={customer}
            record={{ kind: "visit", id: visit.id }}
            csrf={shell.csrf}
          />
        ) : (
          ""
        )}
        {reschedulable(visit) ? (
          <div class="row">
            <a class="btn btn-secondary btn-sm" href={`${url}/remarcar`}>
              <Icon name="edit" size={18} />
              {visit.status === "requested" ? "Propor outro horário" : "Remarcar"}
            </a>
            {erasable(visit) ? (
              <ConfirmLink
                {...eraseVisitConfirmation(visit)}
                href={`${url}/apagar`}
                action={`${url}/apagar`}
                csrf={shell.csrf}
                label="Apagar agora"
              />
            ) : (
              ""
            )}
          </div>
        ) : (
          ""
        )}
      </PanelPage>
    );
    return send(reply, html);
  }

  /** Página do "Remarcar" (também a resposta 400 ou 409, com o que foi digitado). */
  async function renderReschedule(
    request: FastifyRequest,
    reply: FastifyReply,
    visit: VisitSummary,
    options: { state?: FormState; code?: number } = {},
  ) {
    const actor = catalogActorOf(request);
    const [identity, choices] = await Promise.all([
      site.identity(),
      formOptions(actor, new Date(), {
        property: { id: visit.propertyId, title: visit.propertyTitle },
      }),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const url = `${BASE}/${visit.id}`;
    const when = dateToBrasilia(visit.startsAt);
    const values: VisitFormInput = options.state?.values ?? {
      contact: visit.contactId ?? "",
      guestName: visit.contactId === null ? (visit.name ?? "") : "",
      property: visit.propertyId,
      agent: visit.agentUserId ?? actor.userId,
      day: when.day,
      time: when.time,
      sendInvite: visit.contactId !== null,
    };
    const proposal = visit.status === "requested";
    const title = proposal ? "Propor outro horário" : "Remarcar visita";
    const html = await (
      <PanelPage shell={shell} title={title} current="agenda">
        <PanelHead title={title} back={{ href: url, label: "Visita" }} />
        <Notice notice={options.state?.errors ? FORM_ERROR : undefined} />
        <section class="box visit-detail" aria-label={title}>
          <VisitForm
            action={`${url}/remarcar`}
            csrf={shell.csrf}
            mode="edit"
            values={values}
            shownStart={visit.startsAt}
            errors={options.state?.errors}
            conflict={options.state?.conflict}
            contacts={[]}
            properties={choices.properties}
            agents={choices.agents}
            fixedName={visit.contactId !== null ? visitName(visit) : undefined}
            retentionMonths={visit.retentionMonths}
            canInvite={visit.contactId !== null && visit.name !== null}
            proposal={proposal}
          />
        </section>
      </PanelPage>
    );
    return send(reply, html, options.code);
  }

  app.get(
    "/:id",
    { schema: { params: Params, querystring: NoticeQuery } },
    async (request, reply) => {
      const visit = await load(request, request.params.id);
      if (!visit) return hidden(reply);
      return renderDetail(request, reply, visit, noticeFor(NOTICES, request.query.aviso));
    },
  );

  app.get("/:id/remarcar", { schema: { params: Params } }, async (request, reply) => {
    const visit = await load(request, request.params.id);
    if (!visit) return hidden(reply);
    if (!reschedulable(visit)) return reply.redirect(`${BASE}/${visit.id}`, 303);
    return renderReschedule(request, reply, visit);
  });

  /**
   * A visita mudou de horário depois que a página abriu? O interessado pode trocá-lo no
   * anúncio (#495), e a ação do corretor valeria para um horário que ele não viu.
   */
  const changedSince = (shown: string | undefined, visit: VisitSummary): boolean =>
    shown !== undefined && shown !== visit.startsAt.toISOString();
  const visitChanged = (reply: FastifyReply, visit: VisitSummary) =>
    reply.redirect(`${BASE}/${visit.id}?aviso=horario-mudou`, 303);

  app.post(
    "/:id/remarcar",
    { schema: { params: Params, body: VisitBody } },
    async (request, reply) => {
      await settleVisitCustomer(db, request.params.id);
      const visit = await load(request, request.params.id);
      if (!visit) return hidden(reply);
      if (!reschedulable(visit)) return reply.redirect(`${BASE}/${visit.id}`, 303);
      if (changedSince(request.body.inicio, visit)) return visitChanged(reply, visit);
      const actor = catalogActorOf(request);
      const values: VisitFormInput = {
        ...formInput(request.body, actor),
        // O interessado não muda na remarcação; o nome avulso pode ser corrigido.
        contact: visit.contactId ?? "",
        guestName: visit.contactId === null ? (request.body.nome ?? visit.name ?? "") : "",
      };
      if (actor.role === "broker") values.agent = visit.agentUserId ?? actor.userId;
      const result = await checkForm(request, values, visit);
      if (!result.ok) {
        return renderReschedule(request, reply, visit, { state: result.state, code: result.code });
      }
      const { startsAt, agentUserId } = result.checked.draft;
      const moved = await saveOrConflict(request, values, result.checked, () =>
        rescheduleVisit(db, visit, result.checked, new Date(), {
          authorUserId: actor.userId,
          allowConflict: request.body.mesmo_assim === "1",
        }),
      );
      if (!moved.ok)
        return renderReschedule(request, reply, visit, { state: moved.state, code: 409 });
      const sequence = moved.saved;
      if (sequence === null) return visitChanged(reply, visit);
      // Só o imóvel ou o corretor mudou, e o horário pedido no site (#495) segue sem confirmação.
      if (visit.status === "requested" && !isProposal(visit, startsAt)) {
        return reply.redirect(`${BASE}/${visit.id}?aviso=atualizada`, 303);
      }
      // Até a primeira confirmação, todo horário novo do pedido do site é uma proposta.
      const proposed =
        visit.fromSite && (visit.status === "requested" || visit.status === "pending");
      const suffix = await maybeInvite(
        request,
        result.checked,
        { id: visit.id, sequence, agentUserId },
        proposed ? "proposed" : "rescheduled",
      );
      const aviso = proposed ? "proposta" : "remarcada";
      return reply.redirect(`${BASE}/${visit.id}?aviso=${aviso}${suffix}`, 303);
    },
  );

  /** Convite da visita confirmada que o interessado pediu no anúncio (#495), só se ela ainda vai acontecer. */
  async function inviteConfirmed(request: FastifyRequest, visit: VisitSummary): Promise<string> {
    if (visit.startsAt <= new Date() || visit.name === null) return "";
    const actor = catalogActorOf(request);
    const checked = await checkVisitDraft(
      db,
      actor,
      {
        contactId: visit.contactId,
        guestName: null,
        propertyId: visit.propertyId,
        agentUserId: visit.agentUserId ?? actor.userId,
        startsAt: visit.startsAt,
        sendInvite: true,
      },
      visit,
    );
    return checked.ok ? maybeInvite(request, checked.value, visit, "confirmed") : "";
  }

  app.post(
    "/:id/situacao",
    { schema: { params: Params, body: StatusBody } },
    async (request, reply) => {
      await settleVisitCustomer(db, request.params.id);
      const visit = await load(request, request.params.id);
      if (!visit) return hidden(reply);
      // Sem a situação, o formulário é o do retorno: a visita continua como está.
      const status = request.body.situacao ?? visit.status;
      if (!isVisitStatus(status)) return reply.redirect(`${BASE}/${visit.id}`, 303);
      // "A confirmar" é só do horário escolhido no anúncio.
      if (status === "requested" && !visit.fromSite) {
        return reply.redirect(`${BASE}/${visit.id}`, 303);
      }
      if (changedSince(request.body.inicio, visit)) return visitChanged(reply, visit);
      if (status === "confirmed" && visit.fromSite && visit.status !== "confirmed") {
        const author = catalogActorOf(request).userId;
        const result = await confirmRequestedVisit(db, visit, new Date(), author);
        const aviso =
          result === "taken"
            ? "horario-ocupado"
            : result === "changed"
              ? "horario-mudou"
              : `confirmada${await inviteConfirmed(request, visit)}`;
        return reply.redirect(`${BASE}/${visit.id}?aviso=${aviso}`, 303);
      }
      const typed = (request.body.retorno ?? visit.feedback ?? "").trim().replace(/\r\n/g, "\n");
      // Retorno além do limite é cortado: o campo já limita no navegador.
      const feedback = [...typed].slice(0, FEEDBACK_MAX).join("") || null;
      if (!(await setVisitStatus(db, visit, status, feedback))) return visitChanged(reply, visit);
      const aviso = request.body.situacao === undefined ? "retorno" : STATUS_NOTICES[status];
      return reply.redirect(`${BASE}/${visit.id}?aviso=${aviso}`, 303);
    },
  );

  /** Visita com nome avulso que ainda tem o nome: a única que se apaga por aqui. */
  const erasable = (visit: VisitSummary | null) =>
    visit !== null && visit.contactId === null && visit.name !== null;

  app.get("/:id/apagar", { schema: { params: Params } }, async (request, reply) => {
    const visit = await load(request, request.params.id);
    if (!visit) return hidden(reply);
    const url = `${BASE}/${visit.id}`;
    if (!erasable(visit)) return reply.redirect(url, 303);
    const shell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title="Apagar o nome da visita" current="agenda">
        <ConfirmContent
          {...eraseVisitConfirmation(visit)}
          action={`${url}/apagar`}
          csrf={shell.csrf}
          cancelHref={url}
        />
      </PanelPage>
    );
    return send(reply, html);
  });

  app.post(
    "/:id/apagar",
    { schema: { params: Params, body: CsrfBody } },
    async (request, reply) => {
      const visit = await load(request, request.params.id);
      if (!visit) return hidden(reply);
      if (erasable(visit)) await eraseVisitName(db, visit.id);
      return reply.redirect(`${BASE}/${visit.id}?aviso=apagado`, 303);
    },
  );
};
