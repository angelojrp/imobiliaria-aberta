import type { PublicListing, PublicOfferSummary } from "../catalog/catalog.js";
import {
  CONDITION_LABELS,
  formatAdvertisedPrice,
  formatOfferPrice,
  formatPrice,
  type OfferPurpose,
  offerPriceLabel,
  PRICE_ON_REQUEST,
  type PublicLocation,
  SEASONAL_NOTICE,
  SEASONAL_PRICE_PREFIX,
  seasonalFacts,
} from "../catalog/model.js";
import { characteristicItems, locationText } from "./catalog.js";
import { Icon } from "./icons.js";
import { focusClass, responsivePhoto } from "./images.js";

/** Prefixo das fotos públicas (src/routes/photos.ts). */
export const PUBLIC_PHOTO_PREFIX = "/fotos";

/** Selo da finalidade no cartão. */
export const PURPOSE_BADGES: Record<OfferPurpose, string> = {
  sale: "À venda",
  rent: "Para alugar",
  seasonal: "Temporada",
};

/** "Também para alugar" etc., para as ofertas além da destacada. */
export const ALSO_LABELS: Record<OfferPurpose, string> = {
  sale: "Também à venda",
  rent: "Também para alugar",
  seasonal: "Também para temporada",
};

/** Endereço da página do imóvel; com a finalidade, a página destaca essa oferta. */
export function listingUrl(id: string, purpose?: OfferPurpose): string {
  return purpose ? `/imoveis/${id}?finalidade=${purpose}` : `/imoveis/${id}`;
}

/**
 * Preço com o "/mês" ou o "/diária" à parte, menor. Na temporada (#241), o
 * "A partir de" vem antes, também menor: a diária muda com as datas. Sem preço
 * público (#526), só "Preço sob consulta".
 */
export function PriceLine({
  offer,
  large = false,
}: {
  offer: PublicOfferSummary;
  large?: boolean;
}): JSX.Element {
  if (offer.priceCents === null) {
    return <span class={large ? "price-lg" : "price"}>{PRICE_ON_REQUEST}</span>;
  }
  const price = formatOfferPrice(offer.purpose, offer.priceCents);
  const [value, per] = price.split("/");
  return (
    <span class={large ? "price-lg" : "price"}>
      {offer.purpose === "seasonal" ? <span class="per">{`${SEASONAL_PRICE_PREFIX} `}</span> : ""}
      <span safe>{value}</span>
      {per ? <span class="per" safe>{`/${per}`}</span> : ""}
    </span>
  );
}

/** Aviso da temporada logo abaixo da diária (#241): as datas são com o corretor. */
export function SeasonalNotice({ offer }: { offer: PublicOfferSummary }): JSX.Element {
  if (offer.purpose !== "seasonal") return "";
  return (
    <span class="small t2" data-seasonal-notice>
      {SEASONAL_NOTICE}
    </span>
  );
}

/**
 * Bloco "Hospedagem" da página do imóvel (#241): hóspedes, mínimo de noites,
 * taxa de limpeza e "Valores e regras" da oferta de temporada. Some nas outras
 * finalidades e quando nada disso foi informado. O aviso de consultar datas e
 * valores fica só junto do preço (SeasonalNotice, #614).
 */
export function StayBlock({ offer }: { offer: PublicOfferSummary }): JSX.Element {
  const stay = offer.terms.seasonal;
  if (!stay) return "";
  const facts = seasonalFacts(stay);
  if (facts.length === 0 && !stay.rules) return "";
  return (
    <section class="stack" aria-labelledby="hospedagem" data-stay>
      <h2 id="hospedagem">Hospedagem</h2>
      {facts.length > 0 ? (
        <ul class="conds">
          {facts.map((fact) => (
            <li>
              <Icon name="check-circle" size={18} />
              <span safe>{fact}</span>
            </li>
          ))}
        </ul>
      ) : (
        ""
      )}
      {stay.rules ? (
        <>
          <h3>Valores e regras</h3>
          <p class="pre t2" safe>
            {stay.rules}
          </p>
        </>
      ) : (
        ""
      )}
    </section>
  );
}

/** Total do aluguel com condomínio e IPTU (#153); some quando não há total. */
export function MonthlyTotal({ offer }: { offer: PublicOfferSummary }): JSX.Element {
  const total = offer.terms.costs?.monthlyTotalCents;
  if (total == null) return "";
  return (
    <span class="small t2" data-monthly-total safe>
      {`Total ${formatAdvertisedPrice(total)}/mês com condomínio e IPTU`}
    </span>
  );
}

/**
 * Bloco "Quanto custa por mês" da página do imóvel (#153): aluguel, condomínio
 * e IPTU por mês e, no aluguel, o total estimado. Some quando a oferta não tem
 * condomínio nem IPTU (ofertas anteriores aos custos).
 */
export function CostsBlock({ offer }: { offer: PublicOfferSummary }): JSX.Element {
  const costs = offer.terms.costs;
  if (!costs) return "";
  const rows: [string, string][] = [];
  if (offer.purpose === "rent") {
    const rent = offer.priceCents === null ? "Sob consulta" : formatPrice(offer.priceCents);
    rows.push(["Aluguel", rent]);
  }
  if (costs.condoFeeCents !== null) rows.push(["Condomínio", formatPrice(costs.condoFeeCents)]);
  if (costs.iptuMonthlyCents !== null)
    rows.push(["IPTU (por mês)", formatPrice(costs.iptuMonthlyCents)]);
  return (
    <section class="stack" aria-labelledby="custos" data-costs>
      <h2 id="custos">Quanto custa por mês</h2>
      <dl class="dl">
        {rows.map(([label, value]) => (
          <div>
            <dt safe>{label}</dt>
            <dd safe>{value}</dd>
          </div>
        ))}
        {costs.monthlyTotalCents !== null ? (
          <div class="dl-total">
            <dt>Total estimado</dt>
            <dd safe>{formatPrice(costs.monthlyTotalCents)}</dd>
          </div>
        ) : (
          ""
        )}
      </dl>
      {costs.monthlyTotalCents !== null ? (
        <p class="small t2">
          Soma do aluguel, do condomínio e do IPTU informados pelo corretor; os valores podem mudar.
        </p>
      ) : (
        ""
      )}
    </section>
  );
}

/** Lista das condições marcadas da oferta (#153); some sem nenhuma marcada. */
export function ConditionsList({ offer }: { offer: PublicOfferSummary }): JSX.Element {
  if (offer.terms.conditions.length === 0) return "";
  return (
    <section class="stack" aria-labelledby="condicoes" data-conditions>
      <h2 id="condicoes">Condições</h2>
      <ul class="conds">
        {offer.terms.conditions.map((condition) => (
          <li>
            <Icon name="check-circle" size={18} />
            <span safe>{CONDITION_LABELS[condition]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Local no cartão (#610): só o bairro quando todos os imóveis publicados são do
 * mesmo município. Sem bairro autorizado, ou com mais de um município, como em
 * locationText.
 */
function cardPlace(location: PublicLocation, singleCity: boolean): string {
  if (!singleCity) return locationText({ ...location, reference: "" });
  return location.neighborhood || locationText({ ...location, reference: "", postalCode: "" });
}

/**
 * Cartão de um imóvel na home e nos resultados (#74): foto, finalidades,
 * preço da oferta em destaque, as demais ofertas, título, localização
 * autorizada e características. O título é o único link, e ele se estende
 * sobre o cartão inteiro: a foto e qualquer ponto do cartão abrem a página
 * do imóvel (#21), com um só ponto de foco para o teclado.
 */
export function ListingCard({
  listing,
  highlight,
  eager = false,
  href,
  singleCity,
}: {
  listing: PublicListing;
  highlight?: OfferPurpose | undefined;
  eager?: boolean;
  /** Outro endereço para o anúncio, como o com a origem da visita (#493). */
  href?: string | undefined;
  /** Todos os imóveis publicados são do mesmo município (hasSingleCity). */
  singleCity: boolean;
}) {
  const [cover] = listing.photos;
  const image = cover ? responsivePhoto(PUBLIC_PHOTO_PREFIX, cover, 400) : undefined;
  const features = characteristicItems(listing.property);
  const others = listing.offers.slice(1);
  const place = cardPlace(listing.location, singleCity);
  return (
    <li>
      <article class="card">
        <div class="card-media">
          {image ? (
            <img
              class={focusClass(cover?.focus)}
              src={image.src}
              srcset={image.srcset}
              sizes="(min-width: 880px) 380px, (min-width: 560px) 50vw, 100vw"
              width={image.width}
              height={image.height}
              alt=""
              loading={eager ? "eager" : "lazy"}
            />
          ) : (
            <span class="card-nophoto">
              <Icon name="photo" size={28} />
              <span class="small">Sem fotos ainda</span>
            </span>
          )}
          <div class="card-badges">
            {listing.offers.map((offer) => (
              <span class="chip chip-solid" safe>
                {PURPOSE_BADGES[offer.purpose]}
              </span>
            ))}
          </div>
          {listing.photos.length > 1 ? (
            <span class="card-count">
              <Icon name="photo" />
              <span class="sr-only">Fotos:</span>
              <span safe>{String(listing.photos.length)}</span>
            </span>
          ) : (
            ""
          )}
        </div>
        <div class="card-body">
          <PriceLine offer={listing.featured} />
          <MonthlyTotal offer={listing.featured} />
          <h3 class="card-title">
            <a class="card-link" href={href ?? listingUrl(listing.id, highlight)} safe>
              {listing.property.title}
            </a>
          </h3>
          {place ? (
            <span class="loc">
              <Icon name="pin" />
              <span safe>{place}</span>
            </span>
          ) : (
            ""
          )}
          {features.length > 0 ? (
            <ul class="feats">
              {features.map((feature) => (
                <li>
                  <Icon name={feature.icon} />
                  <span safe>{feature.text}</span>
                </li>
              ))}
            </ul>
          ) : (
            ""
          )}
          {others.map((offer) => (
            <span class="also" safe>
              {`${ALSO_LABELS[offer.purpose]} · ${offerPriceLabel(offer.purpose, offer.priceCents)}`}
            </span>
          ))}
        </div>
      </article>
    </li>
  );
}

/**
 * Até três imóveis no fim do anúncio ou da página do imóvel indisponível
 * (#613), com o cartão do site. Sem imóveis, não aparece.
 */
export function SimilarListings({
  title,
  listings,
  purpose,
  singleCity,
}: {
  title: string;
  listings: PublicListing[];
  /** Finalidade que o cartão destaca e leva ao anúncio. */
  purpose: OfferPurpose;
  singleCity: boolean;
}): JSX.Element {
  if (listings.length === 0) return "";
  return (
    <section class="wrap stack similar" aria-labelledby="parecidos">
      <h2 id="parecidos" safe>
        {title}
      </h2>
      <ul class="cards">
        {listings.map((listing) => (
          <ListingCard listing={listing} highlight={purpose} singleCity={singleCity} />
        ))}
      </ul>
    </section>
  );
}
