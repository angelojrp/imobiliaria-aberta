import type { PublicOffer } from "../catalog/catalog.js";
import { formatOfferPrice, type OfferPurpose } from "../catalog/model.js";
import { attributeValueText, characteristicItems, LocationLine } from "./catalog.js";
import { Icon } from "./icons.js";
import { responsivePhoto } from "./images.js";

/** Prefixo das fotos públicas (src/routes/photos.ts). */
export const PUBLIC_PHOTO_PREFIX = "/fotos";

/** Selo da finalidade no cartão. */
export const PURPOSE_BADGES: Record<OfferPurpose, string> = {
  sale: "À venda",
  rent: "Para alugar",
};

/** Preço sem o "/mês", que vai à parte, menor. */
function PriceLine({ offer }: { offer: PublicOffer }): JSX.Element {
  const price = formatOfferPrice(offer.purpose, offer.priceCents);
  const [value, per] = price.split("/");
  return (
    <span class="price">
      <span safe>{value}</span>
      {per ? <span class="per" safe>{`/${per}`}</span> : ""}
    </span>
  );
}

/**
 * Cartão de uma oferta na home e nos resultados: foto, finalidade, preço,
 * título, localização autorizada e características. Até a página do imóvel
 * existir (#21), a descrição e os campos adicionais ficam em "Mais detalhes".
 */
export function OfferCard({ offer, eager = false }: { offer: PublicOffer; eager?: boolean }) {
  const [cover] = offer.photos;
  const image = cover ? responsivePhoto(PUBLIC_PHOTO_PREFIX, cover, 400) : undefined;
  const features = characteristicItems(offer.property);
  const hasDetails = Boolean(offer.property.description) || offer.attributes.length > 0;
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
              alt={`Foto principal: ${offer.property.title}`}
              loading={eager ? "eager" : "lazy"}
            />
          ) : (
            <span class="card-nophoto">
              <Icon name="photo" size={28} />
              <span class="small">Sem fotos ainda</span>
            </span>
          )}
          <div class="card-badges">
            <span class="chip chip-solid" safe>
              {PURPOSE_BADGES[offer.purpose]}
            </span>
          </div>
          {offer.photos.length > 1 ? (
            <span class="card-count">
              <Icon name="photo" />
              <span class="sr-only">Fotos:</span>
              <span safe>{String(offer.photos.length)}</span>
            </span>
          ) : (
            ""
          )}
        </div>
        <div class="card-body">
          <PriceLine offer={offer} />
          <h3 class="card-title" safe>
            {offer.property.title}
          </h3>
          <div class="loc">
            <Icon name="pin" />
            <LocationLine location={offer.location} />
          </div>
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
          {hasDetails ? (
            <details class="card-more">
              <summary>Mais detalhes</summary>
              {offer.attributes.length > 0 ? (
                <dl class="dl">
                  {offer.attributes.map((attribute) => (
                    <div>
                      <dt safe>{attribute.label}</dt>
                      <dd safe>{attributeValueText(attribute)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                ""
              )}
              {offer.property.description ? (
                <p class="pre" safe>
                  {offer.property.description}
                </p>
              ) : (
                ""
              )}
            </details>
          ) : (
            ""
          )}
        </div>
      </article>
    </li>
  );
}
