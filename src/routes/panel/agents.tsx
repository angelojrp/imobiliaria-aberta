import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { AGENT_PATH } from "../../agents/contract.js";
import { agentAccessEnabled, setAgentAccess } from "../../agents/settings.js";
import { listProperties } from "../../catalog/catalog.js";
import type { Database } from "../../db/client.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  CsrfField,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  okKeep,
  Section,
} from "../../views/forms.js";
import {
  AGENTS_PANEL_PATH,
  Chip,
  DESTINATIONS_PANEL_PATH,
  PanelHead,
  PanelPage,
  panelShell,
} from "../../views/panel.js";
import { SharingForm, sharingRows } from "../../views/sharing.js";
import { assetUrl } from "../assets.js";
import { requireOwner } from "./context.js";
import { COPY_SCRIPT } from "./google.js";
import { SharingBody, saveAgentSharing } from "./sharing.js";

/** Passo a passo para o dono ligar a consulta e conectar um assistente (#548). */
const GUIDE_URL =
  "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/guides/assistentes-de-ia.md";

const NOTICES: Record<string, NoticeMessage> = {
  ligado: okKeep("Acesso ligado. Agentes de IA já podem consultar as ofertas marcadas."),
  desligado: ok("Acesso desligado. O endereço deixou de responder."),
  salva: ok(
    "Escolha salva. Vale já na próxima consulta ao site e, nos marketplaces que respondem a agentes, na próxima leitura das ofertas.",
  ),
};

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const ToggleBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    liberar: Type.Union([Type.Literal("1"), Type.Literal("0")]),
  },
  { additionalProperties: false },
);

/**
 * Tela "Agentes de IA" (/painel/agentes, ADR-018, #30), só do dono: liga e
 * desliga as consultas por MCP e escolhe as ofertas que ficam de fora. O botão
 * vale só para este site; a escolha por oferta, também para os marketplaces
 * autorizados a responder a agentes (ADR-026 §3, #402).
 */
export const agentPanelRoutes: FastifyPluginAsyncTypebox<{
  db: Database;
  site: SiteSettings;
  baseUrl: string;
}> = async (app, { db, site, baseUrl }) => {
  app.addHook("onRequest", requireOwner);
  const address = new URL(AGENT_PATH, baseUrl).href;

  app.get("/", { schema: { querystring: Query } }, async (request, reply) => {
    const { aviso } = request.query;
    const notice = noticeFor(NOTICES, aviso);
    const [identity, enabled, properties] = await Promise.all([
      site.identity(),
      agentAccessEnabled(db),
      listProperties(db),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const html = await (
      <PanelPage
        shell={shell}
        title="Agentes de IA"
        current="google"
        scripts={[assetUrl(COPY_SCRIPT)]}
      >
        <PanelHead
          title="Agentes de IA"
          back={{ href: "/painel/google", label: "Google e Agentes de IA" }}
        />
        <Notice notice={notice} />
        <Section title="Acesso">
          <p>
            Com o acesso ligado, assistentes e outros agentes de IA podem buscar os seus imóveis e
            responder com o link do anúncio.
          </p>
          <p>
            <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer">
              Veja o passo a passo para ligar um assistente de IA
            </a>
          </p>
          <p class="row">
            {enabled ? (
              <Chip tone="ok" icon="check-circle">
                Ligado
              </Chip>
            ) : (
              <Chip tone="line" icon="info">
                Desligado
              </Chip>
            )}
            <span class="t2">
              {enabled
                ? "Qualquer agente que conheça o endereço pode consultar."
                : "Nenhum agente consulta os imóveis por este endereço."}
            </span>
          </p>
          <p class="small t2">
            O acesso é público, sem senha, e só de leitura. Os agentes veem o que o site já mostra:
            as ofertas publicadas, disponíveis e marcadas abaixo, e os contatos do site. Nunca veem
            interessados, visitas, proprietários, observações nem o endereço oculto.
          </p>
          <p class="small t2" data-agents-scope>
            Este botão vale só para as consultas ao seu site. Um marketplace que responde a agentes
            de IA segue a autorização que você deu ao conectá-lo, mesmo com o acesso desligado aqui.
            Veja cada conexão em{" "}
            <a href={`${DESTINATIONS_PANEL_PATH}#marketplaces`}>Portais e marketplaces</a>.
          </p>
          {enabled ? (
            <details class="fold">
              <summary>Avançado</summary>
              <div class="stack">
                <p class="small t2">Endereço para informar ao configurar um agente de IA:</p>
                <p class="row" data-copy>
                  <input
                    id="endereco-mcp"
                    class="input"
                    readonly
                    value={address}
                    aria-label="Endereço para agentes de IA"
                    size="60"
                  />
                </p>
              </div>
            </details>
          ) : (
            ""
          )}
          <form method="post" action={`${AGENTS_PANEL_PATH}/acesso`} class="inline">
            <CsrfField token={shell.csrf} />
            <input type="hidden" name="liberar" value={enabled ? "0" : "1"} />
            <button type="submit" class={enabled ? "btn btn-secondary btn-sm" : "btn btn-primary"}>
              {enabled ? "Desligar acesso" : "Ligar acesso"}
            </button>
          </form>
        </Section>
        <Section title="Ofertas" id="ofertas">
          <p class="small t2">
            Toda oferta nova já vem marcada. A escolha vale para as consultas ao seu site e para
            todos os marketplaces conectados que respondem a agentes de IA. A oferta desmarcada
            continua nas páginas desses marketplaces e no seu site, onde buscadores e agentes podem
            ler o anúncio.
          </p>
          <SharingForm
            action={`${AGENTS_PANEL_PATH}/ofertas`}
            csrf={shell.csrf}
            rows={sharingRows(properties)}
          />
        </Section>
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.post("/acesso", { schema: { body: ToggleBody } }, async (request, reply) => {
    const enabled = request.body.liberar === "1";
    await setAgentAccess(db, enabled);
    request.log.info(`agentes: acesso ${enabled ? "ligado" : "desligado"}`);
    return reply.redirect(`${AGENTS_PANEL_PATH}?aviso=${enabled ? "ligado" : "desligado"}`, 303);
  });

  app.post("/ofertas", { schema: { body: SharingBody } }, async (request, reply) => {
    const { oferta, enviar = [] } = request.body;
    await saveAgentSharing(db, oferta, enviar);
    return reply.redirect(`${AGENTS_PANEL_PATH}?aviso=salva`, 303);
  });
};
