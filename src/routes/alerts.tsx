import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import {
  alertNeighborhoodBySlug,
  cancelAlert,
  confirmAlert,
  createAlert,
  findAlert,
} from "../alerts/alerts.js";
import {
  ALERT_FORM_MESSAGES,
  type AlertCriteria,
  type AlertFormErrors,
  criteriaLabels,
  hasCriteria,
  parseAlertCarry,
  parseAlertForm,
  parseAlertSearch,
} from "../alerts/model.js";
import { ALERT_CANCEL_PATH, ALERT_CONFIRM_PATH, sendAlertConfirmation } from "../alerts/notify.js";
import { NEIGHBORHOOD_SLUG_MAX, NEIGHBORHOOD_SLUG_PATTERN } from "../catalog/model.js";
import type { BackgroundTasks } from "../contacts/background.js";
import {
  checkFormStamp,
  type GlobalCap,
  HONEYPOT_FIELD,
  signFormStamp,
} from "../contacts/form-guard.js";
import { verifyLinkToken } from "../contacts/link-token.js";
import type { Database } from "../db/client.js";
import { type SiteIdentity, type SiteSettings, whatsappUrl } from "../site/settings.js";
import { acceptConsent, consentInForce, type ShownConsent } from "../terms/terms.js";
import {
  ALERT_FORM_ID,
  AlertBlock,
  type AlertFormState,
  type AlertSearchFields,
} from "../views/alert-form.js";
import { CsrfField } from "../views/forms.js";
import { Icon } from "../views/icons.js";
import { PublicPage } from "../views/site.js";

/** Endereço da busca com os critérios (os campos vazios ficam de fora). */
export function alertSearchUrl(
  search: AlertSearchFields,
  extra: Record<string, string> = {},
  carry = "",
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...search, ...extra })) {
    if (value) params.set(key, value);
  }
  // Filtros que o alerta não guarda (#235): a busca volta como estava.
  for (const [key, value] of new URLSearchParams(carry)) {
    // Vários bairros vêm repetidos; o `bairro` do critério fica vazio nesse caso.
    if (key === "bairro") params.append(key, value);
    else params.set(key, value);
  }
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

/**
 * Critérios do alerta a partir dos campos da busca. null: campo fora da lista
 * (formulário editado à mão) ou bairro que não existe mais.
 */
export async function resolveAlertCriteria(
  db: Database,
  search: AlertSearchFields,
): Promise<{ criteria: AlertCriteria; labels: string[] } | null> {
  const parsed = parseAlertSearch(search);
  if (!parsed) return null;
  let neighborhood: { id: string; name: string } | undefined;
  if (search.bairro) {
    if (
      search.bairro.length > NEIGHBORHOOD_SLUG_MAX ||
      !new RegExp(NEIGHBORHOOD_SLUG_PATTERN).test(search.bairro)
    ) {
      return null;
    }
    neighborhood = await alertNeighborhoodBySlug(db, search.bairro);
    if (!neighborhood) return null;
  }
  const criteria: AlertCriteria = { ...parsed, neighborhoodId: neighborhood?.id ?? null };
  return { criteria, labels: criteriaLabels(criteria, neighborhood?.name) };
}

export interface AlertFormDeps {
  secret: string;
  cap: GlobalCap;
  clock: () => Date;
}

/** Bloco em branco (ou com o que foi digitado), com carimbo e CSRF novos; teto atingido: WhatsApp. */
export function alertFormState(
  reply: FastifyReply,
  deps: AlertFormDeps,
  consent: ShownConsent,
  search: AlertSearchFields,
  labels: string[],
  extra: {
    values?: { email: string; consent: boolean };
    errors?: AlertFormErrors;
    /** Filtros da busca fora do alerta (parseAlertCarry); "" = nenhum. */
    carry?: string;
  } = {},
): AlertFormState {
  if (deps.cap.reached(deps.clock())) return { mode: "capped" };
  return {
    mode: "form",
    csrf: reply.generateCsrf(),
    stamp: signFormStamp(deps.secret, deps.clock()),
    consent,
    search,
    criteria: labels,
    carry: extra.carry ?? "",
    adjustUrl: alertSearchUrl(search, {}, extra.carry),
    ...extra,
  };
}

export interface AlertRoutesOptions {
  db: Database;
  site: SiteSettings;
  /** AUTH_SECRET: carimbo do formulário e token dos links. */
  secret: string;
  baseUrl: string;
  cap: GlobalCap;
  background: BackgroundTasks;
  clock?: () => Date;
}

const CreateBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String()),
    t: Type.Optional(Type.String({ maxLength: 80 })),
    /** Versão e prazo do termo que a página mostrou (acceptConsent). */
    termo: Type.Optional(Type.String({ maxLength: 40 })),
    [HONEYPOT_FIELD]: Type.Optional(Type.String({ maxLength: 500 })),
    finalidade: Type.Optional(Type.String({ maxLength: 20 })),
    tipo: Type.Optional(Type.String({ maxLength: 20 })),
    local: Type.Optional(Type.String({ maxLength: 200 })),
    bairro: Type.Optional(Type.String({ maxLength: 200 })),
    preco: Type.Optional(Type.String({ maxLength: 30 })),
    // Filtros da busca que o alerta não guarda (#235); conferidos por parseAlertCarry.
    busca: Type.Optional(Type.String({ maxLength: 2000 })),
    email: Type.Optional(Type.String({ maxLength: 500 })),
    consentimento: Type.Optional(Type.String({ maxLength: 10 })),
  },
  { additionalProperties: false },
);

const LinkQuery = Type.Object(
  {
    a: Type.Optional(Type.String({ maxLength: 60 })),
    t: Type.Optional(Type.String({ maxLength: 100 })),
  },
  { additionalProperties: false },
);

/** Corpo do botão da página (CSRF) ou do descadastro de um clique (RFC 8058). */
const LinkBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    "List-Unsubscribe": Type.Optional(Type.String({ maxLength: 20 })),
  },
  { additionalProperties: false },
);

/**
 * Alerta de imóvel novo (#175, ADR-011): a inscrição na busca sem resultado
 * (`POST /alertas`) e os links do e-mail, sem login, para confirmar
 * (`/alertas/confirmar`) e cancelar (`/alertas/cancelar`). O GET dos links só
 * mostra a página com o botão, porque leitores de e-mail visitam links; só o
 * POST age. Link inválido, adulterado, vencido ou já usado cai na mesma página
 * neutra, que nunca diz se o alerta existiu.
 */
export const alertRoutes: FastifyPluginAsyncTypebox<AlertRoutesOptions> = async (app, opts) => {
  const { db, site, secret, baseUrl, cap, background } = opts;
  const clock = opts.clock ?? (() => new Date());
  const formDeps: AlertFormDeps = { secret, cap, clock };

  // O descadastro de um clique (RFC 8058) pode chegar em multipart/form-data;
  // só o token da URL importa, então o corpo pequeno é lido e descartado.
  app.addContentTypeParser(
    "multipart/form-data",
    { parseAs: "string", bodyLimit: 4096 },
    (_request, _body, done) => done(null, {}),
  );

  async function page(
    reply: FastifyReply,
    identity: SiteIdentity,
    title: string,
    status: number,
    body: JSX.Element,
  ) {
    const html = await (
      <PublicPage identity={identity} title={`${title} · ${identity.name}`} current="">
        <div class="wrap page-body">{body}</div>
      </PublicPage>
    );
    return reply
      .code(status)
      .header("cache-control", "no-store")
      .header("x-robots-tag", "noindex")
      .type("text/html; charset=utf-8")
      .send(html);
  }

  const chatUrl = (identity: SiteIdentity) =>
    identity.whatsapp ? whatsappUrl(identity.whatsapp) : undefined;

  /** O formulário de novo, com os dados digitados e a mensagem; a busca não é refeita aqui. */
  async function formAgain(
    reply: FastifyReply,
    identity: SiteIdentity,
    state: AlertFormState,
    status: number,
  ) {
    return page(
      reply,
      identity,
      "Criar alerta",
      status,
      <>
        <h1>Alerta de imóvel novo</h1>
        <AlertBlock state={state} chatUrl={chatUrl(identity)} />
      </>,
    );
  }

  app.post(
    "/alertas",
    {
      schema: { body: CreateBody },
      preValidation: app.csrfProtection,
      config: { rateLimit: { max: 5, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      const identity = await site.identity();
      const body = request.body;
      const search: AlertSearchFields = {
        finalidade: body.finalidade ?? "",
        tipo: body.tipo ?? "",
        local: body.local ?? "",
        bairro: body.bairro ?? "",
        preco: body.preco ?? "",
      };
      const carry = parseAlertCarry(body.busca ?? "");
      const resolved = await resolveAlertCriteria(db, search);
      // Critério fora da lista, bairro que saiu ou nenhum critério: volta à busca limpa.
      if (!resolved || !hasCriteria(resolved.criteria)) return reply.redirect("/", 303);
      const sent = `${alertSearchUrl(search, { alerta: "enviado" }, carry)}#${ALERT_FORM_ID}`;
      // Campo isca preenchido: a mesma resposta do sucesso, e nada é gravado.
      if (body[HONEYPOT_FIELD]) return reply.redirect(sent, 303);
      // Sem e-mail de envio, ninguém confirmaria o alerta: nada é gravado.
      if (!app.mailer.isConfigured()) return reply.redirect(alertSearchUrl(search, {}, carry), 303);
      const now = clock();
      const consent = await consentInForce(db, "alert");
      const accepted = acceptConsent(
        consent,
        { checked: body.consentimento === "sim", shown: body.termo },
        now,
      );
      // Texto que mudou desde a abertura: a caixa volta desmarcada.
      const values = { email: body.email ?? "", consent: accepted.acceptance !== null };
      if (!checkFormStamp(secret, body.t ?? "", now)) {
        return formAgain(
          reply,
          identity,
          alertFormState(reply, formDeps, consent, search, resolved.labels, {
            values,
            carry,
            errors: { form: ALERT_FORM_MESSAGES.stamp, ...accepted.errors },
          }),
          400,
        );
      }
      const parsed = parseAlertForm(values);
      if (!parsed.ok || !accepted.acceptance) {
        return formAgain(
          reply,
          identity,
          alertFormState(reply, formDeps, consent, search, resolved.labels, {
            values,
            carry,
            errors: { ...(parsed.ok ? {} : parsed.errors), ...accepted.errors },
          }),
          400,
        );
      }
      if (!cap.take(now)) return formAgain(reply, identity, { mode: "capped" }, 200);
      const created = await createAlert(
        db,
        parsed.email,
        resolved.criteria,
        accepted.acceptance,
        now,
      );
      if (created.sendConfirmation) {
        background.run(() =>
          sendAlertConfirmation(
            { db, mailer: app.mailer, site, log: app.log, secret, baseUrl },
            { alertId: created.id, email: parsed.email, criteria: resolved.labels },
          ),
        );
      }
      // A mesma resposta em todos os casos: a página não diz se o e-mail já tinha alerta.
      return reply.redirect(sent, 303);
    },
  );

  /** Link inválido, adulterado, vencido ou já usado: a mesma resposta em todos os casos. */
  const neutral = (reply: FastifyReply, identity: SiteIdentity) =>
    page(
      reply,
      identity,
      "Alerta",
      404,
      <section class="box stack confirm" aria-labelledby="alerta-h">
        <h1 id="alerta-h">Link sem dados</h1>
        <p>Não encontramos dados para este link. Eles podem já ter sido apagados.</p>
        <p>
          <a href="/privacidade#alerta">Como cuidamos dos seus dados</a>
        </p>
      </section>,
    );

  /** O id e o token conferem para a finalidade e o alerta ainda vale? */
  async function linked(
    purpose: "alert-confirm" | "alert-cancel",
    a: string | undefined,
    t: string | undefined,
  ) {
    if (!a || !t || !verifyLinkToken(secret, purpose, a, t)) return null;
    return findAlert(db, a, clock());
  }

  const linkAction = (path: string, a: string, t: string) =>
    `${path}?${new URLSearchParams({ a, t }).toString()}`;

  app.get(
    ALERT_CONFIRM_PATH,
    {
      schema: { querystring: LinkQuery },
      attachValidation: true,
      config: { rateLimit: { max: 20, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      const identity = await site.identity();
      if (request.validationError) return neutral(reply, identity);
      const { a, t } = request.query;
      const alert = await linked("alert-confirm", a, t);
      if (!alert || !a || !t) return neutral(reply, identity);
      if (alert.confirmed) return confirmedPage(reply, identity);
      return page(
        reply,
        identity,
        "Confirmar alerta",
        200,
        <section class="box stack confirm" aria-labelledby="alerta-h">
          <h1 id="alerta-h">Confirmar alerta</h1>
          <p>
            Confirme para receber por e-mail os imóveis novos com os critérios que você escolheu.
            Você pode cancelar a qualquer momento pelo link de cada e-mail.
          </p>
          <form method="post" action={linkAction(ALERT_CONFIRM_PATH, a, t)}>
            <CsrfField token={reply.generateCsrf()} />
            <button type="submit" class="btn btn-primary">
              <Icon name="check" />
              Confirmar alerta
            </button>
          </form>
        </section>,
      );
    },
  );

  const confirmedPage = (reply: FastifyReply, identity: SiteIdentity) =>
    page(
      reply,
      identity,
      "Alerta confirmado",
      200,
      <section class="box stack confirm" aria-labelledby="alerta-h">
        <h1 id="alerta-h">Alerta confirmado</h1>
        <div class="alert alert-ok" role="status">
          <Icon name="check-circle" />
          <span>
            Pronto! Quando aparecer um imóvel com os seus critérios, avisamos por e-mail. Cada
            e-mail traz o link para cancelar o alerta.
          </span>
        </div>
        <p>
          <a href="/">Ver os imóveis do site</a>
        </p>
      </section>,
    );

  app.post(
    ALERT_CONFIRM_PATH,
    {
      schema: { querystring: LinkQuery, body: LinkBody },
      attachValidation: true,
      preValidation: app.csrfProtection,
      config: { rateLimit: { max: 10, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      const identity = await site.identity();
      if (request.validationError) return neutral(reply, identity);
      const alert = await linked("alert-confirm", request.query.a, request.query.t);
      if (!alert) return neutral(reply, identity);
      await confirmAlert(db, alert.id, clock());
      return confirmedPage(reply, identity);
    },
  );

  app.get(
    ALERT_CANCEL_PATH,
    {
      schema: { querystring: LinkQuery },
      attachValidation: true,
      config: { rateLimit: { max: 20, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      const identity = await site.identity();
      if (request.validationError) return neutral(reply, identity);
      const { a, t } = request.query;
      const alert = await linked("alert-cancel", a, t);
      if (!alert || !a || !t) return neutral(reply, identity);
      return page(
        reply,
        identity,
        "Cancelar alerta",
        200,
        <section class="box stack confirm" aria-labelledby="alerta-h">
          <h1 id="alerta-h">Cancelar alerta</h1>
          <p>
            Vamos apagar o seu e-mail e os critérios deste alerta. Você não recebe mais avisos dele.
          </p>
          <div class="dlg-acts">
            <a class="btn btn-secondary" href="/">
              Manter o alerta
            </a>
            <form method="post" action={linkAction(ALERT_CANCEL_PATH, a, t)}>
              <CsrfField token={reply.generateCsrf()} />
              <button type="submit" class="btn btn-danger">
                <Icon name="trash" />
                Cancelar alerta
              </button>
            </form>
          </div>
        </section>,
      );
    },
  );

  // Sem CSRF: o token do link autentica o pedido, e o descadastro de um clique
  // (RFC 8058) chega do cliente de e-mail, sem cookie. É a única exceção (ADR-011 §4).
  app.post(
    ALERT_CANCEL_PATH,
    {
      // O corpo não importa ("List-Unsubscribe=One-Click"): quem autentica é o token.
      schema: { querystring: LinkQuery },
      attachValidation: true,
      config: { rateLimit: { max: 10, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      const identity = await site.identity();
      if (request.validationError) return neutral(reply, identity);
      const alert = await linked("alert-cancel", request.query.a, request.query.t);
      if (!alert) return neutral(reply, identity);
      await cancelAlert(db, alert.id);
      return page(
        reply,
        identity,
        "Alerta cancelado",
        200,
        <section class="box stack confirm" aria-labelledby="alerta-h">
          <h1 id="alerta-h">Alerta cancelado</h1>
          <div class="alert alert-ok" role="status">
            <Icon name="check-circle" />
            <span>Apagamos o seu e-mail e os critérios deste alerta.</span>
          </div>
          <p>
            <a href="/">Ver os imóveis do site</a>
          </p>
        </section>,
      );
    },
  );
};
