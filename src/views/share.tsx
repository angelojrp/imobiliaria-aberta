import type { PropsWithChildren } from "@kitajs/html";
import type { PublicListing } from "../catalog/catalog.js";
import { OFFER_PURPOSE_LABELS } from "../catalog/model.js";
import {
  SHARE_CHANNEL_LABELS,
  SHARE_CHANNEL_SOURCES,
  SHARE_CHANNELS,
  SHARE_TEXT_LABELS,
  type ShareChannel,
  type ShareImageData,
} from "../share/texts.js";
import { Icon } from "./icons.js";
import { propertyTabUrl } from "./property-tabs.js";

/** Script da tela Divulgar: abas, copiar, compartilhar e as imagens no canvas (#172). */
export const SHARE_SCRIPT = "/assets/divulgar.js";

/** Tamanhos das imagens para postar, em pixels. */
export const SHARE_IMAGE_SIZES = {
  feed: { width: 1080, height: 1080, label: "Feed" },
  story: { width: 1080, height: 1920, label: "Story" },
} as const;

export interface SharePhoto {
  /** Endereço da foto no site (mesma origem: o canvas pode exportar a imagem). */
  url: string;
  label: string;
}

/** Onde quem está na tela preenche o CRECI que falta. */
export interface CreciFix {
  href: string;
  label: string;
}

const panelId = (channel: ShareChannel) => `texto-${channel}`;

/**
 * Corpo da tela "Divulgar este imóvel" (#172). Sem JavaScript, os três textos
 * aparecem em sequência e se copiam à mão; o script transforma os canais em
 * abas, mostra "Copiar texto" e, no celular, "Compartilhar pelo celular", e
 * monta as duas imagens no canvas, no navegador.
 */
export function ShareContent({
  listing,
  texts,
  links,
  image,
  photos,
  purposeLinks,
  print,
  creciFix,
  children,
}: PropsWithChildren<{
  listing: PublicListing;
  texts: Record<ShareChannel, string>;
  links: Record<ShareChannel, string>;
  image: ShareImageData;
  /** Presente sem CRECI: a tela avisa. Vazio quando só o dono pode preencher. */
  creciFix?: CreciFix[] | undefined;
  photos: SharePhoto[];
  /** Com venda e aluguel no ar: o link para divulgar cada oferta. */
  purposeLinks: { href: string; label: string; current: boolean }[];
  /** Ficha e QR Code (#155) da oferta divulgada. */
  print: { ficha: string; png: string; svg: string };
}>): JSX.Element {
  const code = listing.id.slice(0, 8).toLowerCase();
  return (
    <>
      {purposeLinks.length > 1 ? (
        <nav class="media-tabs share-purpose" aria-label="Oferta divulgada">
          <ul>
            {purposeLinks.map((link) => (
              <li>
                <a
                  class="media-tab"
                  href={link.href}
                  aria-current={link.current ? "page" : undefined}
                  safe
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : (
        ""
      )}
      {creciFix ? (
        <div class="alert alert-warn" role="status">
          <p>
            A divulgação está saindo sem CRECI, e todo anúncio deve trazer o número de inscrição.{" "}
            {creciFix.length > 0 ? (
              creciFix.map((fix) => (
                <>
                  <a href={fix.href} safe>
                    {fix.label}
                  </a>{" "}
                </>
              ))
            ) : (
              <>Peça ao dono do site para preencher o CRECI.</>
            )}
          </p>
        </div>
      ) : (
        ""
      )}
      <div class="share-grid">
        <section class="box pn-sec" aria-labelledby="divulgar-textos">
          <h2 id="divulgar-textos" safe>
            {`Texto pronto · ${OFFER_PURPOSE_LABELS[listing.featured.purpose]}`}
          </h2>
          <nav class="media-tabs share-tabs" aria-label="Canal" data-share-tabs>
            <ul>
              {SHARE_CHANNELS.map((channel) => (
                <li>
                  <a class="media-tab" href={`#${panelId(channel)}`} safe>
                    {SHARE_CHANNEL_LABELS[channel]}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          {SHARE_CHANNELS.map((channel) => (
            <div class="stack share-panel" id={panelId(channel)} data-share-panel>
              <label class="label" for={`${panelId(channel)}-campo`} safe>
                {`${SHARE_TEXT_LABELS[channel]} (pode editar)`}
              </label>
              <textarea
                class="textarea share-text"
                id={`${panelId(channel)}-campo`}
                rows="12"
                data-share-text
                safe
              >
                {texts[channel]}
              </textarea>
              <div class="row share-acts">
                <button type="button" class="btn btn-primary" data-share-copy hidden>
                  Copiar texto
                </button>
                <button type="button" class="btn btn-secondary" data-share-send hidden>
                  <Icon name="share" />
                  Compartilhar pelo celular
                </button>
                <span class="small t2" role="status" data-share-status></span>
              </div>
              <p class="hint">
                Link deste canal: <code safe>{links[channel]}</code>
              </p>
            </div>
          ))}
          <p class="small t2" safe>
            {`O link curto leva a marca do canal (o=${SHARE_CHANNEL_SOURCES.whatsapp} no WhatsApp e no texto curto, o=${SHARE_CHANNEL_SOURCES.instagram} no Instagram) para as estatísticas mostrarem de onde vieram as visitas.`}
          </p>
        </section>
        <section class="box pn-sec" aria-labelledby="divulgar-imagens">
          <h2 id="divulgar-imagens">Imagens para postar</h2>
          {photos.length === 0 ? (
            <p class="t2">
              Este imóvel ainda não tem fotos.{" "}
              <a href={propertyTabUrl(listing.id, "fotos")}>Envie as fotos</a> para montar as
              imagens do feed e do story.
            </p>
          ) : (
            <>
              <div
                class="stack"
                hidden
                data-share-images
                data-code={code}
                data-purpose={image.purpose}
                data-price={image.price}
                data-place={image.place}
                data-features={image.features}
                data-site={image.siteName}
                data-creci={image.creci}
                data-creci-name={image.creciName}
              >
                <div class="share-previews">
                  {(["feed", "story"] as const).map((format) => {
                    const size = SHARE_IMAGE_SIZES[format];
                    return (
                      <figure class={`share-preview share-${format}`}>
                        <canvas
                          width={String(size.width)}
                          height={String(size.height)}
                          role="img"
                          aria-label={`Prévia da imagem de ${size.label.toLowerCase()}`}
                          data-share-canvas={format}
                        ></canvas>
                        <figcaption class="small t2" safe>
                          {`${size.label} · ${size.width} × ${size.height}`}
                        </figcaption>
                      </figure>
                    );
                  })}
                </div>
                <div class="field">
                  <label class="label" for="divulgar-foto">
                    Foto usada
                  </label>
                  <select class="select" id="divulgar-foto" data-share-photo>
                    {photos.map((photo) => (
                      <option value={photo.url} safe>
                        {photo.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div class="row">
                  <button type="button" class="btn btn-primary" data-share-download>
                    Baixar as duas imagens
                  </button>
                  <span class="small t2" role="status" data-share-image-status></span>
                </div>
              </div>
              <p class="t2" data-share-nojs>
                As imagens são montadas no seu navegador. Ative o JavaScript para vê-las e
                baixá-las.
              </p>
            </>
          )}
        </section>
        {children}
        <section class="box pn-sec" aria-labelledby="divulgar-impressos">
          <h2 id="divulgar-impressos">Ficha e QR Code da placa</h2>
          <p class="small t2">
            A ficha sai numa folha A4. O QR Code, para a placa do imóvel, abre este anúncio.
          </p>
          <div class="row">
            <a class="btn btn-secondary btn-sm" href={print.ficha}>
              Imprimir ficha
            </a>
            <a class="btn btn-secondary btn-sm" href={print.png}>
              Baixar QR Code (PNG)
            </a>
            <a class="btn btn-secondary btn-sm" href={print.svg}>
              Baixar QR Code (SVG)
            </a>
          </div>
        </section>
      </div>
    </>
  );
}
