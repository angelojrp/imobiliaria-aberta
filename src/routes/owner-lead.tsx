import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { type Static, Type } from "typebox";
import { findCity, listCities, listStates, parseCityCode } from "../catalog/places.js";
import type { BackgroundTasks } from "../contacts/background.js";
import { claimConfirmation } from "../contacts/contacts.js";
import { assignedContact } from "../contacts/distribution.js";
import {
  checkFormStamp,
  createGlobalCap,
  type GlobalCap,
  HONEYPOT_FIELD,
  signFormStamp,
} from "../contacts/form-guard.js";
import { CONTACT_FORM_MESSAGES } from "../contacts/model.js";
import { sendNewContactAlert } from "../contacts/new-contact-alert.js";
import { sendOwnerLeadConfirmation } from "../contacts/notify.js";
import {
  OWNER_LEAD_PATH,
  OWNER_LEAD_PURPOSE_VALUES,
  type OwnerLeadFormErrors,
  type OwnerLeadFormInput,
  parseOwnerLeadForm,
} from "../contacts/owner-lead.js";
import { saveOwnerLead } from "../contacts/owner-leads.js";
import type { Database } from "../db/client.js";
import { type SiteIdentity, type SiteSettings, whatsappUrl } from "../site/settings.js";
import { isTrafficSource, SOURCE_PARAM, trafficSource } from "../stats/model.js";
import { acceptConsent, consentInForce, type ShownConsent } from "../terms/terms.js";
import { ERRORS_SCRIPT } from "../views/forms.js";
import {
  OWNER_LEAD_CITIES_PATH,
  OwnerLeadBlock,
  type OwnerLeadState,
} from "../views/owner-lead-form.js";
import { PublicPage } from "../views/site.js";
import { assetUrl } from "./assets.js";

export interface OwnerLeadOptions {
  db: Database;
  site: SiteSettings;
  baseUrl: string;
  /** AUTH_SECRET: assina o carimbo de horário e o link "Apagar meus dados". */
  secret: string;
  /** Teto global de pedidos por hora; os testes passam um menor. */
  cap?: GlobalCap;
  /** Onde roda o envio da confirmação por e-mail, sem atrasar a resposta. */
  background: BackgroundTasks;
}

/** Pedidos de proprietários aceitos por hora no site todo, além do limite por IP (ADR-011 §7). */
export const OWNER_LEAD_HOURLY_CAP = 30;

const CITY_SCRIPT = "/assets/municipios.js";

const Query = Type.Object(
  {
    /** Origem da visita (ADR-010): valor fora da lista é ignorado, sem erro. */
    [SOURCE_PARAM]: Type.Optional(Type.String()),
    /** Aviso fixo depois do envio. */
    pedido: Type.Optional(Type.String({ maxLength: 20 })),
  },
  { additionalProperties: false },
);

/** Os campos chegam como texto; a regra fica em parseOwnerLeadForm. */
const Body = Type.Object(
  {
    _csrf: Type.Optional(Type.String()),
    origem: Type.Optional(Type.String({ maxLength: 20 })),
    t: Type.Optional(Type.String({ maxLength: 80 })),
    /** Versão e prazo do termo que a página mostrou (acceptConsent). */
    termo: Type.Optional(Type.String({ maxLength: 40 })),
    [HONEYPOT_FIELD]: Type.Optional(Type.String({ maxLength: 500 })),
    finalidade: Type.Optional(Type.String({ maxLength: 20 })),
    tipo: Type.Optional(Type.String({ maxLength: 20 })),
    uf: Type.Optional(Type.String({ maxLength: 2 })),
    municipio: Type.Optional(Type.String({ maxLength: 10 })),
    bairro: Type.Optional(Type.String({ maxLength: 500 })),
    area: Type.Optional(Type.String({ maxLength: 50 })),
    quartos: Type.Optional(Type.String({ maxLength: 50 })),
    nome: Type.Optional(Type.String({ maxLength: 500 })),
    telefone: Type.Optional(Type.String({ maxLength: 100 })),
    email: Type.Optional(Type.String({ maxLength: 500 })),
    mensagem: Type.Optional(Type.String({ maxLength: 4000 })),
    consentimento: Type.Optional(Type.String({ maxLength: 10 })),
  },
  { additionalProperties: false },
);

const CitiesQuery = Type.Object(
  { uf: Type.String({ pattern: "^[A-Z]{2}$" }) },
  { additionalProperties: false },
);
const CitiesResponse = Type.Array(
  Type.Object({ code: Type.Integer(), name: Type.String() }, { additionalProperties: false }),
);

/** `consent`: a caixa vale (marcada no texto em vigor), por acceptConsent. */
function inputOf(body: Static<typeof Body>, consent: boolean): OwnerLeadFormInput {
  const origin = body.origem ?? "";
  return {
    purpose: body.finalidade ?? "",
    propertyType: body.tipo ?? "",
    state: body.uf ?? "",
    cityCode: body.municipio ?? "",
    neighborhood: body.bairro ?? "",
    area: body.area ?? "",
    bedrooms: body.quartos ?? "",
    name: body.nome ?? "",
    phone: body.telefone ?? "",
    email: body.email ?? "",
    message: body.mensagem ?? "",
    consent,
    origin: isTrafficSource(origin) ? origin : "direct",
  };
}

const chatLink = (whatsapp: string, text: string) =>
  `${whatsappUrl(whatsapp)}?text=${encodeURIComponent(text)}`;

/** O aceite do formulário, conferido com o termo em vigor. */
const accept = (consent: ShownConsent, body: Static<typeof Body>, now: Date) =>
  acceptConsent(consent, { checked: body.consentimento === "sim", shown: body.termo }, now);

/**
 * "Anuncie seu imóvel" (/anuncie-seu-imovel, #210, ADR-011): o proprietário que
 * quer vender, alugar ou avaliar deixa o pedido, que vira um contato de
 * captação no painel. O pedido fica só nesta instalação. Sem consentimento,
 * nada é gravado; a proteção é a do pedido do anúncio (#166).
 */
export const ownerLeadRoutes: FastifyPluginAsyncTypebox<OwnerLeadOptions> = async (
  app,
  { db, site, baseUrl, secret, cap = createGlobalCap(OWNER_LEAD_HOURLY_CAP), background },
) => {
  const siteHost = new URL(baseUrl).host;

  async function sendPage(
    reply: FastifyReply,
    identity: SiteIdentity,
    state: OwnerLeadState,
    status = 200,
  ) {
    const html = await (
      <PublicPage
        identity={identity}
        title={`Anuncie seu imóvel · ${identity.name}`}
        current="anuncie"
        scripts={state.mode === "form" ? [assetUrl(CITY_SCRIPT), assetUrl(ERRORS_SCRIPT)] : []}
        meta={{
          description: `Quer vender, alugar ou avaliar o seu imóvel? Conte como ele é, e ${identity.name} entra em contato.`,
          canonical: new URL(OWNER_LEAD_PATH, baseUrl).href,
          siteName: identity.name,
        }}
      >
        <div class="wrap page-body">
          <div class="page-hero">
            <p class="eyebrow">Para proprietários</p>
            <h1>Anuncie seu imóvel</h1>
            <p class="t2">
              Quer vender, alugar ou saber quanto vale? Conte como é o imóvel, e a gente retorna
              pelo telefone ou WhatsApp.
            </p>
          </div>
          <OwnerLeadBlock
            state={state}
            chatUrl={
              identity.whatsapp
                ? chatLink(identity.whatsapp, "Olá! Quero anunciar o meu imóvel.")
                : undefined
            }
          />
        </div>
      </PublicPage>
    );
    // A página leva o token do formulário e, na volta com erro, o que a pessoa digitou.
    return reply
      .code(status)
      .header("cache-control", "no-store")
      .type("text/html; charset=utf-8")
      .send(html);
  }

  /** Formulário com carimbo e CSRF novos, ou o aviso do teto. */
  async function formState(
    reply: FastifyReply,
    consent: ShownConsent,
    values: OwnerLeadFormInput,
    errors: OwnerLeadFormErrors = {},
  ): Promise<OwnerLeadState> {
    if (cap.reached()) return { mode: "capped" };
    const [states, cities] = await Promise.all([listStates(db), listCities(db, values.state)]);
    return {
      mode: "form",
      csrf: reply.generateCsrf(),
      stamp: signFormStamp(secret, new Date()),
      consent,
      values,
      errors,
      states,
      cities,
    };
  }

  app.get(OWNER_LEAD_PATH, { schema: { querystring: Query } }, async (request, reply) => {
    const identity = await site.identity();
    const { pedido } = request.query;
    if (pedido === "enviado" || pedido === "enviado-email") {
      return sendPage(reply, identity, { mode: "sent", emailed: pedido === "enviado-email" });
    }
    const origin = trafficSource({
      param: request.query[SOURCE_PARAM],
      referer: request.headers.referer,
      siteHost,
    });
    const consent = await consentInForce(db, "owner-lead");
    const blank = { ...inputOf({}, false), state: identity.defaultState ?? "", origin };
    return sendPage(reply, identity, await formState(reply, consent, blank));
  });

  // Municípios de uma UF para assets/municipios.js: a lista do IBGE é pública.
  app.get(
    OWNER_LEAD_CITIES_PATH,
    { schema: { querystring: CitiesQuery, response: { 200: CitiesResponse } } },
    async (request, reply) => {
      const list = await listCities(db, request.query.uf);
      return reply
        .header("cache-control", "public, max-age=86400")
        .send(list.map((city) => ({ code: city.ibgeCode, name: city.name })));
    },
  );

  // "Atualizar municípios" sem JavaScript: só remonta a página com a lista da
  // UF. Vai por POST para os dados digitados não irem para a URL; nada é gravado.
  app.post(
    OWNER_LEAD_CITIES_PATH,
    {
      schema: { body: Body },
      preValidation: app.csrfProtection,
      config: { rateLimit: { max: 30, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      const consent = await consentInForce(db, "owner-lead");
      const { acceptance, errors } = accept(consent, request.body, new Date());
      const input = inputOf(request.body, acceptance !== null);
      return sendPage(reply, await site.identity(), await formState(reply, consent, input, errors));
    },
  );

  app.post(
    OWNER_LEAD_PATH,
    {
      schema: { body: Body },
      preValidation: app.csrfProtection,
      config: { rateLimit: { max: 5, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      const sent = `${OWNER_LEAD_PATH}?pedido=enviado`;
      // Campo isca preenchido: a mesma resposta do sucesso, e nada é gravado.
      if (request.body[HONEYPOT_FIELD]) return reply.redirect(sent, 303);
      const identity = await site.identity();
      const now = new Date();
      const consent = await consentInForce(db, "owner-lead");
      const accepted = accept(consent, request.body, now);
      // Texto que mudou desde a abertura: a caixa volta desmarcada.
      const input = inputOf(request.body, accepted.acceptance !== null);
      // Carimbo inválido, rápido demais ou vencido: a página volta com os dados e a mensagem fixa.
      const parsed = checkFormStamp(secret, request.body.t ?? "", now)
        ? parseOwnerLeadForm(input, await findCity(db, parseCityCode(input.cityCode)))
        : { ok: false as const, errors: { form: CONTACT_FORM_MESSAGES.stamp } };
      if (!parsed.ok || !accepted.acceptance) {
        const errors = { ...(parsed.ok ? {} : parsed.errors), ...accepted.errors };
        return sendPage(reply, identity, await formState(reply, consent, input, errors), 400);
      }
      if (!cap.take(now)) return sendPage(reply, identity, { mode: "capped" });
      const saved = await saveOwnerLead(db, parsed.value, accepted.acceptance, now);
      // Aviso a quem atende (#232, #234): só pedido novo, depois da resposta.
      if (saved.outcome === "created") {
        background.run(() =>
          sendNewContactAlert(
            { db, mailer: app.mailer, push: app.push, site, log: app.log, baseUrl },
            saved.id,
          ),
        );
      }
      // Confirmação (#167): só com e-mail informado e e-mail de envio configurado.
      const email = app.mailer.isConfigured() ? await claimConfirmation(db, saved.id, now) : null;
      if (!email) return reply.redirect(sent, 303);
      const assigned = await assignedContact(db, saved.assignedMemberId);
      const whatsapp = assigned?.phone ?? identity.whatsapp;
      const purpose = OWNER_LEAD_PURPOSE_VALUES[parsed.value.purpose];
      background.run(() =>
        sendOwnerLeadConfirmation(
          { db, mailer: app.mailer, log: app.log, secret, baseUrl },
          {
            contactId: saved.id,
            email,
            request: parsed.value,
            identity,
            assigned,
            chatUrl: whatsapp
              ? chatLink(whatsapp, `Olá! Pedi pelo site para ${purpose} o meu imóvel.`)
              : undefined,
          },
        ),
      );
      return reply.redirect(`${sent}-email`, 303);
    },
  );
};
