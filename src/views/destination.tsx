import type { Destination } from "../destinations/overview.js";
import type { DestinationType } from "../destinations/selection.js";
import { Chip } from "./panel.js";

/** Partes comuns aos destinos na tela Portais e marketplaces (ADR-024, #321). */

/** "lido há 3 h": quanto tempo faz a última leitura do feed. */
export function readAgo(lastReadAt: Date | null, now = new Date()): string {
  if (!lastReadAt) return "ainda não lido";
  const minutes = Math.max(0, Math.floor((now.getTime() - lastReadAt.getTime()) / 60_000));
  if (minutes < 10) return "lido há poucos minutos";
  if (minutes < 60) return `lido há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `lido há ${hours} h`;
  const days = Math.floor(hours / 24);
  return `lido há ${days} ${days === 1 ? "dia" : "dias"}`;
}

const TYPE_LABELS: Record<DestinationType, string> = {
  marketplace: "Marketplace",
  portal: "Portal",
};

/** Na unidade de cada destino: o portal conta anúncios; o marketplace, ofertas. */
function sentLabel({ type, sent }: Pick<Destination, "type" | "sent">): string {
  const unit = type === "portal" ? "anúncio" : "oferta";
  return `Envia ${sent} ${sent === 1 ? unit : `${unit}s`}`;
}

/** Estado, última leitura, tipo e, quando contada, a quantidade enviada. */
export function DestinationState({
  type,
  lastReadAt,
  sent,
  now,
}: {
  type: DestinationType;
  lastReadAt: Date | null;
  sent?: number | undefined;
  now?: Date | undefined;
}): JSX.Element {
  return (
    <span class="row" data-destination-state>
      <Chip tone="ok" icon="check-circle">
        <span safe>{`Ligado · ${readAgo(lastReadAt, now)}`}</span>
      </Chip>
      <span class="small t2" safe>
        {[TYPE_LABELS[type], sent === undefined ? null : sentLabel({ type, sent })]
          .filter(Boolean)
          .join(" · ")}
      </span>
    </span>
  );
}
