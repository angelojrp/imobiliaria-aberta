import type { PropertyWithOffers } from "../catalog/catalog.js";
import { isSharedPurpose, OFFER_PURPOSE_LABELS, type OfferPurpose } from "../catalog/model.js";
import { CsrfField } from "./forms.js";
import { Icon } from "./icons.js";

/**
 * Escolha das ofertas que vão para fora do site (#274): Portais, Marketplace e
 * Agentes de IA (#30).
 * Um formulário só, com as ofertas agrupadas por situação; marcar várias e
 * salvar uma vez.
 */

/** Escolha da oferta em cada canal: portais, marketplace e agentes de IA (#30). */
export type SharingChannel = "shareOnPortals" | "shareOnMarketplace" | "shareWithAgents";

/** O que falta na oferta, com a tela que resolve. */
export interface SharingIssue {
  message: string;
  href: string;
}

export interface SharingRow {
  id: string;
  propertyId: string;
  title: string;
  purpose: OfferPurpose;
  /** Escolha do dono: marcada, vai sozinha quando puder. */
  shared: boolean;
  /** Por que a oferta não está no site: rascunho, retirada ou indisponível. */
  offline: string | null;
  issues: SharingIssue[];
}

/**
 * Uma linha por oferta, com a escolha do canal e as pendências que ele exige. A
 * oferta de temporada não vai aos portais nem ao marketplace (#241) e fica fora
 * dessas listas; os agentes de IA a recebem desde o contrato 1.1 (#364).
 */
export function sharingRows(
  properties: PropertyWithOffers[],
  channel: SharingChannel,
  issues: Map<string, SharingIssue[]> = new Map(),
): SharingRow[] {
  return properties.flatMap((property) =>
    property.offers
      .filter((offer) => channel === "shareWithAgents" || isSharedPurpose(offer.purpose))
      .map((offer) => ({
        id: offer.id,
        propertyId: property.id,
        title: property.title,
        purpose: offer.purpose,
        shared: offer[channel],
        offline:
          offer.status === "draft"
            ? "Rascunho"
            : offer.status === "withdrawn"
              ? "Retirada do site"
              : offer.available
                ? null
                : "Indisponível",
        issues: issues.get(offer.id) ?? [],
      })),
  );
}

type Group = "missing" | "ready" | "offline" | "removed";

export function sharingGroup(row: SharingRow): Group {
  if (!row.shared) return "removed";
  if (row.offline) return "offline";
  return row.issues.length > 0 ? "missing" : "ready";
}

/** Na ordem da tela: primeiro o que pede ação. */
const GROUPS: { group: Group; title: string; hint: string | null }[] = [
  { group: "missing", title: "Falta algo", hint: "Toque no que falta para completar." },
  { group: "ready", title: "Prontas", hint: null },
  { group: "offline", title: "Fora do site agora", hint: "Vão sozinhas quando voltarem ao site." },
  { group: "removed", title: "Tiradas por você", hint: "Marque para voltar a enviar." },
];

function Row({ row }: { row: SharingRow }): JSX.Element {
  const group = sharingGroup(row);
  return (
    <li data-offer={row.id}>
      <input type="hidden" name="oferta" value={row.id} />
      <label class="check share-check">
        <input type="checkbox" name="enviar" value={row.id} checked={row.shared} />
        <span>
          <b safe>{row.title}</b>
          <span class="share-kind small t2" safe>
            {[OFFER_PURPOSE_LABELS[row.purpose], row.offline].filter(Boolean).join(" · ")}
          </span>
        </span>
      </label>
      {group === "missing" ? (
        <ul class="share-issues small">
          {row.issues.map((issue) => (
            <li>
              <a href={issue.href} safe>
                {issue.message}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        ""
      )}
    </li>
  );
}

export function SharingForm({
  action,
  csrf,
  rows,
  submitLabel = "Salvar escolha",
}: {
  action: string;
  csrf: string;
  rows: SharingRow[];
  /** Diz qual escolha salva, quando a tela tem mais de um formulário. */
  submitLabel?: string;
}): JSX.Element {
  if (rows.length === 0) {
    return <p class="t2">Nenhuma oferta para enviar ainda.</p>;
  }
  const groups = GROUPS.map((item) => ({
    ...item,
    rows: rows.filter((row) => sharingGroup(row) === item.group),
  })).filter((item) => item.rows.length > 0);
  return (
    <form method="post" action={action} class="share-form">
      <CsrfField token={csrf} />
      {groups.map(({ group, title, hint, rows: list }, index) => (
        <details class="share-group" data-group={group} open={index === 0}>
          <summary>
            <span safe>{title}</span>
            <span class="n num">{list.length}</span>
            <Icon name="chevron-down" size={18} />
          </summary>
          {hint ? (
            <p class="small t2" safe>
              {hint}
            </p>
          ) : (
            ""
          )}
          <ul class="share-list">
            {list.map((row) => (
              <Row row={row} />
            ))}
          </ul>
        </details>
      ))}
      <div class="row form-submit">
        <button type="submit" class="btn btn-primary">
          <span safe>{submitLabel}</span>
        </button>
      </div>
    </form>
  );
}
