import { createHash, timingSafeEqual } from "node:crypto";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { Auth } from "../auth/auth.js";
import { authHeaders, forwardSetCookies } from "../auth/fastify.js";
import { DEMO_CLOSED_READS, demoRouteKey, demoWriteAllowed } from "../demo/policy.js";
import { DEMO_PROFILES, type DemoProfile, demoProfileBySlug } from "../demo/profiles.js";
import type { DemoRestorer } from "../demo/restore.js";
import type { SiteSettings } from "../site/settings.js";
import { CsrfField, Notice, type NoticeMessage, noticeFor, warn } from "../views/forms.js";
import { Icon, type IconName } from "../views/icons.js";
import { DEMO_PATH, PublicPage } from "../views/site.js";

/**
 * Site de demonstração (DEMO_MODE, ADR-017). O visitante navega pelo site
 * público e entra no painel escolhendo um perfil fictício (#224), sem senha. O
 * que ele grava no painel fica até a próxima restauração; formulários públicos,
 * e-mail, contas, importação e serviços externos continuam fechados.
 */

/** Página do painel que explica uma ação desligada (registrada em routes/panel). */
export const DEMO_OFF_PATH = "/painel/desligado";

/** Rotas fechadas também para leitura, pelo endereço registrado. */
const CLOSED_ROUTES = ["/entrar", "/instalar", "/api/auth", "/whatsapp"];

/** Gravações por visitante (IP) numa hora, e registros criados entre duas restaurações. */
export const DEMO_WRITES_PER_HOUR = 120;
export const DEMO_CREATES_PER_RESTORE = 300;
const HOUR_MS = 60 * 60 * 1000;

/** Gravações que criam registro ou arquivo: contam no teto entre restaurações. */
const CREATING = new Set([
  "POST /painel/imoveis",
  "POST /painel/imoveis/:id/ofertas",
  "POST /painel/imoveis/:id/fotos",
  "POST /painel/imoveis/:id/fotos/:photoId/substituir",
  "POST /painel/imoveis/campos",
  "POST /painel/imoveis/bairros",
  "POST /painel/agenda/nova",
  "POST /painel/demandas",
  "POST /painel/contatos/:id/converter",
  "POST /painel/site/equipe",
  "POST /painel/site/equipe/:id/foto",
  "POST /painel/site/logotipo",
  "POST /painel/site/capa",
  "POST /painel/site/foto",
  "POST /painel/site/foto-sobre",
  "POST /painel/perfil/foto",
  "POST /demonstracao/entrar/:profile",
]);

const isUnder = (route: string, root: string) => route === root || route.startsWith(`${root}/`);

/**
 * Limites da demonstração, em memória. Um processo só na hospedagem: reiniciar
 * zera as contagens, e a restauração também zera a dos registros criados.
 */
export function createDemoLimits(now: () => number = Date.now) {
  const writes = new Map<string, { since: number; total: number }>();
  let created = { since: 0, total: 0 };
  return {
    /** Conta a gravação; false quando o visitante ou o site passou do limite. */
    take(ip: string, creating: boolean, restoredAt: number): boolean {
      const time = now();
      if (writes.size > 10_000) writes.clear();
      const entry = writes.get(ip);
      const current = entry && time - entry.since < HOUR_MS ? entry : { since: time, total: 0 };
      if (current.total >= DEMO_WRITES_PER_HOUR) return false;
      if (created.since !== restoredAt) created = { since: restoredAt, total: 0 };
      if (creating && created.total >= DEMO_CREATES_PER_RESTORE) return false;
      current.total += 1;
      writes.set(ip, current);
      if (creating) created.total += 1;
      return true;
    },
  };
}

export type DemoLimits = ReturnType<typeof createDemoLimits>;

/**
 * Roda no onRequest, antes de o corpo do pedido ser lido: leva à explicação as
 * áreas fechadas e qualquer gravação fora da lista de liberadas (src/demo/policy.ts).
 */
export function createDemoHook(limits: DemoLimits, restoredAt: () => number) {
  return async function demoHook(request: FastifyRequest, reply: FastifyReply) {
    // Imóveis inventados não devem aparecer nos buscadores.
    reply.header("x-robots-tag", "noindex");
    const route = request.routeOptions.url ?? "";
    const reading = request.method === "GET" || request.method === "HEAD";
    const panel = isUnder(route, "/painel");
    if (reading) {
      if (DEMO_CLOSED_READS.includes(route)) return off(reply, "fechado");
      if (CLOSED_ROUTES.some((path) => isUnder(route, path))) return toDemo(reply);
      return;
    }
    const [key = ""] = demoRouteKey(request.method, route);
    if (!demoWriteAllowed(request.method, route)) {
      return panel ? off(reply, "fechado") : toDemo(reply);
    }
    if (!limits.take(request.ip, CREATING.has(key), restoredAt())) {
      return panel ? off(reply, "limite") : toDemo(reply);
    }
  };
}

function toDemo(reply: FastifyReply) {
  return reply.header("cache-control", "no-store").redirect(DEMO_PATH, 303);
}

function off(reply: FastifyReply, reason: "fechado" | "limite") {
  return reply
    .header("cache-control", "no-store")
    .redirect(`${DEMO_OFF_PATH}?motivo=${reason}`, 303);
}

/** Links que abririam uma conversa, uma ligação ou um e-mail com os contatos fictícios. */
const CONTACT_LINKS = /(\s[a-z-]+)="(?:https:\/\/wa\.me\/\d|tel:|mailto:)[^"]*"/g;
const CONTACT_TARGET = /(?:https:\/\/wa\.me\/\d|tel:|mailto:)/;

/**
 * Troca esses links pela explicação em todo HTML, num lugar só: uma tela nova não
 * leva o visitante a um número inventado. Vale também para o redirecionamento e
 * para a página de passagem do WhatsApp do painel (cabeçalho refresh).
 * Compartilhar o anúncio (wa.me/?text=) continua.
 */
export async function hideDemoContacts(
  _request: FastifyRequest,
  reply: FastifyReply,
  payload: unknown,
) {
  for (const header of ["location", "refresh"]) {
    const value = reply.getHeader(header);
    if (typeof value === "string" && CONTACT_TARGET.test(value)) {
      reply.header(header, header === "refresh" ? `0;url=${DEMO_PATH}` : DEMO_PATH);
    }
  }
  const html = String(reply.getHeader("content-type") ?? "").startsWith("text/html");
  if (!html || typeof payload !== "string") return payload;
  // Qualquer atributo: href e também o data-reply que assets/responder.js transforma em link.
  return payload.replace(CONTACT_LINKS, `$1="${DEMO_PATH}"`);
}

const ICONS: Record<DemoProfile["slug"], IconName> = {
  dono: "settings",
  assistente: "calendar",
  corretor: "user",
};

/** Avisos da página de entrada, por código fixo; nunca refletidos da URL. */
const ENTRY_NOTICES = {
  reiniciada: warn("A demonstração voltou ao início. Escolha um perfil para entrar de novo."),
} satisfies Record<string, NoticeMessage>;

const EntryQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);

const EntryParams = Type.Object({ profile: Type.String({ maxLength: 20 }) });

const EntryBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

/** Endereço da restauração na hora, para um cron ou o mantenedor. */
export const DEMO_RESTORE_PATH = `${DEMO_PATH}/restaurar`;

/** Compara o token em tempo constante: os resumos SHA-256 têm sempre o mesmo tamanho. */
function sameToken(given: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

export const demoRoutes: FastifyPluginAsync<{
  site: SiteSettings;
  auth: Auth;
  wizardUrl: string;
  demo: DemoRestorer;
  /** DEMO_RESTORE_TOKEN; sem ele, a restauração pelo endpoint não existe (404). */
  restoreToken: string | undefined;
}> = async (app, { site, auth, wizardUrl, demo, restoreToken }) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();

  // Página de entrada: um cartão por perfil, um formulário por cartão (funciona sem JavaScript).
  typed.get(DEMO_PATH, { schema: { querystring: EntryQuery } }, async (request, reply) => {
    const identity = await site.identity();
    const csrf = reply.generateCsrf();
    const notice = noticeFor(ENTRY_NOTICES, request.query.aviso);
    const html = await (
      <PublicPage identity={identity} title="Conheça o painel por dentro" current="">
        <div class="wrap page-body demo-entry">
          <div class="page-hero">
            <p class="eyebrow">Demonstração</p>
            <h1>Conheça o painel por dentro</h1>
            <p class="lead t2">
              Escolha um perfil e entre no painel da Imobiliária Exemplo. Os dados são fictícios, e
              não precisa de cadastro nem de senha.
            </p>
          </div>
          <Notice notice={notice} />
          <ul class="demo-profiles" aria-label="Perfis">
            {DEMO_PROFILES.map((profile) => (
              <li class="demo-profile">
                <span class="demo-profile-icon" aria-hidden="true">
                  <Icon name={ICONS[profile.slug]} size={28} />
                </span>
                <h2 class="demo-profile-role" safe>
                  {profile.title}
                </h2>
                <p class="small t2" safe>
                  {profile.name}
                </p>
                <p class="demo-profile-text" safe>
                  {profile.summary}
                </p>
                <form method="post" action={`${DEMO_PATH}/entrar/${profile.slug}`}>
                  <CsrfField token={csrf} />
                  <button type="submit" class="btn btn-primary btn-block" safe>
                    {profile.action}
                  </button>
                </form>
              </li>
            ))}
          </ul>
          <p class="demo-client">
            <a href="/">
              <Icon name="house" />
              Ver o site como cliente
            </a>
          </p>
          <section class="stack privacy demo-about" aria-labelledby="sobre-demo">
            <h2 id="sobre-demo">Sobre esta demonstração</h2>
            <p>
              Ela mostra um site feito com a Imobiliária Aberta, um software livre para corretores e
              pequenas imobiliárias. A imobiliária, as pessoas, a cidade e os imóveis são fictícios,
              e as fotos foram geradas por IA.
            </p>
            <p>
              A demonstração é uma só para todos: o que você muda no painel, os outros visitantes
              veem até ela voltar ao início, a cada 2 horas. Não digite dados reais. Os formulários
              do site, o envio de e-mail e as conexões com outros serviços ficam desligados.
            </p>
            {wizardUrl ? (
              <div class="row">
                <a class="btn btn-secondary" href={wizardUrl}>
                  Instalar o meu site
                </a>
              </div>
            ) : (
              ""
            )}
          </section>
        </div>
      </PublicPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });

  // Restauração na hora (#224): o token vai no cabeçalho Authorization, nunca na URL
  // nem no log. A restauração no acesso continua valendo com ou sem este endpoint.
  app.post(
    DEMO_RESTORE_PATH,
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (request, reply) => {
      reply.header("cache-control", "no-store");
      if (!restoreToken) return reply.code(404).send();
      const header = request.headers.authorization ?? "";
      const given = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
      if (!given || !sameToken(given, restoreToken)) {
        request.log.warn("demonstração: restauração recusada (token inválido)");
        return reply.code(401).header("www-authenticate", "Bearer").send();
      }
      await demo.force();
      request.log.info("demonstração: restauração pedida pelo endpoint");
      return reply.code(204).send();
    },
  );

  // Abre a sessão do perfil escolhido: sem senha, só com DEMO_MODE (este plugin só existe nele).
  typed.post(
    `${DEMO_PATH}/entrar/:profile`,
    {
      schema: { params: EntryParams, body: EntryBody },
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
      preValidation: (request, reply, done) => app.csrfProtection(request, reply, done),
    },
    async (request, reply) => {
      const profile = demoProfileBySlug(request.params.profile);
      if (!profile) return reply.errorPage("not-found");
      const result = await auth.api.openDemoSession({
        body: { userId: profile.userId },
        headers: authHeaders(request),
        returnHeaders: true,
      });
      forwardSetCookies(reply, result.headers);
      request.log.info({ profile: profile.slug }, "demonstração: entrada por perfil");
      return reply.header("cache-control", "no-store").redirect("/painel", 303);
    },
  );
};
