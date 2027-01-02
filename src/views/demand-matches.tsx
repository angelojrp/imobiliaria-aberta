import { firstName } from "../agenda/model.js";
import { groupListings, type PanelOffer, type PublicListing } from "../catalog/catalog.js";
import { formatOfferPrice, type OfferPurpose, PROPERTY_TYPE_LABELS } from "../catalog/model.js";
import { cityLabel } from "../catalog/places.js";
import { HIDDEN_CUSTOMER } from "../customers/model.js";
import { demandMatchesPath, matchHeadline, type NewPropertyMatch } from "../demands/alerts.js";
import type { DemandListItem, ExpiringDemand } from "../demands/demands.js";
import type { DemandMatch } from "../demands/matches.js";
import { messageFor, type Sender } from "../messages/templates.js";
import { shortLink } from "../share/texts.js";
import { normalizeWhatsapp, whatsappUrl } from "../site/settings.js";
import { CsrfField, formatDate, Section } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip, type Confirmation } from "./panel.js";
import { MoreLink, PENDING_LIMIT } from "./pending.js";

/**
 * Demandas e imóveis que combinam (#274, #492): os textos da demanda, a
 * mensagem com o link do anúncio e as listas usadas na demanda, no imóvel e no
 * Início. Só o painel usa: aqui há dados do cliente. O sistema não envia nada a
 * ele: a pessoa toca em "Enviar" ou copia a mensagem.
 */

/** Finalidade da demanda, do lado de quem procura: compra, aluguel ou temporada (#241). */
export const DEMAND_PURPOSE_LABELS: Record<OfferPurpose, string> = {
  sale: "Compra",
  rent: "Aluguel",
  seasonal: "Temporada",
};

export function demandTitle(item: DemandListItem): string {
  const type = item.propertyType ? PROPERTY_TYPE_LABELS[item.propertyType] : "Qualquer tipo";
  return `${DEMAND_PURPOSE_LABELS[item.purpose]} · ${type}`;
}

export function regionText(item: DemandListItem): string {
  const city = cityLabel({ name: item.cityName, stateCode: item.stateCode });
  return item.neighborhoodName ? `${item.neighborhoodName}, ${city}` : city;
}

/** "Até R$ 500.000", "A partir de R$ 2.000/mês", "Até R$ 600/diária", "Sem faixa de preço". */
export function priceRangeText(item: {
  purpose: OfferPurpose;
  minPriceCents: number | null;
  maxPriceCents: number | null;
}): string {
  const price = (cents: number | null) =>
    cents === null ? null : formatOfferPrice(item.purpose, cents);
  const min = price(item.minPriceCents);
  const max = price(item.maxPriceCents);
  if (min && max) return `De ${min} a ${max}`;
  if (max) return `Até ${max}`;
  if (min) return `A partir de ${min}`;
  return "Sem faixa de preço";
}

const area = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

/** "3+ quartos · 1+ vaga · a partir de 120 m²"; vazio sem nenhum mínimo (#492). */
export function minimumsText(item: {
  minBedrooms: number | null;
  minParkingSpaces: number | null;
  minArea: number | null;
}): string {
  const parts: string[] = [];
  if (item.minBedrooms !== null) {
    parts.push(`${item.minBedrooms}+ ${item.minBedrooms === 1 ? "quarto" : "quartos"}`);
  }
  if (item.minParkingSpaces !== null) {
    parts.push(`${item.minParkingSpaces}+ ${item.minParkingSpaces === 1 ? "vaga" : "vagas"}`);
  }
  if (item.minArea !== null) parts.push(`a partir de ${area.format(item.minArea)} m²`);
  return parts.join(" · ");
}

/** Nome do cliente. Na demanda ligada a uma ficha (#487), só quem vê a ficha lê o nome. */
export const clientTitle = (item: Pick<DemandListItem, "clientName" | "customerId">) =>
  item.clientName || (item.customerId === null ? "Cliente sem nome" : HIDDEN_CUSTOMER);

/** "Apagar agora" na demanda (#574, ADR-011). */
export const ERASE_DEMAND: Confirmation = {
  title: "Apagar os dados deste cliente?",
  text: "O nome, o contato e as observações somem agora e não voltam. A procura é encerrada e fica só com o que era procurado, para consulta.",
  confirmLabel: "Apagar agora",
};

/** Conversa com o cliente; sem telefone no contato, o WhatsApp pergunta para quem enviar. */
export function chatUrl(phone: string | null, text: string): string {
  return `${whatsappUrl(phone ?? "")}?text=${encodeURIComponent(text)}`;
}

export function greeting(item: DemandListItem, siteName: string): string {
  const name = firstName(item.clientName);
  return `Olá${name ? `, ${name}` : ""}! Aqui é de ${siteName}.`;
}

/** Mensagem pronta para o cliente, com o link curto do anúncio na finalidade que ele procura. */
export function matchMessage(
  demand: DemandListItem,
  listing: PublicListing,
  { siteName, origin, sender }: { siteName: string; origin: string; sender: Sender },
): string {
  // `listing` só traz a oferta que combina: com a outra também no ar, o link abre esta.
  const link = new URL(shortLink(origin, listing, "wa"));
  link.searchParams.set("finalidade", demand.purpose);
  return messageFor(sender, "new_listing", {
    siteName,
    origin,
    client: demand.clientName,
    listing,
    link: link.href,
  });
}

/**
 * A mensagem para copiar. Sem JavaScript, abre-se o texto e copia-se à mão;
 * assets/copiar.js acrescenta o botão "Copiar mensagem".
 */
export function CopyMessage({ message, about }: { message: string; about: string }): JSX.Element {
  return (
    <div class="stack" data-copy-message>
      <details>
        <summary class="small">Ver a mensagem</summary>
        <textarea class="textarea" readonly rows="5" aria-label={`Mensagem sobre ${about}`} safe>
          {message}
        </textarea>
      </details>
    </div>
  );
}

/** As demandas que um imóvel atende, com o envio e a cópia da mensagem (#492). */
export function MatchingDemandList({
  matches,
  siteName,
  origin,
  sender,
  boxed = true,
}: {
  matches: readonly DemandMatch<DemandListItem, PanelOffer>[];
  siteName: string;
  origin: string;
  sender: Sender;
  /** Falso dentro de um cartão, para não desenhar um cartão dentro do outro. */
  boxed?: boolean;
}): JSX.Element {
  return (
    <ul class={boxed ? "box lead-list" : "lead-list"}>
      {matches.map(({ demand, offer }) => {
        const [listing] = groupListings([offer], demand.purpose);
        if (!listing) return "";
        const message = matchMessage(demand, listing, { siteName, origin, sender });
        const phone = normalizeWhatsapp(demand.clientContact);
        const minimums = minimumsText(demand);
        return (
          <li class="lead-row demand-row" data-demand={demand.id}>
            <span class="stack lead-main">
              <a class="lead-name" href={`/painel/demandas/${demand.id}`} safe>
                {clientTitle(demand)}
              </a>
              <span class="small t2" safe>
                {`${demandTitle(demand)} · ${regionText(demand)}`}
              </span>
              <span class="small t2" safe>
                {minimums ? `${priceRangeText(demand)} · ${minimums}` : priceRangeText(demand)}
              </span>
              <CopyMessage message={message} about={clientTitle(demand)} />
            </span>
            <span class="row demand-side">
              <a
                class="btn btn-secondary btn-sm"
                href={chatUrl(phone, message)}
                rel="noopener noreferrer"
                aria-label={`Enviar no WhatsApp para ${clientTitle(demand)}`}
              >
                <Icon name="chat" size={18} />
                Enviar
              </a>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** "Quem procura algo assim", na página do imóvel no ar (#492). */
export function PropertyDemandsSection({
  matches,
  siteName,
  origin,
  sender,
  own,
}: {
  /** Só as demandas que a pessoa pode ver. */
  matches: readonly DemandMatch<DemandListItem, PanelOffer>[];
  siteName: string;
  origin: string;
  sender: Sender;
  /** A pessoa vê só as próprias demandas (corretor). */
  own: boolean;
}): JSX.Element {
  return (
    <Section title="Quem procura algo assim" id="quem-procura">
      {matches.length === 0 ? (
        <p class="small t2">
          {own
            ? "Nenhuma das suas procuras ativas combina com este imóvel."
            : "Nenhuma procura ativa combina com este imóvel."}{" "}
          <a href="/painel/demandas/nova">Cadastrar procura</a>
        </p>
      ) : (
        <>
          <p class="small t2" safe>
            {matches.length === 1
              ? "1 procura de cliente combina com este imóvel."
              : `${matches.length} procuras de clientes combinam com este imóvel.`}
          </p>
          <MatchingDemandList
            matches={matches}
            siteName={siteName}
            origin={origin}
            sender={sender}
            boxed={false}
          />
        </>
      )}
    </Section>
  );
}

/** Grupo aberto por inteiro no Início (`?ver=`). */
export const NEW_MATCHES = "compativeis";

/** Cartão do Início: imóveis publicados há pouco que atendem demandas da pessoa (#492). */
export function NewPropertyMatches({
  items,
  all,
}: {
  items: readonly NewPropertyMatch[];
  all: boolean;
}): JSX.Element {
  if (items.length === 0) return "";
  const shown = all ? items : items.slice(0, PENDING_LIMIT);
  return (
    <section class="box pending" data-pending={NEW_MATCHES} aria-labelledby="p-compativeis">
      <div class="pending-h">
        <h2 id="p-compativeis">Imóveis novos para quem está procurando</h2>
        <Chip tone="brand" icon="users">
          <span safe>{String(items.length)}</span>
        </Chip>
      </div>
      <ul class="pending-list">
        {shown.map((item) => (
          <li class="pending-item">
            <span class="stack">
              <a class="pending-title" href={demandMatchesPath(item.propertyId)} safe>
                {item.title}
              </a>
              <span class="small t2" safe>
                {matchHeadline(item.demandCount)}
              </span>
            </span>
            <a
              class="btn btn-secondary btn-sm"
              href={demandMatchesPath(item.propertyId)}
              aria-label={`Ver procuras: ${item.title}`}
            >
              Ver procuras
            </a>
          </li>
        ))}
      </ul>
      {shown.length < items.length ? (
        <MoreLink
          href={`/painel?ver=${NEW_MATCHES}#p-compativeis`}
          count={items.length - shown.length}
          label="em Imóveis novos para quem está procurando"
        />
      ) : (
        ""
      )}
    </section>
  );
}

/** Valor de `?ver=` no Início e âncora do bloco das procuras a vencer. */
export const EXPIRING_DEMANDS = "procuras-a-vencer";

/** Pendência do Início: procuras ativas que perdem os dados do cliente em 30 dias (#574). */
export function ExpiringDemandsPending({
  items,
  csrf,
  all = false,
}: {
  items: readonly ExpiringDemand[];
  csrf: string;
  /** Mostra todas, sem o limite. */
  all?: boolean;
}): JSX.Element {
  if (items.length === 0) return "";
  const shown = all ? items : items.slice(0, PENDING_LIMIT);
  return (
    <section class="box stack pending" id={EXPIRING_DEMANDS} aria-labelledby="pendencia-procuras">
      <div class="pending-h">
        <h2 id="pendencia-procuras">Clientes que ainda procuram?</h2>
        <span class="chip chip-warn" safe>
          {String(items.length)}
        </span>
      </div>
      <p class="small t2">
        Estas procuras estão paradas. No dia indicado, o nome, o contato e as observações são
        apagados, e a procura é encerrada. Se a pessoa ainda procura, toque em "Ainda procura".
      </p>
      <ul class="pending-list">
        {shown.map((demand) => (
          <li class="pending-item">
            <span class="stack pending-text">
              <a class="pending-title" href={`/painel/demandas/${demand.id}`} safe>
                {clientTitle(demand)}
              </a>
              <span class="small t2" safe>
                {`Sai em ${formatDate(demand.expiresAt)} · ${demandTitle(demand)} · ${regionText(demand)}`}
              </span>
            </span>
            <form method="post" action={`/painel/demandas/${demand.id}/renovar`} class="inline">
              <CsrfField token={csrf} />
              <input type="hidden" name="voltar" value="inicio" />
              <button
                type="submit"
                class="btn btn-secondary btn-sm"
                aria-label={`Ainda procura: ${clientTitle(demand)}`}
              >
                Ainda procura
              </button>
            </form>
          </li>
        ))}
      </ul>
      {shown.length < items.length ? (
        <MoreLink
          href={`/painel?ver=${EXPIRING_DEMANDS}#${EXPIRING_DEMANDS}`}
          count={items.length - shown.length}
          label="clientes que ainda procuram"
        />
      ) : (
        ""
      )}
    </section>
  );
}
