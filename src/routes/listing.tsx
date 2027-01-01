import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { publicSlots, VisitSlotError } from "../agenda/schedule.js";
import {
  findPublicListing,
  findShortLinkProperty,
  hasSingleCity,
  offerWhatsapp,
  type PublicListing,
  type PublicOfferSummary,
} from "../catalog/catalog.js";
import { MEDIA_LABELS, type MediaLink } from "../catalog/media-links.js";
import {
  formatOfferPrice,
  isOfferPurpose,
  OFFER_PURPOSE_PHRASES,
  type OfferPurpose,
  offerPriceLabel,
  PROPERTY_TYPE_LABELS,
} from "../catalog/model.js";
import type { PublicPhoto } from "../catalog/photos.js";
import { findAlternativeListings, findSimilarListings } from "../catalog/similar.js";
import type { BackgroundTasks } from "../contacts/background.js";
import { claimConfirmation, type SavedContact, saveContactRequest } from "../contacts/contacts.js";
import { assignedContact } from "../contacts/distribution.js";
import {
  checkFormStamp,
  createGlobalCap,
  type GlobalCap,
  HONEYPOT_FIELD,
  signFormStamp,
} from "../contacts/form-guard.js";
import { CONTACT_FORM_MESSAGES, parseContactForm } from "../contacts/model.js";
import { sendNewContactAlert } from "../contacts/new-contact-alert.js";
import { sendConfirmation } from "../contacts/notify.js";
import { contentSecurityPolicy } from "../csp.js";
import type { Database } from "../db/client.js";
import { offers } from "../db/schema.js";
import {
  listingJsonLd,
  listingSeoDescription,
  listingSeoTitle,
  serializeJsonLd,
} from "../seo/listing.js";
import { neighborhoodPath } from "../seo/sitemap.js";
import { SHORT_CODE_PATTERN, SHORT_LINK_PREFIX } from "../share/texts.js";
import { formatCreci } from "../site/creci.js";
import {
  type SiteIdentity,
  type SiteSettings,
  SOCIAL_KEYS,
  SOCIAL_NETWORKS,
  whatsappUrl,
} from "../site/settings.js";
import { countEvent, type StatsEvent } from "../stats/counters.js";
import {
  isTrafficSource,
  SOURCE_PARAM,
  shouldCount,
  type TrafficSource,
  trafficSource,
} from "../stats/model.js";
import { acceptConsent, consentInForce, type ShownConsent } from "../terms/terms.js";
import {
  attributeValueText,
  characteristicItems,
  locationText,
  pointGeoUrl,
  pointMapUrl,
} from "../views/catalog.js";
import {
  CONTACT_FORM_ID,
  type ContactFormState,
  ContactRequestBlock,
  requestOpenLabel,
} from "../views/contact-form.js";
import { ERRORS_SCRIPT } from "../views/forms.js";
import { Icon } from "../views/icons.js";
import { photoOgUrl, photoVariantUrl, portraitImage, responsivePhoto } from "../views/images.js";
import {
  ALSO_LABELS,
  ConditionsList,
  CostsBlock,
  MonthlyTotal,
  PriceLine,
  PUBLIC_PHOTO_PREFIX,
  PURPOSE_BADGES,
  SeasonalNotice,
  SimilarListings,
  StayBlock,
} from "../views/offer-card.js";
import {
  EmptyState,
  IDENTITY_PREFIX,
  NotFoundContent,
  PublicPage,
  SOCIAL_ICONS,
} from "../views/site.js";
import { MemberPhoto } from "../views/team.js";
import { assetUrl } from "./assets.js";

export interface ListingOptions {
  db: Database;
  site: SiteSettings;
  /** Endereço público do site, para o link da mensagem e o Open Graph. */
  baseUrl: string;
  /** AUTH_SECRET: assina o carimbo de horário do formulário do pedido (ADR-011 §7). */
  secret: string;
  /** Teto global de pedidos por hora; os testes passam um menor. */
  contactCap?: GlobalCap;
  /** Relógio do carimbo; os testes passam um controlado. */
  clock?: () => Date;
  /** Onde roda o envio da confirmação por e-mail, sem atrasar a resposta (#167). */
  background: BackgroundTasks;
}

/** Pedidos aceitos por hora no site todo, além do limite por IP (ADR-011 §7). */
export const CONTACT_HOURLY_CAP = 30;

/** Script do carrossel e do lightbox (melhoria progressiva). */
export const GALLERY_SCRIPT = "/assets/galeria.js";
/** Script das abas Fotos / Vídeo / Tour 360° e do play sob demanda (melhoria progressiva, #173). */
export const MEDIA_SCRIPT = "/assets/midia.js";
/** Script da barra fixa do celular (melhoria progressiva, #614). */
export const CHAT_BAR_SCRIPT = "/assets/barra-contato.js";

/** Fotos nos dados estruturados: as primeiras bastam para o Google. */
const MAX_STRUCTURED_PHOTOS = 5;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const Params = Type.Object({ id: Type.String({ maxLength: 60 }) }, { additionalProperties: false });
const Query = Type.Object(
  {
    finalidade: Type.Optional(Type.String({ maxLength: 20 })),
    /** Origem da visita (ADR-011): valor fora da lista é ignorado, sem erro. */
    [SOURCE_PARAM]: Type.Optional(Type.String()),
    /** Aviso fixo depois do envio do pedido. */
    pedido: Type.Optional(Type.String({ maxLength: 20 })),
  },
  { additionalProperties: false },
);

/** Corpo do pedido do anúncio. Os campos chegam como texto; a regra fica em parseContactForm. */
const ContactBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String()),
    oferta: Type.String({ maxLength: 60 }),
    origem: Type.Optional(Type.String({ maxLength: 20 })),
    t: Type.Optional(Type.String({ maxLength: 80 })),
    /** Versão e prazo do termo que a página mostrou (acceptConsent). */
    termo: Type.Optional(Type.String({ maxLength: 40 })),
    [HONEYPOT_FIELD]: Type.Optional(Type.String({ maxLength: 500 })),
    tipo: Type.Optional(Type.String({ maxLength: 20 })),
    nome: Type.Optional(Type.String({ maxLength: 500 })),
    telefone: Type.Optional(Type.String({ maxLength: 100 })),
    email: Type.Optional(Type.String({ maxLength: 500 })),
    periodo: Type.Optional(Type.String({ maxLength: 20 })),
    horario: Type.Optional(Type.String({ maxLength: 20 })),
    mensagem: Type.Optional(Type.String({ maxLength: 4000 })),
    consentimento: Type.Optional(Type.String({ maxLength: 10 })),
  },
  { additionalProperties: false },
);
const ContactParams = Type.Object(
  { offerId: Type.String({ maxLength: 60 }) },
  { additionalProperties: false },
);
const ContactQuery = Type.Object(
  { [SOURCE_PARAM]: Type.Optional(Type.String()) },
  { additionalProperties: false },
);

const ShortLinkParams = Type.Object(
  { code: Type.String({ maxLength: 60 }) },
  { additionalProperties: false },
);
const ShortLinkQuery = Type.Object(
  {
    // Origem (#154) e finalidade: valor fora da lista é descartado, sem erro.
    [SOURCE_PARAM]: Type.Optional(Type.String()),
    finalidade: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

/** Clique no WhatsApp do anúncio: conta e redireciona (ADR-010). */
export const CONTACT_PREFIX = "/whatsapp/";

/** Endereço do botão do WhatsApp, com a origem da visita da página. */
export function contactPath(offerId: string, source: TrafficSource): string {
  return `${CONTACT_PREFIX}${offerId}?${SOURCE_PARAM}=${source}`;
}

/** Avisos depois do envio (?pedido=): com ou sem a confirmação por e-mail e o horário (#495). */
const SENT_STATES: ReadonlyMap<string, { emailed: boolean; slot: boolean }> = new Map([
  ["enviado", { emailed: false, slot: false }],
  ["enviado-email", { emailed: true, slot: false }],
  ["horario", { emailed: false, slot: true }],
  ["horario-email", { emailed: true, slot: true }],
]);

/** Código curto do imóvel, para a mensagem e o cabeçalho: o começo do id. */
export function listingCode(id: string): string {
  return id.slice(0, 8).toUpperCase();
}

const PURPOSE_PHRASES: Record<OfferPurpose, string> = {
  sale: "à venda por",
  rent: "para alugar por",
  seasonal: "para temporada, a partir de",
};
const PRICE_LABELS: Record<OfferPurpose, string> = {
  sale: "Valor de venda",
  rent: "Aluguel mensal",
  seasonal: "Diária na temporada",
};
/** Pergunta do fim da mensagem: na temporada (#241), as datas, que o site não controla. */
const WHATSAPP_QUESTIONS: Record<OfferPurpose, string> = {
  sale: "Ainda está disponível?",
  rent: "Ainda está disponível?",
  seasonal: "Quais datas estão livres?",
};

/** Mensagem pré-preenchida do WhatsApp (tela Compartilhar da proposta). */
export function whatsappMessage(listing: PublicListing, url: string): string {
  const offer = listing.featured;
  const price =
    offer.priceCents === null
      ? `${OFFER_PURPOSE_PHRASES[offer.purpose]}, com preço sob consulta`
      : `${PURPOSE_PHRASES[offer.purpose]} ${formatOfferPrice(offer.purpose, offer.priceCents)}`;
  return `Olá! Vi no site o imóvel "${listing.property.title}" (cód. ${listingCode(listing.id)}), ${price}. ${WHATSAPP_QUESTIONS[offer.purpose]}\n${url}`;
}

/** Outra oferta do imóvel, com o link que a destaca. */
function OtherOffer({ id, offer }: { id: string; offer: PublicOfferSummary }): JSX.Element {
  return (
    <a class="small other-offer" href={`/imoveis/${id}?finalidade=${offer.purpose}`} safe>
      {`${ALSO_LABELS[offer.purpose]}: ${offerPriceLabel(offer.purpose, offer.priceCents)}`}
    </a>
  );
}

/**
 * Fotos do imóvel, com o mesmo HTML em toda largura e sem depender de JavaScript.
 * No celular, carrossel com scroll-snap e âncoras #foto-n. A partir de 880 px,
 * mosaico (#257): as três primeiras fotos, cada uma um link para a tela cheia, e
 * "Ver N fotos".
 */
function Gallery({ listing }: { listing: PublicListing }): JSX.Element {
  const photos = listing.photos;
  const total = photos.length;
  const title = listing.property.title;
  return (
    <section class="wrap gal-wrap" aria-roledescription="carrossel" aria-label="Fotos do imóvel">
      <div class="gal" data-gal>
        <div class="gal-track" tabindex="0">
          {photos.map((photo, index) => {
            const image = responsivePhoto(PUBLIC_PHOTO_PREFIX, photo, 1200);
            const n = index + 1;
            // Mosaico: a principal ocupa dois terços (ou tudo, se for a única); as outras, um terço.
            const wide = index > 0 ? 376 : total > 1 ? 752 : 1136;
            return (
              <figure
                class="gal-slide"
                id={`foto-${n}`}
                aria-roledescription="foto"
                aria-label={`${n} de ${total}`}
              >
                <img
                  src={image.src}
                  srcset={image.srcset}
                  sizes={`(min-width: 880px) ${wide}px, 100vw`}
                  width={image.width}
                  height={image.height}
                  alt={n === 1 ? `Foto principal: ${title}` : `Foto ${n} de ${title}`}
                  loading={index === 0 ? "eager" : "lazy"}
                  fetchpriority={index === 0 ? "high" : "auto"}
                  decoding="async"
                />
                <span class="gal-count" aria-hidden="true" safe>{`${n} / ${total}`}</span>
                {index > 0 ? (
                  <a class="gal-nav prev" href={`#foto-${n - 1}`} aria-label="Foto anterior">
                    <Icon name="chevron-left" />
                  </a>
                ) : (
                  ""
                )}
                {n < total ? (
                  <a class="gal-nav next" href={`#foto-${n + 1}`} aria-label="Próxima foto">
                    <Icon name="chevron-right" />
                  </a>
                ) : (
                  ""
                )}
                <a
                  class="gal-full"
                  href={`/imoveis/${listing.id}/fotos#foto-${n}`}
                  data-lightbox={String(index)}
                >
                  <Icon name="photo" size={18} />
                  <span>
                    Tela cheia<span class="sr-only" safe>{`: foto ${n}`}</span>
                  </span>
                </a>
              </figure>
            );
          })}
        </div>
        <a
          class="btn btn-secondary btn-sm gal-all"
          href={`/imoveis/${listing.id}/fotos`}
          data-lightbox="0"
        >
          <Icon name="photo" size={18} />
          {total > 1 ? `Ver ${total} fotos` : "Ver foto inteira"}
        </a>
        {total > 1 ? (
          <ul class="gal-thumbs" aria-label="Miniaturas">
            {photos.map((photo, index) => (
              <li>
                <button
                  class="gal-thumb"
                  type="button"
                  data-index={String(index)}
                  aria-label={`Foto ${index + 1} de ${total}`}
                  aria-current={index === 0 ? "true" : undefined}
                >
                  <img
                    src={photoVariantUrl(PUBLIC_PHOTO_PREFIX, photo, "160")}
                    alt=""
                    width="96"
                    height="68"
                  />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          ""
        )}
      </div>
    </section>
  );
}

/**
 * Links de mídia do anúncio na ordem das abas, só os que existem. O link de um
 * serviço da lista fechada é incorporado após o toque; outro link vira o botão
 * que abre fora do site.
 */
function mediaLinks(listing: PublicListing): MediaLink[] {
  return [listing.media.video, listing.media.tour].filter((link): link is MediaLink => !!link);
}

/** Origens que a CSP da página precisa liberar: só as dos serviços incorporados neste anúncio. */
export function frameOrigins(listing: PublicListing): string[] {
  const origins = mediaLinks(listing).flatMap((link) => (link.embed ? [link.embed.origin] : []));
  return [...new Set(origins)];
}

const mediaPanelId = (link: MediaLink) => `midia-${link.kind === "video" ? "video" : "tour"}`;

/**
 * Abas Fotos (N) / Vídeo / Tour 360°. Sem JavaScript são âncoras para as seções,
 * que aparecem todas em sequência.
 */
function MediaTabs({ listing }: { listing: PublicListing }): JSX.Element {
  return (
    <nav class="wrap media-tabs" aria-label="Fotos, vídeo e tour 360°" data-media-tabs>
      <ul>
        {listing.photos.length > 0 ? (
          <li>
            <a class="media-tab" href="#midia-fotos" safe>
              {`Fotos (${listing.photos.length})`}
            </a>
          </li>
        ) : (
          ""
        )}
        {mediaLinks(listing).map((link) => (
          <li>
            <a class="media-tab" href={`#${mediaPanelId(link)}`} safe>
              {MEDIA_LABELS[link.kind].tab}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Painel de vídeo ou tour. Serviço da lista: imagem do próprio site (a primeira
 * foto), botão de play e o aviso de que nada externo carrega antes do toque; o
 * iframe só nasce no clique (midia.js) e, sem JavaScript, o botão abre o link
 * fora do site. Outro serviço: só o botão "Abrir vídeo".
 */
function MediaPanel({ link, listing }: { link: MediaLink; listing: PublicListing }): JSX.Element {
  const labels = MEDIA_LABELS[link.kind];
  const embed = link.embed;
  const cover = listing.photos[0];
  const poster = cover ? responsivePhoto(PUBLIC_PHOTO_PREFIX, cover, 1200) : undefined;
  return (
    <section
      class="wrap media-panel"
      id={mediaPanelId(link)}
      data-media-panel
      aria-label={labels.tab}
    >
      {embed ? (
        <div
          class="media-player"
          data-media-player
          data-embed={embed.src}
          data-allow={embed.allow}
          data-title={`${labels.tab} de ${listing.property.title}`}
        >
          <div class="media-stage">
            {poster ? (
              <img
                src={poster.src}
                srcset={poster.srcset}
                sizes="(min-width: 880px) 1136px, 100vw"
                width={poster.width}
                height={poster.height}
                alt=""
                loading="lazy"
                decoding="async"
              />
            ) : (
              ""
            )}
            <a
              class="btn btn-primary btn-lg media-play"
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              data-media-play
            >
              <Icon name="play" />
              <span>{link.kind === "video" ? "Reproduzir vídeo" : "Ver tour 360°"}</span>
            </a>
          </div>
          <p class="small t2 media-note" safe>
            {`O ${labels.noun} é do ${embed.provider} e só carrega quando você tocar no botão.`}
          </p>
        </div>
      ) : (
        <div class="box stack">
          <a class="btn btn-secondary" href={link.url} target="_blank" rel="noopener noreferrer">
            <Icon name="external" />
            <span safe>{labels.open}</span>
          </a>
          <p class="small t2">Abre o link em outra página, fora deste site.</p>
        </div>
      )}
    </section>
  );
}

/**
 * Lightbox: o mesmo <dialog> para a página toda, vazio de imagens grandes até
 * abrir (o galeria.js põe src e srcset). Sem JavaScript, "Tela cheia" leva a
 * /imoveis/:id/fotos.
 */
function Lightbox({ listing }: { listing: PublicListing }): JSX.Element {
  const photos = listing.photos;
  const total = photos.length;
  return (
    <dialog class="lb" aria-label={`Fotos de ${listing.property.title}`} data-lightbox-dialog>
      <div class="lb-top">
        <span class="count" aria-live="polite" data-lb-count safe>{`1 / ${total}`}</span>
        <span class="small lb-title" safe>
          {listing.property.title}
        </span>
        <form method="dialog">
          <button class="lb-btn" type="submit" aria-label="Fechar">
            <Icon name="close" size={24} />
          </button>
        </form>
      </div>
      <div class="lb-stage">
        <div class="lb-track" data-lb-track>
          {photos.map((photo, index) => {
            const image = responsivePhoto(PUBLIC_PHOTO_PREFIX, photo, 1600);
            return (
              <figure class="lb-slide" aria-label={`${index + 1} de ${total}`}>
                <img
                  alt={`Foto ${index + 1} de ${listing.property.title}`}
                  width={image.width}
                  height={image.height}
                  data-src={image.src}
                  data-srcset={image.srcset}
                  sizes="100vw"
                />
              </figure>
            );
          })}
        </div>
        <button class="lb-btn prev" type="button" aria-label="Foto anterior" data-lb-prev>
          <Icon name="chevron-left" size={24} />
        </button>
        <button class="lb-btn next" type="button" aria-label="Próxima foto" data-lb-next>
          <Icon name="chevron-right" size={24} />
        </button>
      </div>
      {total > 1 ? (
        <ul class="lb-thumbs" aria-label="Miniaturas">
          {photos.map((photo, index) => (
            <li>
              <button
                class="lb-thumb"
                type="button"
                data-index={String(index)}
                aria-label={`Foto ${index + 1} de ${total}`}
              >
                <img
                  alt=""
                  width="64"
                  height="64"
                  data-src={photoVariantUrl(PUBLIC_PHOTO_PREFIX, photo, "160")}
                />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        ""
      )}
    </dialog>
  );
}

/** Quem atende: o corretor responsável (#71) ou o site. */
function AgentCard({
  listing,
  identity,
}: {
  listing: PublicListing;
  identity: SiteIdentity;
}): JSX.Element {
  const member = listing.responsible;
  if (member) {
    return (
      <section class="box agent-card" aria-label="Quem atende">
        <div class="who">
          <span class="avatar-frame av-64">
            <MemberPhoto member={member} size={64} />
          </span>
          <div class="stack who-text">
            <b safe>{member.name}</b>
            <span class="small t2" safe>
              {[
                member.role || "Responsável pelo anúncio",
                member.creci ? formatCreci(member.creci) : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
        </div>
        {member.instagram ? (
          <div class="row">
            <a
              class="icon-btn"
              href={member.instagram}
              rel="noopener noreferrer"
              aria-label={`Instagram de ${member.name}`}
            >
              <Icon name="instagram" />
            </a>
          </div>
        ) : (
          ""
        )}
      </section>
    );
  }
  const networks = SOCIAL_KEYS.filter((network) => identity.social[network]);
  const portrait = identity.portrait
    ? portraitImage(IDENTITY_PREFIX, identity.portrait, 64)
    : undefined;
  return (
    <section class="box agent-card" aria-label="Quem atende">
      <div class="who">
        {portrait ? (
          <img
            class="avatar av-64"
            src={portrait.src}
            srcset={portrait.srcset}
            sizes="64px"
            width={portrait.width}
            height={portrait.height}
            alt={`Foto de ${identity.name}`}
            loading="lazy"
          />
        ) : (
          ""
        )}
        <div class="stack who-text">
          <b safe>{identity.name}</b>
          {identity.creci ? (
            <span class="small t2" safe>
              {formatCreci(identity.creci)}
            </span>
          ) : (
            ""
          )}
        </div>
      </div>
      {networks.length > 0 ? (
        <div class="row">
          {networks.map((network) => (
            <a
              class="icon-btn"
              href={identity.social[network]}
              rel="noopener noreferrer me"
              aria-label={SOCIAL_NETWORKS[network].label}
            >
              <Icon name={SOCIAL_ICONS[network]} />
            </a>
          ))}
        </div>
      ) : (
        ""
      )}
    </section>
  );
}

function ListingPage({
  listing,
  identity,
  url,
  contact,
  source,
  similar,
  singleCity,
}: {
  listing: PublicListing;
  identity: SiteIdentity;
  url: string;
  similar: PublicListing[];
  singleCity: boolean;
  contact: ContactFormState;
  /** Origem desta visita, levada ao clique no WhatsApp (ADR-010). */
  source: TrafficSource;
}): JSX.Element {
  const { property, featured } = listing;
  const others = listing.offers.slice(1);
  // O botão passa pela rota que conta o clique e redireciona ao WhatsApp.
  const chatUrl = offerWhatsapp(listing, identity.whatsapp)
    ? contactPath(featured.id, source)
    : undefined;
  // Quem abre o anúncio pelo compartilhamento conta como vindo do WhatsApp.
  const shareUrl = `https://wa.me/?text=${encodeURIComponent(`${property.title}\n${url}?${SOURCE_PARAM}=wa`)}`;
  const place = locationText({ ...listing.location, reference: "" });
  const fullPlace = locationText(listing.location);
  const point = listing.location.point;
  // A seção Localização só aparece quando acrescenta algo à linha do topo (#614).
  const reference = listing.location.reference;
  const showLocation = fullPlace !== "" && Boolean(reference || point);
  const features = characteristicItems(property);

  const priceBlock = (
    <>
      <span class="pp-label">
        <span class="small t2" safe>
          {PRICE_LABELS[featured.purpose]}
        </span>
        {/* Na temporada (#241), "Disponível" sugeriria datas livres: o aviso fala delas. */}
        {featured.purpose === "seasonal" ? (
          ""
        ) : (
          <span class="avail">
            <Icon name="check-circle" size={18} />
            Disponível
          </span>
        )}
      </span>
      <PriceLine offer={featured} large />
      <MonthlyTotal offer={featured} />
      <SeasonalNotice offer={featured} />
      {others.map((offer) => (
        <OtherOffer id={listing.id} offer={offer} />
      ))}
    </>
  );

  return (
    <>
      <div class="wrap crumbs">
        <a class="back" href="/">
          <Icon name="chevron-left" size={18} />
          Ver todos os imóveis
        </a>
        <a
          class="icon-btn"
          href={shareUrl}
          rel="noopener noreferrer"
          aria-label="Compartilhar este imóvel no WhatsApp"
        >
          <Icon name="share" />
        </a>
      </div>
      {mediaLinks(listing).length > 0 ? <MediaTabs listing={listing} /> : ""}
      {listing.photos.length > 0 ? (
        <div id="midia-fotos" data-media-panel>
          <Gallery listing={listing} />
        </div>
      ) : (
        ""
      )}
      {mediaLinks(listing).map((link) => (
        <MediaPanel link={link} listing={listing} />
      ))}
      <div class="wrap pp">
        <div class="pp-main">
          <div class="pp-head">
            <div class="row chips">
              {listing.offers.map((offer) => (
                <span class="chip chip-brand" safe>
                  {PURPOSE_BADGES[offer.purpose]}
                </span>
              ))}
              <span class="chip">
                <Icon name="house" size={16} />
                <span safe>{PROPERTY_TYPE_LABELS[property.type]}</span>
              </span>
              <span class="chip" safe>{`Cód. ${listingCode(listing.id)}`}</span>
            </div>
            <h1 safe>{property.title}</h1>
            {place ? (
              <span class="loc">
                <Icon name="pin" />
                <span safe>{place}</span>
              </span>
            ) : (
              ""
            )}
            <div class="hide-wide stack pp-price">
              {priceBlock}
              {/* A barra fixa some enquanto este botão está na tela (barra-contato.js). */}
              {chatUrl ? (
                <a
                  class="btn btn-primary btn-lg btn-block"
                  href={chatUrl}
                  rel="nofollow"
                  data-top-chat
                >
                  <Icon name="chat" />
                  Conversar no WhatsApp
                </a>
              ) : (
                ""
              )}
              <a class="btn btn-secondary btn-block contact-req-jump" href={`#${CONTACT_FORM_ID}`}>
                <Icon name="clock" size={18} />
                <span safe>{requestOpenLabel(featured.purpose === "seasonal")}</span>
              </a>
            </div>
            {/* Só com o bairro autorizado no anúncio e da lista: a página dele existe (#176). */}
            {listing.location.neighborhood && listing.location.neighborhoodSlug ? (
              <a class="small" href={neighborhoodPath(listing.location.neighborhoodSlug)} safe>
                {`Mais imóveis em ${listing.location.neighborhood}`}
              </a>
            ) : (
              ""
            )}
          </div>
          {features.length > 0 ? (
            <ul class="facts" aria-label="Características">
              {features.map((feature) => (
                <li>
                  <Icon name={feature.icon} />
                  <span class="num" safe>
                    {feature.icon === "area" ? `${feature.text} de área útil` : feature.text}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            ""
          )}
          {property.description ? (
            <section class="stack" aria-labelledby="descricao">
              <h2 id="descricao">Descrição</h2>
              <p class="pre t2" safe>
                {property.description}
              </p>
            </section>
          ) : (
            ""
          )}
          <StayBlock offer={featured} />
          <CostsBlock offer={featured} />
          <ConditionsList offer={featured} />
          {listing.attributes.length > 0 ? (
            <section class="stack" aria-labelledby="detalhes">
              <h2 id="detalhes">Mais detalhes</h2>
              <dl class="dl">
                {listing.attributes.map((attribute) => (
                  <div>
                    <dt safe>{attribute.label}</dt>
                    <dd safe>{attributeValueText(attribute)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : (
            ""
          )}
          {showLocation ? (
            <section class="stack" aria-labelledby="localizacao">
              <h2 id="localizacao">Localização</h2>
              <div class="box stack">
                {/* Só com o ponto, o texto seria o mesmo da linha do topo. */}
                {reference ? <p safe>{fullPlace}</p> : ""}
                {point ? (
                  <>
                    <a
                      class="btn btn-secondary"
                      href={pointMapUrl(point)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Icon name="map" />
                      Ver no mapa
                    </a>
                    <a class="btn btn-secondary" href={pointGeoUrl(point)}>
                      <Icon name="map" />
                      Abrir no aplicativo de mapas
                    </a>
                    <span class="small t2 num" safe>
                      {`Ponto no mapa: ${point.latitude}, ${point.longitude}`}
                    </span>
                  </>
                ) : (
                  ""
                )}
              </div>
            </section>
          ) : (
            ""
          )}
          <div class="hide-wide">
            <AgentCard listing={listing} identity={identity} />
          </div>
        </div>
        <aside class="pp-aside" aria-label="Preço e contato">
          <div class="pp-buy show-wide-flex">
            {priceBlock}
            {chatUrl ? (
              <a class="btn btn-primary btn-lg btn-block" href={chatUrl} rel="nofollow">
                <Icon name="chat" />
                Conversar no WhatsApp
              </a>
            ) : (
              ""
            )}
          </div>
          <ContactRequestBlock
            listingId={listing.id}
            state={contact}
            chatUrl={chatUrl}
            seasonal={featured.purpose === "seasonal"}
          />
          <div class="show-wide">
            <AgentCard listing={listing} identity={identity} />
          </div>
        </aside>
      </div>
      <SimilarListings
        title="Imóveis parecidos"
        listings={similar}
        purpose={featured.purpose}
        singleCity={singleCity}
      />
      {chatUrl ? (
        <div class="cta-bar">
          <span class="p">
            <b safe>{offerPriceLabel(featured.purpose, featured.priceCents)}</b>
            <span class="xs muted" safe>
              {[PROPERTY_TYPE_LABELS[property.type], listing.location.neighborhood]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <a class="btn btn-primary" href={chatUrl} rel="nofollow">
            <Icon name="chat" />
            WhatsApp
          </a>
        </div>
      ) : (
        ""
      )}
      {listing.photos.length > 0 ? <Lightbox listing={listing} /> : ""}
    </>
  );
}

/** Todas as fotos grandes em coluna: o "Tela cheia" de quem navega sem JavaScript. */
function PhotosPage({ listing }: { listing: PublicListing }): JSX.Element {
  const total = listing.photos.length;
  return (
    <div class="wrap page-body stack">
      <a class="back" href={`/imoveis/${listing.id}`}>
        <Icon name="chevron-left" size={18} />
        Voltar ao anúncio
      </a>
      <h1 safe>{`Fotos de ${listing.property.title}`}</h1>
      <ol class="photo-column">
        {listing.photos.map((photo: PublicPhoto, index) => {
          const image = responsivePhoto(PUBLIC_PHOTO_PREFIX, photo, 1600);
          return (
            <li id={`foto-${index + 1}`}>
              <img
                src={image.src}
                srcset={image.srcset}
                sizes="100vw"
                width={image.width}
                height={image.height}
                alt={`Foto ${index + 1} de ${total}`}
                loading={index === 0 ? "eager" : "lazy"}
              />
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * Página pública do imóvel (/imoveis/:id, #21): todas as ofertas publicadas e
 * disponíveis, carrossel, lightbox, características, campos adicionais,
 * localização autorizada, descrição e WhatsApp (do corretor responsável ou do
 * site) com mensagem pronta. Imóvel sem oferta no ar: 410. Endereço que não
 * existe: 404.
 */
export const listingRoutes: FastifyPluginAsyncTypebox<ListingOptions> = async (
  app,
  {
    db,
    site,
    baseUrl,
    secret,
    contactCap = createGlobalCap(CONTACT_HOURLY_CAP),
    clock = () => new Date(),
    background,
  },
) => {
  // no-cache: o navegador revalida a cada visita, e uma oferta que volta ao ar
  // não fica presa num 410 (ou 404) guardado no cache (#90).
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("cache-control", "no-cache");
  });

  const notFound = async (reply: FastifyReply, identity: SiteIdentity) =>
    reply
      .code(404)
      .type("text/html; charset=utf-8")
      .send(
        await (
          <PublicPage
            identity={identity}
            title={`Página não encontrada · ${identity.name}`}
            current=""
          >
            <NotFoundContent />
          </PublicPage>
        ),
      );

  /**
   * 410 do imóvel sem oferta no ar, com opções parecidas (#613). Nada do imóvel
   * que saiu vai para a página: nem título, nem preço, nem endereço.
   */
  const gone = async (
    reply: FastifyReply,
    identity: SiteIdentity,
    propertyId: string,
    finalidade?: string,
  ) => {
    const purpose = finalidade && isOfferPurpose(finalidade) ? finalidade : undefined;
    const [alternatives, singleCity] = await Promise.all([
      findAlternativeListings(db, propertyId, purpose),
      hasSingleCity(db),
    ]);
    return reply
      .code(410)
      .type("text/html; charset=utf-8")
      .send(
        await (
          <PublicPage
            identity={identity}
            title={`Imóvel fora do site · ${identity.name}`}
            current="imoveis"
          >
            <div class="wrap page-body">
              <EmptyState icon="clock" title="Este imóvel não está mais disponível" heading="h1">
                <p>
                  Ele foi vendido, alugado ou saiu do site. Veja outras opções ou fale com a gente.
                </p>
                <a class="btn btn-primary" href="/">
                  <Icon name="search" />
                  Ver os imóveis disponíveis
                </a>
                {identity.whatsapp ? (
                  <a
                    class="btn btn-secondary"
                    href={whatsappUrl(identity.whatsapp)}
                    rel="noopener noreferrer"
                  >
                    <Icon name="chat" />
                    Perguntar no WhatsApp
                  </a>
                ) : (
                  ""
                )}
              </EmptyState>
            </div>
            {alternatives ? (
              <SimilarListings
                title="Outros imóveis que podem interessar"
                listings={alternatives.listings}
                purpose={alternatives.purpose}
                singleCity={singleCity}
              />
            ) : (
              ""
            )}
          </PublicPage>
        ),
      );
  };

  const siteHost = new URL(baseUrl).host;
  const sourceOf = (request: FastifyRequest, param: string | undefined) =>
    trafficSource({ param, referer: request.headers.referer, siteHost });

  /**
   * Soma o evento ao contador do dia, se a requisição conta (sem robôs,
   * pré-carregamento nem sessão do painel). Uma falha no contador não derruba
   * a página nem o redirecionamento: só vai para o log, sem dados da visita.
   */
  async function count(
    request: FastifyRequest,
    offerId: string,
    source: TrafficSource,
    event: StatsEvent,
  ) {
    if (!shouldCount(request)) return;
    try {
      await countEvent(db, { offerId, source, event });
    } catch (error) {
      request.log.warn({ err: error }, "Falha ao somar a estatística do anúncio.");
    }
  }

  async function load(id: string, finalidade: string | undefined) {
    if (!UUID.test(id)) return null;
    const purpose = finalidade && isOfferPurpose(finalidade) ? finalidade : undefined;
    return findPublicListing(db, id, purpose);
  }

  /** Página do anúncio, com o bloco do pedido no estado pedido (formulário, enviado ou teto). */
  async function sendListing(
    reply: FastifyReply,
    identity: SiteIdentity,
    listing: PublicListing,
    contact: ContactFormState,
    source: TrafficSource,
    status = 200,
  ) {
    const url = new URL(`/imoveis/${listing.id}`, baseUrl).href;
    const cover = listing.photos[0];
    const origins = frameOrigins(listing);
    // CSP só desta página, e só com as origens dos serviços incorporados nela.
    if (origins.length > 0) reply.header("content-security-policy", contentSecurityPolicy(origins));
    const [similar, singleCity] = await Promise.all([
      findSimilarListings(db, listing),
      hasSingleCity(db),
    ]);
    const price = offerPriceLabel(listing.featured.purpose, listing.featured.priceCents);
    const photoUrls = listing.photos
      .slice(0, MAX_STRUCTURED_PHOTOS)
      .map((photo) => new URL(responsivePhoto(PUBLIC_PHOTO_PREFIX, photo, 1200).src, baseUrl).href);
    const html = await (
      <PublicPage
        identity={identity}
        title={listingSeoTitle(listing, identity.name)}
        current="imoveis"
        scripts={[
          ...(listing.photos.length > 0 ? [assetUrl(GALLERY_SCRIPT)] : []),
          ...(mediaLinks(listing).length > 0 ? [assetUrl(MEDIA_SCRIPT)] : []),
          ...(offerWhatsapp(listing, identity.whatsapp) ? [assetUrl(CHAT_BAR_SCRIPT)] : []),
          ...(contact.mode === "form" && contact.errors ? [assetUrl(ERRORS_SCRIPT)] : []),
        ]}
        meta={{
          description: listingSeoDescription(listing),
          jsonLd: serializeJsonLd(listingJsonLd(listing, { url, photoUrls })),
          siteName: identity.name,
          ogTitle: `${listing.property.title} · ${price}`,
          canonical: url,
          ogImage: cover
            ? new URL(photoOgUrl(PUBLIC_PHOTO_PREFIX, cover), baseUrl).href
            : undefined,
          ogImageAlt: cover ? `Foto principal: ${listing.property.title}` : undefined,
        }}
      >
        <ListingPage
          listing={listing}
          identity={identity}
          url={url}
          contact={contact}
          source={source}
          similar={similar}
          singleCity={singleCity}
        />
      </PublicPage>
    );
    return reply.code(status).type("text/html; charset=utf-8").send(html);
  }

  /** Formulário em branco (ou com o que foi digitado), com carimbo e CSRF novos. */
  async function formState(
    reply: FastifyReply,
    consent: ShownConsent,
    listing: PublicListing,
    origin: string,
    extra: Pick<Extract<ContactFormState, { mode: "form" }>, "values" | "errors"> = {},
  ): Promise<ContactFormState> {
    if (contactCap.reached(clock())) return { mode: "capped" };
    const offer = listing.featured;
    return {
      mode: "form",
      csrf: reply.generateCsrf(),
      stamp: signFormStamp(secret, clock()),
      consent,
      offerId: offer.id,
      origin,
      // Na temporada, o pedido é para consultar datas (#241): sem horário de visita.
      slots: offer.purpose === "seasonal" ? [] : await publicSlots(db, listing.id, clock()),
      ...extra,
    };
  }

  app.get(
    "/imoveis/:id",
    { schema: { params: Params, querystring: Query } },
    async (request, reply) => {
      const [identity, listing] = await Promise.all([
        site.identity(),
        load(request.params.id, request.query.finalidade),
      ]);
      if (!listing) return notFound(reply, identity);
      if (listing === "gone") {
        return gone(reply, identity, request.params.id, request.query.finalidade);
      }
      const source = sourceOf(request, request.query[SOURCE_PARAM]);
      const sent = SENT_STATES.get(request.query.pedido ?? "");
      const contact: ContactFormState = sent
        ? { mode: "sent", ...sent }
        : await formState(reply, await consentInForce(db, "contact"), listing, source);
      // A volta do formulário (303 para ?pedido=...) é a mesma visita: não conta de novo.
      if (!request.query.pedido) await count(request, listing.featured.id, source, "view");
      return sendListing(reply, identity, listing, contact, source);
    },
  );

  // Pedido de visita ou de informação (#166, ADR-011). Sem consentimento, nada é gravado.
  app.post(
    "/imoveis/:id/pedido",
    {
      schema: { params: Params, body: ContactBody },
      preValidation: app.csrfProtection,
      config: { rateLimit: { max: 5, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      const [identity, found] = await Promise.all([
        site.identity(),
        load(request.params.id, undefined),
      ]);
      if (!found) return notFound(reply, identity);
      if (found === "gone") return gone(reply, identity, request.params.id);
      const body = request.body;
      const offer = found.offers.find((item) => item.id === body.oferta);
      // A oferta do formulário saiu do ar entre a abertura e o envio: volta ao anúncio.
      if (!offer) return reply.redirect(`/imoveis/${found.id}#${CONTACT_FORM_ID}`, 303);
      const reloaded = offer.id === found.featured.id ? found : await load(found.id, offer.purpose);
      // Saiu do ar entre as duas leituras: volta ao anúncio, como acima.
      if (!reloaded || reloaded === "gone") {
        return reply.redirect(`/imoveis/${found.id}#${CONTACT_FORM_ID}`, 303);
      }
      const listing = reloaded;
      // Imóvel com venda e aluguel: a volta destaca a oferta do pedido.
      const purpose = found.offers.length > 1 ? `&finalidade=${offer.purpose}` : "";
      const withSlot = body.tipo === "visita" && !!body.horario;
      const sentUrl = (emailed: boolean) =>
        `/imoveis/${listing.id}?pedido=${withSlot ? "horario" : "enviado"}${emailed ? "-email" : ""}${purpose}#${CONTACT_FORM_ID}`;
      const sent = sentUrl(false);
      // Campo isca preenchido: a mesma resposta do sucesso, e nada é gravado.
      if (body[HONEYPOT_FIELD]) return reply.redirect(sent, 303);
      const now = clock();
      const consent = await consentInForce(db, "contact");
      const accepted = acceptConsent(
        consent,
        { checked: body.consentimento === "sim", shown: body.termo },
        now,
      );
      const input = {
        offerId: offer.id,
        kind: body.tipo ?? "",
        name: body.nome ?? "",
        phone: body.telefone ?? "",
        email: body.email ?? "",
        period: body.periodo ?? "",
        slot: body.horario ?? "",
        message: body.mensagem ?? "",
        // Texto que mudou desde a abertura: a caixa volta desmarcada.
        consent: accepted.acceptance !== null,
        origin: body.origem ?? "",
      };
      const origin = isTrafficSource(input.origin) ? input.origin : "direct";
      // Carimbo inválido, rápido demais ou vencido: a página volta com os dados e a mensagem fixa.
      if (!checkFormStamp(secret, body.t ?? "", now)) {
        return sendListing(
          reply,
          identity,
          listing,
          await formState(reply, consent, listing, origin, {
            values: input,
            errors: { form: CONTACT_FORM_MESSAGES.stamp, ...accepted.errors },
          }),
          origin,
          400,
        );
      }
      const parsed = parseContactForm({ ...input, origin });
      if (!parsed.ok || !accepted.acceptance) {
        const errors = { ...(parsed.ok ? {} : parsed.errors), ...accepted.errors };
        return sendListing(
          reply,
          identity,
          listing,
          await formState(reply, consent, listing, origin, { values: input, errors }),
          origin,
          400,
        );
      }
      if (!contactCap.take(now))
        return sendListing(reply, identity, listing, { mode: "capped" }, origin);
      let saved: SavedContact;
      try {
        saved = await saveContactRequest(db, parsed.value, accepted.acceptance, now);
      } catch (error) {
        if (!(error instanceof VisitSlotError)) throw error;
        // O horário foi ocupado ou o telefone chegou ao limite (#495): nada foi gravado.
        const taken = error.reason === "taken";
        const message = taken ? CONTACT_FORM_MESSAGES.slotTaken : CONTACT_FORM_MESSAGES.slotLimit;
        return sendListing(
          reply,
          identity,
          listing,
          await formState(reply, consent, listing, origin, {
            values: { ...input, slot: "" },
            errors: { slot: message },
          }),
          origin,
          409,
        );
      }
      // Aviso a quem atende (#232, #234): só pedido novo ou horário novo (#495), depois da
      // resposta; o repetido não avisa de novo.
      if (saved.outcome === "created" || saved.visit === "created") {
        background.run(() =>
          sendNewContactAlert(
            { db, mailer: app.mailer, push: app.push, site, log: app.log, baseUrl },
            saved.id,
          ),
        );
      }
      // Confirmação por e-mail (#167): só com e-mail informado e e-mail de envio configurado;
      // sem ele o pedido já está gravado e nada é enviado. O envio roda depois da resposta.
      const email = app.mailer.isConfigured() ? await claimConfirmation(db, saved.id, now) : null;
      if (!email) return reply.redirect(sent, 303);
      const url = new URL(`/imoveis/${listing.id}`, baseUrl).href;
      // Pedido atribuído a um corretor visível (#168): é dele o WhatsApp do convite e a voz do "quem retorna".
      const assigned = await assignedContact(db, saved.assignedMemberId);
      const whatsapp = assigned?.phone ?? offerWhatsapp(listing, identity.whatsapp);
      background.run(() =>
        sendConfirmation(
          { db, mailer: app.mailer, log: app.log, secret, baseUrl },
          {
            contactId: saved.id,
            email,
            request: parsed.value,
            listing,
            identity,
            assigned,
            chatUrl: whatsapp
              ? `${whatsappUrl(whatsapp)}?text=${encodeURIComponent(whatsappMessage(listing, url))}`
              : undefined,
          },
        ),
      );
      return reply.redirect(sentUrl(true), 303);
    },
  );

  /**
   * Link curto do anúncio (#172): `/i/<código>` redireciona (302) para
   * `/imoveis/<id>`, mantendo a origem (`o=wa`, `o=ig`) e a finalidade. Nada é
   * contado aqui: a visita conta na página do imóvel, já na origem do link. O
   * redirecionamento não vai para o cache, para seguir o anúncio que sai e
   * volta ao ar. Código fora do formato ou de imóvel nunca publicado: 404.
   */
  app.get(
    `${SHORT_LINK_PREFIX}:code`,
    { schema: { params: ShortLinkParams, querystring: ShortLinkQuery } },
    async (request, reply) => {
      const { code } = request.params;
      const propertyId = SHORT_CODE_PATTERN.test(code)
        ? await findShortLinkProperty(db, code)
        : null;
      if (!propertyId) return notFound(reply, await site.identity());
      const target = new URLSearchParams();
      const source = request.query[SOURCE_PARAM];
      if (isTrafficSource(source)) target.set(SOURCE_PARAM, source);
      const purpose = request.query.finalidade;
      if (purpose && isOfferPurpose(purpose)) target.set("finalidade", purpose);
      const query = target.toString();
      return reply
        .header("cache-control", "no-store")
        .header("x-robots-tag", "noindex")
        .redirect(`/imoveis/${propertyId}${query ? `?${query}` : ""}`, 302);
    },
  );

  /**
   * Clique no WhatsApp do anúncio (ADR-010): conta o clique na origem da visita
   * e redireciona (303) ao WhatsApp com a mensagem pronta. Funciona sem
   * JavaScript. Oferta fora do ar volta à página do imóvel (que responde 410)
   * sem contar; oferta que não existe, 404.
   */
  app.get(
    `${CONTACT_PREFIX}:offerId`,
    { schema: { params: ContactParams, querystring: ContactQuery } },
    async (request, reply) => {
      const { offerId } = request.params;
      const [offer] = UUID.test(offerId)
        ? await db
            .select({ propertyId: offers.propertyId, purpose: offers.purpose })
            .from(offers)
            .where(eq(offers.id, offerId))
            .limit(1)
        : [];
      if (!offer) return notFound(reply, await site.identity());
      const [identity, listing] = await Promise.all([
        site.identity(),
        findPublicListing(db, offer.propertyId, offer.purpose),
      ]);
      const listingPath = `/imoveis/${offer.propertyId}`;
      const live = listing && listing !== "gone" && listing.featured.id === offerId;
      const whatsapp = live ? offerWhatsapp(listing, identity.whatsapp) : undefined;
      if (!live || !whatsapp) {
        return reply.redirect(`${listingPath}?finalidade=${offer.purpose}`, 303);
      }
      await count(request, offerId, sourceOf(request, request.query[SOURCE_PARAM]), "whatsapp");
      const url = new URL(listingPath, baseUrl).href;
      const chatUrl = `${whatsappUrl(whatsapp)}?text=${encodeURIComponent(whatsappMessage(listing, url))}`;
      return reply
        .header("cache-control", "no-store")
        .header("referrer-policy", "no-referrer")
        .header("x-robots-tag", "noindex, nofollow")
        .redirect(chatUrl, 303);
    },
  );

  app.get("/imoveis/:id/fotos", { schema: { params: Params } }, async (request, reply) => {
    const [identity, listing] = await Promise.all([
      site.identity(),
      load(request.params.id, undefined),
    ]);
    if (!listing) return notFound(reply, identity);
    if (listing === "gone") return gone(reply, identity, request.params.id);
    const html = await (
      <PublicPage
        identity={identity}
        title={`Fotos · ${listing.property.title} · ${identity.name}`}
        current="imoveis"
      >
        <PhotosPage listing={listing} />
      </PublicPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });
};
