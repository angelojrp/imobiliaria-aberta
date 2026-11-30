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
import { CsrfField, Notice, Section } from "../../views/forms.js";
import {
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
} from "../../views/panel.js";
import { requireOwner } from "./context.js";

const NOTICES: Record<string, string> = {
  "campo-criado": "Campo criado. Preencha o valor na página de cada imóvel desse tipo.",
  "campo-salvo": "Campo salvo.",
  "campo-excluido": "Campo excluído.",
  "campo-em-uso":
    "O campo já tem valores em imóveis e não pode ser excluído. Desmarque “Mostrar no site” para ocultá-lo.",
  "nao-encontrado": "Campo não encontrado.",
};

const FORM_ERROR = "Confira os campos destacados.";
const INVALID_FORM = "Não foi possível ler o formulário. Confira os dados e tente de novo.";
const DUPLICATE = "Já existe um campo com esse nome para esse tipo de imóvel.";

const NoticeQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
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

interface PageState {
  notice?: string | undefined;
  create?: { values: FormValues; errors: FieldErrors };
  edit?: { attributeId: string; values: FormValues; errors: FieldErrors };
}

export interface AttributesOptions {
  db: Database;
  site: SiteSettings;
}

/**
 * Campos adicionais por tipo de imóvel (/painel/imoveis/campos, ADR-007). Só o
 * dono define os campos; dono e assistente preenchem os valores na página do imóvel.
 */
export const attributeRoutes: FastifyPluginAsyncTypebox<AttributesOptions> = async (
  app,
  { db, site },
) => {
  const base = "/painel/imoveis/campos";
  app.addHook("onRequest", requireOwner);

  const send = (reply: FastifyReply, html: JSX.Element) =>
    reply.type("text/html; charset=utf-8").send(html);

  async function page(reply: FastifyReply, state: PageState) {
    const [attributes, usage, identity] = await Promise.all([
      listAttributes(db),
      countAttributeUsage(db),
      site.identity(),
    ]);
    const create = state.create ?? { values: {}, errors: {} };
    const shell = panelShell(reply.request, reply, identity.name);
    const csrf = shell.csrf;
    return (
      <PanelPage shell={shell} title="Campos adicionais" current="campos">
        <PanelHead title="Campos adicionais" back={{ href: "/painel/imoveis", label: "Imóveis" }} />
        <Notice message={state.notice} />
        <p class="t2">
          Acrescente informações próprias de cada tipo de imóvel, como a distância da praia. Os
          campos comuns do cadastro não mudam. Um campo só aparece no site se “Mostrar no site”
          estiver marcado e o valor estiver preenchido.
        </p>
        <Section title="Novo campo">
          <form method="post" action={base} class="pn-form">
            <CsrfField token={csrf} />
            <NewAttributeFields values={create.values} errors={create.errors} />
            <p>
              <small>
                Até {MAX_ATTRIBUTES_PER_TYPE} campos por tipo de imóvel. O tipo e o formato não
                mudam depois.
              </small>
            </p>
            <button type="submit" class="btn btn-primary">
              Criar campo
            </button>
          </form>
        </Section>
        {PROPERTY_TYPES.map((type) => {
          const list = attributes.filter((attribute) => attribute.propertyType === type);
          return (
            <Section title={PROPERTY_TYPE_LABELS[type]}>
              {list.length === 0 ? <p>Nenhum campo adicional.</p> : ""}
              {list.map((attribute) => {
                const edit =
                  state.edit?.attributeId === attribute.id
                    ? state.edit
                    : { values: attributeValues(attribute), errors: {} };
                const used = usage.get(attribute.id) ?? 0;
                const url = `${base}/${attribute.id}`;
                return (
                  <article class="offer">
                    <h3 safe>{attribute.label}</h3>
                    <p safe>
                      {`${ATTRIBUTE_VALUE_TYPE_LABELS[attribute.valueType]} · ${attribute.isPublic ? "aparece no site" : "só no painel"} · preenchido em ${used} ${used === 1 ? "imóvel" : "imóveis"}`}
                    </p>
                    <form method="post" action={url} class="pn-form">
                      <CsrfField token={csrf} />
                      <AttributeFields
                        valueType={attribute.valueType}
                        values={edit.values}
                        errors={edit.errors}
                      />
                      <button type="submit" class="btn btn-secondary btn-sm">
                        Salvar campo
                      </button>
                    </form>
                    {used === 0 ? (
                      <ConfirmLink
                        href={`${url}/excluir`}
                        action={`${url}/excluir`}
                        csrf={csrf}
                        message={`Excluir o campo ${attribute.label}?`}
                        label="Excluir campo"
                      />
                    ) : (
                      ""
                    )}
                  </article>
                );
              })}
            </Section>
          );
        })}
      </PanelPage>
    );
  }

  app.get("/", { schema: { querystring: NoticeQuery } }, async (request, reply) => {
    const notice = request.query.aviso ? NOTICES[request.query.aviso] : undefined;
    return send(reply, await page(reply, { notice }));
  });

  const rerender = async (reply: FastifyReply, state: PageState) =>
    send(reply.code(400), await page(reply, state));

  app.post(
    "/",
    { schema: { body: NewAttributeBody }, attachValidation: true },
    async (request, reply) => {
      const values = formValues(request.body, NEW_FIELDS);
      if (request.validationError) {
        return rerender(reply, { notice: INVALID_FORM, create: { values, errors: {} } });
      }
      const parsed = parseNewAttribute(values);
      if (!parsed.ok) {
        return rerender(reply, { notice: FORM_ERROR, create: { values, errors: parsed.errors } });
      }
      try {
        await createAttribute(db, parsed.value);
      } catch (error) {
        if (error instanceof DuplicateAttributeError) {
          return rerender(reply, {
            notice: FORM_ERROR,
            create: { values, errors: { label: DUPLICATE } },
          });
        }
        if (error instanceof AttributeLimitError) {
          return rerender(reply, { notice: error.message, create: { values, errors: {} } });
        }
        throw error;
      }
      request.log.info({ propertyType: parsed.value.propertyType }, "catálogo: campo criado");
      return reply.redirect(`${base}?aviso=campo-criado`, 303);
    },
  );

  app.post(
    "/:attributeId",
    { schema: { params: AttributeParams, body: AttributeBody }, attachValidation: true },
    async (request, reply) => {
      const { attributeId } = request.params;
      const values = formValues(request.body, EDIT_FIELDS);
      if (request.validationError) {
        return rerender(reply, { notice: INVALID_FORM, edit: { attributeId, values, errors: {} } });
      }
      const parsed = parseAttribute(values);
      if (!parsed.ok) {
        return rerender(reply, {
          notice: FORM_ERROR,
          edit: { attributeId, values, errors: parsed.errors },
        });
      }
      const attribute = await findAttribute(db, attributeId);
      if (!attribute) return reply.redirect(`${base}?aviso=nao-encontrado`, 303);
      // Unidade só se aplica a números.
      const unit = attribute.valueType === "number" ? parsed.value.unit : "";
      try {
        if (!(await updateAttribute(db, attributeId, { ...parsed.value, unit }))) {
          return reply.redirect(`${base}?aviso=nao-encontrado`, 303);
        }
      } catch (error) {
        if (!(error instanceof DuplicateAttributeError)) throw error;
        return rerender(reply, {
          notice: FORM_ERROR,
          edit: { attributeId, values, errors: { label: DUPLICATE } },
        });
      }
      return reply.redirect(`${base}?aviso=campo-salvo`, 303);
    },
  );

  // Confirmação antes de excluir, para quem navega sem JavaScript (com ele, um <dialog>).
  app.get(
    "/:attributeId/excluir",
    { schema: { params: AttributeParams } },
    async (request, reply) => {
      const attribute = (await listAttributes(db)).find(
        (item) => item.id === request.params.attributeId,
      );
      if (!attribute) return reply.redirect(`${base}?aviso=nao-encontrado`, 303);
      const shell = panelShell(request, reply, (await site.identity()).name);
      return send(
        reply,
        await (
          <PanelPage shell={shell} title="Excluir campo" current="campos">
            <ConfirmContent
              title={`Excluir o campo ${attribute.label}?`}
              text="O campo sai do cadastro deste tipo de imóvel. Só campos sem valores podem ser excluídos."
              action={`${base}/${attribute.id}/excluir`}
              csrf={shell.csrf}
              cancelHref={base}
            />
          </PanelPage>
        ),
      );
    },
  );

  app.post(
    "/:attributeId/excluir",
    { schema: { params: AttributeParams, body: CsrfBody } },
    async (request, reply) => {
      const result = await deleteAttribute(db, request.params.attributeId);
      const aviso =
        result === "deleted"
          ? "campo-excluido"
          : result === "in-use"
            ? "campo-em-uso"
            : "nao-encontrado";
      if (result === "deleted") request.log.info("catálogo: campo excluído");
      return reply.redirect(`${base}?aviso=${aviso}`, 303);
    },
  );
};
