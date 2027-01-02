import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import {
  cleanSearchTerm,
  openSearchTerm,
  SEALED_TERM_MAX,
  SEARCH_TERM_MAX,
  sealSearchTerm,
} from "../../auth/search-term.js";
import {
  groupListings,
  listPanelOffers,
  type PublicListing,
  panelOfferPrice,
  panelPrices,
} from "../../catalog/catalog.js";
import type { FieldErrors, FormValues } from "../../catalog/forms.js";
import {
  normalizeSearchText,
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
  findCity,
  initialPlace,
  listCities,
  listStates,
  parseCityCode,
} from "../../catalog/places.js";
import { FREE_TEXT_GUIDANCE } from "../../contacts/model.js";
import { type CustomerSummary, findCustomer, loadCustomerLink } from "../../customers/customers.js";
import type { Database } from "../../db/client.js";
import {
  createDemand,
  type DemandListItem,
  eraseDemand,
  findDemand,
  findDemandItem,
  listDemands,
  listResponsibleDemands,
  renewDemand,
  setDemandStatus,
  updateDemand,
} from "../../demands/demands.js";
import { DEMAND_FIELDS, DemandBody, demandValues, parseDemand } from "../../demands/forms.js";
import { matchingDemands, offerMatches } from "../../demands/matches.js";
import {
  DEMAND_CLIENT_CONTACT_MAX,
  DEMAND_CLIENT_NAME_MAX,
  DEMAND_NOTES_MAX,
  DEMAND_VISIBILITIES,
  DEMAND_VISIBILITY_LABELS,
  type Demand,
  type DemandStatus,
} from "../../demands/model.js";
import { demandExpiry, demandFormMonths } from "../../demands/retention.js";
import { loadSender } from "../../messages/templates.js";
import { managedPropertyIds } from "../../selections/selections.js";
import { normalizeWhatsapp, phoneUrl, type SiteSettings } from "../../site/settings.js";
import { monthsLabel } from "../../terms/model.js";
import { CityFields, locationText, NeighborhoodSelect } from "../../views/catalog.js";
import { CustomerSection, customerUrl } from "../../views/customers.js";
import {
  CopyMessage,
  chatUrl,
  clientTitle,
  DEMAND_PURPOSE_LABELS,
  demandTitle,
  ERASE_DEMAND,
  greeting,
  MatchingDemandList,
  matchMessage,
  minimumsText,
  priceRangeText,
  regionText,
} from "../../views/demand-matches.js";
import {
  ActionButton,
  CsrfField,
  err,
  FORM_ERROR,
  formatDate,
  INVALID_FORM,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
} from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { photoVariantUrl } from "../../views/images.js";
import { PUBLIC_PHOTO_PREFIX } from "../../views/offer-card.js";
import { Pagination, pageSlice } from "../../views/pagination.js";
import {
  Chip,
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
} from "../../views/panel.js";
import { PrivateSearch } from "../../views/panel-search.js";
import { assetUrl } from "../assets.js";
import { catalogActorOf } from "./context.js";
import { COPY_SCRIPT } from "./google.js";

/** Avisos por código fixo; nunca refletidos da URL. */
const NOTICES: Record<string, NoticeMessage> = {
  "demanda-criada": ok("Procura cadastrada."),
  "demanda-salva": ok("Procura salva."),
  "demanda-encerrada": ok("Procura encerrada. Ela não é mais compartilhada."),
  "demanda-reaberta": ok("Procura reaberta."),
  "demanda-renovada": ok("Anotado: a pessoa ainda procura. O prazo dos dados recomeçou hoje."),
  "demanda-apagada": ok("Dados do cliente apagados. Ficou só o que ele procurava."),
  "nao-encontrada": err("Procura não encontrada."),
};

const CITY_SCRIPTS = [assetUrl("/assets/municipios.js")];

/** Filtro da lista: ativas (padrão), encerradas ou todas. */
const LIST_FILTERS = {
  ativas: "active",
  encerradas: "closed",
  todas: undefined,
} as const satisfies Record<string, DemandStatus | undefined>;
type ListFilter = keyof typeof LIST_FILTERS;

/** Com menos demandas que isso, a busca só ocuparia lugar. */
const SEARCH_FROM = 10;
/** Imóveis que combinam por página. */
const MATCH_PAGE_SIZE = 10;

const ListQuery = Type.Object(
  {
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    estado: Type.Optional(Type.String({ maxLength: 20 })),
    /** Termo cifrado por sealSearchTerm. */
    busca: Type.Optional(Type.String({ maxLength: SEALED_TERM_MAX })),
  },
  { additionalProperties: false },
);
const SearchBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    termo: Type.String({ maxLength: SEARCH_TERM_MAX }),
  },
  { additionalProperties: false },
);
const NewQuery = Type.Object(
  { cliente: Type.Optional(Type.String({ maxLength: 60 })) },
  { additionalProperties: false },
);
const DemandParams = Type.Object(
  { demandId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const DetailQuery = Type.Object(
  {
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    pagina: Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,3}$" })),
  },
  { additionalProperties: false },
);
const MatchParams = Type.Object(
  { propertyId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
/** Dados do cliente numa procura encerrada há mais tempo que o prazo de guarda (#574). */
const REOPEN_FIRST = err(
  "Esta procura foi encerrada há mais tempo que o prazo de guarda, e os dados do cliente seriam apagados logo depois de salvos. Reabra a procura antes de anotar o nome, o contato ou as observações.",
);

const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);
const RenewBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    /** Volta ao Início, de onde a pendência foi resolvida. */
    voltar: Type.Optional(Type.Literal("inicio")),
  },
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

function SharedChip(): JSX.Element {
  return (
    <Chip tone="brand" icon="share">
      Pode ir ao marketplace
    </Chip>
  );
}

/**
 * Cada palavra está no nome, no contato ou na região, sem diferença de acento.
 * Um telefone se acha pelos dígitos, com ou sem pontuação.
 */
function matchesSearch(item: DemandListItem, search: string): boolean {
  const digits = search.replace(/\D/g, "");
  if (!/\p{L}/u.test(search) && digits.length >= 3) {
    return item.clientContact.replace(/\D/g, "").includes(digits);
  }
  const text = normalizeSearchText(
    [item.clientName, item.clientContact, regionText(item)].join(" "),
  );
  return normalizeSearchText(search)
    .split(" ")
    .every((word) => text.includes(word));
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
  inputmode?: "decimal" | "numeric";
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

/** Ficha de cliente da demanda no formulário: a que a pessoa vê, a que não vê ou nenhuma. */
type FormCustomer = Pick<CustomerSummary, "id" | "name"> | "hidden" | null;

/** Campos da demanda, comuns ao cadastro e à edição. */
function DemandFields({
  values,
  errors,
  places,
  customer,
  retention,
}: {
  values: FormValues;
  errors: FieldErrors;
  customer: FormCustomer;
  /** Prazo de guarda em vigor, por extenso ("6 meses"). */
  retention: string;
  places: {
    states: Awaited<ReturnType<typeof listStates>>;
    cities: Awaited<ReturnType<typeof listCities>>;
    neighborhoods: NeighborhoodWithCity[];
  };
}): JSX.Element {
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
                  {DEMAND_PURPOSE_LABELS[purpose]}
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
        <TextField
          name="minBedrooms"
          label="Quartos, no mínimo"
          values={values}
          errors={errors}
          maxlength={10}
          inputmode="numeric"
          hint="Opcional."
        />
        <TextField
          name="minParkingSpaces"
          label="Vagas, no mínimo"
          values={values}
          errors={errors}
          maxlength={10}
          inputmode="numeric"
          hint="Opcional."
        />
        <TextField
          name="minArea"
          label="Área mínima (m²)"
          values={values}
          errors={errors}
          maxlength={20}
          inputmode="decimal"
          hint="Opcional. Em terreno e rural, a área do terreno; nos demais, a área útil."
        />
      </fieldset>
      <fieldset>
        <legend>Região</legend>
        <CityFields values={values} errors={errors} places={places} />
        <NeighborhoodSelect
          values={values}
          errors={errors}
          places={places}
          empty="Qualquer bairro"
          placeholder="Qualquer bairro"
        />
      </fieldset>
      <fieldset>
        <legend>Cliente (só no painel)</legend>
        {customer === "hidden" ? (
          <p>O nome e o contato estão em uma ficha de cliente que você não vê.</p>
        ) : customer ? (
          <p>
            O nome e o contato vêm da ficha de{" "}
            <a href={customerUrl(customer.id)} safe>
              {customer.name}
            </a>
            .
          </p>
        ) : (
          <>
            <p class="small t2" safe>
              {`Anote só quem pediu para ser avisado. O nome, o contato e as observações são apagados ${retention} depois que a procura é encerrada ou, na procura ativa, ${retention} depois da última alteração.`}
            </p>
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
          </>
        )}
        <p>
          <label>
            Observações{" "}
            <textarea
              name="notes"
              rows="4"
              maxlength={DEMAND_NOTES_MAX}
              aria-invalid={invalid(errors, "notes")}
              aria-describedby={["notes-dica", describedBy(errors, "notes")]
                .filter(Boolean)
                .join(" ")}
              safe
            >
              {values.notes ?? ""}
            </textarea>
          </label>{" "}
          <small id="notes-dica">{FREE_TEXT_GUIDANCE}</small>{" "}
          <FieldError name="notes" errors={errors} />
        </p>
      </fieldset>
      <fieldset aria-describedby={describedBy(errors, "visibility")}>
        <legend>Onde a procura pode aparecer</legend>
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
            finalidade, o tipo, a região e a faixa de preço, enquanto a procura estiver ativa e o
            marketplace estiver conectado pelo dono. A procura de temporada fica só no painel.
          </small>{" "}
          <FieldError name="visibility" errors={errors} />
        </p>
      </fieldset>
    </>
  );
}

/** A ficha da demanda gravada. O nome só vem preenchido para quem vê a ficha. */
const formCustomer = ({ customerId, clientName }: Demand): FormCustomer =>
  customerId === null ? null : clientName ? { id: customerId, name: clientName } : "hidden";

/** Na demanda ligada, a confirmação lembra que a ficha continua. */
const eraseConfirmation = ({ customerId }: Demand) =>
  customerId === null
    ? ERASE_DEMAND
    : {
        ...ERASE_DEMAND,
        text: `${ERASE_DEMAND.text} A ficha de cliente ligada continua. Para apagar tudo da pessoa, use Apagar agora na ficha.`,
      };

export interface DemandPanelOptions {
  db: Database;
  site: SiteSettings;
  /** Endereço público do site, para o link do imóvel enviado ao cliente. */
  baseUrl: string;
  /** Segredo de autenticação, para cifrar o termo da busca na URL. */
  secret: string;
}

/**
 * Demandas de compra ou aluguel (/painel/demandas, #28). Todos os papéis
 * cadastram; o corretor (#139) vê e muda só as que cadastrou, e a de outro
 * responde 404, como a inexistente. A demanda é encerrada, e não excluída; o que
 * sai, a pedido ou no prazo, são os dados do cliente (#574, ADR-011).
 */
export const demandPanelRoutes: FastifyPluginAsyncTypebox<DemandPanelOptions> = async (
  app,
  { db, site, baseUrl, secret },
) => {
  const base = "/painel/demandas";

  const send = (reply: FastifyReply, html: JSX.Element) =>
    reply.type("text/html; charset=utf-8").send(html);

  const origin = (request: FastifyRequest) => baseUrl || `${request.protocol}://${request.host}`;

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
      values: FormValues;
      errors: FieldErrors;
      notice?: NoticeMessage | undefined;
      customer: FormCustomer;
    },
  ) {
    const identity = await site.identity();
    const shell = panelShell(request, reply, identity.name);
    const editing = form.demandId !== undefined;
    const action = editing ? `${base}/${form.demandId}` : base;
    const title = editing ? "Editar procura" : "Nova procura";
    return (
      <PanelPage shell={shell} title={title} current="demandas" scripts={CITY_SCRIPTS}>
        <PanelHead
          title={title}
          back={
            editing
              ? { href: action, label: "Procura" }
              : { href: base, label: "Clientes procurando" }
          }
        />
        <Notice
          notice={form.errors && Object.keys(form.errors).length > 0 ? FORM_ERROR : form.notice}
        />
        <form method="post" action={action} class="box pn-form">
          <CsrfField token={shell.csrf} />
          {!editing && form.customer && form.customer !== "hidden" ? (
            <input type="hidden" name="cliente" value={form.customer.id} />
          ) : (
            ""
          )}
          <DemandFields
            values={form.values}
            errors={form.errors}
            customer={form.customer}
            places={await places(form.values)}
            retention={monthsLabel(await demandFormMonths(db, form.demandId))}
          />
          <button type="submit" class="btn btn-primary">
            {editing ? "Salvar procura" : "Cadastrar procura"}
          </button>
        </form>
      </PanelPage>
    );
  }

  /** Demanda inexistente ou de outro corretor: 404, a mesma resposta nos dois casos. */
  const hiddenDemand = async (request: FastifyRequest, reply: FastifyReply) => {
    const shell = panelShell(request, reply, (await site.identity()).name);
    return send(
      reply.code(404),
      await (
        <PanelPage shell={shell} title="Procura não encontrada" current="demandas">
          <PanelHead
            title="Procura não encontrada"
            back={{ href: base, label: "Clientes procurando" }}
          />
          <p>Esta procura não existe ou não está entre as suas.</p>
        </PanelPage>
      ),
    );
  };

  app.get("/", { schema: { querystring: ListQuery } }, async (request, reply) => {
    const actor = catalogActorOf(request);
    const raw = request.query.estado ?? "ativas";
    const filter: ListFilter = Object.hasOwn(LIST_FILTERS, raw) ? (raw as ListFilter) : "ativas";
    const notice = noticeFor(NOTICES, request.query.aviso);
    const search = openSearchTerm(request.query.busca, secret, actor.userId);
    const [identity, all, offers] = await Promise.all([
      site.identity(),
      listDemands(db, actor),
      listPanelOffers(db),
    ]);
    const inFilter = (id: ListFilter) =>
      all.filter((item) => !LIST_FILTERS[id] || item.status === LIST_FILTERS[id]);
    // A busca olha as ativas e as encerradas.
    const items = search ? all.filter((item) => matchesSearch(item, search)) : inFilter(filter);
    const shell = panelShell(request, reply, identity.name);
    const tabs: { id: ListFilter; label: string }[] = [
      { id: "ativas", label: "Ativas" },
      { id: "encerradas", label: "Encerradas" },
      { id: "todas", label: "Todas" },
    ];
    const html = (
      <PanelPage shell={shell} title="Clientes procurando" current="demandas">
        <PanelHead title="Clientes procurando">
          <a class="btn btn-primary" href={`${base}/nova`}>
            <Icon name="plus" />
            Nova procura
          </a>
        </PanelHead>
        <Notice notice={notice} />
        <p class="t2">O que cada cliente procura para comprar ou alugar.</p>
        {search || all.length >= SEARCH_FROM ? (
          <PrivateSearch
            base={base}
            csrf={shell.csrf}
            value={search}
            name="Buscar clientes procurando"
            fields="Nome ou telefone"
            found={
              items.length === 0
                ? "Nenhuma procura encontrada"
                : `${items.length} ${items.length === 1 ? "procura encontrada" : "procuras encontradas"}`
            }
          />
        ) : (
          ""
        )}
        {search ? (
          ""
        ) : (
          <nav class="tabs" aria-label="Filtrar procuras">
            {tabs.map((tab) => (
              <a
                class="tab"
                href={`${base}?estado=${tab.id}`}
                aria-current={tab.id === filter ? "page" : undefined}
              >
                <span safe>{tab.label}</span>
                <span class="n" safe>
                  {String(inFilter(tab.id).length)}
                </span>
              </a>
            ))}
          </nav>
        )}
        {items.length === 0 ? (
          search ? (
            ""
          ) : (
            <div class="empty">
              <p>Nenhuma procura nesta lista.</p>
            </div>
          )
        ) : (
          <ul class="box lead-list">
            {items.map((item) => {
              const phone = normalizeWhatsapp(item.clientContact);
              const matches =
                item.status === "active"
                  ? offers.filter((offer) => offerMatches(item, offer)).length
                  : 0;
              return (
                <li class="lead-row demand-row" data-demand={item.id}>
                  <span class="stack lead-main">
                    <a class="lead-name" href={`${base}/${item.id}`} safe>
                      {clientTitle(item)}
                    </a>
                    <span class="small t2" safe>
                      {`${demandTitle(item)} · ${regionText(item)}`}
                    </span>
                    <span class="small t2" safe>
                      {[priceRangeText(item), minimumsText(item)].filter(Boolean).join(" · ")}
                    </span>
                    {matches > 0 ? (
                      <b class="small" safe>
                        {matches === 1 ? "1 imóvel combina" : `${matches} imóveis combinam`}
                      </b>
                    ) : (
                      ""
                    )}
                  </span>
                  <span class="row demand-side">
                    {item.status === "closed" && (search || filter === "todas") ? (
                      <StatusChip status={item.status} />
                    ) : (
                      ""
                    )}
                    {item.visibility === "marketplace" ? <SharedChip /> : ""}
                    {phone ? (
                      <a
                        class="btn btn-secondary btn-sm"
                        href={chatUrl(phone, greeting(item, identity.name))}
                        rel="noopener noreferrer"
                        aria-label={`WhatsApp de ${clientTitle(item)}`}
                      >
                        <Icon name="chat" size={18} />
                        WhatsApp
                      </a>
                    ) : (
                      ""
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </PanelPage>
    );
    return send(reply, await html);
  });

  app.post("/busca", { schema: { body: SearchBody } }, async (request, reply) => {
    const term = cleanSearchTerm(request.body.termo);
    if (!term) return reply.redirect(base, 303);
    const sealed = sealSearchTerm(term, secret, catalogActorOf(request).userId);
    return reply.redirect(`${base}?busca=${sealed}`, 303);
  });

  /** Ficha de uma demanda nova (#487): undefined para a que a pessoa não vê, que responde 404. */
  const newCustomer = async (request: FastifyRequest, id: string | undefined) =>
    id ? ((await findCustomer(db, catalogActorOf(request), id, new Date())) ?? undefined) : null;

  app.get("/nova", { schema: { querystring: NewQuery } }, async (request, reply) => {
    const customer = await newCustomer(request, request.query.cliente);
    if (customer === undefined) return hiddenDemand(request, reply);
    const place = await initialPlace(db, catalogActorOf(request), await site.identity());
    const values: FormValues = { visibility: "private", ...place };
    return send(reply, await formPage(request, reply, { values, errors: {}, customer }));
  });

  /** Lê e valida o formulário; null quando a resposta já saiu (erro ou atualizar municípios). */
  async function readForm(
    request: FastifyRequest,
    reply: FastifyReply,
    form: { demandId?: string; customer: FormCustomer },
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
      const { cliente } = request.validationError ? {} : request.body;
      const customer = await newCustomer(request, cliente);
      if (customer === undefined) return hiddenDemand(request, reply);
      const input = await readForm(request, reply, { customer });
      if (!input) return reply;
      const id = await createDemand(
        db,
        catalogActorOf(request),
        input,
        new Date(),
        customer?.id ?? null,
      );
      request.log.info("demandas: demanda cadastrada");
      return reply.redirect(`${base}/${id}?aviso=demanda-criada`, 303);
    },
  );

  /** Um imóvel que combina, com o anúncio e o envio do link curto ao cliente. */
  const matchRow = (
    listing: PublicListing,
    price: string,
    phone: string | null,
    message: string,
  ) => {
    const cover = listing.photos[0];
    return (
      <li class="prop-row">
        <div class="th">
          {cover ? (
            <img
              src={photoVariantUrl(PUBLIC_PHOTO_PREFIX, cover, "160")}
              width="88"
              height="66"
              alt=""
              loading="lazy"
            />
          ) : (
            <span class="th-empty">
              <Icon name="photo" />
            </span>
          )}
        </div>
        <div class="stack prop-info">
          <b safe>{listing.property.title}</b>
          <span class="small num" safe>
            {price}
          </span>
          <span class="small t2" safe>
            {locationText({ ...listing.location, reference: "" })}
          </span>
          <CopyMessage message={message} about={listing.property.title} />
        </div>
        <div class="acts">
          <a
            class="btn btn-secondary btn-sm"
            href={`/imoveis/${listing.id}?finalidade=${listing.featured.purpose}`}
            aria-label={`Ver anúncio: ${listing.property.title}`}
          >
            Ver anúncio
          </a>
          <a
            class="btn btn-secondary btn-sm"
            href={chatUrl(phone, message)}
            rel="noopener noreferrer"
            aria-label={`Enviar no WhatsApp: ${listing.property.title}`}
          >
            <Icon name="chat" size={18} />
            Enviar
          </a>
        </div>
      </li>
    );
  };

  app.get(
    "/:demandId",
    { schema: { params: DemandParams, querystring: DetailQuery } },
    async (request, reply) => {
      const demand = await findDemandItem(db, catalogActorOf(request), request.params.demandId);
      if (!demand) return hiddenDemand(request, reply);
      const active = demand.status === "active";
      const expiry = await demandExpiry(db, demand.id, new Date());
      // Só leitura, sobre o que está no ar.
      const [identity, offers] = await Promise.all([
        site.identity(),
        active ? listPanelOffers(db, { purpose: demand.purpose }) : Promise.resolve([]),
      ]);
      const customer = await loadCustomerLink(
        db,
        catalogActorOf(request),
        { customerId: demand.customerId, phone: normalizeWhatsapp(demand.clientContact) },
        new Date(),
      );
      const matches = pageSlice(
        groupListings(
          offers.filter((offer) => offerMatches(demand, offer)),
          demand.purpose,
        ),
        Number(request.query.pagina ?? 1),
        MATCH_PAGE_SIZE,
      );
      // O valor que o anúncio não mostra (#526) só aparece a quem mantém o imóvel.
      const managed = await managedPropertyIds(
        db,
        catalogActorOf(request),
        matches.items.map((listing) => listing.id),
      );
      const prices = panelPrices(offers.filter((offer) => managed.has(offer.propertyId)));
      const shell = panelShell(request, reply, identity.name);
      const url = `${base}/${demand.id}`;
      const phone = normalizeWhatsapp(demand.clientContact);
      const hello = greeting(demand, identity.name);
      const sender = {
        siteName: identity.name,
        origin: origin(request),
        sender: await loadSender(db, catalogActorOf(request)),
      };
      const html = (
        <PanelPage
          shell={shell}
          title={clientTitle(demand)}
          current="demandas"
          scripts={[assetUrl(COPY_SCRIPT)]}
        >
          <PanelHead
            title={clientTitle(demand)}
            back={{ href: base, label: "Clientes procurando" }}
          />
          <Notice notice={noticeFor(NOTICES, request.query.aviso)} />
          <section class="box stack lead-detail" aria-label="Procura">
            <div class="row">
              <StatusChip status={demand.status} />
              {demand.visibility === "marketplace" ? <SharedChip /> : ""}
            </div>
            {phone ? (
              <div class="act-grid act-pairs">
                <a class="btn btn-primary" href={chatUrl(phone, hello)} rel="noopener noreferrer">
                  <Icon name="chat" />
                  WhatsApp
                </a>
                <a class="btn btn-secondary" href={phoneUrl(phone)}>
                  <Icon name="phone" />
                  Ligar
                </a>
              </div>
            ) : (
              ""
            )}
            <dl class="dl">
              <div>
                <dt>Procura</dt>
                <dd safe>{demandTitle(demand)}</dd>
              </div>
              <div>
                <dt>Região</dt>
                <dd safe>{regionText(demand)}</dd>
              </div>
              <div>
                <dt>Preço</dt>
                <dd safe>{priceRangeText(demand)}</dd>
              </div>
              {minimumsText(demand) ? (
                <div>
                  <dt>No mínimo</dt>
                  <dd safe>{minimumsText(demand)}</dd>
                </div>
              ) : (
                ""
              )}
              {demand.clientContact ? (
                <div>
                  <dt>Contato</dt>
                  <dd safe>{demand.clientContact}</dd>
                </div>
              ) : (
                ""
              )}
            </dl>
            {demand.notes ? (
              <p class="pre" safe>
                {demand.notes}
              </p>
            ) : (
              ""
            )}
            {demand.erased ? (
              <p class="small t2">
                Os dados do cliente foram apagados. A procura fica só para consulta.
              </p>
            ) : (
              ""
            )}
            {expiry ? (
              <p class="small t2" safe>
                {active
                  ? `Os dados do cliente ficam até ${formatDate(expiry.at)}, se a procura não mudar.`
                  : `Os dados do cliente ficam até ${formatDate(expiry.at)}.`}
              </p>
            ) : (
              ""
            )}
            {demand.erased ? (
              ""
            ) : (
              <div class="row">
                {active && expiry?.soon ? (
                  <ActionButton
                    action={`${url}/renovar`}
                    csrf={shell.csrf}
                    label="Ainda procura"
                    variant="primary"
                  />
                ) : (
                  ""
                )}
                <a class="btn btn-secondary btn-sm" href={`${url}/editar`}>
                  <Icon name="edit" size={18} />
                  Editar
                </a>
                <ActionButton
                  action={`${url}/${active ? "encerrar" : "reabrir"}`}
                  csrf={shell.csrf}
                  label={active ? "Encerrar procura" : "Reabrir procura"}
                />
                {demand.customerId !== null || expiry ? (
                  <ConfirmLink
                    {...eraseConfirmation(demand)}
                    href={`${url}/apagar`}
                    action={`${url}/apagar`}
                    csrf={shell.csrf}
                    label="Apagar agora"
                  />
                ) : (
                  ""
                )}
              </div>
            )}
          </section>
          {demand.erased ? (
            ""
          ) : (
            <CustomerSection
              link={customer}
              record={{ kind: "demand", id: demand.id }}
              csrf={shell.csrf}
            />
          )}
          {active ? (
            <section class="stack" aria-labelledby="combinam">
              <h2 id="combinam" safe>
                {matches.total === 0
                  ? "Nenhum imóvel no ar combina"
                  : `Imóveis no ar que combinam (${matches.total})`}
              </h2>
              {matches.total === 0 ? (
                ""
              ) : (
                <p>
                  <a
                    class="btn btn-secondary btn-sm"
                    href={`/painel/selecoes/nova?demanda=${demand.id}`}
                  >
                    <Icon name="star" size={18} />
                    Montar seleção para enviar
                  </a>
                </p>
              )}
              {matches.total === 0 ? (
                ""
              ) : (
                <ul class="box prop-list">
                  {matches.items.map((listing) =>
                    matchRow(
                      listing,
                      panelOfferPrice(listing.featured, prices),
                      phone,
                      matchMessage(demand, listing, sender),
                    ),
                  )}
                </ul>
              )}
              <Pagination
                page={matches.page}
                pages={matches.pages}
                href={(page) => `${url}?pagina=${page}#combinam`}
                label="Páginas de imóveis que combinam"
              />
            </section>
          ) : (
            ""
          )}
        </PanelPage>
      );
      return send(reply, await html);
    },
  );

  // Para onde vão o aviso no celular e o cartão do Início (#492).
  app.get("/combinam/:propertyId", { schema: { params: MatchParams } }, async (request, reply) => {
    const actor = catalogActorOf(request);
    const { propertyId } = request.params;
    const [identity, responsible, visible, offers] = await Promise.all([
      site.identity(),
      listResponsibleDemands(db, actor),
      listDemands(db, actor, "active"),
      listPanelOffers(db, { propertyId }),
    ]);
    // A contagem é a do aviso: as demandas pelas quais a pessoa responde.
    const matches = matchingDemands(responsible, offers);
    const others = matchingDemands(visible, offers).length - matches.length;
    const title = offers[0]?.property.title;
    const shell = panelShell(request, reply, identity.name);
    const html = (
      <PanelPage
        shell={shell}
        title="Procuras que combinam"
        current="demandas"
        scripts={[assetUrl(COPY_SCRIPT)]}
      >
        <PanelHead
          title="Procuras que combinam"
          back={{ href: base, label: "Clientes procurando" }}
        />
        {title ? (
          <p class="t2">
            <a href={`/imoveis/${propertyId}`} safe>
              {title}
            </a>
          </p>
        ) : (
          <p>Este imóvel não está no ar.</p>
        )}
        {title && matches.length === 0 ? <p>Nenhuma procura sua combina com este imóvel.</p> : ""}
        {matches.length > 0 ? (
          <MatchingDemandList
            matches={matches}
            siteName={identity.name}
            origin={origin(request)}
            sender={await loadSender(db, catalogActorOf(request))}
          />
        ) : (
          ""
        )}
        {others > 0 ? (
          <p>
            <a href={`/painel/imoveis/${propertyId}#quem-procura`} safe>
              {others === 1
                ? "Ver no imóvel a outra procura que também combina"
                : `Ver no imóvel as outras ${others} procuras que também combinam`}
            </a>
          </p>
        ) : (
          ""
        )}
      </PanelPage>
    );
    return send(reply, await html);
  });

  app.get("/:demandId/editar", { schema: { params: DemandParams } }, async (request, reply) => {
    const demand = await findDemand(db, catalogActorOf(request), request.params.demandId);
    if (!demand || demand.erased) return hiddenDemand(request, reply);
    const city = await findCity(db, demand.cityCode);
    return send(
      reply,
      await formPage(request, reply, {
        demandId: demand.id,
        values: demandValues(demand, city?.stateCode ?? ""),
        errors: {},
        customer: formCustomer(demand),
      }),
    );
  });

  app.post(
    "/:demandId",
    { schema: { params: DemandParams, body: DemandBody }, attachValidation: true },
    async (request, reply) => {
      const actor = catalogActorOf(request);
      const demand = await findDemand(db, actor, request.params.demandId);
      if (!demand || demand.erased) return hiddenDemand(request, reply);
      const form = { demandId: demand.id, customer: formCustomer(demand) };
      const input = await readForm(request, reply, form);
      if (!input) return reply;
      const result = await updateDemand(db, actor, demand.id, input);
      if (!result) return hiddenDemand(request, reply);
      if (result === "reopen-first") {
        return send(
          reply.code(400),
          await formPage(request, reply, {
            ...form,
            values: formValues(request.body),
            errors: {},
            notice: REOPEN_FIRST,
          }),
        );
      }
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

  // "Ainda procura" (#574): o prazo dos dados do cliente recomeça. Abrir a demanda não o adia.
  app.post(
    "/:demandId/renovar",
    { schema: { params: DemandParams, body: RenewBody } },
    async (request, reply) => {
      const { demandId } = request.params;
      const result = await renewDemand(db, catalogActorOf(request), demandId);
      if (!result) return hiddenDemand(request, reply);
      const aviso = result === "renewed" ? "?aviso=demanda-renovada" : "";
      if (result === "renewed") request.log.info("demandas: prazo dos dados renovado");
      const target = request.body.voltar === "inicio" ? "/painel" : `${base}/${demandId}`;
      return reply.redirect(`${target}${aviso}`, 303);
    },
  );

  // "Apagar agora" (#574, ADR-011): página de confirmação no GET, exclusão no POST.
  app.get("/:demandId/apagar", { schema: { params: DemandParams } }, async (request, reply) => {
    const demand = await findDemand(db, catalogActorOf(request), request.params.demandId);
    if (!demand || demand.erased) return hiddenDemand(request, reply);
    const shell = panelShell(request, reply, (await site.identity()).name);
    const url = `${base}/${demand.id}`;
    return send(
      reply,
      await (
        <PanelPage shell={shell} title="Apagar dados do cliente" current="demandas">
          <ConfirmContent
            {...eraseConfirmation(demand)}
            action={`${url}/apagar`}
            csrf={shell.csrf}
            cancelHref={url}
          />
        </PanelPage>
      ),
    );
  });

  app.post(
    "/:demandId/apagar",
    { schema: { params: DemandParams, body: CsrfBody } },
    async (request, reply) => {
      const { demandId } = request.params;
      if (!(await eraseDemand(db, catalogActorOf(request), demandId))) {
        return hiddenDemand(request, reply);
      }
      request.log.info("demandas: dados do cliente apagados");
      return reply.redirect(`${base}/${demandId}?aviso=demanda-apagada`, 303);
    },
  );
};
