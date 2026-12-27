import type { FastifyInstance } from "fastify";
import type { Database } from "../db/client.js";
import { retentionInForce } from "../retention/settings.js";
import type { SiteSettings } from "../site/settings.js";
import { TERMS } from "../terms/model.js";
import { termInForce } from "../terms/terms.js";
import { TermPageBody } from "../views/privacy.js";
import { PublicPage } from "../views/site.js";

export interface PrivacyOptions {
  db: Database;
  site: SiteSettings;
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
    const [identity, term, months, customerMonths] = await Promise.all([
      site.identity(),
      termInForce(db, "privacy"),
      retentionInForce(db, TERMS.privacy.retention),
      retentionInForce(db, "customer"),
    ]);
    const html = await (
      <PublicPage identity={identity} title={`Privacidade · ${identity.name}`} current="">
        <div class="wrap page-body">
          <div class="page-hero">
            <p class="eyebrow">Privacidade</p>
            <h1>Como cuidamos dos seus dados</h1>
          </div>
          <TermPageBody
            identity={identity}
            text={term.text}
            months={months}
            customerMonths={customerMonths}
          />
        </div>
      </PublicPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });
}
