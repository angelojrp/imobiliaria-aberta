import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { FieldErrors, FormValues } from "../../catalog/forms.js";
import {
  formatPrice,
  OFFER_PURPOSE_LABELS,
  OFFER_PURPOSES,
  PROPERTY_TYPE_LABELS,
  PROPERTY_TYPES,
} from "../../catalog/model.js";
import {
  findNeighborhood,
  listNeighborhoods,
  type NeighborhoodWithCity,
} from "../../catalog/neighborhoods.js";
import {
  cityLabel,
  findCity,
  listCities,
  listStates,
  parseCityCode,
} from "../../catalog/places.js";
import type { Database } from "../../db/client.js";
import {
  createDemand,
  type DemandListItem,
  findDemand,
  listDemands,
  setDemandStatus,
  updateDemand,
} from "../../demands/demands.js";
import { DEMAND_FIELDS, DemandBody, demandValues, parseDemand } from "../../demands/forms.js";
import {
  DEMAND_CLIENT_CONTACT_MAX,
  DEMAND_CLIENT_NAME_MAX,
  DEMAND_NOTES_MAX,
  DEMAND_VISIBILITIES,
  DEMAND_VISIBILITY_LABELS,
  type DemandStatus,
} from "../../demands/model.js";
import type { SiteSettings } from "../../site/settings.js";
import { CityFields } from "../../views/catalog.js";
import { ActionButton, CsrfField, formatDate, Notice, Section } from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { Chip, PanelHead, PanelPage, panelShell } from "../../views/panel.js";
import { assetUrl } from "../assets.js";
import { catalogActorOf } from "./context.js";

/** Avisos por código fixo; nunca refletidos da URL. */
const NOTICES: Record<string, string> = {
  "demanda-criada": "Demanda cadastrada.",
  "demanda-salva": "Demanda salva.",
  "demanda-encerrada": "Demanda encerrada. Ela não é mais compartilhada.",
  "demanda-reaberta": "Demanda reaberta.",
  "nao-encontrada": "Demanda não encontrada.",
};

const FORM_ERROR = "Confira os campos destacados.";
const INVALID_FORM = "Não foi possível ler o formulário. Confira os dados e tente de novo.";
const CITY_SCRIPTS = [assetUrl("/assets/municipios.js")];

/** Filtro da lista: ativas (padrão), encerradas ou todas. */
const LIST_FILTERS = {
  ativas: "active",
  encerradas: "closed",
  todas: undefined,
} as const satisfies Record<string, DemandStatus | undefined>;
type ListFilter = keyof typeof LIST_FILTERS;

const ListQuery = Type.Object(
  {
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    estado: Type.Optional(Type.String({ maxLength: 20 })),
  },
  { additionalProperties: false },
);
const DemandParams = Type.Object(
  { demandId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const NoticeQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

function formValues(body: unknown): FormValues {
  const values: FormValues = {};
  if (typeof body !== "object" || body === null) return values;
  for (const field of DEMAND_FIELDS) {
    const value = (body as Record<string, unknown>)[field];
    if (typeof value === "string") values[field] = value.slice(0, DEMAND_NOTES_MAX * 2);
  }
  return values;
}

/** "Até R$ 500.000,00", "A partir de R$ 2.000,00/mês", "Sem faixa de preço". */
export function priceRangeText(item: {
  purpose: "sale" | "rent";
  minPriceCents: number | null;
  maxPriceCents: number | null;
}): string {
  const unit = item.purpose === "rent" ? "/mês" : "";
  const min = item.minPriceCents === null ? null : `${formatPrice(item.minPriceCents)}${unit}`;
  const max = item.maxPriceCents === null ? null : `${formatPrice(item.maxPriceCents)}${unit}`;
  if (min && max) return `De ${min} a ${max}`;
  if (max) return `Até ${max}`;
  if (min) return `A partir de ${min}`;
  return "Sem faixa de preço";
}

function demandTitle(item: DemandListItem): string {
  const type = item.propertyType ? PROPERTY_TYPE_LABELS[item.propertyType] : "Qualquer tipo";
  const purpose = item.purpose === "sale" ? "Compra" : "Aluguel";
  return `${purpose} · ${type}`;
}

function regionText(item: DemandListItem): string {
  const city = cityLabel({ name: item.cityName, stateCode: item.stateCode });
  return item.neighborhoodName ? `${item.neighborhoodName}, ${city}` : city;
}

function StatusChip({ status }: { status: DemandStatus }): JSX.Element {
  return status === "active" ? (
    <Chip tone="ok" icon="check-circle">
      Ativa
    </Chip>
  ) : (
    <Chip tone="line" icon="x-circle">
      Encerrada
    </Chip>
  );
}

function VisibilityChip({ shared }: { shared: boolean }): JSX.Element {
  return shared ? (
    <Chip tone="brand" icon="share">
      Pode ir ao marketplace
    </Chip>
  ) : (
    <Chip tone="neutral" icon="eye-off">
      Só no painel
    </Chip>
  );
}

function FieldError({ name, errors }: { name: string; errors: FieldErrors }): JSX.Element {
  const message = errors[name];
  if (!message) return "";
  return (
    <span id={`erro-${name}`} class="field-error" safe>
      {message}
    </span>
  );
}

const invalid = (errors: FieldErrors, name: string) => (errors[name] ? "true" : undefined);
const describedBy = (errors: FieldErrors, name: string) =>
  errors[name] ? `erro-${name}` : undefined;

function TextField({
  name,
  label,
  values,
  errors,
  maxlength,
  hint,
  inputmode,
}: {
  name: string;
  label: string;
  values: FormValues;
  errors: FieldErrors;
  maxlength: number;
  hint?: string;
  inputmode?: "decimal";
}): JSX.Element {
  return (
    <p>
      <label>
        <span safe>{label}</span>{" "}
        <input
          name={name}
          value={values[name] ?? ""}
          maxlength={maxlength}
          inputmode={inputmode}
          aria-invalid={invalid(errors, name)}
          aria-describedby={describedBy(errors, name)}
        />
      </label>
      {hint ? <small safe> {hint}</small> : ""} <FieldError name={name} errors={errors} />
    </p>
  );
}

/** Campos da demanda, comuns ao cadastro e à edição. */
function DemandFields({
  values,
  errors,
  places,
}: {
  values: FormValues;
  errors: FieldErrors;
  places: {
    states: Awaited<ReturnType<typeof listStates>>;
    cities: Awaited<ReturnType<typeof listCities>>;
    neighborhoods: NeighborhoodWithCity[];
  };
}): JSX.Element {
  const cityCode = values.cityCode ?? "";
  const neighborhoods = places.neighborhoods.filter((item) => String(item.cityCode) === cityCode);
  return (
    <>
      <fieldset>
        <legend>O que o cliente procura</legend>
        <p>
          <label>
            Finalidade{" "}
            <select
              name="purpose"
              required
              aria-invalid={invalid(errors, "purpose")}
              aria-describedby={describedBy(errors, "purpose")}
            >
              <option value="">Escolha…</option>
              {OFFER_PURPOSES.map((purpose) => (
                <option value={purpose} selected={values.purpose === purpose} safe>
                  {purpose === "sale" ? "Compra" : OFFER_PURPOSE_LABELS[purpose]}
                </option>
              ))}
            </select>
          </label>{" "}
          <FieldError name="purpose" errors={errors} />
        </p>
        <p>
          <label>
            Tipo de imóvel{" "}
            <select
              name="propertyType"
              aria-invalid={invalid(errors, "propertyType")}
              aria-describedby={describedBy(errors, "propertyType")}
            >
              <option value="">Qualquer tipo</option>
              {PROPERTY_TYPES.map((type) => (
                <option value={type} selected={values.propertyType === type} safe>
                  {PROPERTY_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
          </label>{" "}
          <FieldError name="propertyType" errors={errors} />
        </p>
        <TextField
          name="minPrice"
          label="Valor mínimo (R$)"
          values={values}
          errors={errors}
          maxlength={30}
          inputmode="decimal"
          hint="Opcional. Na compra, o valor total; no aluguel, por mês."
        />
        <TextField
          name="maxPrice"
          label="Valor máximo (R$)"
          values={values}
          errors={errors}
          maxlength={30}
          inputmode="decimal"
          hint="Opcional."
        />
      </fieldset>
      <fieldset>
        <legend>Região</legend>
        <CityFields values={values} errors={errors} places={places} />
        <p>
          <label>
            Bairro ou localidade{" "}
            <select
              name="neighborhoodId"
              aria-invalid={invalid(errors, "neighborhoodId")}
              aria-describedby={describedBy(errors, "neighborhoodId")}
            >
              <option value="">Qualquer bairro</option>
              {neighborhoods.map((item) => (
                <option value={item.id} selected={values.neighborhoodId === item.id} safe>
                  {item.name}
                </option>
              ))}
            </select>
          </label>{" "}
          <small>
            Opcional. Mostra os bairros do município escolhido; troque o município e toque em
            Atualizar municípios para ver os outros.
          </small>{" "}
          <FieldError name="neighborhoodId" errors={errors} />
        </p>
      </fieldset>
      <fieldset>
        <legend>Cliente (só no painel)</legend>
        <TextField
          name="clientName"
          label="Nome"
          values={values}
          errors={errors}
          maxlength={DEMAND_CLIENT_NAME_MAX}
          hint="Opcional."
        />
        <TextField
          name="clientContact"
          label="Contato"
          values={values}
          errors={errors}
          maxlength={DEMAND_CLIENT_CONTACT_MAX}
          hint="Opcional. Telefone ou e-mail."
        />
        <p>
          <label>
            Observações{" "}
            <textarea
              name="notes"
              rows="4"
              maxlength={DEMAND_NOTES_MAX}
              aria-invalid={invalid(errors, "notes")}
              aria-describedby={describedBy(errors, "notes")}
              safe
            >
              {values.notes ?? ""}
            </textarea>
          </label>{" "}
          <FieldError name="notes" errors={errors} />
        </p>
      </fieldset>
      <fieldset aria-describedby={describedBy(errors, "visibility")}>
        <legend>Onde a demanda pode aparecer</legend>
        {DEMAND_VISIBILITIES.map((visibility) => (
          <label class="check">
            <input
              type="radio"
              name="visibility"
              value={visibility}
              required
              checked={values.visibility === visibility}
            />{" "}
            <span safe>{DEMAND_VISIBILITY_LABELS[visibility]}</span>
          </label>
        ))}
        <p>
          <small>
            O nome, o contato e as observações nunca saem do painel. Com o marketplace, vão só a
            finalidade, o tipo, a região e a faixa de preço, enquanto a demanda estiver ativa e o
            marketplace estiver conectado pelo dono.
          </small>{" "}
          <FieldError name="visibility" errors={errors} />
        </p>
      </fieldset>
    </>
  );
}

export interface DemandPanelOptions {
  db: Database;
  site: SiteSettings;
}

/**
 * Demandas de compra ou aluguel (/painel/demandas, #28). Todos os papéis
 * cadastram; o corretor (#139) vê e muda só as que cadastrou, e a de outro
 * responde 404, como a inexistente. Não há exclusão: a demanda é encerrada.
 */
export const demandPanelRoutes: FastifyPluginAsyncTypebox<DemandPanelOptions> = async (
  app,
  { db, site },
) => {
  const base = "/painel/demandas";

  const send = (reply: FastifyReply, html: JSX.Element) =>
    reply.type("text/html; charset=utf-8").send(html);

  async function places(values: FormValues) {
    const [states, cities, neighborhoods] = await Promise.all([
      listStates(db),
      listCities(db, values.state ?? ""),
      listNeighborhoods(db),
    ]);
    return { states, cities, neighborhoods };
  }

  async function formPage(
    request: FastifyRequest,
    reply: FastifyReply,
    form: {
      demandId?: string;
      status?: DemandStatus;
      values: FormValues;
      errors: FieldErrors;
      notice?: string | undefined;
    },
  ) {
    const identity = await site.identity();
    const shell = panelShell(request, reply, identity.name);
    const editing = form.demandId !== undefined;
    const action = editing ? `${base}/${form.demandId}` : base;
    const title = editing ? "Editar demanda" : "Nova demanda";
    return (
      <PanelPage shell={shell} title={title} current="demandas" scripts={CITY_SCRIPTS}>
        <PanelHead title={title} back={{ href: base, label: "Demandas" }} />
        <Notice message={form.notice} />
        {form.errors && Object.keys(form.errors).length > 0 ? (
          <div class="alert alert-err" role="alert">
            <Icon name="x-circle" />
            <span>{FORM_ERROR}</span>
          </div>
        ) : (
          ""
        )}
        {form.status ? (
          <p class="row">
            <StatusChip status={form.status} />
          </p>
        ) : (
          ""
        )}
        <form method="post" action={action} class="box pn-form">
          <CsrfField token={shell.csrf} />
          <DemandFields
            values={form.values}
            errors={form.errors}
            places={await places(form.values)}
          />
          <button type="submit" class="btn btn-primary">
            {editing ? "Salvar demanda" : "Cadastrar demanda"}
          </button>
        </form>
        {editing && form.status ? (
          <Section title={form.status === "active" ? "Encerrar" : "Reabrir"}>
            {form.status === "active" ? (
              <>
                <p class="small t2">
                  Encerre quando o cliente fechar negócio ou desistir. A demanda sai de qualquer
                  compartilhamento e continua no painel, em Encerradas.
                </p>
                <ActionButton
                  action={`${action}/encerrar`}
                  csrf={shell.csrf}
                  label="Encerrar demanda"
                />
              </>
            ) : (
              <>
                <p class="small t2">Reabrir volta a demanda para a lista de ativas.</p>
                <ActionButton
                  action={`${action}/reabrir`}
                  csrf={shell.csrf}
                  label="Reabrir demanda"
                />
              </>
            )}
          </Section>
        ) : (
          ""
        )}
      </PanelPage>
    );
  }

  /** Demanda inexistente ou de outro corretor: 404, a mesma resposta nos dois casos. */
  const hiddenDemand = async (request: FastifyRequest, reply: FastifyReply) => {
    const shell = panelShell(request, reply, (await site.identity()).name);
    return send(
      reply.code(404),
      await (
        <PanelPage shell={shell} title="Demanda não encontrada" current="demandas">
          <PanelHead title="Demanda não encontrada" back={{ href: base, label: "Demandas" }} />
          <p>Esta demanda não existe ou não está entre as suas.</p>
        </PanelPage>
      ),
    );
  };

  app.get("/", { schema: { querystring: ListQuery } }, async (request, reply) => {
    const actor = catalogActorOf(request);
    const raw = request.query.estado ?? "ativas";
    const filter: ListFilter = Object.hasOwn(LIST_FILTERS, raw) ? (raw as ListFilter) : "ativas";
    const code = request.query.aviso;
    const notice = code && Object.hasOwn(NOTICES, code) ? NOTICES[code] : undefined;
    const [identity, items] = await Promise.all([
      site.identity(),
      listDemands(db, actor, LIST_FILTERS[filter]),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const tabs: { id: ListFilter; label: string }[] = [
      { id: "ativas", label: "Ativas" },
      { id: "encerradas", label: "Encerradas" },
      { id: "todas", label: "Todas" },
    ];
    const html = (
      <PanelPage shell={shell} title="Demandas" current="demandas">
        <PanelHead title="Demandas">
          <a class="btn btn-primary" href={`${base}/nova`}>
            <Icon name="plus" />
            Nova demanda
          </a>
        </PanelHead>
        <Notice message={notice} />
        <p class="t2">
          Registre o que cada cliente procura para comprar ou alugar: tipo, região e faixa de preço.
          Encerre a demanda quando ela for atendida.
        </p>
        <nav class="tabs" aria-label="Filtrar demandas">
          {tabs.map((tab) =>
            tab.id === filter ? (
              <a class="tab" href={`${base}?estado=${tab.id}`} aria-current="page" safe>
                {tab.label}
              </a>
            ) : (
              <a class="tab" href={`${base}?estado=${tab.id}`} safe>
                {tab.label}
              </a>
            ),
          )}
        </nav>
        {items.length === 0 ? (
          <div class="empty">
            <p>Nenhuma demanda nesta lista.</p>
          </div>
        ) : (
          <div class="stack">
            {items.map((item) => (
              <article class="box offer" data-demand={item.id}>
                <div class="offer-h">
                  <h2>
                    <a href={`${base}/${item.id}`} safe>
                      {demandTitle(item)}
                    </a>
                  </h2>
                  <div class="row">
                    <StatusChip status={item.status} />
                    <VisibilityChip shared={item.visibility === "marketplace"} />
                  </div>
                </div>
                <p class="small t2" safe>
                  {`${regionText(item)} · ${priceRangeText(item)}`}
                </p>
                <p class="small t2" safe>
                  {[
                    item.clientName || "Cliente sem nome",
                    item.clientContact,
                    `alterada em ${formatDate(item.updatedAt)}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </article>
            ))}
          </div>
        )}
      </PanelPage>
    );
    return send(reply, await html);
  });

  app.get("/nova", async (request, reply) => {
    const identity = await site.identity();
    const values: FormValues = { visibility: "private" };
    if (identity.defaultState) values.state = identity.defaultState;
    return send(reply, await formPage(request, reply, { values, errors: {} }));
  });

  /** Lê e valida o formulário; null quando a resposta já saiu (erro ou atualizar municípios). */
  async function readForm(
    request: FastifyRequest,
    reply: FastifyReply,
    form: { demandId?: string; status?: DemandStatus },
  ) {
    const values = formValues(request.body);
    if (request.validationError) {
      await send(
        reply.code(400),
        await formPage(request, reply, { ...form, values, errors: {}, notice: INVALID_FORM }),
      );
      return null;
    }
    // "Atualizar municípios" sem JavaScript: só remonta a tela com a lista da UF.
    if ((request.body as { acao?: string }).acao === "municipios") {
      await send(reply, await formPage(request, reply, { ...form, values, errors: {} }));
      return null;
    }
    const [city, neighborhood] = await Promise.all([
      findCity(db, parseCityCode(values.cityCode)),
      findNeighborhood(db, values.neighborhoodId?.trim() || undefined),
    ]);
    const parsed = parseDemand(values, city, neighborhood);
    if (!parsed.ok) {
      await send(
        reply.code(400),
        await formPage(request, reply, { ...form, values, errors: parsed.errors }),
      );
      return null;
    }
    return parsed.value;
  }

  app.post(
    "/",
    { schema: { body: DemandBody }, attachValidation: true },
    async (request, reply) => {
      const input = await readForm(request, reply, {});
      if (!input) return reply;
      await createDemand(db, catalogActorOf(request), input);
      request.log.info("demandas: demanda cadastrada");
      return reply.redirect(`${base}?aviso=demanda-criada`, 303);
    },
  );

  app.get(
    "/:demandId",
    { schema: { params: DemandParams, querystring: NoticeQuery } },
    async (request, reply) => {
      const demand = await findDemand(db, catalogActorOf(request), request.params.demandId);
      if (!demand) return hiddenDemand(request, reply);
      const city = await findCity(db, demand.cityCode);
      const code = request.query.aviso;
      const notice = code && Object.hasOwn(NOTICES, code) ? NOTICES[code] : undefined;
      return send(
        reply,
        await formPage(request, reply, {
          demandId: demand.id,
          status: demand.status,
          values: demandValues(demand, city?.stateCode ?? ""),
          errors: {},
          notice,
        }),
      );
    },
  );

  app.post(
    "/:demandId",
    { schema: { params: DemandParams, body: DemandBody }, attachValidation: true },
    async (request, reply) => {
      const actor = catalogActorOf(request);
      const demand = await findDemand(db, actor, request.params.demandId);
      if (!demand) return hiddenDemand(request, reply);
      const input = await readForm(request, reply, {
        demandId: demand.id,
        status: demand.status,
      });
      if (!input) return reply;
      if (!(await updateDemand(db, actor, demand.id, input))) return hiddenDemand(request, reply);
      request.log.info("demandas: demanda salva");
      return reply.redirect(`${base}/${demand.id}?aviso=demanda-salva`, 303);
    },
  );

  for (const [path, status, aviso] of [
    ["encerrar", "closed", "demanda-encerrada"],
    ["reabrir", "active", "demanda-reaberta"],
  ] as const) {
    app.post(
      `/:demandId/${path}`,
      { schema: { params: DemandParams, body: CsrfBody } },
      async (request, reply) => {
        const ok = await setDemandStatus(
          db,
          catalogActorOf(request),
          request.params.demandId,
          status,
        );
        if (!ok) return hiddenDemand(request, reply);
        request.log.info(`demandas: demanda ${status === "closed" ? "encerrada" : "reaberta"}`);
        return reply.redirect(`${base}/${request.params.demandId}?aviso=${aviso}`, 303);
      },
    );
  }
};
