import { UNCONFIRMED_DAYS } from "../alerts/model.js";
import { formatCreci } from "../site/creci.js";
import { formatWhatsapp, type SiteIdentity, whatsappUrl } from "../site/settings.js";
import { monthsLabel } from "../terms/model.js";
import { renderTermPage } from "../terms/page.js";

/** Canais para pedir a exclusão e os demais direitos do titular, a partir da identidade. */
function Channels({ identity }: { identity: SiteIdentity }): JSX.Element {
  const items: JSX.Element[] = [];
  if (identity.whatsapp) {
    items.push(
      <li>
        <a href={whatsappUrl(identity.whatsapp)} rel="noopener noreferrer" safe>
          {`WhatsApp ${formatWhatsapp(identity.whatsapp)}`}
        </a>
      </li>,
    );
  }
  if (identity.email) {
    items.push(
      <li>
        <a href={`mailto:${identity.email}`} safe>
          {`E-mail ${identity.email}`}
        </a>
      </li>,
    );
  }
  if (identity.phone) {
    items.push(<li safe>{`Telefone ${formatWhatsapp(identity.phone)}`}</li>);
  }
  if (identity.address) {
    items.push(<li safe>{`Endereço ${identity.address}`}</li>);
  }
  if (items.length === 0) {
    return <p>Fale com a gente pelos contatos que aparecem no anúncio.</p>;
  }
  return <ul>{items}</ul>;
}

/**
 * Texto de um termo do formato página, com os campos preenchidos pela identidade
 * do site e pelos prazos. A página /privacidade e a prévia do painel (#484) usam
 * a mesma função.
 */
export async function TermPageBody({
  identity,
  text,
  months,
  customerMonths,
}: {
  identity: SiteIdentity;
  text: string;
  /** Prazo em vigor, em meses; null se o termo não promete prazo. */
  months: number | null;
  /** Prazo em vigor das fichas de cliente (#487), em meses. */
  customerMonths: number;
}): Promise<string> {
  const contacts = await (<Channels identity={identity} />);
  // Texto e campos já escapados por renderTermPage; não há HTML livre no termo.
  const safeBody = renderTermPage(text, {
    text: {
      nome: identity.name,
      creci: identity.creci ? `${formatCreci(identity.creci)}.` : "",
      prazo: months === null ? "" : monthsLabel(months),
      "prazo-alerta": `${UNCONFIRMED_DAYS} dias`,
      "prazo-ficha": monthsLabel(customerMonths),
    },
    contacts,
  });
  return <div class="stack privacy">{safeBody}</div>;
}
