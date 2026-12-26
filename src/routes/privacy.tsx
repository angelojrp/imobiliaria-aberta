import type { FastifyInstance } from "fastify";
import { UNCONFIRMED_DAYS } from "../alerts/model.js";
import type { Database } from "../db/client.js";
import { retentionInForce } from "../retention/settings.js";
import { formatCreci } from "../site/creci.js";
import {
  formatWhatsapp,
  type SiteIdentity,
  type SiteSettings,
  whatsappUrl,
} from "../site/settings.js";
import { monthsLabel, TERMS } from "../terms/model.js";
import { renderTermPage } from "../terms/page.js";
import { termInForce } from "../terms/terms.js";
import { PublicPage } from "../views/site.js";

export interface PrivacyOptions {
  db: Database;
  site: SiteSettings;
}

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
 * Aviso de privacidade (/privacidade, ADR-011 §1): o termo `privacy` em vigor
 * (#482), com os campos preenchidos pela identidade do site e pelos prazos de
 * guarda. Existe em toda instalação, porque os formulários do site apontam para ele.
 */
export async function privacyRoutes(
  app: FastifyInstance,
  { db, site }: PrivacyOptions,
): Promise<void> {
  app.get("/privacidade", async (_request, reply) => {
    const [identity, term, months] = await Promise.all([
      site.identity(),
      termInForce(db, "privacy"),
      retentionInForce(db, TERMS.privacy.retention),
    ]);
    const contacts = await (<Channels identity={identity} />);
    // Texto e campos já escapados por renderTermPage; não há HTML livre no termo.
    const safeBody = renderTermPage(term.text, {
      text: {
        nome: identity.name,
        creci: identity.creci ? `${formatCreci(identity.creci)}.` : "",
        prazo: monthsLabel(months),
        "prazo-alerta": `${UNCONFIRMED_DAYS} dias`,
      },
      contacts,
    });
    const html = await (
      <PublicPage identity={identity} title={`Privacidade · ${identity.name}`} current="">
        <div class="wrap page-body">
          <div class="page-hero">
            <p class="eyebrow">Privacidade</p>
            <h1>Como cuidamos dos seus dados</h1>
          </div>
          <div class="stack privacy">{safeBody}</div>
        </div>
      </PublicPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });
}
