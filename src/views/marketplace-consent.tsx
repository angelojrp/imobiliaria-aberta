import { AUTHORIZE_PATH, MAX_MARKETPLACE_CONNECTIONS } from "../marketplace/protocol.js";
import type { ExternalRedirectTexts } from "./external-redirect.js";
import { CsrfField } from "./forms.js";
import { Icon } from "./icons.js";
import { Layout } from "./layout.js";
import { AGENTS_PANEL_PATH, DESTINATIONS_PANEL_PATH } from "./panel.js";

/** Tela do painel onde o dono vê e desliga as conexões. */
const MARKETPLACE_PANEL = `${DESTINATIONS_PANEL_PATH}#marketplaces`;

/** Volta ao marketplace depois da decisão (código ou recusa). */
export const MARKETPLACE_RETURN: ExternalRedirectTexts = {
  title: "Voltando ao marketplace",
  action: "Continuar no marketplace",
};

/** O que a tela de consentimento mostra; todo texto do marketplace sai com escape. */
export interface ConsentView {
  siteName: string;
  csrf: string;
  requestId: string;
  /** client_name, como informado pelo marketplace. */
  clientName: string;
  /** Origem do client_id, mostrada em destaque. */
  origin: string;
  policyUri: string;
  /** Região descrita em texto, ou null quando o marketplace não informou. */
  region: string | null;
  /** Ofertas que este marketplace vai receber: publicadas, disponíveis e na seleção dele (#398). */
  offers: number;
  /**
   * Das `offers`, quantas o dono liberou para agentes de IA; null quando o
   * marketplace não declara agents.search, e a tela não fala de agentes.
   */
  agentOffers: number | null;
  /** O marketplace já esteve conectado: a escolha de ofertas de antes volta a valer. */
  recovering: boolean;
  /** Já há conexão com esta origem: autorizar troca a chave dela. */
  replacing: boolean;
  /** Origem nova e 10 conexões ativas: só dá para recusar. */
  atLimit: boolean;
}

function offersText(total: number): string {
  if (total === 0) return "Nenhuma oferta marcada para divulgação está no site agora.";
  return total === 1
    ? "1 oferta marcada para divulgação está no site agora."
    : `${total} ofertas marcadas para divulgação estão no site agora.`;
}

/** Quais ofertas podem chegar a agentes por este marketplace (ADR-026 §4). */
function agentOffersText(released: number, total: number): string {
  if (total === 0) {
    return "As ofertas liberadas para agentes poderão aparecer em respostas de assistentes, com o seu nome e o link do anúncio. Nenhuma oferta vai para ele agora.";
  }
  if (released === 0) {
    return "Nenhuma oferta que vai para ele está liberada para agentes agora: todas ficam só nas páginas do marketplace. As que você liberar poderão aparecer em respostas de assistentes, com o seu nome e o link do anúncio.";
  }
  if (total === 1) {
    return "A oferta que vai para ele está liberada para agentes e poderá aparecer em respostas de assistentes, com o seu nome e o link do anúncio.";
  }
  const hidden = total - released;
  const rest =
    hidden === 0
      ? ""
      : hidden === 1
        ? " A outra fica só nas páginas do marketplace."
        : ` As outras ${hidden} ficam só nas páginas do marketplace.`;
  return `As ofertas que você liberou para agentes (${released} das ${total} que vão para ele) poderão aparecer em respostas de assistentes, com o seu nome e o link do anúncio.${rest}`;
}

/**
 * Consentimento do dono (ADR-019 §7, #323). A origem vem em destaque e o nome
 * aparece marcado como informado pelo marketplace, porque é ele quem o
 * escreve. A página não pode ser embutida (frame-ancestors 'none' da CSP).
 */
export function ConsentPage(view: ConsentView): JSX.Element {
  const host = new URL(view.origin).host;
  return (
    <Layout title={`Autorizar ${host} · ${view.siteName}`}>
      <main class="auth">
        <div class="box auth-card stack" data-consent>
          <div class="stack auth-head">
            <p class="eyebrow" safe>
              {`Autorizar marketplace · ${view.siteName}`}
            </p>
            <h1 data-consent-origin safe>
              {host}
            </h1>
            <p class="small t2" safe>
              {view.origin}
            </p>
          </div>
          <p>
            <b safe>{view.clientName}</b>{" "}
            <span class="small t2">(nome informado pelo marketplace)</span> pede para ler as ofertas
            deste site.
          </p>
          {view.replacing ? (
            <div class="alert alert-warn" role="status" data-consent-replace>
              <Icon name="alert" />
              <span>
                Este site já tem uma conexão com esta origem. Autorizar troca a chave dela: a atual
                deixa de valer.
              </span>
            </div>
          ) : (
            ""
          )}
          {view.atLimit ? (
            <div class="alert alert-err" role="alert" data-consent-limit>
              <Icon name="x-circle" />
              <span>
                {`Já há ${MAX_MARKETPLACE_CONNECTIONS} conexões ligadas, o limite deste site. Para autorizar, desligue uma em Marketplace, no painel, e abra este pedido de novo. Ou recuse.`}
              </span>
            </div>
          ) : (
            ""
          )}
          <ul class="list">
            <li>
              <Icon name="list" />
              <span class="grow stack">
                <b>O que o marketplace lê</b>
                <span class="small t2" safe>
                  {`${offersText(view.offers)} ${view.recovering ? "A escolha de ofertas que você tinha feito para ele volta a valer. " : ""}Vai só o que o anúncio mostra: nada do proprietário, dos contatos nem das observações.`}
                </span>
              </span>
            </li>
            <li>
              <Icon name="eye" />
              <span class="grow stack">
                <b>Exibição</b>
                <span class="small t2">
                  O marketplace decide quando e como as ofertas aparecem, e pode aprovar a conexão
                  depois. A leitura vale desde já.
                </span>
              </span>
            </li>
            {view.agentOffers === null ? (
              ""
            ) : (
              <li data-consent-agents>
                <Icon name="search" />
                <span class="grow stack">
                  <b>Este marketplace também responde a agentes de IA</b>
                  <span class="small t2" safe>
                    {agentOffersText(view.agentOffers, view.offers)}
                  </span>
                  <span class="small t2">
                    Você muda a escolha de cada oferta em{" "}
                    <a href={AGENTS_PANEL_PATH}>Agentes de IA</a>. O botão que liga o acesso ao seu
                    site não vale para este marketplace.
                  </span>
                </span>
              </li>
            )}
            <li>
              <Icon name="map" />
              <span class="grow stack">
                <b>Região de atuação</b>
                <span class="small t2" safe>
                  {view.region ?? "Não informada pelo marketplace."}
                </span>
              </span>
            </li>
            <li>
              <Icon name="shield" />
              <span class="grow stack">
                <b>Privacidade</b>
                <a
                  class="small"
                  href={view.policyUri}
                  rel="noopener noreferrer"
                  target="_blank"
                  data-consent-policy
                >
                  Política de privacidade do marketplace
                </a>
              </span>
            </li>
          </ul>
          <p class="small t2">
            Você desliga a conexão quando quiser, em{" "}
            <a href={MARKETPLACE_PANEL}>Portais e marketplaces</a>, no painel.
          </p>
          <form method="post" action={AUTHORIZE_PATH} class="stack">
            <CsrfField token={view.csrf} />
            <input type="hidden" name="pedido" value={view.requestId} />
            {view.atLimit ? (
              ""
            ) : (
              <button
                type="submit"
                name="decisao"
                value="autorizar"
                class="btn btn-primary btn-block"
              >
                <Icon name="check" />
                Autorizar
              </button>
            )}
            <button
              type="submit"
              name="decisao"
              value="recusar"
              class="btn btn-secondary btn-block"
            >
              Recusar
            </button>
          </form>
        </div>
      </main>
    </Layout>
  );
}

/**
 * Recusa sem voltar ao marketplace: pedido sem client_id ou redirect_uri
 * confiáveis, documento do cliente recusado, pessoa da equipe, pedido vencido.
 */
export function AuthorizeErrorPage({
  siteName,
  title,
  text,
  detail,
}: {
  siteName: string;
  title: string;
  text: string;
  /** Endereço do marketplace, mostrado como texto. */
  detail?: string | undefined;
}): JSX.Element {
  return (
    <Layout title={`${title} · ${siteName}`}>
      <main class="auth">
        <div class="box auth-card stack" data-authorize-error>
          <div class="stack auth-head">
            <p class="eyebrow" safe>
              {`Autorizar marketplace · ${siteName}`}
            </p>
            <h1 safe>{title}</h1>
          </div>
          <p class="t2" safe>
            {text}
          </p>
          {detail ? (
            <p class="small t2" data-authorize-detail safe>
              {detail}
            </p>
          ) : (
            ""
          )}
          <p class="small t2">Nada foi enviado ao marketplace.</p>
          <div class="row">
            <a class="btn btn-secondary" href={MARKETPLACE_PANEL}>
              Ir para Portais e marketplaces no painel
            </a>
          </div>
        </div>
      </main>
    </Layout>
  );
}
