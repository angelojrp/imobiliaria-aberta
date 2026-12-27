import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { and, inArray } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { managedPropertiesFilter } from "../../catalog/access.js";
import {
  groupListings,
  listPanelOffers,
  listPublishedOffers,
  type PublicListing,
  panelOfferPrice,
  panelPrices,
} from "../../catalog/catalog.js";
import type { FieldErrors, FormValues } from "../../catalog/forms.js";
import type { OfferPurpose } from "../../catalog/model.js";
import type { Database } from "../../db/client.js";
import { properties } from "../../db/schema.js";
import { findDemandItem } from "../../demands/demands.js";
import { offerMatches } from "../../demands/matches.js";
import {
  parseSelectionText,
  SELECTION_INTRO_MAX,
  SELECTION_ITEMS_MAX,
  SELECTION_LINK_DAYS,
  SELECTION_TITLE_MAX,
  SelectionPropertyIds,
  SelectionText,
  selectionUrl,
} from "../../selections/model.js";
import {
  addSelectionItems,
  createSelection,
  createSelectionLink,
  deleteSelection,
  endSelectionLink,
  findSelection,
  type ItemsResult,
  listSelections,
  managedPropertyIds,
  moveSelectionItem,
  removeSelectionItem,
  renewSelection,
  type SelectionLinkState,
  type SelectionWithItems,
  selectionLinkState,
  selectionListings,
  updateSelectionText,
} from "../../selections/selections.js";
import type { SiteSettings } from "../../site/settings.js";
import { locationText } from "../../views/catalog.js";
import { chatUrl } from "../../views/demand-matches.js";
import {
  ActionButton,
  CsrfField,
  err,
  FieldError,
  FORM_ERROR,
  INVALID_FORM,
  invalidAttrs,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  Section,
  warn,
} from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { photoVariantUrl } from "../../views/images.js";
import { PUBLIC_PHOTO_PREFIX, PURPOSE_BADGES } from "../../views/offer-card.js";
import { brasiliaDayText } from "../../views/owner-report.js";
import {
  Chip,
  type Confirmation,
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  type PanelShell,
  panelShell,
} from "../../views/panel.js";
import { assetUrl } from "../assets.js";
import { listingCode } from "../listing.js";
import { catalogActorOf } from "./context.js";
import { COPY_SCRIPT } from "./google.js";

export interface SelectionPanelOptions {
  db: Database;
  site: SiteSettings;
  /** Endereço público do site, para o link da seleção. */
  baseUrl: string;
  /** AUTH_SECRET: cifra a chave do link, para o painel mostrá-lo de novo. */
  secret: string;
}

export const SELECTIONS_PATH = "/painel/selecoes";

const NOTICES: Record<string, NoticeMessage> = {
  "selecao-criada": ok("Seleção criada. Confira a ordem e mande o link."),
  "selecao-salva": ok("Alterações salvas."),
  "imoveis-salvos": ok("Lista de imóveis atualizada."),
  "nada-marcado": warn("Nenhum imóvel novo foi marcado."),
  "imoveis-demais": err(`A seleção aceita até ${SELECTION_ITEMS_MAX} imóveis.`),
  renovado: ok(`Link renovado: vale por mais ${SELECTION_LINK_DAYS} dias, no mesmo endereço.`),
  encerrado: ok("Link encerrado. Ele não abre mais."),
  "link-novo": ok(`Link novo gerado. Ele vale por ${SELECTION_LINK_DAYS} dias.`),
  excluida: ok("Seleção excluída."),
};

const PURPOSE_PHRASES: Record<OfferPurpose, string> = {
  sale: "à venda",
  rent: "para alugar",
  seasonal: "para temporada",
};

const TITLE_HINT = "Aparece na página. Não escreva o nome do cliente.";

const SelectionParams = Type.Object(
  { selectionId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const ItemParams = Type.Object(
  {
    selectionId: Type.String({ format: "uuid" }),
    propertyId: Type.String({ format: "uuid" }),
  },
  { additionalProperties: false },
);
const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const NewQuery = Type.Object(
  { demanda: Type.Optional(Type.String({ format: "uuid" })) },
  { additionalProperties: false },
);
const csrf = { _csrf: Type.Optional(Type.String({ maxLength: 200 })) };
const CsrfBody = Type.Object(csrf, { additionalProperties: false });
const CreateBody = Type.Object(
  {
    ...csrf,
    ...SelectionText,
    propertyId: Type.Optional(SelectionPropertyIds),
    demanda: Type.Optional(Type.String({ format: "uuid" })),
  },
  { additionalProperties: false },
);
const TextBody = Type.Object({ ...csrf, ...SelectionText }, { additionalProperties: false });
const AddBody = Type.Object(
  { ...csrf, propertyId: Type.Optional(SelectionPropertyIds) },
  { additionalProperties: false },
);

const END_LINK: Confirmation = {
  title: "Encerrar o link?",
  text: "Quem tem o endereço deixa de ver a seleção. Um link novo terá outro endereço.",
  confirmLabel: "Encerrar link",
  icon: "x-circle",
};

const REMOVE_SELECTION: Confirmation = {
  title: "Excluir a seleção?",
  text: "A seleção e o link dela são apagados. Os imóveis continuam. Não dá para desfazer.",
  confirmLabel: "Excluir seleção",
};

function countText(total: number, one: string, many: string): string {
  return total === 1 ? `1 ${one}` : `${total} ${many}`;
}

/** `prices`: os valores que a pessoa pode ver, mesmo sem preço público (#526). */
type Prices = ReadonlyMap<string, number>;

function pricesText(listing: PublicListing, prices: Prices): string {
  return listing.offers
    .map((offer) => `${PURPOSE_BADGES[offer.purpose]}: ${panelOfferPrice(offer, prices)}`)
    .join(" · ");
}

function detailsText(listing: PublicListing): string {
  return [locationText({ ...listing.location, reference: "" }), `Cód. ${listingCode(listing.id)}`]
    .filter(Boolean)
    .join(" · ");
}

/** Caixas de marcação dos imóveis no ar; a ordem da lista é a da seleção nova. */
function PropertyChecks({
  listings,
  prices,
  checked,
}: {
  listings: readonly PublicListing[];
  prices: Prices;
  checked: ReadonlySet<string>;
}): JSX.Element {
  return (
    <>
      {listings.map((listing) => (
        <label class="check">
          <input
            type="checkbox"
            name="propertyId"
            value={listing.id}
            checked={checked.has(listing.id)}
          />
          <span class="stack prop-info">
            <b safe>{listing.property.title}</b>
            <span class="small num" safe>
              {pricesText(listing, prices)}
            </span>
            <span class="small t2" safe>
              {detailsText(listing)}
            </span>
          </span>
        </label>
      ))}
    </>
  );
}

function TextFields({ values, errors }: { values: FormValues; errors: FieldErrors }): JSX.Element {
  return (
    <>
      <p class="field">
        <label for="selecao-titulo">Título</label>
        <input
          id="selecao-titulo"
          class="input"
          name="title"
          value={values.title ?? ""}
          required
          maxlength={SELECTION_TITLE_MAX}
          {...invalidAttrs("erro-title", errors.title)}
        />
        <small>{TITLE_HINT}</small>
        <FieldError id="erro-title" message={errors.title} />
      </p>
      <p class="field">
        <label for="selecao-texto">Texto (opcional)</label>
        <textarea
          id="selecao-texto"
          class="textarea"
          name="intro"
          rows="3"
          maxlength={SELECTION_INTRO_MAX}
          {...invalidAttrs("erro-intro", errors.intro)}
          safe
        >
          {values.intro ?? ""}
        </textarea>
        <FieldError id="erro-intro" message={errors.intro} />
      </p>
    </>
  );
}

function LinkStateChip({ link }: { link: SelectionLinkState }): JSX.Element {
  if (link.state === "ended") {
    return (
      <Chip tone="line" icon="x-circle">
        Encerrada
      </Chip>
    );
  }
  if (link.state === "expired") {
    return (
      <Chip tone="warn" icon="clock">
        Vencida
      </Chip>
    );
  }
  return (
    <Chip tone="ok" icon="check-circle">
      <span safe>{`Vale até ${brasiliaDayText(link.expiresAt)}`}</span>
    </Chip>
  );
}

/** O link da seleção: copiar, enviar, renovar, encerrar ou gerar outro. */
function LinkBlock({
  link,
  url,
  base,
  shell,
}: {
  link: SelectionLinkState;
  url: string;
  base: string;
  shell: PanelShell;
}): JSX.Element {
  const renew = (
    <ActionButton
      action={`${base}/renovar`}
      csrf={shell.csrf}
      label={`Renovar por ${SELECTION_LINK_DAYS} dias`}
    />
  );
  const end = (
    <ConfirmLink
      href={`${base}/encerrar`}
      action={`${base}/encerrar`}
      csrf={shell.csrf}
      label="Encerrar link"
      {...END_LINK}
    />
  );
  return (
    <Section title="Link para o cliente" id="link">
      <div class="row">
        <LinkStateChip link={link} />
      </div>
      {link.state === "ok" ? (
        <>
          <p class="row" data-copy>
            <input
              class="input"
              readonly
              value={url}
              aria-label="Link da seleção"
              size="60"
              autocomplete="off"
              spellcheck="false"
            />
          </p>
          <div class="row">
            <a
              class="btn btn-primary btn-sm"
              href={chatUrl(null, `Separei estes imóveis para você: ${url}`)}
              rel="noopener noreferrer"
              target="_blank"
            >
              <Icon name="chat" size={18} />
              Enviar no WhatsApp
            </a>
            <a
              class="btn btn-secondary btn-sm"
              href={url}
              rel="noopener noreferrer"
              target="_blank"
            >
              <Icon name="external" size={18} />
              Abrir página
            </a>
            {renew}
            {end}
          </div>
        </>
      ) : link.state === "expired" ? (
        <>
          <p class="small t2" safe>
            {`O link venceu em ${brasiliaDayText(link.expiresAt)} e não abre. Renovar devolve o mesmo endereço.`}
          </p>
          <div class="row">
            {renew}
            {end}
          </div>
        </>
      ) : link.state === "unreadable" ? (
        <>
          <p class="small t2">
            O link continua valendo, mas o painel não consegue mais mostrá-lo. Para copiar de novo,
            gere outro: o antigo para de abrir.
          </p>
          <div class="row">
            <ActionButton action={`${base}/link`} csrf={shell.csrf} label="Gerar outro link" />
            {end}
          </div>
        </>
      ) : (
        <>
          <p class="small t2">Link encerrado: a página não abre.</p>
          <div class="row">
            <ActionButton action={`${base}/link`} csrf={shell.csrf} label="Gerar link novo" />
          </div>
        </>
      )}
    </Section>
  );
}

/**
 * Seleções de imóveis enviadas por link (/painel/selecoes, #493). Todos os
 * papéis criam; o corretor (#139) vê só as suas e inclui só os imóveis que
 * mantém. A de outro responde 404, como a inexistente.
 */
export const selectionPanelRoutes: FastifyPluginAsyncTypebox<SelectionPanelOptions> = async (
  app,
  { db, site, baseUrl, secret },
) => {
  const base = SELECTIONS_PATH;

  const send = (reply: FastifyReply, html: JSX.Element) =>
    reply.type("text/html; charset=utf-8").send(html);

  const origin = (request: FastifyRequest) => baseUrl || `${request.protocol}://${request.host}`;

  const shellOf = async (request: FastifyRequest, reply: FastifyReply) =>
    panelShell(request, reply, (await site.identity()).name);

  /** Seleção inexistente ou de outro corretor: 404, a mesma resposta nos dois casos. */
  const hidden = async (request: FastifyRequest, reply: FastifyReply) => {
    const shell = await shellOf(request, reply);
    return send(
      reply.code(404),
      await (
        <PanelPage shell={shell} title="Seleção não encontrada" current="selecoes">
          <PanelHead title="Seleção não encontrada" back={{ href: base, label: "Seleções" }} />
          <p>Esta seleção não existe ou não está entre as suas.</p>
        </PanelPage>
      ),
    );
  };

  /** Os imóveis no ar que a pessoa pode incluir, os publicados há menos tempo primeiro. */
  async function pickable(request: FastifyRequest) {
    const offers = await listPanelOffers(db);
    const listings = groupListings(offers);
    const allowed = await managedPropertyIds(
      db,
      catalogActorOf(request),
      listings.map((listing) => listing.id),
    );
    return {
      offers,
      listings: listings.filter((listing) => allowed.has(listing.id)),
      prices: panelPrices(offers.filter((offer) => allowed.has(offer.propertyId))),
    };
  }

  /** A demanda de onde a seleção parte, se a pessoa a vê, com o que combina com ela. */
  async function fromDemand(request: FastifyRequest, demandId: string | undefined) {
    if (!demandId) return undefined;
    const demand = await findDemandItem(db, catalogActorOf(request), demandId);
    if (!demand) return undefined;
    const offers = await listPanelOffers(db, { purpose: demand.purpose });
    const matching = new Set(
      offers.filter((offer) => offerMatches(demand, offer)).map((offer) => offer.propertyId),
    );
    return { demand, matching, offering: new Set(offers.map((offer) => offer.propertyId)) };
  }

  async function newPage(
    request: FastifyRequest,
    reply: FastifyReply,
    form: {
      demandId?: string | undefined;
      values?: FormValues;
      errors?: FieldErrors;
      checked?: readonly string[];
      notice?: NoticeMessage;
    },
  ) {
    const [{ listings, prices }, origin] = await Promise.all([
      pickable(request),
      fromDemand(request, form.demandId),
    ]);
    if (form.demandId && !origin) return hidden(request, reply);
    const matching = listings.filter((listing) => origin?.matching.has(listing.id));
    const others = listings.filter((listing) => !origin?.matching.has(listing.id));
    const left = origin ? origin.matching.size - matching.length : 0;
    const checked = new Set(
      form.checked ?? matching.slice(0, SELECTION_ITEMS_MAX).map((listing) => listing.id),
    );
    // Sugestão sem nada do cliente: finalidade e município da demanda.
    const values: FormValues =
      form.values ??
      (origin
        ? {
            title:
              `Imóveis ${PURPOSE_PHRASES[origin.demand.purpose]} em ${origin.demand.cityName}`.slice(
                0,
                SELECTION_TITLE_MAX,
              ),
          }
        : {});
    const errors = form.errors ?? {};
    const shell = await shellOf(request, reply);
    return send(
      reply,
      await (
        <PanelPage shell={shell} title="Nova seleção" current="selecoes">
          <PanelHead title="Nova seleção" back={{ href: base, label: "Seleções" }} />
          <Notice notice={Object.keys(errors).length > 0 ? FORM_ERROR : form.notice} />
          {listings.length === 0 ? (
            <div class="empty">
              <p>
                {origin && left > 0
                  ? "Os imóveis que combinam são de outras pessoas: só entram na seleção os que você mantém."
                  : "Nenhum imóvel seu está no ar. Publique um imóvel para montar a seleção."}
              </p>
            </div>
          ) : (
            <form method="post" action={base} class="box pn-form">
              <CsrfField token={shell.csrf} />
              {form.demandId ? <input type="hidden" name="demanda" value={form.demandId} /> : ""}
              <TextFields values={values} errors={errors} />
              {matching.length > 0 ? (
                <fieldset>
                  <legend>Combinam com a demanda</legend>
                  <PropertyChecks listings={matching} prices={prices} checked={checked} />
                </fieldset>
              ) : (
                ""
              )}
              {left > 0 ? (
                <p class="small t2" safe>
                  {`${countText(left, "imóvel que combina é mantido", "imóveis que combinam são mantidos")} por outra pessoa e não ${left === 1 ? "entra" : "entram"} na sua seleção.`}
                </p>
              ) : (
                ""
              )}
              {others.length > 0 ? (
                <fieldset>
                  <legend>{origin ? "Outros imóveis no ar" : "Imóveis"}</legend>
                  <PropertyChecks listings={others} prices={prices} checked={checked} />
                </fieldset>
              ) : (
                ""
              )}
              <p class="small t2">
                {`Até ${SELECTION_ITEMS_MAX} imóveis. O link vale ${SELECTION_LINK_DAYS} dias.`}
              </p>
              <button type="submit" class="btn btn-primary">
                Criar seleção
              </button>
            </form>
          )}
        </PanelPage>
      ),
    );
  }

  app.get("/", { schema: { querystring: Query } }, async (request, reply) => {
    const selections = await listSelections(db, catalogActorOf(request));
    const propertyIds = [...new Set(selections.flatMap((s) => s.items.map((i) => i.propertyId)))];
    const offers = await listPublishedOffers(db, { propertyIds });
    const shell = await shellOf(request, reply);
    return send(
      reply,
      await (
        <PanelPage shell={shell} title="Seleções" current="selecoes">
          <PanelHead title="Seleções">
            <a class="btn btn-primary" href={`${base}/nova`}>
              <Icon name="plus" />
              Nova seleção
            </a>
          </PanelHead>
          <Notice notice={noticeFor(NOTICES, request.query.aviso)} />
          <p class="t2">Uma página com os imóveis que você escolheu, para mandar por link.</p>
          {selections.length === 0 ? (
            <div class="empty">
              <p>Nenhuma seleção ainda.</p>
            </div>
          ) : (
            <ul class="box lead-list">
              {selections.map((selection) => {
                const onAir = selectionListings(selection.items, offers).length;
                return (
                  <li class="lead-row demand-row" data-selection={selection.id}>
                    <span class="stack lead-main">
                      <a class="lead-name" href={`${base}/${selection.id}`} safe>
                        {selection.title}
                      </a>
                      <span class="small t2" safe>
                        {`${countText(selection.items.length, "imóvel", "imóveis")} · ${onAir} no ar`}
                      </span>
                    </span>
                    <span class="row demand-side">
                      <LinkStateChip link={selectionLinkState(selection, secret)} />
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </PanelPage>
      ),
    );
  });

  app.get(
    "/nova",
    { schema: { querystring: NewQuery }, attachValidation: true },
    async (request, reply) => {
      if (request.validationError) return hidden(request, reply);
      return newPage(request, reply, { demandId: request.query.demanda });
    },
  );

  app.post(
    "/",
    { schema: { body: CreateBody }, attachValidation: true },
    async (request, reply) => {
      if (request.validationError) {
        return newPage(request, reply.code(400), { notice: INVALID_FORM });
      }
      const { demanda, propertyId = [] } = request.body;
      const values: FormValues = { title: request.body.title, intro: request.body.intro };
      const form = { demandId: demanda, values, checked: propertyId };
      const parsed = parseSelectionText(values);
      if (!parsed.ok) {
        return newPage(request, reply.code(400), { ...form, errors: parsed.errors });
      }
      const origin = await fromDemand(request, demanda);
      const result = await createSelection(
        db,
        catalogActorOf(request),
        parsed.value,
        propertyId,
        secret,
        (id) => (origin?.offering.has(id) ? origin.demand.purpose : null),
      );
      if (!result.ok) {
        const notice =
          result.reason === "empty"
            ? err("Marque ao menos um imóvel.")
            : err(`A seleção aceita até ${SELECTION_ITEMS_MAX} imóveis.`);
        return newPage(request, reply.code(400), { ...form, notice });
      }
      request.log.info("seleções: seleção criada");
      return reply.redirect(`${base}/${result.id}?aviso=selecao-criada`, 303);
    },
  );

  async function detailPage(
    request: FastifyRequest,
    reply: FastifyReply,
    selection: SelectionWithItems,
    form: { values?: FormValues; errors?: FieldErrors; notice?: NoticeMessage | undefined } = {},
  ) {
    const actor = catalogActorOf(request);
    const ids = selection.items.map((item) => item.propertyId);
    const [{ offers, listings, prices }, titles] = await Promise.all([
      pickable(request),
      // O título do imóvel fora do ar só aparece para quem o mantém.
      ids.length === 0
        ? Promise.resolve([])
        : db
            .select({ id: properties.id, title: properties.title })
            .from(properties)
            .where(and(inArray(properties.id, ids), managedPropertiesFilter(actor))),
    ]);
    const onAir = new Map(
      selectionListings(selection.items, offers).map(({ item, listing }) => [
        item.propertyId,
        listing,
      ]),
    );
    const titleOf = new Map(titles.map((row) => [row.id, row.title]));
    const available = listings.filter((listing) => !ids.includes(listing.id));
    const link = selectionLinkState(selection, secret);
    const url = link.state === "ok" ? selectionUrl(origin(request), link.key) : "";
    const path = `${base}/${selection.id}`;
    const errors = form.errors ?? {};
    const shell = await shellOf(request, reply);
    return send(
      reply,
      await (
        <PanelPage
          shell={shell}
          title={selection.title}
          current="selecoes"
          scripts={[assetUrl(COPY_SCRIPT)]}
        >
          <PanelHead title={selection.title} back={{ href: base, label: "Seleções" }} />
          <Notice notice={Object.keys(errors).length > 0 ? FORM_ERROR : form.notice} />
          <LinkBlock link={link} url={url} base={path} shell={shell} />
          <Section title={`Imóveis (${selection.items.length})`} id="imoveis">
            {selection.items.length === 0 ? (
              <p class="small t2">Nenhum imóvel nesta seleção.</p>
            ) : (
              <ol class="prop-list">
                {selection.items.map((item, index) => {
                  const listing = onAir.get(item.propertyId);
                  const title =
                    listing?.property.title ??
                    titleOf.get(item.propertyId) ??
                    "Imóvel indisponível";
                  const cover = listing?.photos[0];
                  const action = `${path}/imoveis/${item.propertyId}`;
                  return (
                    <li class="prop-row" data-item={item.propertyId}>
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
                        <b safe>{title}</b>
                        {listing ? (
                          <>
                            <span class="small num" safe>
                              {pricesText(listing, prices)}
                            </span>
                            <span class="small t2" safe>
                              {detailsText(listing)}
                            </span>
                          </>
                        ) : (
                          <>
                            <span class="row">
                              <Chip tone="warn" icon="eye-off">
                                Fora do ar
                              </Chip>
                            </span>
                            <span class="small t2">
                              {item.purpose
                                ? `Sem oferta ${PURPOSE_PHRASES[item.purpose]} no ar: não aparece na página.`
                                : "Não aparece na página."}
                            </span>
                          </>
                        )}
                      </div>
                      <div class="acts">
                        {index > 0 ? (
                          <ActionButton
                            action={`${action}/subir`}
                            csrf={shell.csrf}
                            label="Subir"
                            ariaLabel={`Subir: ${title}`}
                          />
                        ) : (
                          ""
                        )}
                        {index < selection.items.length - 1 ? (
                          <ActionButton
                            action={`${action}/descer`}
                            csrf={shell.csrf}
                            label="Descer"
                            ariaLabel={`Descer: ${title}`}
                          />
                        ) : (
                          ""
                        )}
                        <ActionButton
                          action={`${action}/remover`}
                          csrf={shell.csrf}
                          label="Tirar"
                          ariaLabel={`Tirar da seleção: ${title}`}
                        />
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </Section>
          {available.length > 0 ? (
            <Section title="Acrescentar imóveis" id="acrescentar">
              <details>
                <summary safe>
                  {countText(available.length, "outro imóvel no ar", "outros imóveis no ar")}
                </summary>
                <form method="post" action={`${path}/imoveis`} class="pn-form">
                  <CsrfField token={shell.csrf} />
                  <fieldset>
                    <legend>Marque os que entram no fim da lista</legend>
                    <PropertyChecks listings={available} prices={prices} checked={new Set()} />
                  </fieldset>
                  <button type="submit" class="btn btn-secondary">
                    Acrescentar
                  </button>
                </form>
              </details>
            </Section>
          ) : (
            ""
          )}
          <Section title="Título e texto" id="texto">
            <form method="post" action={path} class="pn-form">
              <CsrfField token={shell.csrf} />
              <TextFields
                values={form.values ?? { title: selection.title, intro: selection.intro }}
                errors={errors}
              />
              <button type="submit" class="btn btn-primary">
                Salvar
              </button>
            </form>
          </Section>
          <div class="row">
            <ConfirmLink
              href={`${path}/excluir`}
              action={`${path}/excluir`}
              csrf={shell.csrf}
              label="Excluir seleção"
              {...REMOVE_SELECTION}
            />
          </div>
        </PanelPage>
      ),
    );
  }

  app.get(
    "/:selectionId",
    { schema: { params: SelectionParams, querystring: Query } },
    async (request, reply) => {
      const selection = await findSelection(
        db,
        catalogActorOf(request),
        request.params.selectionId,
      );
      if (!selection) return hidden(request, reply);
      return detailPage(request, reply, selection, {
        notice: noticeFor(NOTICES, request.query.aviso),
      });
    },
  );

  app.post(
    "/:selectionId",
    { schema: { params: SelectionParams, body: TextBody }, attachValidation: true },
    async (request, reply) => {
      const actor = catalogActorOf(request);
      // Endereço que não é de uma seleção: o mesmo 404 da inexistente.
      const selection = await findSelection(db, actor, request.params.selectionId);
      if (!selection) return hidden(request, reply);
      if (request.validationError) {
        return detailPage(request, reply.code(400), selection, { notice: INVALID_FORM });
      }
      const values: FormValues = { title: request.body.title, intro: request.body.intro };
      const parsed = parseSelectionText(values);
      if (!parsed.ok) {
        return detailPage(request, reply.code(400), selection, { values, errors: parsed.errors });
      }
      await updateSelectionText(db, actor, selection.id, parsed.value);
      return reply.redirect(`${base}/${selection.id}?aviso=selecao-salva`, 303);
    },
  );

  /** Depois de mexer na lista, volta à seleção com o aviso do que aconteceu. */
  const afterItems = (
    request: FastifyRequest,
    reply: FastifyReply,
    id: string,
    result: ItemsResult,
  ) => {
    if (result === "not-found") return hidden(request, reply);
    const notice = {
      saved: "imoveis-salvos",
      empty: "nada-marcado",
      "too-many": "imoveis-demais",
    }[result];
    return reply.redirect(`${base}/${id}?aviso=${notice}`, 303);
  };

  app.post(
    "/:selectionId/imoveis",
    { schema: { params: SelectionParams, body: AddBody } },
    async (request, reply) => {
      const { selectionId } = request.params;
      const result = await addSelectionItems(
        db,
        catalogActorOf(request),
        selectionId,
        request.body.propertyId ?? [],
      );
      return afterItems(request, reply, selectionId, result);
    },
  );

  for (const [action, change] of [
    ["subir", (...args) => moveSelectionItem(...args, -1)],
    ["descer", (...args) => moveSelectionItem(...args, 1)],
    ["remover", removeSelectionItem],
  ] as [string, typeof removeSelectionItem][]) {
    app.post(
      `/:selectionId/imoveis/:propertyId/${action}`,
      { schema: { params: ItemParams, body: CsrfBody } },
      async (request, reply) => {
        const { selectionId, propertyId } = request.params;
        const result = await change(db, catalogActorOf(request), selectionId, propertyId);
        return afterItems(request, reply, selectionId, result);
      },
    );
  }

  /** Renovar e gerar link novo: só o token, e volta à seleção com o aviso. */
  for (const [action, notice, change] of [
    ["renovar", "renovado", renewSelection],
    [
      "link",
      "link-novo",
      (database, actor, id) => createSelectionLink(database, actor, id, secret),
    ],
  ] as [string, string, typeof renewSelection][]) {
    app.post(
      `/:selectionId/${action}`,
      { schema: { params: SelectionParams, body: CsrfBody } },
      async (request, reply) => {
        const { selectionId } = request.params;
        if (!(await change(db, catalogActorOf(request), selectionId))) {
          return hidden(request, reply);
        }
        return reply.redirect(`${base}/${selectionId}?aviso=${notice}`, 303);
      },
    );
  }

  /** Encerrar e excluir: página de confirmação (sem JavaScript) e o POST. */
  for (const { action, confirmation, change, done } of [
    {
      action: "encerrar",
      confirmation: END_LINK,
      change: endSelectionLink,
      done: (id: string) => `${base}/${id}?aviso=encerrado`,
    },
    {
      action: "excluir",
      confirmation: REMOVE_SELECTION,
      change: deleteSelection,
      done: () => `${base}?aviso=excluida`,
    },
  ]) {
    app.get(
      `/:selectionId/${action}`,
      { schema: { params: SelectionParams } },
      async (request, reply) => {
        const selection = await findSelection(
          db,
          catalogActorOf(request),
          request.params.selectionId,
        );
        if (!selection) return hidden(request, reply);
        const shell = await shellOf(request, reply);
        const path = `${base}/${selection.id}`;
        return send(
          reply,
          await (
            <PanelPage shell={shell} title={confirmation.title} current="selecoes">
              <ConfirmContent
                {...confirmation}
                action={`${path}/${action}`}
                csrf={shell.csrf}
                cancelHref={path}
              />
            </PanelPage>
          ),
        );
      },
    );
    app.post(
      `/:selectionId/${action}`,
      { schema: { params: SelectionParams, body: CsrfBody } },
      async (request, reply) => {
        const { selectionId } = request.params;
        if (!(await change(db, catalogActorOf(request), selectionId))) {
          return hidden(request, reply);
        }
        return reply.redirect(done(selectionId), 303);
      },
    );
  }
};
