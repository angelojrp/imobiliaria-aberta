import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import { findPublicNeighborhood } from "../../catalog/catalog.js";
import {
  type FieldErrors,
  type FormValues,
  NEIGHBORHOOD_NAMES_LENGTH,
  NeighborhoodBody,
  NewNeighborhoodsBody,
  parseNeighborhood,
  parseNewNeighborhoods,
} from "../../catalog/forms.js";
import { normalizeSearchText } from "../../catalog/model.js";
import {
  countNeighborhoodUsage,
  createNeighborhoods,
  DuplicateNeighborhoodError,
  deleteNeighborhood,
  findNeighborhood,
  listNeighborhoods,
  mergeNeighborhoods,
  NEIGHBORHOOD_NAME_MAX,
  type NeighborhoodLinks,
  type NeighborhoodWithCity,
  neighborhoodLinks,
  similarityKey,
  similarNeighborhoods,
  updateNeighborhood,
} from "../../catalog/neighborhoods.js";
import {
  cityLabel,
  findCity,
  initialPlace,
  listCities,
  listStates,
  parseCityCode,
} from "../../catalog/places.js";
import type { Database } from "../../db/client.js";
import { neighborhoodPath } from "../../seo/sitemap.js";
import type { SiteSettings } from "../../site/settings.js";
import { CityFields, NeighborhoodFields, NeighborhoodNamesField } from "../../views/catalog.js";
import {
  CsrfField,
  err,
  INVALID_FORM,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  Section,
} from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { ItemList, itemAnchor } from "../../views/item-list.js";
import { Pagination, pageSlice } from "../../views/pagination.js";
import {
  ConfirmContent,
  PanelHead,
  PanelPage,
  panelShell,
  SETTINGS_BACK,
} from "../../views/panel.js";
import { assetUrl } from "../assets.js";
import { catalogActorOf, requireOwner } from "./context.js";

const CITY_SCRIPTS = [assetUrl("/assets/municipios.js")];

/** Bairros por página da lista. */
export const NEIGHBORHOODS_PER_PAGE = 40;
/** Até aqui, a lista aparece sem a busca. */
const SHORT_LIST = 10;
/** Imóveis mostrados na página do bairro; os demais, pela busca de imóveis. */
const PROPERTIES_SHOWN = 10;

const FILTERS = { todos: "Todos", "sem-imovel": "Sem imóvel", parecidos: "Parecidos" } as const;
type Filter = keyof typeof FILTERS;
const isFilter = (value: string | undefined): value is Filter =>
  value !== undefined && Object.hasOwn(FILTERS, value);

const Count = Type.Optional(Type.Integer({ minimum: 0, maximum: 1000 }));
const ListQuery = Type.Object(
  {
    q: Type.Optional(Type.String({ maxLength: NEIGHBORHOOD_NAME_MAX })),
    filtro: Type.Optional(Type.String({ maxLength: 20 })),
    pagina: Type.Optional(Type.Integer({ minimum: 1, maximum: 10_000 })),
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    /** Bairro da última ação: a lista abre na página dele. */
    item: Type.Optional(Type.String({ format: "uuid" })),
    criados: Count,
    existiam: Count,
  },
  { additionalProperties: false },
);
const NewQuery = Type.Object(
  { nome: Type.Optional(Type.String({ maxLength: NEIGHBORHOOD_NAME_MAX })) },
  { additionalProperties: false },
);
const NeighborhoodParams = Type.Object(
  { neighborhoodId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const MergeQuery = Type.Object(
  { destino: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const csrf = { _csrf: Type.Optional(Type.String({ maxLength: 200 })) };
const CsrfBody = Type.Object(csrf, { additionalProperties: false });
const MergeBody = Type.Object(
  { ...csrf, destino: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);

function formValues(body: unknown, fields: readonly string[]): FormValues {
  const values: FormValues = {};
  if (typeof body !== "object" || body === null) return values;
  for (const field of fields) {
    const value = (body as Record<string, unknown>)[field];
    if (typeof value === "string") values[field] = value.slice(0, NEIGHBORHOOD_NAMES_LENGTH);
  }
  return values;
}

const plural = (total: number, one: string, many: string) => `${total} ${total === 1 ? one : many}`;
const propertiesText = (total: number) =>
  total === 0 ? "sem imóvel" : plural(total, "imóvel", "imóveis");

/** "3 imóveis, 1 demanda e 2 alertas"; vazio sem nada ligado ao bairro. */
function linksText(links: NeighborhoodLinks): string {
  const parts = [
    links.properties.length > 0 ? propertiesText(links.properties.length) : "",
    links.demands > 0 ? plural(links.demands, "demanda", "demandas") : "",
    links.alerts > 0 ? plural(links.alerts, "alerta de visitante", "alertas de visitantes") : "",
  ].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} e ${parts.at(-1)}` : (parts[0] ?? "");
}

/** O que acontece ao unir: o que passa para o destino e o que sai. */
function mergeText(source: string, target: string, links: NeighborhoodLinks): string {
  const moved = linksText(links);
  const total = links.properties.length + links.demands + links.alerts;
  return [
    moved ? `${moved} ${total === 1 ? "passa" : "passam"} para ${target}.` : "",
    `${source} sai da lista, e o endereço da página dele leva a ${target}.`,
    links.alerts > 0
      ? "Quem pediu alerta pode receber por e-mail os imóveis que já estão no outro bairro."
      : "",
    "Não dá para desfazer.",
  ]
    .filter(Boolean)
    .join(" ");
}

/** O que se perde ao excluir um bairro sem imóveis. */
function deleteText(links: NeighborhoodLinks): string {
  return [
    "O bairro sai da lista, e a página dele deixa de existir.",
    links.demands > 0
      ? `${plural(links.demands, "demanda fica", "demandas ficam")} sem bairro.`
      : "",
    links.alerts > 0
      ? `${plural(links.alerts, "visitante deixa", "visitantes deixam")} de receber alertas deste bairro.`
      : "",
    "Não dá para desfazer.",
  ]
    .filter(Boolean)
    .join(" ");
}

export interface NeighborhoodPanelOptions {
  db: Database;
  site: SiteSettings;
}

/**
 * Bairros e localidades (/painel/imoveis/bairros, #176 e #274): a lista que o
 * dono mantém, por município, com uma página para cada bairro. Dono, assistente
 * e corretor escolhem o bairro do imóvel nessa lista; só o dono a muda.
 */
export const neighborhoodPanelRoutes: FastifyPluginAsyncTypebox<NeighborhoodPanelOptions> = async (
  app,
  { db, site },
) => {
  const base = "/painel/imoveis/bairros";
  const BACK = { href: base, label: "Bairros" };
  app.addHook("onRequest", requireOwner);

  const send = (reply: FastifyReply, html: JSX.Element) =>
    reply.type("text/html; charset=utf-8").send(html);
  const shellOf = async (reply: FastifyReply) =>
    panelShell(reply.request, reply, (await site.identity()).name);
  const notFound = (reply: FastifyReply) => reply.redirect(`${base}?aviso=nao-encontrado`, 303);

  // ── Lista ──────────────────────────────────────────────────────────────────

  app.get("/", { schema: { querystring: ListQuery } }, async (request, reply) => {
    const { query } = request;
    const [all, usage, shell] = await Promise.all([
      listNeighborhoods(db),
      countNeighborhoodUsage(db),
      shellOf(reply),
    ]);
    const similar = similarNeighborhoods(all);
    const search = (query.q ?? "").trim();
    const words = normalizeSearchText(search).split(" ");
    const found =
      search === ""
        ? all
        : all.filter((item) => {
            const text = normalizeSearchText(`${item.name} ${cityLabel(item.city)}`);
            return words.every((word) => text.includes(word));
          });
    const inFilter: Record<Filter, NeighborhoodWithCity[]> = {
      todos: found,
      "sem-imovel": found.filter((item) => !usage.has(item.id)),
      // Os parecidos ficam um ao lado do outro.
      parecidos: found
        .filter((item) => similar.has(item.id))
        .map((item) => ({ item, key: `${cityLabel(item.city)}:${similarityKey(item.name)}` }))
        .sort((a, b) => a.key.localeCompare(b.key, "pt-BR"))
        .map(({ item }) => item),
    };
    const filter = isFilter(query.filtro) ? query.filtro : "todos";
    const shown = inFilter[filter];
    const last = all.find((item) => item.id === query.item);
    const lastIndex = shown.findIndex((item) => item.id === query.item);
    const {
      items: slice,
      page,
      pages,
    } = pageSlice(
      shown,
      query.pagina ?? Math.floor(Math.max(0, lastIndex) / NEIGHBORHOODS_PER_PAGE) + 1,
      NEIGHBORHOODS_PER_PAGE,
    );
    const groups = new Map<number, NeighborhoodWithCity[]>();
    for (const item of slice)
      groups.set(item.cityCode, [...(groups.get(item.cityCode) ?? []), item]);
    const manyCities = new Set(all.map((item) => item.cityCode)).size > 1;

    // Lista que cabe na tela não precisa de busca, nem de filtro sem nada a mostrar.
    const showSearch = all.length > SHORT_LIST || search !== "";
    const showFilters =
      showSearch ||
      filter !== "todos" ||
      inFilter["sem-imovel"].length > 0 ||
      inFilter.parecidos.length > 0;

    const listUrl = (next: { filtro?: Filter; q?: string; pagina?: number }) => {
      const params = new URLSearchParams();
      if (next.q) params.set("q", next.q);
      if (next.filtro && next.filtro !== "todos") params.set("filtro", next.filtro);
      if (next.pagina && next.pagina > 1) params.set("pagina", String(next.pagina));
      return params.size === 0 ? base : `${base}?${params}`;
    };
    const created = query.criados ?? 0;
    const existing = query.existiam ?? 0;
    const notices: Record<string, NoticeMessage> = {
      criados: ok(
        [
          created === 0
            ? "Nenhum bairro novo."
            : plural(created, "bairro criado.", "bairros criados."),
          existing === 0
            ? ""
            : `${plural(existing, "nome já estava", "nomes já estavam")} na lista.`,
        ]
          .filter(Boolean)
          .join(" "),
      ),
      unido: ok(last ? `Bairros unidos em ${last.name}.` : "Bairros unidos."),
      excluido: ok("Bairro excluído."),
      "nao-encontrado": err("Esse bairro não está mais na lista."),
    };
    const saved = query.aviso === "salvo" && last ? last.id : undefined;

    return send(
      reply,
      await (
        <PanelPage shell={shell} title="Bairros" current="configuracoes">
          <PanelHead title="Bairros" back={SETTINGS_BACK}>
            <a class="btn btn-primary" href={`${base}/novo`}>
              <Icon name="plus" />
              Novo bairro
            </a>
          </PanelHead>
          <Notice notice={noticeFor(notices, query.aviso)} />
          {all.length === 0 ? (
            <div class="empty">
              <span class="ic">
                <Icon name="pin" size={28} />
              </span>
              <h2>Nenhum bairro na lista ainda.</h2>
              <p>
                O cadastro do imóvel escolhe o bairro desta lista, e cada bairro com imóvel
                anunciado ganha uma página no site.
              </p>
              <a class="btn btn-primary" href={`${base}/novo`}>
                <Icon name="plus" />
                Criar a lista
              </a>
            </div>
          ) : (
            <>
              {showSearch ? (
                <form method="get" action={base} aria-label="Buscar bairros" class="list-search">
                  {filter === "todos" ? "" : <input type="hidden" name="filtro" value={filter} />}
                  <input
                    type="search"
                    name="q"
                    value={search}
                    maxlength={NEIGHBORHOOD_NAME_MAX}
                    aria-label={manyCities ? "Buscar por bairro ou município" : "Buscar bairro"}
                    placeholder={manyCities ? "Bairro ou município" : "Nome do bairro"}
                  />
                  <button type="submit" class="btn btn-secondary">
                    <Icon name="search" />
                    Buscar
                  </button>
                  {search !== "" && shown.length > 0 ? (
                    <a class="btn btn-secondary" href={listUrl({ filtro: filter })}>
                      Limpar busca
                    </a>
                  ) : (
                    ""
                  )}
                </form>
              ) : (
                ""
              )}
              {showFilters ? (
                <nav class="tabs" aria-label="Filtrar bairros">
                  {(Object.keys(FILTERS) as Filter[]).map((key) => (
                    <a
                      class="tab"
                      href={listUrl({ filtro: key, q: search })}
                      aria-current={key === filter ? "page" : undefined}
                    >
                      <span>{FILTERS[key]}</span>
                      <span class="n" safe>
                        {String(inFilter[key].length)}
                      </span>
                    </a>
                  ))}
                </nav>
              ) : (
                ""
              )}
              {filter === "parecidos" && shown.length > 0 ? (
                <p class="small t2">
                  Podem ser o mesmo bairro escrito de dois jeitos. Abra um deles para unir.
                </p>
              ) : (
                ""
              )}
              {shown.length === 0 ? (
                search === "" ? (
                  <p class="t2">
                    {filter === "parecidos"
                      ? "Nenhum nome parecido na lista."
                      : "Todos os bairros têm imóvel."}
                  </p>
                ) : (
                  <div class="empty">
                    <h2 safe>
                      {`Nenhum bairro para “${search}”${found.length > 0 ? " neste filtro" : ""}.`}
                    </h2>
                    <div class="row">
                      <a class="btn btn-secondary" href={listUrl({ filtro: filter })}>
                        Limpar busca
                      </a>
                      {found.length === 0 ? (
                        <a
                          class="btn btn-primary"
                          href={`${base}/novo?${new URLSearchParams({ nome: search })}`}
                        >
                          <Icon name="plus" />
                          <span safe>{`Criar “${search}”`}</span>
                        </a>
                      ) : (
                        ""
                      )}
                    </div>
                  </div>
                )
              ) : (
                [...groups.values()].map((items) => {
                  const city = items[0]?.city;
                  const total = shown.filter((item) => item.cityCode === city?.ibgeCode).length;
                  return (
                    <section class="item-group">
                      {manyCities && city ? (
                        <h2>
                          <span safe>{cityLabel(city)}</span>{" "}
                          <span class="t2" safe>
                            {String(total)}
                          </span>
                        </h2>
                      ) : (
                        ""
                      )}
                      <ItemList
                        saved={saved}
                        items={items.map((item) => ({
                          id: item.id,
                          href: `${base}/${item.id}`,
                          name: item.name,
                          detail: propertiesText(usage.get(item.id) ?? 0),
                        }))}
                      />
                    </section>
                  );
                })
              )}
              <Pagination
                page={page}
                pages={pages}
                href={(pagina) => listUrl({ filtro: filter, q: search, pagina })}
                label="Páginas de bairros"
              />
            </>
          )}
        </PanelPage>
      ),
    );
  });

  // ── Criar ──────────────────────────────────────────────────────────────────

  async function newPage(
    reply: FastifyReply,
    values: FormValues,
    errors: FieldErrors = {},
    problem?: NoticeMessage,
  ) {
    const [shell, states, cities] = await Promise.all([
      shellOf(reply),
      listStates(db),
      listCities(db, values.state ?? ""),
    ]);
    return (
      <PanelPage shell={shell} title="Novo bairro" current="configuracoes" scripts={CITY_SCRIPTS}>
        <PanelHead title="Novo bairro" back={BACK} />
        <Notice notice={problem} />
        <form method="post" action={base} class="box pn-form">
          <CsrfField token={shell.csrf} />
          <CityFields values={values} errors={errors} places={{ states, cities }} />
          <NeighborhoodNamesField values={values} errors={errors} />
          <button type="submit" class="btn btn-primary">
            Criar
          </button>
        </form>
      </PanelPage>
    );
  }

  app.get("/novo", { schema: { querystring: NewQuery } }, async (request, reply) => {
    const place = await initialPlace(db, catalogActorOf(request), await site.identity());
    return send(reply, await newPage(reply, { ...place, names: request.query.nome ?? "" }));
  });

  app.post(
    "/",
    { schema: { body: NewNeighborhoodsBody }, attachValidation: true },
    async (request, reply) => {
      const values = formValues(request.body, ["state", "cityCode", "names"]);
      if (request.validationError) {
        return send(reply.code(400), await newPage(reply, values, {}, INVALID_FORM));
      }
      // "Atualizar municípios" sem JavaScript: só remonta a tela com a lista da UF.
      if (request.body.acao === "municipios") return send(reply, await newPage(reply, values));
      const parsed = parseNewNeighborhoods(
        values,
        await findCity(db, parseCityCode(values.cityCode)),
      );
      if (!parsed.ok) return send(reply.code(400), await newPage(reply, values, parsed.errors));
      let result: Awaited<ReturnType<typeof createNeighborhoods>>;
      try {
        result = await createNeighborhoods(db, parsed.value.city, parsed.value.names);
      } catch (error) {
        if (!(error instanceof DuplicateNeighborhoodError)) throw error;
        return send(
          reply.code(409),
          await newPage(reply, values, {}, err("A lista mudou agora mesmo. Envie de novo.")),
        );
      }
      const { ids, existing } = result;
      request.log.info({ total: ids.length }, "catálogo: bairros criados");
      const params = new URLSearchParams({ aviso: "criados", criados: String(ids.length) });
      if (existing > 0) params.set("existiam", String(existing));
      return reply.redirect(`${base}?${params}`, 303);
    },
  );

  // ── Página do bairro ───────────────────────────────────────────────────────

  async function itemPage(
    reply: FastifyReply,
    item: NeighborhoodWithCity,
    form?: { values: FormValues; errors: FieldErrors; problem?: NoticeMessage },
  ) {
    const url = `${base}/${item.id}`;
    const [shell, all, links, published] = await Promise.all([
      shellOf(reply),
      listNeighborhoods(db),
      neighborhoodLinks(db, item.id),
      findPublicNeighborhood(db, item.slug),
    ]);
    const similar = similarNeighborhoods(all).get(item.id) ?? [];
    const hidden = links.properties.length - PROPERTIES_SHOWN;
    return (
      <PanelPage shell={shell} title={item.name} current="configuracoes">
        <PanelHead title={item.name} back={BACK}>
          {published ? (
            <a class="btn btn-secondary btn-sm" href={neighborhoodPath(item.slug)}>
              <Icon name="external" size={18} />
              Ver página no site
            </a>
          ) : (
            ""
          )}
        </PanelHead>
        {similar.map((other) => (
          <div class="alert alert-warn" role="status">
            <Icon name="alert" />
            <span>
              Parecido com <b safe>{other.name}</b>. São o mesmo bairro?{" "}
              <a href={`${url}/unir?destino=${other.id}`} safe>{`Unir a ${other.name}`}</a>
            </span>
          </div>
        ))}
        <Notice notice={form?.problem} />
        <form method="post" action={url} class="box pn-form">
          <CsrfField token={shell.csrf} />
          <p class="t2" safe>
            {cityLabel(item.city)}
          </p>
          <NeighborhoodFields
            values={form?.values ?? { name: item.name, description: item.description }}
            errors={form?.errors ?? {}}
          />
          <button type="submit" class="btn btn-primary">
            Salvar
          </button>
        </form>
        <Section title="Imóveis neste bairro">
          {links.properties.length === 0 ? (
            <p class="t2">Nenhum imóvel ainda.</p>
          ) : (
            <ul class="link-list">
              {links.properties.slice(0, PROPERTIES_SHOWN).map((property) => (
                <li>
                  <a href={`/painel/imoveis/${property.id}`} safe>
                    {property.title}
                  </a>
                </li>
              ))}
              {hidden > 0 ? (
                <li>
                  <a href={`/painel/imoveis?${new URLSearchParams({ q: item.name })}`} safe>
                    {`Ver mais ${hidden} em Imóveis`}
                  </a>
                </li>
              ) : (
                ""
              )}
            </ul>
          )}
        </Section>
        <div class="row">
          {all.some((other) => other.cityCode === item.cityCode && other.id !== item.id) ? (
            <a class="btn btn-secondary btn-sm" href={`${url}/unir`}>
              Unir a outro bairro
            </a>
          ) : (
            ""
          )}
          <a class="btn btn-secondary btn-sm btn-danger-text" href={`${url}/excluir`}>
            <Icon name="trash" size={18} />
            Excluir bairro
          </a>
        </div>
      </PanelPage>
    );
  }

  app.get(
    "/:neighborhoodId",
    { schema: { params: NeighborhoodParams } },
    async (request, reply) => {
      const item = await findNeighborhood(db, request.params.neighborhoodId);
      return item ? send(reply, await itemPage(reply, item)) : notFound(reply);
    },
  );

  app.post(
    "/:neighborhoodId",
    { schema: { params: NeighborhoodParams, body: NeighborhoodBody }, attachValidation: true },
    async (request, reply) => {
      const { neighborhoodId } = request.params;
      const item = await findNeighborhood(db, neighborhoodId);
      if (!item) return notFound(reply);
      const values = formValues(request.body, ["name", "description"]);
      const rerender = async (errors: FieldErrors, problem?: NoticeMessage) =>
        send(
          reply.code(400),
          await itemPage(reply, item, { values, errors, ...(problem ? { problem } : {}) }),
        );
      if (request.validationError) return rerender({}, INVALID_FORM);
      const parsed = parseNeighborhood(values);
      if (!parsed.ok) return rerender(parsed.errors);
      try {
        if (!(await updateNeighborhood(db, neighborhoodId, parsed.value))) return notFound(reply);
      } catch (error) {
        if (!(error instanceof DuplicateNeighborhoodError)) throw error;
        return rerender({ name: `${error.message} Para juntar os dois, use Unir a outro bairro.` });
      }
      return reply.redirect(
        `${base}?aviso=salvo&item=${neighborhoodId}#${itemAnchor(neighborhoodId)}`,
        303,
      );
    },
  );

  // ── Unir ───────────────────────────────────────────────────────────────────

  // Dois passos, sem JavaScript: escolher o destino e conferir o que muda.
  app.get(
    "/:neighborhoodId/unir",
    { schema: { params: NeighborhoodParams, querystring: MergeQuery } },
    async (request, reply) => {
      const [all, shell] = await Promise.all([listNeighborhoods(db), shellOf(reply)]);
      const item = all.find((other) => other.id === request.params.neighborhoodId);
      if (!item) return notFound(reply);
      const url = `${base}/${item.id}`;
      const others = all.filter(
        (other) => other.cityCode === item.cityCode && other.id !== item.id,
      );
      const target = others.find((other) => other.id === request.query.destino);
      const title = target ? `Unir ${item.name} a ${target.name}?` : `Unir ${item.name}`;
      const links = target ? await neighborhoodLinks(db, item.id) : undefined;
      return send(
        reply,
        await (
          <PanelPage
            shell={shell}
            title="Unir bairros"
            current="configuracoes"
            scripts={CITY_SCRIPTS}
          >
            {target && links ? (
              <section class="box stack confirm" aria-labelledby="confirmar">
                <h1 id="confirmar" safe>
                  {title}
                </h1>
                <p safe>{mergeText(item.name, target.name, links)}</p>
                <div class="dlg-acts">
                  <a class="btn btn-secondary" href={url}>
                    Cancelar
                  </a>
                  <form method="post" action={`${url}/unir`}>
                    <CsrfField token={shell.csrf} />
                    <input type="hidden" name="destino" value={target.id} />
                    <button type="submit" class="btn btn-primary">
                      Unir bairros
                    </button>
                  </form>
                </div>
              </section>
            ) : (
              <>
                <PanelHead title={title} back={{ href: url, label: item.name }} />
                <form method="get" action={`${url}/unir`} class="box pn-form confirm">
                  <p>
                    <label>
                      <span safe>{`Bairro de ${cityLabel(item.city)} que fica na lista`}</span>{" "}
                      <select name="destino" required data-combo="Bairro|Bairros">
                        <option value="">Escolha…</option>
                        {others.map((other) => (
                          <option value={other.id} safe>
                            {other.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </p>
                  <button type="submit" class="btn btn-primary">
                    Continuar
                  </button>
                </form>
              </>
            )}
          </PanelPage>
        ),
      );
    },
  );

  app.post(
    "/:neighborhoodId/unir",
    { schema: { params: NeighborhoodParams, body: MergeBody } },
    async (request, reply) => {
      const target = request.body.destino;
      if (!(await mergeNeighborhoods(db, request.params.neighborhoodId, target))) {
        return notFound(reply);
      }
      request.log.info("catálogo: bairros unidos");
      // Ainda há parecidos: a limpeza continua neles.
      const pending = similarNeighborhoods(await listNeighborhoods(db)).size > 0;
      return reply.redirect(
        `${base}?aviso=unido&item=${target}${pending ? "&filtro=parecidos" : ""}`,
        303,
      );
    },
  );

  // ── Excluir ────────────────────────────────────────────────────────────────

  app.get(
    "/:neighborhoodId/excluir",
    { schema: { params: NeighborhoodParams } },
    async (request, reply) => {
      const item = await findNeighborhood(db, request.params.neighborhoodId);
      if (!item) return notFound(reply);
      const [shell, links] = await Promise.all([shellOf(reply), neighborhoodLinks(db, item.id)]);
      const url = `${base}/${item.id}`;
      return send(
        reply,
        await (
          <PanelPage shell={shell} title="Excluir bairro" current="configuracoes">
            {links.properties.length > 0 ? (
              <section class="box stack confirm">
                <h1 safe>{`${item.name} tem ${propertiesText(links.properties.length)}`}</h1>
                <p>
                  Só dá para excluir um bairro sem imóveis. Una a outro bairro, e os imóveis vão
                  junto, ou troque o bairro de cada um.
                </p>
                <div class="dlg-acts">
                  <a class="btn btn-secondary" href={url}>
                    Ver os imóveis
                  </a>
                  <a class="btn btn-primary" href={`${url}/unir`}>
                    Unir a outro bairro
                  </a>
                </div>
              </section>
            ) : (
              <ConfirmContent
                title={`Excluir o bairro ${item.name}?`}
                text={deleteText(links)}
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
    "/:neighborhoodId/excluir",
    { schema: { params: NeighborhoodParams, body: CsrfBody } },
    async (request, reply) => {
      const { neighborhoodId } = request.params;
      const result = await deleteNeighborhood(db, neighborhoodId);
      // Ganhou um imóvel no meio do caminho: a página de exclusão explica a saída.
      if (result === "in-use") return reply.redirect(`${base}/${neighborhoodId}/excluir`, 303);
      if (result === "not-found") return notFound(reply);
      request.log.info("catálogo: bairro excluído");
      return reply.redirect(`${base}?aviso=excluido`, 303);
    },
  );
};
