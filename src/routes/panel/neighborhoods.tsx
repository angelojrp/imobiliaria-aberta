import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import {
  type FieldErrors,
  type FormValues,
  NeighborhoodBody,
  NewNeighborhoodBody,
  parseNeighborhood,
  parseNewNeighborhood,
} from "../../catalog/forms.js";
import {
  countNeighborhoodUsage,
  createNeighborhood,
  DuplicateNeighborhoodError,
  deleteNeighborhood,
  findNeighborhood,
  listNeighborhoods,
  type NeighborhoodWithCity,
  updateNeighborhood,
} from "../../catalog/neighborhoods.js";
import {
  cityLabel,
  findCity,
  listCities,
  listStates,
  parseCityCode,
} from "../../catalog/places.js";
import type { Database } from "../../db/client.js";
import { neighborhoodPath } from "../../seo/sitemap.js";
import type { SiteSettings } from "../../site/settings.js";
import { CityFields, NeighborhoodFields } from "../../views/catalog.js";
import { CsrfField, Notice, Section } from "../../views/forms.js";
import {
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
  SETTINGS_BACK,
} from "../../views/panel.js";
import { assetUrl } from "../assets.js";
import { requireOwner } from "./context.js";

const NOTICES: Record<string, string> = {
  "bairro-criado": "Bairro criado. Ele já aparece na lista do cadastro do imóvel.",
  "bairro-salvo": "Bairro salvo.",
  "bairro-excluido": "Bairro excluído.",
  "bairro-em-uso":
    "O bairro tem imóveis e não pode ser excluído. Troque o bairro desses imóveis antes.",
  "nao-encontrado": "Bairro não encontrado.",
};

const FORM_ERROR = "Confira os campos destacados.";
const INVALID_FORM = "Não foi possível ler o formulário. Confira os dados e tente de novo.";
const DUPLICATE = "Esse bairro já está na lista deste município.";
const CITY_SCRIPTS = [assetUrl("/assets/municipios.js")];

const NoticeQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const NeighborhoodParams = Type.Object(
  { neighborhoodId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

const NEW_FIELDS = ["state", "cityCode", "name", "description"] as const;
const EDIT_FIELDS = ["name", "description"] as const;

function formValues(body: unknown, fields: readonly string[]): FormValues {
  const values: FormValues = {};
  if (typeof body !== "object" || body === null) return values;
  for (const field of fields) {
    const value = (body as Record<string, unknown>)[field];
    if (typeof value === "string") values[field] = value.slice(0, 1200);
  }
  return values;
}

const neighborhoodValues = (item: NeighborhoodWithCity): FormValues => ({
  name: item.name,
  description: item.description,
});

interface PageState {
  notice?: string | undefined;
  create?: { values: FormValues; errors: FieldErrors };
  edit?: { neighborhoodId: string; values: FormValues; errors: FieldErrors };
}

export interface NeighborhoodPanelOptions {
  db: Database;
  site: SiteSettings;
}

/**
 * Bairros e localidades (/painel/imoveis/bairros, #176): a lista que o dono
 * mantém, por município, com um texto curto de cada bairro. Dono, assistente e
 * corretor escolhem o bairro do imóvel nessa lista; só o dono a muda.
 */
export const neighborhoodPanelRoutes: FastifyPluginAsyncTypebox<NeighborhoodPanelOptions> = async (
  app,
  { db, site },
) => {
  const base = "/painel/imoveis/bairros";
  app.addHook("onRequest", requireOwner);

  const send = (reply: FastifyReply, html: JSX.Element) =>
    reply.type("text/html; charset=utf-8").send(html);

  async function page(reply: FastifyReply, state: PageState) {
    const identity = await site.identity();
    const create = state.create ?? {
      values: identity.defaultState ? { state: identity.defaultState } : {},
      errors: {},
    };
    const [list, usage, states, cities] = await Promise.all([
      listNeighborhoods(db),
      countNeighborhoodUsage(db),
      listStates(db),
      listCities(db, create.values.state ?? ""),
    ]);
    const shell = panelShell(reply.request, reply, identity.name);
    const csrf = shell.csrf;
    const groups = new Map<string, NeighborhoodWithCity[]>();
    for (const item of list) {
      const label = cityLabel(item.city);
      groups.set(label, [...(groups.get(label) ?? []), item]);
    }
    return (
      <PanelPage shell={shell} title="Bairros" current="configuracoes" scripts={CITY_SCRIPTS}>
        <PanelHead title="Bairros e localidades" back={SETTINGS_BACK} />
        <Notice message={state.notice} />
        <p class="t2">
          O cadastro do imóvel escolhe o bairro nesta lista. Cada bairro com imóvel no ar ganha uma
          página no site, com o texto que você escrever aqui. Só entram os imóveis cujo anúncio
          mostra o bairro.
        </p>
        <Section title="Novo bairro">
          <form method="post" action={base} class="pn-form">
            <CsrfField token={csrf} />
            <CityFields values={create.values} errors={create.errors} places={{ states, cities }} />
            <NeighborhoodFields values={create.values} errors={create.errors} />
            <p>
              <small>O município não muda depois. O endereço da página acompanha o nome.</small>
            </p>
            <button type="submit" class="btn btn-primary">
              Criar bairro
            </button>
          </form>
        </Section>
        {list.length === 0 ? (
          <Section title="Lista">
            <p>Nenhum bairro cadastrado.</p>
          </Section>
        ) : (
          ""
        )}
        {[...groups].map(([label, items]) => (
          <Section title={label}>
            {items.map((item) => {
              const edit =
                state.edit?.neighborhoodId === item.id
                  ? state.edit
                  : { values: neighborhoodValues(item), errors: {} };
              const used = usage.get(item.id) ?? 0;
              const url = `${base}/${item.id}`;
              return (
                <article class="offer">
                  <h3 safe>{item.name}</h3>
                  <p class="small t2" safe>
                    {`${used} ${used === 1 ? "imóvel" : "imóveis"} · página ${neighborhoodPath(item.slug)}`}
                  </p>
                  <form method="post" action={url} class="pn-form">
                    <CsrfField token={csrf} />
                    <NeighborhoodFields values={edit.values} errors={edit.errors} />
                    <button type="submit" class="btn btn-secondary btn-sm">
                      Salvar bairro
                    </button>
                  </form>
                  {used === 0 ? (
                    <ConfirmLink
                      href={`${url}/excluir`}
                      action={`${url}/excluir`}
                      csrf={csrf}
                      message={`Excluir o bairro ${item.name}?`}
                      label="Excluir bairro"
                    />
                  ) : (
                    ""
                  )}
                </article>
              );
            })}
          </Section>
        ))}
      </PanelPage>
    );
  }

  app.get("/", { schema: { querystring: NoticeQuery } }, async (request, reply) => {
    const notice = request.query.aviso ? NOTICES[request.query.aviso] : undefined;
    return send(reply, await page(reply, { notice }));
  });

  const rerender = async (reply: FastifyReply, state: PageState, code = 400) =>
    send(reply.code(code), await page(reply, state));

  app.post(
    "/",
    { schema: { body: NewNeighborhoodBody }, attachValidation: true },
    async (request, reply) => {
      const values = formValues(request.body, NEW_FIELDS);
      if (request.validationError) {
        return rerender(reply, { notice: INVALID_FORM, create: { values, errors: {} } });
      }
      // "Atualizar municípios" sem JavaScript: só remonta a tela com a lista da UF.
      if (request.body.acao === "municipios") {
        return rerender(reply, { create: { values, errors: {} } }, 200);
      }
      const parsed = parseNewNeighborhood(
        values,
        await findCity(db, parseCityCode(values.cityCode)),
      );
      if (!parsed.ok) {
        return rerender(reply, { notice: FORM_ERROR, create: { values, errors: parsed.errors } });
      }
      const { city, ...input } = parsed.value;
      try {
        await createNeighborhood(db, city, input);
      } catch (error) {
        if (!(error instanceof DuplicateNeighborhoodError)) throw error;
        return rerender(reply, {
          notice: FORM_ERROR,
          create: { values, errors: { name: DUPLICATE } },
        });
      }
      request.log.info("catálogo: bairro criado");
      return reply.redirect(`${base}?aviso=bairro-criado`, 303);
    },
  );

  app.post(
    "/:neighborhoodId",
    { schema: { params: NeighborhoodParams, body: NeighborhoodBody }, attachValidation: true },
    async (request, reply) => {
      const { neighborhoodId } = request.params;
      const values = formValues(request.body, EDIT_FIELDS);
      if (request.validationError) {
        return rerender(reply, {
          notice: INVALID_FORM,
          edit: { neighborhoodId, values, errors: {} },
        });
      }
      const parsed = parseNeighborhood(values);
      if (!parsed.ok) {
        return rerender(reply, {
          notice: FORM_ERROR,
          edit: { neighborhoodId, values, errors: parsed.errors },
        });
      }
      try {
        if (!(await updateNeighborhood(db, neighborhoodId, parsed.value))) {
          return reply.redirect(`${base}?aviso=nao-encontrado`, 303);
        }
      } catch (error) {
        if (!(error instanceof DuplicateNeighborhoodError)) throw error;
        return rerender(reply, {
          notice: FORM_ERROR,
          edit: { neighborhoodId, values, errors: { name: DUPLICATE } },
        });
      }
      return reply.redirect(`${base}?aviso=bairro-salvo`, 303);
    },
  );

  // Confirmação antes de excluir, para quem navega sem JavaScript (com ele, um <dialog>).
  app.get(
    "/:neighborhoodId/excluir",
    { schema: { params: NeighborhoodParams } },
    async (request, reply) => {
      const item = await findNeighborhood(db, request.params.neighborhoodId);
      if (!item) return reply.redirect(`${base}?aviso=nao-encontrado`, 303);
      const shell = panelShell(request, reply, (await site.identity()).name);
      return send(
        reply,
        await (
          <PanelPage shell={shell} title="Excluir bairro" current="configuracoes">
            <ConfirmContent
              title={`Excluir o bairro ${item.name}?`}
              text="O bairro sai da lista. Só bairros sem imóveis podem ser excluídos."
              action={`${base}/${item.id}/excluir`}
              csrf={shell.csrf}
              cancelHref={base}
            />
          </PanelPage>
        ),
      );
    },
  );

  app.post(
    "/:neighborhoodId/excluir",
    { schema: { params: NeighborhoodParams, body: CsrfBody } },
    async (request, reply) => {
      const result = await deleteNeighborhood(db, request.params.neighborhoodId);
      const aviso =
        result === "deleted"
          ? "bairro-excluido"
          : result === "in-use"
            ? "bairro-em-uso"
            : "nao-encontrado";
      if (result === "deleted") request.log.info("catálogo: bairro excluído");
      return reply.redirect(`${base}?aviso=${aviso}`, 303);
    },
  );
};
