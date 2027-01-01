import type { PublicListing } from "../catalog/catalog.js";
import type { SelectionItem } from "../selections/selections.js";
import { whatsappUrl } from "../site/settings.js";
import { SOURCE_PARAM } from "../stats/model.js";
import { Icon } from "./icons.js";
import { ListingCard, listingUrl } from "./offer-card.js";

/** Link do anúncio a partir da seleção: conta como visita vinda do WhatsApp (ADR-010). */
function adUrl(listing: PublicListing, item: SelectionItem): string {
  const url = listingUrl(listing.id, item.purpose ?? undefined);
  return `${url}${url.includes("?") ? "&" : "?"}${SOURCE_PARAM}=wa`;
}

/** Página pública da seleção (#493): título, texto e os imóveis no ar, na ordem. */
export function SelectionContent({
  title,
  intro,
  listings,
  whatsapp,
  singleCity,
}: {
  title: string;
  intro: string;
  listings: readonly { item: SelectionItem; listing: PublicListing }[];
  whatsapp: string | undefined;
  singleCity: boolean;
}): JSX.Element {
  const message = `Olá! Vi a seleção "${title}" e quero saber mais.`;
  return (
    <div class="wrap page-body stack selection-page">
      <header>
        <h1 safe>{title}</h1>
        {intro ? (
          <p class="pre t2" safe>
            {intro}
          </p>
        ) : (
          ""
        )}
      </header>
      {listings.length === 0 ? (
        <p class="t2">Nenhum imóvel desta seleção está disponível no momento.</p>
      ) : (
        <section aria-labelledby="selecao-imoveis">
          <h2 id="selecao-imoveis" class="sr-only">
            Imóveis
          </h2>
          <ul class="cards">
            {listings.map(({ item, listing }, index) => (
              <ListingCard
                listing={listing}
                href={adUrl(listing, item)}
                eager={index === 0}
                singleCity={singleCity}
              />
            ))}
          </ul>
        </section>
      )}
      {whatsapp ? (
        <p>
          <a
            class="btn btn-primary btn-lg"
            href={`${whatsappUrl(whatsapp)}?text=${encodeURIComponent(message)}`}
            rel="noopener noreferrer"
            data-selection-whatsapp
          >
            <Icon name="chat" />
            Falar no WhatsApp
          </a>
        </p>
      ) : (
        ""
      )}
    </div>
  );
}

/** A mesma resposta para o link vencido, encerrado ou inexistente. */
export function SelectionUnavailable(): JSX.Element {
  return (
    <div class="wrap page-body stack not-found">
      <h1>Seleção indisponível</h1>
      <p class="t2">
        Este link venceu ou foi desligado. Peça um link novo a quem o enviou para você.
      </p>
    </div>
  );
}
