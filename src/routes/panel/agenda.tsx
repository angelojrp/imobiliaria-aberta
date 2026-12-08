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
import { sendInvite } from "../../agenda/invite.js";
import {
  addDays,
  brasiliaToDate,
  dateToBrasilia,
  FEEDBACK_MAX,
  isDay,
  isVisitStatus,
  parseVisitForm,
  VISIT_FORM_MESSAGES,
  VISIT_STATUS_LABELS,
  VISIT_STATUSES,
  type VisitFormErrors,
  type VisitFormInput,
  weekStart,
} from "../../agenda/model.js";
import {
  type CheckedVisit,
  checkVisitDraft,
  createVisit,
  eraseVisitName,
  findConflict,
  findVisit,
  listAgentChoices,
  listPropertyChoices,
  listVisits,
  type PropertyChoice,
  rescheduleVisit,
  setVisitStatus,
  userName,
  type VisitSummary,
} from "../../agenda/visits.js";
import type { CatalogActor } from "../../catalog/access.js";
import { findContact, isListingContact, listOpenContacts } from "../../contacts/contacts.js";
import { FREE_TEXT_GUIDANCE, RETENTION_MONTHS } from "../../contacts/model.js";
import type { Database } from "../../db/client.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  type ContactChoice,
  conflictText,
  shortDay,
  VisitForm,
  VisitStatusChip,
  visitName,
  WeekList,
} from "../../views/agenda.js";
import { CsrfField, Notice, type NoticeMessage, noticeFor, ok, warn } from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import {
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  type PanelShell,
  panelShell,
} from "../../views/panel.js";
import { listingCode } from "../listing.js";
import { catalogActorOf, panelOf } from "./context.js";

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
  situacao: ok("Situação da visita atualizada."),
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
    convite: Type.Optional(Type.String({ maxLength: 5 })),
    mesmo_assim: Type.Optional(Type.String({ maxLength: 5 })),
  },
  { additionalProperties: false },
);
const StatusBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String()),
    situacao: Type.String({ maxLength: 20 }),
    retorno: Type.Optional(Type.String({ maxLength: 2000 })),
  },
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

/**
 * Agenda de visitas do painel (/painel/agenda, #169, protótipo P19): a semana
 * agrupada por dia, marcar, remarcar e mudar a situação da visita, e o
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

  /** A semana da agenda com o formulário "Marcar visita" ao lado. */
  async function renderWeek(
    request: FastifyRequest,
    reply: FastifyReply,
    week: string,
    state: FormState,
    options: {
      code?: number;
      notice?: NoticeMessage | undefined;
      preset?: Awaited<ReturnType<typeof presetContact>>;
    } = {},
  ) {
    const actor = catalogActorOf(request);
    const now = new Date();
    const today = todayOf(now);
    const from = brasiliaToDate(week, "00:00") as Date;
    const to = brasiliaToDate(addDays(week, 7), "00:00") as Date;
    const [identity, visits, choices] = await Promise.all([
      site.identity(),
      listVisits(db, actor, from, to, now),
      formOptions(actor, now, options.preset ? { contact: options.preset } : {}),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const total = visits.filter((visit) => visit.status !== "canceled").length;
    const weekHref = (day: string) => `${BASE}?semana=${day}`;
    const thisWeek = weekStart(today);
    const html = await (
      <PanelPage shell={shell} title="Agenda de visitas" current="agenda">
        <PanelHead title="Agenda de visitas">
          <a class="btn btn-secondary" href={`${BASE}/assinatura`}>
            <Icon name="calendar" />
            Assinar no celular (.ics)
          </a>
          <a class="btn btn-primary" href="#marcar">
            <Icon name="plus" />
            Marcar visita
          </a>
        </PanelHead>
        <p class="t2" safe>
          {`Semana de ${shortDay(week)} a ${shortDay(addDays(week, 6))} · ${total} ${total === 1 ? "visita" : "visitas"}`}
        </p>
        <Notice notice={options.notice} />
        <nav class="row week-nav" aria-label="Semanas">
          <a class="btn btn-secondary btn-sm" href={weekHref(addDays(week, -7))}>
            <Icon name="chevron-left" size={18} />
            Semana anterior
          </a>
          {week === thisWeek ? (
            ""
          ) : (
            <a class="btn btn-secondary btn-sm" href={BASE}>
              Esta semana
            </a>
          )}
          <a class="btn btn-secondary btn-sm" href={weekHref(addDays(week, 7))}>
            Próxima semana
            <Icon name="chevron-right" size={18} />
          </a>
        </nav>
        <div class="agenda">
          <WeekList visits={visits} today={today} />
          <section class="box stack visit-aside" id="marcar" aria-labelledby="marcar-h">
            <h2 id="marcar-h">Marcar visita</h2>
            <VisitForm
              action={BASE}
              csrf={shell.csrf}
              mode="create"
              values={state.values}
              errors={state.errors}
              conflict={state.conflict}
              contacts={choices.contacts}
              properties={choices.properties}
              agents={choices.agents}
            />
          </section>
        </div>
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
    const actor = catalogActorOf(request);
    const now = new Date();
    const asked = request.query.semana;
    const week = weekStart(asked && isDay(asked) ? asked : todayOf(now));
    const preset = await presetContact(actor, request.query.contato);
    const values = blankForm(actor, now);
    if (preset) {
      values.contact = preset.id;
      values.property = preset.propertyId;
    }
    const notice = noticeFor(NOTICES, request.query.aviso);
    return renderWeek(request, reply, week, { values }, { notice, preset });
  });

  /**
   * Confere o formulário, o acesso e o horário. Devolve a visita pronta para
   * gravar ou o estado para mostrar a tela de novo, com o código da resposta.
   */
  async function checkForm(
    request: FastifyRequest,
    body: VisitBodyType,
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
    const { draft } = checked.value;
    if (body.mesmo_assim !== "1") {
      const conflict = await findConflict(db, draft.agentUserId, draft.startsAt, current?.id);
      if (conflict) {
        const own = draft.agentUserId === actor.userId;
        // Hora e imóvel da outra visita só aparecem se o ator a vê (ADR-011 §2).
        const visible = (await findVisit(db, actor, conflict.id)) !== null;
        const agentName = own ? null : await userName(db, draft.agentUserId);
        return {
          ok: false,
          state: {
            values,
            conflict: { text: conflictText(visible ? conflict : null, own, agentName) },
          },
          code: 409,
        };
      }
    }
    return { ok: true, checked: checked.value };
  }

  /**
   * Dispara o convite, se pedido e possível, e devolve o sufixo do aviso:
   * "-convite", "-sem-email" (pedido sem e-mail ou nome avulso), "-sem-envio"
   * (site sem e-mail de envio) ou "" (caixa desmarcada).
   */
  async function maybeInvite(
    request: FastifyRequest,
    checked: CheckedVisit,
    visit: { id: string; sequence: number; agentUserId: string | null },
    rescheduled: boolean,
  ): Promise<string> {
    const { draft, contact, property } = checked;
    if (!draft.sendInvite) return "";
    if (!contact?.email) return "-sem-email";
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
          name: contact.name,
          property,
          rescheduled,
          contactId: contact.id,
          email,
          agentUserId: visit.agentUserId,
        },
      ),
    );
    return "-convite";
  }

  app.post("/", { schema: { body: VisitBody } }, async (request, reply) => {
    const actor = catalogActorOf(request);
    const values = formInput(request.body, actor);
    const result = await checkForm(request, request.body, values);
    if (!result.ok) {
      const week = weekStart(isDay(values.day) ? values.day : todayOf(new Date()));
      // O contato escolhido continua na lista mesmo se já não estiver aberto (veio de ?contato=).
      const preset = await presetContact(actor, values.contact);
      return renderWeek(request, reply, week, result.state, { code: result.code, preset });
    }
    const id = await createVisit(db, actor, result.checked);
    const suffix = await maybeInvite(
      request,
      result.checked,
      { id, sequence: 0, agentUserId: result.checked.draft.agentUserId },
      false,
    );
    const week = weekStart(dateToBrasilia(result.checked.draft.startsAt).day);
    return reply.redirect(`${BASE}?semana=${week}&aviso=marcada${suffix}`, 303);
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
                href={`${BASE}/assinatura/trocar`}
                action={`${BASE}/assinatura/trocar`}
                csrf={shell.csrf}
                message="Trocar o endereço? O endereço atual para de funcionar agora e você assina o novo no celular."
                label="Trocar endereço"
                confirmLabel="Trocar endereço"
              />
              <ConfirmLink
                href={`${BASE}/assinatura/desligar`}
                action={`${BASE}/assinatura/desligar`}
                csrf={shell.csrf}
                message="Desligar o endereço? O calendário do celular para de receber as visitas."
                label="Desligar endereço"
                confirmLabel="Desligar"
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
    page: { title: string; text: string; action: string; label: string },
  ) => {
    const shell: PanelShell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title={page.title} current="agenda">
        <ConfirmContent
          title={page.title}
          text={page.text}
          action={page.action}
          csrf={shell.csrf}
          cancelHref={`${BASE}/assinatura`}
          confirmLabel={page.label}
        />
      </PanelPage>
    );
    return send(reply, html);
  };

  app.get("/assinatura/trocar", async (request, reply) =>
    confirmPage(request, reply, {
      title: "Trocar o endereço da agenda?",
      text: "O endereço atual para de funcionar agora. Depois, assine o endereço novo no celular.",
      action: `${BASE}/assinatura/trocar`,
      label: "Trocar endereço",
    }),
  );

  app.post("/assinatura/trocar", { schema: { body: CsrfBody } }, async (request, reply) => {
    await renewFeedKey(db, panelOf(request).user.id, secret);
    return reply.redirect(`${BASE}/assinatura?aviso=trocado`, 303);
  });

  app.get("/assinatura/desligar", async (request, reply) =>
    confirmPage(request, reply, {
      title: "Desligar o endereço da agenda?",
      text: "O calendário do celular para de receber as visitas. Você pode criar outro endereço depois.",
      action: `${BASE}/assinatura/desligar`,
      label: "Desligar",
    }),
  );

  app.post("/assinatura/desligar", { schema: { body: CsrfBody } }, async (request, reply) => {
    await removeFeedKey(db, panelOf(request).user.id);
    return reply.redirect(`${BASE}/assinatura?aviso=desligado`, 303);
  });

  /** Detalhe da visita: dados, situação e retorno, e o formulário de remarcar. */
  async function renderDetail(
    request: FastifyRequest,
    reply: FastifyReply,
    visit: VisitSummary,
    options: { state?: FormState; code?: number; notice?: NoticeMessage | undefined } = {},
  ) {
    const actor = catalogActorOf(request);
    const now = new Date();
    const [identity, choices, contact] = await Promise.all([
      site.identity(),
      formOptions(actor, now, { property: { id: visit.propertyId, title: visit.propertyTitle } }),
      visit.contactId && visit.name !== null
        ? findContact(db, actor, visit.contactId, now)
        : Promise.resolve(null),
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
    const fixedName = visit.contactId !== null ? visitName(visit) : undefined;
    // A visita com nome avulso já apagado (prazo) fica só para as contagens: não se remarca.
    const reschedulable = visit.contactId !== null || visit.name !== null;
    const title = `Visita · ${visit.propertyTitle}`;
    const html = await (
      <PanelPage shell={shell} title={title} current="agenda">
        <PanelHead
          title={title}
          back={{ href: `${BASE}?semana=${weekStart(when.day)}`, label: "Agenda" }}
        />
        <Notice notice={options.notice} />
        <section class="box stack visit-detail" aria-label="Visita">
          <div class="row">
            <VisitStatusChip status={visit.status} />
            <span class="small t2" safe>
              {`${shortDay(when.day)}/${when.day.slice(0, 4)} às ${when.time}`}
            </span>
          </div>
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
            <div>
              <dt>Quem faz a visita</dt>
              <dd safe>{visit.agentName ?? "Corretor removido"}</dd>
            </div>
          </dl>
          <form class="stack" method="post" action={`${url}/situacao`} id="retorno">
            <CsrfField token={shell.csrf} />
            <div class="field">
              <label class="label" for="situacao">
                Situação
              </label>
              <select class="select" id="situacao" name="situacao">
                {VISIT_STATUSES.map((status) => (
                  <option value={status} selected={status === visit.status} safe>
                    {VISIT_STATUS_LABELS[status]}
                  </option>
                ))}
              </select>
            </div>
            {visit.name === null ? (
              ""
            ) : (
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
                <span class="hint" id="retorno-dica">
                  {`O que o interessado achou e o próximo passo. ${FREE_TEXT_GUIDANCE} Apagado com o contato, ou ${RETENTION_MONTHS} meses depois da visita.`}
                </span>
              </div>
            )}
            <button class="btn btn-secondary" type="submit">
              Salvar situação
            </button>
          </form>
          {visit.contactId === null && visit.name !== null ? (
            <div class="row">
              <ConfirmLink
                href={`${url}/apagar`}
                action={`${url}/apagar`}
                csrf={shell.csrf}
                message="Apagar o nome e o retorno desta visita? Fica só a contagem."
                label="Apagar agora"
                confirmLabel="Apagar agora"
              />
            </div>
          ) : (
            ""
          )}
        </section>
        {reschedulable ? (
          <section class="box stack visit-detail" aria-labelledby="remarcar-h">
            <h2 id="remarcar-h">Remarcar</h2>
            <VisitForm
              action={url}
              csrf={shell.csrf}
              mode="edit"
              values={values}
              errors={options.state?.errors}
              conflict={options.state?.conflict}
              contacts={[]}
              properties={choices.properties}
              agents={choices.agents}
              fixedName={fixedName}
            />
          </section>
        ) : (
          ""
        )}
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
      const notice = noticeFor(NOTICES, request.query.aviso);
      return renderDetail(request, reply, visit, { notice });
    },
  );

  app.post("/:id", { schema: { params: Params, body: VisitBody } }, async (request, reply) => {
    const visit = await load(request, request.params.id);
    if (!visit) return hidden(reply);
    if (visit.contactId === null && visit.name === null) {
      return reply.redirect(`${BASE}/${visit.id}`, 303);
    }
    const actor = catalogActorOf(request);
    const values: VisitFormInput = {
      ...formInput(request.body, actor),
      // O interessado não muda na remarcação; o nome avulso pode ser corrigido.
      contact: visit.contactId ?? "",
      guestName: visit.contactId === null ? (request.body.nome ?? visit.name ?? "") : "",
    };
    if (actor.role === "broker") values.agent = visit.agentUserId ?? actor.userId;
    const result = await checkForm(request, request.body, values, visit);
    if (!result.ok) {
      return renderDetail(request, reply, visit, { state: result.state, code: result.code });
    }
    const sequence = await rescheduleVisit(db, visit, result.checked);
    const suffix = await maybeInvite(
      request,
      result.checked,
      { id: visit.id, sequence, agentUserId: result.checked.draft.agentUserId },
      true,
    );
    return reply.redirect(`${BASE}/${visit.id}?aviso=remarcada${suffix}`, 303);
  });

  app.post(
    "/:id/situacao",
    { schema: { params: Params, body: StatusBody } },
    async (request, reply) => {
      const visit = await load(request, request.params.id);
      if (!visit) return hidden(reply);
      const status = request.body.situacao;
      if (!isVisitStatus(status)) return reply.redirect(`${BASE}/${visit.id}`, 303);
      const typed = (request.body.retorno ?? visit.feedback ?? "").trim().replace(/\r\n/g, "\n");
      // Retorno além do limite é cortado: o campo já limita no navegador.
      const feedback = [...typed].slice(0, FEEDBACK_MAX).join("") || null;
      await setVisitStatus(db, visit, status, feedback);
      return reply.redirect(`${BASE}/${visit.id}?aviso=situacao`, 303);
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
          title="Apagar o nome desta visita?"
          text="O nome e o retorno somem agora e não voltam. Ficam o dia, a hora, o imóvel e a situação, sem identificação."
          action={`${url}/apagar`}
          csrf={shell.csrf}
          cancelHref={url}
          confirmLabel="Apagar agora"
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
