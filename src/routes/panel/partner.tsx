import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { type Static, Type } from "typebox";
import type { Database } from "../../db/client.js";
import { commissionText } from "../../owners/model.js";
import {
  BLANK_PARTNER,
  PARTNER_NOTES_MAX,
  type PartnerData,
  type PartnerErrors,
  type PartnerFields,
  type PartnerTarget,
  parsePartner,
} from "../../partners/model.js";
import { erasePartner, findPartner, savePartner } from "../../partners/partners.js";
import { formatWhatsapp } from "../../site/settings.js";
import { FORM_ERROR, INVALID_FORM, Notice, type NoticeMessage, ok } from "../../views/forms.js";
import {
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  type PanelSection,
  panelShell,
} from "../../views/panel.js";
import { ERASE_PARTNER, PartnerForm } from "../../views/partner.js";

/** Avisos depois de gravar, para o mapa da tela de cada registro. */
export const PARTNER_NOTICES: Record<string, NoticeMessage> = {
  "parceria-salva": ok("Parceria salva."),
  "parceria-apagada": ok("Parceria apagada."),
};

const strict = { additionalProperties: false } as const;
const csrf = { _csrf: Type.Optional(Type.String({ maxLength: 200 })) };
const text = (maxLength: number) => Type.Optional(Type.String({ maxLength }));
const Params = Type.Object({ id: Type.String({ maxLength: 60 }) }, strict);
/** Com folga: quem confere o tamanho, com a mensagem ao lado do campo, é parsePartner. */
const PartnerBody = Type.Object(
  {
    ...csrf,
    nome: text(400),
    creci: text(100),
    telefone: text(60),
    percentual: text(20),
    observacao: text(PARTNER_NOTES_MAX * 8),
  },
  strict,
);
const CsrfBody = Type.Object(csrf, strict);

const fieldsOf = (body: Static<typeof PartnerBody>): PartnerFields => ({
  name: body.nome ?? "",
  creci: body.creci ?? "",
  phone: body.telefone ?? "",
  share: body.percentual ?? "",
  notes: body.observacao ?? "",
});

const savedFields = (partner: PartnerData | null): PartnerFields =>
  partner
    ? {
        name: partner.name,
        creci: partner.creci ?? "",
        phone: partner.phone ? formatWhatsapp(partner.phone) : "",
        share: partner.shareBp === null ? "" : commissionText(partner.shareBp),
        notes: partner.notes ?? "",
      }
    : BLANK_PARTNER;

/** O que muda entre o imóvel, o contato e a ficha. */
export interface PartnerRouteOptions {
  db: Database;
  siteName: () => Promise<string>;
  kind: PartnerTarget["kind"];
  /** Endereço da lista: "/painel/imoveis", "/painel/contatos" ou "/painel/clientes". */
  base: string;
  /** O que vem depois do id na tela que mostra o bloco: "/proprietario" ou nada. */
  screen?: "/proprietario";
  /** Item do menu. */
  current: PanelSection;
  /**
   * O registro da URL que o usuário vê, pela matriz de acesso dele, com o nome que o link
   * de volta mostra; ou null.
   */
  load: (request: FastifyRequest, id: string) => Promise<{ id: string; name: string } | null>;
  hidden: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown> | FastifyReply;
}

/**
 * Rotas da parceria (#528, ADR-011), iguais no imóvel, no contato e na ficha: o
 * formulário, salvar e apagar. Registro alheio, inexistente ou vencido dá a mesma
 * resposta. O log nunca leva os dados.
 */
export const partnerPanelRoutes = (options: PartnerRouteOptions): FastifyPluginAsyncTypebox => {
  const { db, kind, base, screen = "", load, hidden } = options;
  const path = `/:id${screen}/parceria`;
  const screenUrl = (id: string) => `${base}/${id}${screen}`;
  const formUrl = (id: string) => `${screenUrl(id)}/parceria`;

  const page = async (
    request: FastifyRequest,
    reply: FastifyReply,
    title: string,
    body: (csrf: string) => JSX.Element,
  ) => {
    const shell = panelShell(request, reply, await options.siteName());
    const html = await (
      <PanelPage shell={shell} title={title} current={options.current}>
        {body(shell.csrf)}
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  };

  const formPage = async (
    request: FastifyRequest,
    reply: FastifyReply,
    record: { id: string; name: string },
    form: { values?: PartnerFields; errors?: PartnerErrors; notice?: NoticeMessage } = {},
  ) => {
    const partner = await findPartner(db, { kind, id: record.id });
    const url = formUrl(record.id);
    return page(request, reply, "Parceria", (token) => (
      <>
        <PanelHead title="Parceria" back={{ href: screenUrl(record.id), label: record.name }} />
        <Notice notice={form.notice} />
        <PartnerForm
          action={url}
          csrf={token}
          values={form.values ?? savedFields(partner)}
          errors={form.errors ?? {}}
        />
        {partner ? (
          <p>
            <ConfirmLink
              {...ERASE_PARTNER}
              href={`${url}/apagar`}
              action={`${url}/apagar`}
              csrf={token}
              label="Apagar parceria"
            />
          </p>
        ) : (
          ""
        )}
      </>
    ));
  };

  return async (app) => {
    app.get(path, { schema: { params: Params } }, async (request, reply) => {
      const record = await load(request, request.params.id);
      return record ? formPage(request, reply, record) : hidden(request, reply);
    });

    app.post(
      path,
      { schema: { params: Params, body: PartnerBody }, attachValidation: true },
      async (request, reply) => {
        const record = await load(request, request.params.id);
        if (!record) return hidden(request, reply);
        if (request.validationError) {
          return formPage(request, reply.code(400), record, { notice: INVALID_FORM });
        }
        const values = fieldsOf(request.body);
        const parsed = parsePartner(values);
        if (!parsed.ok) {
          return formPage(request, reply.code(400), record, {
            values,
            errors: parsed.errors,
            notice: FORM_ERROR,
          });
        }
        if (!(await savePartner(db, { kind, id: record.id }, parsed.value))) {
          return hidden(request, reply);
        }
        request.log.info("parceria: dados salvos");
        return reply.redirect(`${screenUrl(record.id)}?aviso=parceria-salva#parceria`, 303);
      },
    );

    app.get(`${path}/apagar`, { schema: { params: Params } }, async (request, reply) => {
      const record = await load(request, request.params.id);
      if (!record) return hidden(request, reply);
      const url = formUrl(record.id);
      return page(request, reply, "Apagar parceria", (token) => (
        <ConfirmContent {...ERASE_PARTNER} action={`${url}/apagar`} csrf={token} cancelHref={url} />
      ));
    });

    app.post(
      `${path}/apagar`,
      { schema: { params: Params, body: CsrfBody } },
      async (request, reply) => {
        const record = await load(request, request.params.id);
        if (!record) return hidden(request, reply);
        await erasePartner(db, { kind, id: record.id });
        request.log.info("parceria: dados apagados");
        return reply.redirect(`${screenUrl(record.id)}?aviso=parceria-apagada#parceria`, 303);
      },
    );
  };
};
