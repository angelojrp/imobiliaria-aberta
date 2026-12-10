import type { PublicListing } from "../catalog/catalog.js";
import { offerWhatsapp } from "../catalog/catalog.js";
import {
  formatPrice,
  OFFER_PURPOSE_LABELS,
  offerPriceLabel,
  PROPERTY_TYPE_LABELS,
  SEASONAL_NOTICE,
  seasonalFacts,
} from "../catalog/model.js";
import { FLYER_PHOTOS, flyerDescription } from "../print/flyer.js";
import { type QrCode, qrPath, qrSide } from "../print/qr.js";
import { assetUrl } from "../routes/assets.js";
import { listingCode } from "../routes/listing.js";
import { formatCreci } from "../site/creci.js";
import { formatWhatsapp, type SiteIdentity } from "../site/settings.js";
import { characteristicItems, locationText } from "./catalog.js";
import { logoImage, responsivePhoto } from "./images.js";
import { PUBLIC_PHOTO_PREFIX } from "./offer-card.js";
import { IDENTITY_PREFIX } from "./site.js";

export const FICHA_STYLE = "/assets/ficha.css";
export const FICHA_SCRIPT = "/assets/ficha.js";

export interface FichaProps {
  listing: PublicListing;
  identity: SiteIdentity;
  /** Endereço que o QR abre, para mostrar por extenso sob o código. */
  target: string;
  /** QR Code do endereço, gerado em src/print/qr.ts e desenhado aqui em SVG. */
  qr: QrCode;
  /** Endereços de download do QR Code. */
  downloads: { png: string; svg: string };
  /** Volta para a tela Divulgar do imóvel. */
  back: string;
}

/**
 * Ficha A4 do imóvel para imprimir (#155, protótipo P02): marca, fotos, título,
 * preço, dados, descrição, QR Code e contato. Página própria, sem o menu do
 * painel, com CSS de impressão (assets/ficha.css). Preto no branco: sai legível
 * em impressora comum, em preto e branco. Parte de PublicListing, que já passou
 * por publicLocation: o ponto exato nunca entra, e o endereço só aparece até
 * onde o corretor autorizou.
 */
export function Ficha({ listing, identity, target, qr, downloads, back }: FichaProps): JSX.Element {
  const { property, featured } = listing;
  const photos = listing.photos.slice(0, FLYER_PHOTOS);
  const [cover, ...rest] = photos;
  const items = characteristicItems(property);
  const place = locationText(listing.location);
  const description = flyerDescription(property.description);
  const costs = featured.terms.costs;
  const whatsapp = offerWhatsapp(listing, identity.whatsapp);
  const contactName = listing.responsible?.name;
  const logo = identity.logo ? logoImage(IDENTITY_PREFIX, identity.logo, 40) : undefined;
  const title = `Ficha · ${property.title} · ${identity.name}`;
  return (
    <>
      {"<!doctype html>"}
      <html lang="pt-BR">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="robots" content="noindex, nofollow" />
          <title safe>{title}</title>
          <link rel="stylesheet" href={assetUrl(FICHA_STYLE)} />
          <script src={assetUrl(FICHA_SCRIPT)} defer />
        </head>
        <body>
          <div class="ficha-bar">
            <a class="ficha-back" href={back}>
              Voltar a Divulgar
            </a>
            <button type="button" class="ficha-print" data-print hidden>
              Imprimir ficha
            </button>
            <a class="ficha-dl" href={downloads.png}>
              Baixar QR Code (PNG)
            </a>
            <a class="ficha-dl" href={downloads.svg}>
              Baixar QR Code (SVG)
            </a>
            <p class="ficha-hint">
              Para imprimir, use Ctrl+P (ou Cmd+P) e escolha papel A4, sem cabeçalho e rodapé.
            </p>
          </div>
          <main class="ficha" aria-label="Ficha do imóvel">
            <header class="ficha-head">
              {logo && identity.logo ? (
                <img
                  class="ficha-logo"
                  src={logo.src}
                  width={logo.width}
                  height={logo.height}
                  alt={`Logotipo de ${identity.name}`}
                />
              ) : (
                ""
              )}
              <div>
                <p class="ficha-brand" safe>
                  {identity.name}
                </p>
                {identity.creci ? (
                  <p class="ficha-small" safe>
                    {formatCreci(identity.creci)}
                  </p>
                ) : (
                  ""
                )}
              </div>
              <p class="ficha-code" safe>
                {`Cód. ${listingCode(listing.id)}`}
              </p>
            </header>

            {cover ? (
              <section class="ficha-photos" data-count={String(photos.length)} aria-label="Fotos">
                <img
                  class="ficha-cover"
                  src={responsivePhoto(PUBLIC_PHOTO_PREFIX, cover, 800).src}
                  width="800"
                  height="450"
                  alt={`Foto principal: ${property.title}`}
                />
                {rest.map((photo, index) => (
                  <img
                    class="ficha-thumb"
                    src={responsivePhoto(PUBLIC_PHOTO_PREFIX, photo, 480).src}
                    width="480"
                    height="300"
                    alt={`Foto ${index + 2}: ${property.title}`}
                  />
                ))}
              </section>
            ) : (
              ""
            )}

            <section class="ficha-main">
              <p class="ficha-kind" safe>
                {`${PROPERTY_TYPE_LABELS[property.type]} · ${OFFER_PURPOSE_LABELS[featured.purpose]}`}
              </p>
              <h1 safe>{property.title}</h1>
              <p class="ficha-price" safe>
                {offerPriceLabel(featured.purpose, featured.priceCents)}
              </p>
              {featured.terms.seasonal ? (
                <p class="ficha-small" data-stay safe>
                  {[...seasonalFacts(featured.terms.seasonal), SEASONAL_NOTICE].join(". ")}
                </p>
              ) : (
                ""
              )}
              {costs ? (
                <p class="ficha-small">
                  {costs.condoFeeCents !== null ? (
                    <span safe>{`Condomínio ${formatPrice(costs.condoFeeCents)}/mês. `}</span>
                  ) : (
                    ""
                  )}
                  {costs.iptuMonthlyCents !== null ? (
                    <span safe>{`IPTU ${formatPrice(costs.iptuMonthlyCents)}/mês. `}</span>
                  ) : (
                    ""
                  )}
                  {costs.monthlyTotalCents !== null ? (
                    <strong safe>{`Total por mês: ${formatPrice(costs.monthlyTotalCents)}`}</strong>
                  ) : (
                    ""
                  )}
                </p>
              ) : (
                ""
              )}
              {place ? (
                <p class="ficha-place" safe>
                  {place}
                </p>
              ) : (
                ""
              )}
              {items.length > 0 ? (
                <ul class="ficha-facts">
                  {items.map((item) => (
                    <li safe>{item.text}</li>
                  ))}
                </ul>
              ) : (
                ""
              )}
              {description ? (
                <p class="ficha-desc" safe>
                  {description}
                </p>
              ) : (
                ""
              )}
            </section>

            <footer class="ficha-foot">
              <div class="ficha-qr">
                <div class="ficha-qr-img" role="img" aria-label="QR Code do anúncio">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox={`0 0 ${qrSide(qr)} ${qrSide(qr)}`}
                    shape-rendering="crispEdges"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <rect width={String(qrSide(qr))} height={String(qrSide(qr))} fill="#fff" />
                    <path d={qrPath(qr)} fill="#000" />
                  </svg>
                </div>
                <p class="ficha-small">Aponte a câmera do celular</p>
              </div>
              <div class="ficha-contact">
                <p class="ficha-cta">Veja mais fotos e fale comigo</p>
                {contactName ? (
                  <p class="ficha-who" safe>
                    {contactName}
                  </p>
                ) : (
                  ""
                )}
                {whatsapp ? (
                  <p class="ficha-phone" safe>
                    {`WhatsApp ${formatWhatsapp(whatsapp)}`}
                  </p>
                ) : (
                  ""
                )}
                <p class="ficha-url" safe>
                  {target.replace(/\?o=qr$/, "").replace(/&o=qr$/, "")}
                </p>
              </div>
            </footer>
          </main>
        </body>
      </html>
    </>
  );
}
