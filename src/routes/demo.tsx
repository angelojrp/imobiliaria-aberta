import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import type { SiteSettings } from "../site/settings.js";
import { DEMO_PATH, PublicPage } from "../views/site.js";

/**
 * Site de demonstração (DEMO_MODE, ADR-017): o visitante navega pelo site
 * público, mas o painel fica fechado e nada do que ele preenche é lido ou gravado.
 */

/** Rotas fechadas, pelo endereço registrado: a forma de escrever a URL não as contorna. */
const CLOSED_ROUTES = ["/painel", "/entrar", "/instalar", "/api/auth", "/whatsapp"];

/**
 * Leva à explicação as áreas internas, o clique no WhatsApp do anúncio e qualquer
 * envio de formulário. Roda no onRequest, antes de o corpo do pedido ser lido.
 */
export async function demoHook(request: FastifyRequest, reply: FastifyReply) {
  // Imóveis inventados não devem aparecer nos buscadores.
  reply.header("x-robots-tag", "noindex");
  const route = request.routeOptions.url ?? "";
  const closed = CLOSED_ROUTES.some((path) => route === path || route.startsWith(`${path}/`));
  const reading = request.method === "GET" || request.method === "HEAD";
  if (reading && !closed) return;
  return reply.header("cache-control", "no-store").redirect(DEMO_PATH, 303);
}

/** Links que abririam uma conversa, uma ligação ou um e-mail com os contatos fictícios. */
const CONTACT_LINKS = /href="(?:https:\/\/wa\.me\/\d|tel:|mailto:)[^"]*"/g;

/**
 * Troca esses links pela explicação em todo HTML, num lugar só: uma tela nova não
 * leva o visitante a um número inventado. Compartilhar o anúncio (wa.me/?text=) continua.
 */
export async function hideDemoContacts(
  _request: FastifyRequest,
  reply: FastifyReply,
  payload: unknown,
) {
  const html = String(reply.getHeader("content-type") ?? "").startsWith("text/html");
  if (!html || typeof payload !== "string") return payload;
  return payload.replace(CONTACT_LINKS, `href="${DEMO_PATH}"`);
}

export const demoRoutes: FastifyPluginAsync<{ site: SiteSettings; wizardUrl: string }> = async (
  app,
  { site, wizardUrl },
) => {
  app.get(DEMO_PATH, async (_request, reply) => {
    const identity = await site.identity();
    const html = await (
      <PublicPage identity={identity} title="Sobre esta demonstração" current="">
        <div class="wrap page-body">
          <div class="page-hero">
            <p class="eyebrow">Demonstração</p>
            <h1>Este é um site de demonstração</h1>
          </div>
          <div class="stack privacy">
            <p>
              Ele mostra como fica um site feito com a Imobiliária Aberta, um software livre para
              corretores e pequenas imobiliárias. A imobiliária, as pessoas, a cidade e os imóveis
              são fictícios, e as fotos foram geradas por IA.
            </p>
            <section class="stack" aria-labelledby="contato">
              <h2 id="contato">Contato e formulários</h2>
              <p>
                Aqui, nenhum pedido é enviado nem guardado. No seu site, o botão do WhatsApp abre a
                conversa com você, e os pedidos de visita chegam ao seu painel.
              </p>
            </section>
            <section class="stack" aria-labelledby="painel">
              <h2 id="painel">Área do corretor</h2>
              <p>
                O painel fica fechado nesta demonstração. No seu site, é nele que você cadastra
                imóveis e fotos, escolhe as cores e acompanha os contatos.
              </p>
            </section>
            <div class="row">
              {wizardUrl ? (
                <a class="btn btn-primary" href={wizardUrl}>
                  Instalar o meu site
                </a>
              ) : (
                ""
              )}
              <a class="btn btn-secondary" href="/">
                Ver os imóveis
              </a>
            </div>
          </div>
        </div>
      </PublicPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });
};
