import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import {
  type AttributeWithValue,
  addOffer,
  attributesOfProperty,
  createListing,
  DuplicatePurposeError,
  findProperty,
  listProperties,
  type PropertyWithOffers,
  publishOffer,
  saveAttributeValues,
  setOfferAvailability,
  updateOfferPrice,
  updateProperty,
  withdrawOffer,
} from "../../catalog/catalog.js";
import {
  AttributeValuesBody,
  attributeFieldName,
  type FieldErrors,
  type FormValues,
  NewListingBody,
  NewOfferBody,
  OfferPriceBody,
  PropertyBody,
  parseAttributeValues,
  parseOffer,
  parsePrice,
  parseProperty,
} from "../../catalog/forms.js";
import {
  formatOfferPrice,
  formatPriceInput,
  OFFER_PURPOSE_LABELS,
  OFFER_PURPOSES,
  OFFER_STATUS_LABELS,
  PROPERTY_TYPE_LABELS,
  publicLocation,
  trimDecimal,
} from "../../catalog/model.js";
import { listPhotos, type Photo } from "../../catalog/photos.js";
import type { Database } from "../../db/client.js";
import type { MediaStorage } from "../../media/storage.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  AttributeValueFields,
  characteristicsText,
  LocationLine,
  OfferFields,
  PriceInput,
  PropertyFields,
} from "../../views/catalog.js";
import { ActionButton, CsrfField, formatDate, Notice, Section } from "../../views/forms.js";
import { Layout } from "../../views/layout.js";
import { panelOf } from "./context.js";
import { PHOTO_NOTICES, PHOTO_SCRIPTS, PhotosSection, photoRoutes } from "./photos.js";

/** Avisos depois de cada ação; a URL só carrega o código, nunca o texto. */
const NOTICES: Record<string, string> = {
  "imovel-criado": "Imóvel cadastrado. A oferta está em rascunho: publique quando quiser.",
  "imovel-salvo": "Dados do imóvel salvos.",
  "oferta-criada": "Oferta criada em rascunho.",
  "preco-salvo": "Preço salvo.",
  "oferta-publicada": "Oferta publicada. Ela já aparece no site.",
  "oferta-retirada": "Oferta retirada do site. Ela continua aqui e pode ser publicada de novo.",
  "ja-publicada": "A oferta já estava publicada.",
  "nao-publicada": "A oferta não estava publicada.",
  "disponibilidade-confirmada": "Disponibilidade confirmada.",
  "oferta-indisponivel": "Oferta marcada como indisponível. Ela não aparece no site.",
  "campos-salvos": "Campos adicionais salvos.",
  "nao-encontrado": "Item não encontrado.",
  ...PHOTO_NOTICES,
};

const FORM_ERROR = "Confira os campos destacados.";
const FORM_ERROR_PHOTOS = "Confira as fotos enviadas.";
const INVALID_FORM = "Não foi possível ler o formulário. Confira os dados e tente de novo.";

const NoticeQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);

const PropertyParams = Type.Object(
  { id: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);

const OfferParams = Type.Object(
  { id: Type.String({ format: "uuid" }), offerId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);

const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

/** Só os campos de texto conhecidos, para repreencher o formulário depois de um erro. */
function formValues(body: unknown, fields: readonly string[]): FormValues {
  const values: FormValues = {};
  if (typeof body !== "object" || body === null) return values;
  for (const field of fields) {
    const value = (body as Record<string, unknown>)[field];
    if (typeof value === "string") values[field] = value.slice(0, 5000);
  }
  return values;
}

const PROPERTY_FIELDS = [
  "type",
  "title",
  "description",
  "bedrooms",
  "bathrooms",
  "parkingSpaces",
  "builtArea",
  "landArea",
  "city",
  "neighborhood",
  "reference",
  "latitude",
  "longitude",
  "locationPrecision",
] as const;
const OFFER_FIELDS = ["purpose", "price"] as const;

const numberValue = (value: number | null) => (value === null ? "" : String(value));

function propertyValues(property: PropertyWithOffers): FormValues {
  return {
    type: property.type,
    title: property.title,
    description: property.description,
    bedrooms: numberValue(property.bedrooms),
    bathrooms: numberValue(property.bathrooms),
    parkingSpaces: numberValue(property.parkingSpaces),
    builtArea: numberValue(property.builtArea),
    landArea: numberValue(property.landArea),
    city: property.city,
    neighborhood: property.neighborhood,
    reference: property.reference,
    latitude: property.latitude === null ? "" : trimDecimal(property.latitude),
    longitude: property.longitude === null ? "" : trimDecimal(property.longitude),
    locationPrecision: property.locationPrecision,
  };
}

function attributeFormValues(attributes: readonly AttributeWithValue[]): FormValues {
  const values: FormValues = {};
  for (const attribute of attributes) {
    values[attributeFieldName(attribute.id)] =
      attribute.value === null ? "" : String(attribute.value);
  }
  return values;
}

/** Estado de um formulário da página do imóvel que voltou com erro. */
interface PropertyPageState {
  attributes?: { values: FormValues; errors: FieldErrors };
  notice?: string | undefined;
  property?: { values: FormValues; errors: FieldErrors };
  newOffer?: { values: FormValues; errors: FieldErrors };
  price?: { offerId: string; values: FormValues; errors: FieldErrors };
  /** Mensagens do envio de fotos que falhou. */
  photoErrors?: string[];
}

export interface CatalogOptions {
  db: Database;
  site: SiteSettings;
  storage: MediaStorage;
}

/**
 * Cadastro do catálogo no painel (/painel/imoveis): imóveis, ofertas de venda e
 * aluguel, publicação e retirada. Dono e assistente têm acesso (ADR-003).
 */
export const catalogRoutes: FastifyPluginAsyncTypebox<CatalogOptions> = async (
  app,
  { db, site, storage },
) => {
  const siteName = async () => (await site.identity()).name;
  const base = "/painel/imoveis";
  const propertyUrl = (id: string, aviso?: keyof typeof NOTICES) =>
    `${base}/${id}${aviso ? `?aviso=${aviso}` : ""}`;

  const send = (reply: FastifyReply, html: JSX.Element) =>
    reply.type("text/html; charset=utf-8").send(html);

  // ── Lista ──────────────────────────────────────────────────────────────────

  app.get("/", { schema: { querystring: NoticeQuery } }, async (request, reply) => {
    const isOwner = panelOf(request).user.role === "owner";
    const [list, name] = await Promise.all([listProperties(db), siteName()]);
    const notice = request.query.aviso ? NOTICES[request.query.aviso] : undefined;
    const html = (
      <Layout title={`Imóveis · ${name}`}>
        <main>
          <p>
            <a href="/painel">← Painel</a>
          </p>
          <h1>Imóveis</h1>
          <Notice message={notice} />
          <p>
            <a href={`${base}/novo`}>Cadastrar imóvel</a>
            {isOwner ? (
              <>
                {" · "}
                <a href={`${base}/campos`}>Campos adicionais por tipo</a>
              </>
            ) : (
              ""
            )}
          </p>
          {list.length === 0 ? (
            <p>Nenhum imóvel cadastrado ainda.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Imóvel</th>
                  <th>Tipo</th>
                  <th>Ofertas</th>
                  <th>Alterado em</th>
                </tr>
              </thead>
              <tbody>
                {list.map((property) => (
                  <tr>
                    <td>
                      <a href={propertyUrl(property.id)} safe>
                        {property.title}
                      </a>
                    </td>
                    <td safe>{PROPERTY_TYPE_LABELS[property.type]}</td>
                    <td>
                      <ul>
                        {property.offers.map((offer) => (
                          <li safe>
                            {`${OFFER_PURPOSE_LABELS[offer.purpose]} · ${formatOfferPrice(offer.purpose, offer.priceCents)} · ${OFFER_STATUS_LABELS[offer.status]}`}
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td safe>{formatDate(property.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </main>
      </Layout>
    );
    return send(reply, await html);
  });

  // ── Cadastro ───────────────────────────────────────────────────────────────

  const newPage = async (
    csrf: string,
    values: FormValues,
    errors: FieldErrors,
    notice?: string,
  ) => (
    <Layout title={`Cadastrar imóvel · ${await siteName()}`}>
      <main>
        <p>
          <a href={base}>← Imóveis</a>
        </p>
        <h1>Cadastrar imóvel</h1>
        <Notice message={notice} />
        <form method="post" action={base}>
          <CsrfField token={csrf} />
          <PropertyFields values={values} errors={errors} />
          <fieldset>
            <legend>Oferta</legend>
            <OfferFields values={values} errors={errors} />
          </fieldset>
          <p>A oferta fica em rascunho até você publicá-la na página do imóvel.</p>
          <button type="submit">Salvar</button>
        </form>
      </main>
    </Layout>
  );

  app.get("/novo", async (_request, reply) => {
    return send(reply, await newPage(reply.generateCsrf(), {}, {}));
  });

  app.post(
    "/",
    { schema: { body: NewListingBody }, attachValidation: true },
    async (request, reply) => {
      const values = formValues(request.body, [...PROPERTY_FIELDS, ...OFFER_FIELDS]);
      if (request.validationError) {
        return send(reply.code(400), await newPage(reply.generateCsrf(), values, {}, INVALID_FORM));
      }
      const property = parseProperty(values);
      const offer = parseOffer(values);
      if (!property.ok || !offer.ok) {
        const errors = {
          ...(property.ok ? {} : property.errors),
          ...(offer.ok ? {} : offer.errors),
        };
        return send(
          reply.code(400),
          await newPage(reply.generateCsrf(), values, errors, FORM_ERROR),
        );
      }
      const id = await createListing(db, property.value, offer.value);
      request.log.info({ purpose: offer.value.purpose }, "catálogo: imóvel cadastrado");
      return reply.redirect(propertyUrl(id, "imovel-criado"), 303);
    },
  );

  // ── Página do imóvel ───────────────────────────────────────────────────────

  const propertyPage = async (
    csrf: string,
    property: PropertyWithOffers,
    attributes: AttributeWithValue[],
    isOwner: boolean,
    photos: Photo[],
    state: PropertyPageState,
  ) => {
    const name = await siteName();
    const attributeForm = state.attributes ?? {
      values: attributeFormValues(attributes),
      errors: {},
    };
    const action = propertyUrl(property.id);
    const missing = OFFER_PURPOSES.filter(
      (purpose) => !property.offers.some((offer) => offer.purpose === purpose),
    );
    const propertyForm = state.property ?? { values: propertyValues(property), errors: {} };
    const newOffer = state.newOffer ?? { values: {}, errors: {} };
    return (
      <Layout title={`${property.title} · ${name}`} scripts={PHOTO_SCRIPTS}>
        <main>
          <p>
            <a href={base}>← Imóveis</a>
          </p>
          <h1 safe>{property.title}</h1>
          <Notice message={state.notice} />

          <Section title="Ofertas">
            {property.offers.map((offer) => {
              const price =
                state.price?.offerId === offer.id
                  ? state.price
                  : { values: { price: formatPriceInput(offer.priceCents) }, errors: {} };
              const offerUrl = `${action}/ofertas/${offer.id}`;
              return (
                <article>
                  <h3 safe>
                    {`${OFFER_PURPOSE_LABELS[offer.purpose]} · ${formatOfferPrice(offer.purpose, offer.priceCents)}`}
                  </h3>
                  <p>
                    Situação: <strong safe>{OFFER_STATUS_LABELS[offer.status]}</strong>
                    {offer.status === "published" ? (
                      <>
                        {" "}
                        desde <span safe>{formatDate(offer.publishedAt)}</span>
                      </>
                    ) : (
                      ""
                    )}
                  </p>
                  <p>
                    Disponibilidade:{" "}
                    <strong>{offer.available ? "Disponível" : "Indisponível"}</strong>
                    {" · "}
                    {offer.availabilityCheckedAt ? (
                      <>
                        última confirmação em{" "}
                        <span safe>{formatDate(offer.availabilityCheckedAt)}</span>
                      </>
                    ) : (
                      "nunca confirmada"
                    )}
                  </p>
                  <ActionButton
                    action={`${offerUrl}/disponivel`}
                    csrf={csrf}
                    label="Confirmar disponibilidade"
                  />
                  {offer.available ? (
                    <ActionButton
                      action={`${offerUrl}/indisponivel`}
                      csrf={csrf}
                      label="Marcar como indisponível"
                    />
                  ) : (
                    ""
                  )}
                  <form method="post" action={`${offerUrl}/preco`}>
                    <CsrfField token={csrf} />
                    <PriceInput values={price.values} errors={price.errors} />
                    <button type="submit">Salvar preço</button>
                  </form>
                  {offer.status === "published" ? (
                    <ActionButton
                      action={`${offerUrl}/retirar`}
                      csrf={csrf}
                      label="Retirar do site"
                    />
                  ) : (
                    <ActionButton
                      action={`${offerUrl}/publicar`}
                      csrf={csrf}
                      label="Publicar no site"
                    />
                  )}
                </article>
              );
            })}
            {missing.length > 0 ? (
              <form method="post" action={`${action}/ofertas`}>
                <h3>Nova oferta</h3>
                <CsrfField token={csrf} />
                <OfferFields values={newOffer.values} errors={newOffer.errors} purposes={missing} />
                <button type="submit">Criar oferta</button>
              </form>
            ) : (
              ""
            )}
          </Section>

          <PhotosSection
            propertyId={property.id}
            photos={photos}
            csrf={csrf}
            errors={state.photoErrors}
          />

          <Section title="Dados do imóvel">
            <p safe>{characteristicsText(property)}</p>
            {property.city ? (
              <>
                <p>O anúncio mostra esta localização:</p>
                <LocationLine location={publicLocation(property)} />
              </>
            ) : (
              <p>Localização ainda não informada.</p>
            )}
            <form method="post" action={action}>
              <CsrfField token={csrf} />
              <PropertyFields values={propertyForm.values} errors={propertyForm.errors} />
              <button type="submit">Salvar dados do imóvel</button>
            </form>
          </Section>

          <Section title="Campos adicionais">
            {attributes.length === 0 ? (
              <p safe>{`Nenhum campo adicional para ${PROPERTY_TYPE_LABELS[property.type]}.`}</p>
            ) : (
              <form method="post" action={`${action}/campos`}>
                <CsrfField token={csrf} />
                <p>Deixe em branco o que não se aplica.</p>
                <AttributeValueFields
                  attributes={attributes}
                  values={attributeForm.values}
                  errors={attributeForm.errors}
                />
                <button type="submit">Salvar campos adicionais</button>
              </form>
            )}
            {isOwner ? (
              <p>
                <a href={`${base}/campos`}>Configurar os campos de cada tipo</a>
              </p>
            ) : (
              ""
            )}
          </Section>
        </main>
      </Layout>
    );
  };

  const notFound = (reply: FastifyReply) => reply.redirect(`${base}?aviso=nao-encontrado`, 303);

  app.get(
    "/:id",
    { schema: { params: PropertyParams, querystring: NoticeQuery } },
    async (request, reply) => {
      const property = await findProperty(db, request.params.id);
      if (!property) return notFound(reply);
      const notice = request.query.aviso ? NOTICES[request.query.aviso] : undefined;
      const attributes = await attributesOfProperty(db, property.id, property.type);
      const isOwner = panelOf(request).user.role === "owner";
      const photos = await listPhotos(db, property.id);
      return send(
        reply,
        await propertyPage(reply.generateCsrf(), property, attributes, isOwner, photos, {
          notice,
        }),
      );
    },
  );

  /** Mostra a página do imóvel de novo, com o formulário que falhou preenchido. */
  async function rerender(
    reply: FastifyReply,
    id: string,
    state: PropertyPageState,
    status = 400,
  ): Promise<FastifyReply> {
    const property = await findProperty(db, id);
    if (!property) return notFound(reply);
    const attributes = await attributesOfProperty(db, property.id, property.type);
    const isOwner = panelOf(reply.request).user.role === "owner";
    const photos = await listPhotos(db, id);
    return send(
      reply.code(status),
      await propertyPage(reply.generateCsrf(), property, attributes, isOwner, photos, state),
    );
  }

  app.post(
    "/:id",
    { schema: { params: PropertyParams, body: PropertyBody }, attachValidation: true },
    async (request, reply) => {
      const { id } = request.params;
      const values = formValues(request.body, PROPERTY_FIELDS);
      if (request.validationError) {
        return rerender(reply, id, { notice: INVALID_FORM, property: { values, errors: {} } });
      }
      const parsed = parseProperty(values);
      if (!parsed.ok) {
        return rerender(reply, id, {
          notice: FORM_ERROR,
          property: { values, errors: parsed.errors },
        });
      }
      if (!(await updateProperty(db, id, parsed.value))) return notFound(reply);
      return reply.redirect(propertyUrl(id, "imovel-salvo"), 303);
    },
  );

  // ── Campos adicionais (ADR-007) ────────────────────────────────────────────

  app.post(
    "/:id/campos",
    { schema: { params: PropertyParams, body: AttributeValuesBody }, attachValidation: true },
    async (request, reply) => {
      const { id } = request.params;
      const property = await findProperty(db, id);
      if (!property) return notFound(reply);
      const attributes = await attributesOfProperty(db, id, property.type);
      const values = formValues(
        request.body,
        attributes.map((attribute) => attributeFieldName(attribute.id)),
      );
      if (request.validationError) {
        return rerender(reply, id, { notice: INVALID_FORM, attributes: { values, errors: {} } });
      }
      const parsed = parseAttributeValues(values, attributes);
      if (!parsed.ok) {
        return rerender(reply, id, {
          notice: FORM_ERROR,
          attributes: { values, errors: parsed.errors },
        });
      }
      if (!(await saveAttributeValues(db, id, parsed.value))) return notFound(reply);
      return reply.redirect(propertyUrl(id, "campos-salvos"), 303);
    },
  );

  // ── Ofertas ────────────────────────────────────────────────────────────────

  app.post(
    "/:id/ofertas",
    { schema: { params: PropertyParams, body: NewOfferBody }, attachValidation: true },
    async (request, reply) => {
      const { id } = request.params;
      const values = formValues(request.body, OFFER_FIELDS);
      if (request.validationError) {
        return rerender(reply, id, { notice: INVALID_FORM, newOffer: { values, errors: {} } });
      }
      const parsed = parseOffer(values);
      if (!parsed.ok) {
        return rerender(reply, id, {
          notice: FORM_ERROR,
          newOffer: { values, errors: parsed.errors },
        });
      }
      try {
        if ((await addOffer(db, id, parsed.value)) === "not-found") return notFound(reply);
      } catch (error) {
        if (!(error instanceof DuplicatePurposeError)) throw error;
        // O formulário só oferece as finalidades que faltam: o aviso vai no topo.
        return rerender(reply, id, {
          notice: "O imóvel já tem uma oferta com essa finalidade. Altere a oferta existente.",
        });
      }
      return reply.redirect(propertyUrl(id, "oferta-criada"), 303);
    },
  );

  app.post(
    "/:id/ofertas/:offerId/preco",
    { schema: { params: OfferParams, body: OfferPriceBody }, attachValidation: true },
    async (request, reply) => {
      const { id, offerId } = request.params;
      const values = formValues(request.body, ["price"]);
      const parsed = request.validationError ? null : parsePrice(values.price);
      if (!parsed?.ok) {
        return rerender(reply, id, {
          notice: parsed ? FORM_ERROR : INVALID_FORM,
          price: { offerId, values, errors: parsed?.ok === false ? parsed.errors : {} },
        });
      }
      if (!(await updateOfferPrice(db, id, offerId, parsed.value))) return notFound(reply);
      return reply.redirect(propertyUrl(id, "preco-salvo"), 303);
    },
  );

  app.post(
    "/:id/ofertas/:offerId/publicar",
    { schema: { params: OfferParams, body: CsrfBody } },
    async (request, reply) => {
      const { id, offerId } = request.params;
      const result = await publishOffer(db, id, offerId);
      if (result === "not-found") return notFound(reply);
      if (result === "changed") request.log.info("catálogo: oferta publicada");
      return reply.redirect(
        propertyUrl(id, result === "changed" ? "oferta-publicada" : "ja-publicada"),
        303,
      );
    },
  );

  app.post(
    "/:id/ofertas/:offerId/retirar",
    { schema: { params: OfferParams, body: CsrfBody } },
    async (request, reply) => {
      const { id, offerId } = request.params;
      const result = await withdrawOffer(db, id, offerId);
      if (result === "not-found") return notFound(reply);
      if (result === "changed") request.log.info("catálogo: oferta retirada");
      return reply.redirect(
        propertyUrl(id, result === "changed" ? "oferta-retirada" : "nao-publicada"),
        303,
      );
    },
  );

  for (const [path, available, notice] of [
    ["disponivel", true, "disponibilidade-confirmada"],
    ["indisponivel", false, "oferta-indisponivel"],
  ] as const) {
    app.post(
      `/:id/ofertas/:offerId/${path}`,
      { schema: { params: OfferParams, body: CsrfBody } },
      async (request, reply) => {
        const { id, offerId } = request.params;
        if (!(await setOfferAvailability(db, id, offerId, available))) return notFound(reply);
        request.log.info(`catálogo: disponibilidade ${available ? "confirmada" : "negada"}`);
        return reply.redirect(propertyUrl(id, notice), 303);
      },
    );
  }

  // ── Fotos ──────────────────────────────────────────────────────────────────

  await app.register(photoRoutes, {
    db,
    storage,
    rerender: (reply, id, photoErrors, status) =>
      rerender(reply, id, { notice: FORM_ERROR_PHOTOS, photoErrors }, status),
    redirectTo: (reply, id, notice) => reply.redirect(propertyUrl(id, notice), 303),
    notFound,
  });
};
