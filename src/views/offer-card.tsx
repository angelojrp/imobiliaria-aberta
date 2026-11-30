import type { PublicListing, PublicOfferSummary } from "../catalog/catalog.js";
import { formatOfferPrice, type OfferPurpose } from "../catalog/model.js";
import { characteristicItems, locationText } from "./catalog.js";
import { Icon } from "./icons.js";
import { responsivePhoto } from "./images.js";

/** Prefixo das fotos públicas (src/routes/photos.ts). */
export const PUBLIC_PHOTO_PREFIX = "/fotos";

/** Selo da finalidade no cartão. */
export const PURPOSE_BADGES: Record<OfferPurpose, string> = {
  sale: "À venda",
  rent: "Para alugar",
};

/** "Também para alugar" etc., para as ofertas além da destacada. */
const ALSO_LABELS: Record<OfferPurpose, string> = {
  sale: "Também à venda",
  rent: "Também para alugar",
};

/** Endereço da página do imóvel; com a finalidade, a página destaca essa oferta. */
export function listingUrl(id: string, purpose?: OfferPurpose): string {
  return purpose ? `/imoveis/${id}?finalidade=${purpose}` : `/imoveis/${id}`;
}

/** Preço com o "/mês" à parte, menor. */
export function PriceLine({
  offer,
  large = false,
}: {
  offer: PublicOfferSummary;
  large?: boolean;
}): JSX.Element {
  const price = formatOfferPrice(offer.purpose, offer.priceCents);
  const [value, per] = price.split("/");
  return (
    <span class={large ? "price-lg" : "price"}>
      <span safe>{value}</span>
      {per ? <span class="per" safe>{`/${per}`}</span> : ""}
    </span>
  );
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
}: {
  listing: PublicListing;
  highlight?: OfferPurpose | undefined;
  eager?: boolean;
}) {
  const [cover] = listing.photos;
  const image = cover ? responsivePhoto(PUBLIC_PHOTO_PREFIX, cover, 400) : undefined;
  const features = characteristicItems(listing.property);
  const others = listing.offers.slice(1);
  const place = locationText({ ...listing.location, reference: "" });
  return (
    <li>
      <article class="card">
        <div class="card-media">
          {image ? (
            <img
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
          <h3 class="card-title">
            <a class="card-link" href={listingUrl(listing.id, highlight)} safe>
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
              {`${ALSO_LABELS[offer.purpose]} · ${formatOfferPrice(offer.purpose, offer.priceCents)}`}
            </span>
          ))}
        </div>
      </article>
    </li>
  );
}
