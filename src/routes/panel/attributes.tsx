import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import {
  type Attribute,
  AttributeLimitError,
  countAttributeUsage,
  createAttribute,
  DuplicateAttributeError,
  deleteAttribute,
  findAttribute,
  listAttributes,
  updateAttribute,
} from "../../catalog/catalog.js";
import {
  AttributeBody,
  type FieldErrors,
  type FormValues,
  NewAttributeBody,
  parseAttribute,
  parseNewAttribute,
} from "../../catalog/forms.js";
import {
  ATTRIBUTE_VALUE_TYPE_LABELS,
  MAX_ATTRIBUTES_PER_TYPE,
  PROPERTY_TYPE_LABELS,
  PROPERTY_TYPES,
} from "../../catalog/model.js";
import type { Database } from "../../db/client.js";
import type { SiteSettings } from "../../site/settings.js";
import { AttributeFields, NewAttributeFields } from "../../views/catalog.js";
import {
  CsrfField,
  err,
  FORM_ERROR,
  INVALID_FORM,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
} from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { ItemList, itemAnchor } from "../../views/item-list.js";
import {
  ConfirmContent,
  PanelHead,
  PanelPage,
  panelShell,
  SETTINGS_BACK,
} from "../../views/panel.js";
import { requireOwner } from "./context.js";

const NOTICES: Record<string, NoticeMessage> = {
  "campo-criado": ok("Campo criado. Preencha o valor na página de cada imóvel desse tipo."),
  "campo-excluido": ok("Campo excluído."),
  "nao-encontrado": err("Campo não encontrado."),
};

const DUPLICATE = "Já existe um campo com esse nome para esse tipo de imóvel.";

const ListQuery = Type.Object(
  {
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    /** Campo que acabou de ser salvo, marcado na lista. */
    item: Type.Optional(Type.String({ format: "uuid" })),
  },
  { additionalProperties: false },
);
const AttributeParams = Type.Object(
  { attributeId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

const NEW_FIELDS = ["propertyType", "label", "valueType", "unit", "isPublic"] as const;
const EDIT_FIELDS = ["label", "unit", "isPublic"] as const;

function formValues(body: unknown, fields: readonly string[]): FormValues {
  const values: FormValues = {};
  if (typeof body !== "object" || body === null) return values;
  for (const field of fields) {
    const value = (body as Record<string, unknown>)[field];
    if (typeof value === "string") values[field] = value.slice(0, 200);
  }
  return values;
}

const attributeValues = (attribute: Attribute): FormValues => ({
  label: attribute.label,
  unit: attribute.unit,
  isPublic: attribute.isPublic ? "1" : "",
});

/** "3 imóveis": quantos preencheram o campo. */
const propertiesText = (total: number) => `${total} ${total === 1 ? "imóvel" : "imóveis"}`;

/** "só no painel · 3 imóveis"; curto, para caber ao lado do nome no celular. */
const attributeText = (attribute: Attribute, used: number) =>
  [attribute.isPublic ? "" : "só no painel", used === 0 ? "sem imóvel" : propertiesText(used)]
    .filter(Boolean)
    .join(" · ");

interface FormState {
  values: FormValues;
  errors: FieldErrors;
  notice?: NoticeMessage;
}

export interface AttributesOptions {
  db: Database;
  site: SiteSettings;
}

/**
 * Campos adicionais por tipo de imóvel (/painel/imoveis/campos, ADR-007): a
 * lista e uma página para cada campo, como em Bairros (#274). Só o dono define; dono e assistente preenchem os valores na página do imóvel.
 */
export const attributeRoutes: FastifyPluginAsyncTypebox<AttributesOptions> = async (
  app,
  { db, site },
) => {
  const base = "/painel/imoveis/campos";
  const BACK = { href: base, label: "Campos adicionais" };
  app.addHook("onRequest", requireOwner);

  const send = (reply: FastifyReply, html: JSX.Element) =>
    reply.type("text/html; charset=utf-8").send(html);

  const shellOf = async (reply: FastifyReply) =>
    panelShell(reply.request, reply, (await site.identity()).name);
  const notFound = (reply: FastifyReply) => reply.redirect(`${base}?aviso=nao-encontrado`, 303);

  app.get("/", { schema: { querystring: ListQuery } }, async (request, reply) => {
    const [attributes, usage, shell] = await Promise.all([
      listAttributes(db),
      countAttributeUsage(db),
      shellOf(reply),
    ]);
    return send(
      reply,
      await (
        <PanelPage shell={shell} title="Campos adicionais" current="configuracoes">
          <PanelHead title="Campos adicionais" back={SETTINGS_BACK}>
            {attributes.length === 0 ? (
              ""
            ) : (
              <a class="btn btn-primary" href={`${base}/novo`}>
                <Icon name="plus" />
                Novo campo
              </a>
            )}
          </PanelHead>
          <Notice notice={noticeFor(NOTICES, request.query.aviso)} />
          {attributes.length === 0 ? (
            <div class="empty">
              <span class="ic">
                <Icon name="list" size={28} />
              </span>
              <h2>Nenhum campo adicional ainda.</h2>
              <p>
                Crie o que falta no cadastro de cada tipo de imóvel, como a distância da praia numa
                casa ou a topografia num terreno.
              </p>
              <a class="btn btn-primary" href={`${base}/novo`}>
                <Icon name="plus" />
                Novo campo
              </a>
            </div>
          ) : (
            PROPERTY_TYPES.map((type) => {
              const list = attributes.filter((attribute) => attribute.propertyType === type);
              return list.length === 0 ? (
                ""
              ) : (
                <section class="item-group">
                  <h2>
                    <span safe>{PROPERTY_TYPE_LABELS[type]}</span>{" "}
                    <span class="t2" safe>
                      {String(list.length)}
                    </span>
                  </h2>
                  <ItemList
                    saved={request.query.item}
                    items={list.map((attribute) => ({
                      id: attribute.id,
                      href: `${base}/${attribute.id}`,
                      name: attribute.label,
                      detail: attributeText(attribute, usage.get(attribute.id) ?? 0),
                    }))}
                  />
                </section>
              );
            })
          )}
        </PanelPage>
      ),
    );
  });

  // ── Criar ──────────────────────────────────────────────────────────────────

  async function newPage(reply: FastifyReply, form: FormState = { values: {}, errors: {} }) {
    const shell = await shellOf(reply);
    return send(
      reply,
      await (
        <PanelPage shell={shell} title="Novo campo" current="configuracoes">
          <PanelHead title="Novo campo" back={BACK} />
          <Notice notice={form.notice} />
          <form method="post" action={base} class="box pn-form">
            <CsrfField token={shell.csrf} />
            <NewAttributeFields values={form.values} errors={form.errors} />
            <p class="small t2">
              O tipo e o formato não mudam depois. Até {MAX_ATTRIBUTES_PER_TYPE} campos por tipo de
              imóvel.
            </p>
            <button type="submit" class="btn btn-primary">
              Criar
            </button>
          </form>
        </PanelPage>
      ),
    );
  }

  app.get("/novo", async (_request, reply) => newPage(reply));

  app.post(
    "/",
    { schema: { body: NewAttributeBody }, attachValidation: true },
    async (request, reply) => {
      const values = formValues(request.body, NEW_FIELDS);
      const again = (errors: FieldErrors, notice: NoticeMessage) =>
        newPage(reply.code(400), { values, errors, notice });
      if (request.validationError) return again({}, INVALID_FORM);
      const parsed = parseNewAttribute(values);
      if (!parsed.ok) return again(parsed.errors, FORM_ERROR);
      let id: string;
      try {
        id = await createAttribute(db, parsed.value);
      } catch (error) {
        if (error instanceof DuplicateAttributeError)
          return again({ label: DUPLICATE }, FORM_ERROR);
        if (error instanceof AttributeLimitError) return again({}, err(error.message));
        throw error;
      }
      request.log.info({ propertyType: parsed.value.propertyType }, "catálogo: campo criado");
      return reply.redirect(`${base}?aviso=campo-criado&item=${id}`, 303);
    },
  );

  // ── Página do campo ────────────────────────────────────────────────────────

  async function itemPage(reply: FastifyReply, attribute: Attribute, form?: FormState) {
    const [shell, usage] = await Promise.all([shellOf(reply), countAttributeUsage(db)]);
    const url = `${base}/${attribute.id}`;
    const used = usage.get(attribute.id) ?? 0;
    return send(
      reply,
      await (
        <PanelPage shell={shell} title={attribute.label} current="configuracoes">
          <PanelHead title={attribute.label} back={BACK} />
          <Notice notice={form?.notice} />
          <form method="post" action={url} class="box pn-form">
            <CsrfField token={shell.csrf} />
            <p class="t2" safe>
              {`${PROPERTY_TYPE_LABELS[attribute.propertyType]} · ${ATTRIBUTE_VALUE_TYPE_LABELS[attribute.valueType]} · ${used === 0 ? "nenhum imóvel preencheu" : `preenchido em ${propertiesText(used)}`}`}
            </p>
            <AttributeFields
              valueType={attribute.valueType}
              values={form?.values ?? attributeValues(attribute)}
              errors={form?.errors ?? {}}
            />
            <button type="submit" class="btn btn-primary">
              Salvar
            </button>
          </form>
          <div class="row">
            <a class="btn btn-secondary btn-sm btn-danger-text" href={`${url}/excluir`}>
              <Icon name="trash" size={18} />
              Excluir campo
            </a>
          </div>
        </PanelPage>
      ),
    );
  }

  app.get("/:attributeId", { schema: { params: AttributeParams } }, async (request, reply) => {
    const attribute = await findAttribute(db, request.params.attributeId);
    return attribute ? itemPage(reply, attribute) : notFound(reply);
  });

  app.post(
    "/:attributeId",
    { schema: { params: AttributeParams, body: AttributeBody }, attachValidation: true },
    async (request, reply) => {
      const { attributeId } = request.params;
      const attribute = await findAttribute(db, attributeId);
      if (!attribute) return notFound(reply);
      const values = formValues(request.body, EDIT_FIELDS);
      const again = (errors: FieldErrors, notice: NoticeMessage) =>
        itemPage(reply.code(400), attribute, { values, errors, notice });
      if (request.validationError) return again({}, INVALID_FORM);
      const parsed = parseAttribute(values);
      if (!parsed.ok) return again(parsed.errors, FORM_ERROR);
      // Unidade só se aplica a números.
      const unit = attribute.valueType === "number" ? parsed.value.unit : "";
      try {
        if (!(await updateAttribute(db, attributeId, { ...parsed.value, unit }))) {
          return notFound(reply);
        }
      } catch (error) {
        if (!(error instanceof DuplicateAttributeError)) throw error;
        return again({ label: DUPLICATE }, FORM_ERROR);
      }
      return reply.redirect(`${base}?item=${attributeId}#${itemAnchor(attributeId)}`, 303);
    },
  );

  // ── Excluir ────────────────────────────────────────────────────────────────

  app.get(
    "/:attributeId/excluir",
    { schema: { params: AttributeParams } },
    async (request, reply) => {
      const attribute = await findAttribute(db, request.params.attributeId);
      if (!attribute) return notFound(reply);
      const [shell, usage] = await Promise.all([shellOf(reply), countAttributeUsage(db)]);
      const used = usage.get(attribute.id) ?? 0;
      const url = `${base}/${attribute.id}`;
      return send(
        reply,
        await (
          <PanelPage shell={shell} title="Excluir campo" current="configuracoes">
            {used > 0 ? (
              <section class="box stack confirm">
                <h1 safe>{`${attribute.label} está preenchido em ${propertiesText(used)}`}</h1>
                <p>
                  Só dá para excluir um campo sem valores.{" "}
                  {attribute.isPublic
                    ? "Para tirá-lo dos anúncios, desmarque “Mostrar no site”."
                    : "Ele já não aparece no site."}
                </p>
                <div class="dlg-acts">
                  <a class="btn btn-primary" href={url}>
                    Voltar ao campo
                  </a>
                </div>
              </section>
            ) : (
              <ConfirmContent
                title={`Excluir o campo ${attribute.label}?`}
                text="Nenhum imóvel preencheu este campo. Ele sai do cadastro deste tipo de imóvel. Não dá para desfazer."
                action={`${url}/excluir`}
                csrf={shell.csrf}
                cancelHref={url}
              />
            )}
          </PanelPage>
        ),
      );
    },
  );

  app.post(
    "/:attributeId/excluir",
    { schema: { params: AttributeParams, body: CsrfBody } },
    async (request, reply) => {
      const { attributeId } = request.params;
      const result = await deleteAttribute(db, attributeId);
      // Foi preenchido no meio do caminho: a página de exclusão explica a saída.
      if (result === "in-use") return reply.redirect(`${base}/${attributeId}/excluir`, 303);
      if (result === "not-found") return notFound(reply);
      request.log.info("catálogo: campo excluído");
      return reply.redirect(`${base}?aviso=campo-excluido`, 303);
    },
  );
};
