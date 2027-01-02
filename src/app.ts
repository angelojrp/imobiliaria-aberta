import fastifyCookie from "@fastify/cookie";
import fastifyCsrfProtection from "@fastify/csrf-protection";
import fastifyFormbody from "@fastify/formbody";
import fastifyRateLimit from "@fastify/rate-limit";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import Fastify, { type FastifyRequest } from "fastify";
import { directoryOrigins } from "./agency-directory/consent.js";
import { type AgencyDirectoryService, createAgencyDirectory } from "./agency-directory/sync.js";
import { ALERT_HOURLY_CAP } from "./alerts/model.js";
import { AlertDispatcher } from "./alerts/notify.js";
import { createAuth, isSecureBaseUrl } from "./auth/auth.js";
import { authBridgeRoutes } from "./auth/fastify.js";
import { identityProviderSetting } from "./auth/identity-provider.js";
import { createMailer, type Mailer, type SmtpTransportFactory } from "./auth/mailer.js";
import { provisionProviderOwner } from "./auth/provision.js";
import { type Config, configuredRetention, trustProxySetting } from "./config.js";
import { type BackgroundTasks, createBackgroundTasks } from "./contacts/background.js";
import { createGlobalCap, type GlobalCap } from "./contacts/form-guard.js";
import {
  applyRetentionSettings,
  createRetentionScheduler,
  type RetentionScheduler,
} from "./contacts/retention.js";
import { contentSecurityPolicy } from "./csp.js";
import type { Database } from "./db/client.js";
import { demoRouteKey } from "./demo/policy.js";
import { createDemoRestorer, type DemoRestorer } from "./demo/restore.js";
import { parseInstallMethod } from "./install-stats/contract.js";
import { createInstallStats, type InstallStatsService } from "./install-stats/send.js";
import { checkDatabase } from "./installer/environment.js";
import { clientDocumentFetcher } from "./marketplace/client-metadata.js";
import { DISCOVERY_MAX_BYTES, DISCOVERY_TIMEOUT_MS } from "./marketplace/discovery.js";
import {
  NoticeDispatcher,
  type NoticeTimers,
  noticeSender,
  type SendNotice,
} from "./marketplace/notices.js";
import { statusFetcher } from "./marketplace/status.js";
import { createVariantPregenerator, type VariantPregenerator } from "./media/pregenerate.js";
import { createStorage, type MediaStorage } from "./media/storage.js";
import { safeFetchJson, safePost, safePostJson } from "./net/safe-fetch.js";
import { createNewsFeed, type NewsFeedService } from "./news/fetch.js";
import type { NewsPublicKeys } from "./news/trust.js";
import { WeeklyDigestScheduler } from "./pending/digest.js";
import { createPortalKeys } from "./portals/keys.js";
import { createPushService, type PushService, type PushTransport } from "./push/service.js";
import { RETENTION } from "./retention/model.js";
import { aboutRoutes } from "./routes/about.js";
import { agencyDirectoryRoutes } from "./routes/agency-directory.js";
import { agentRoutes } from "./routes/agents.js";
import { alertRoutes } from "./routes/alerts.js";
import { assetRoutes } from "./routes/assets.js";
import { calendarFeedRoutes } from "./routes/calendar.js";
import { contactRoutes } from "./routes/contact.js";
import { createDemoHook, createDemoLimits, demoRoutes, hideDemoContacts } from "./routes/demo.js";
import { contactErasureRoutes } from "./routes/erasure.js";
import { registerErrorPages } from "./routes/errors.js";
import { healthRoutes } from "./routes/health.js";
import { homeRoutes } from "./routes/home.js";
import { identityImageRoutes } from "./routes/identity.js";
import { installerRoutes } from "./routes/installer.js";
import { listingRoutes } from "./routes/listing.js";
import { loginRoutes } from "./routes/login.js";
import { maintenanceHook } from "./routes/maintenance.js";
import { marketplaceFeedRoutes } from "./routes/marketplace-feed.js";
import { neighborhoodRoutes } from "./routes/neighborhoods.js";
import { oauthRoutes } from "./routes/oauth.js";
import { ownerLeadRoutes } from "./routes/owner-lead.js";
import { ownerReportRoutes } from "./routes/owner-report.js";
import { panelRoutes } from "./routes/panel/index.js";
import { publicPhotoRoutes } from "./routes/photos.js";
import { portalFeedRoutes } from "./routes/portal-feed.js";
import { privacyRoutes } from "./routes/privacy.js";
import { installableRoutes } from "./routes/pwa.js";
import { selectionRoutes } from "./routes/selection.js";
import { seoRoutes } from "./routes/seo.js";
import { taskRoutes } from "./routes/tasks.js";
import { teamRoutes } from "./routes/team.js";
import { themeRoutes } from "./routes/theme.js";
import { webMcpRoutes } from "./routes/webmcp.js";
import { PERMISSIONS_POLICY, STRICT_TRANSPORT_SECURITY } from "./security-headers.js";
import { TaskReminderDispatcher } from "./service-tasks/reminders.js";
import { createSiteSettings } from "./site/settings.js";
import { createSocialConnection } from "./social/connection.js";
import { SocialPostDispatcher } from "./social/delivery.js";
import { createCompatibleServices, createIntegrators } from "./social/integrators/index.js";
import { createSocialPosts } from "./social/posts.js";
import type { TaskId } from "./tasks/model.js";
import { TaskRegistry } from "./tasks/registry.js";
import { createTaskGuard } from "./tasks/runs.js";
import { createThemeInstaller, type ThemeInstaller } from "./themes/install.js";
import { createThemeLibrary, type ThemeLibrary } from "./themes/reader.js";
import { createUpdateChecker } from "./updates/releases.js";

export interface AppDeps {
  config: Config;
  db: Database;
  /** Envio de e-mail; os testes passam um que só guarda as mensagens. */
  mailer?: Mailer;
  /** Conexão SMTP do e-mail de envio; os testes passam uma que só guarda as mensagens. */
  smtpTransport?: SmtpTransportFactory;
  /** Erro das migrações na inicialização: a aplicação abre em modo de manutenção. */
  migrationError?: unknown;
  /** Armazenamento das mídias; por padrão, o escolhido por MEDIA_STORAGE (createStorage). */
  storage?: MediaStorage;
  /** Cliente HTTP da consulta de versões e das chamadas ao marketplace; os testes passam um falso. */
  fetch?: typeof fetch;
  /**
   * Busca de JSON em endereço informado por terceiro (#337), como o documento
   * do cliente OAuth (#323). Os testes passam um que leva os endereços de
   * exemplo a dublês locais, pelo próprio safeFetchJson com localDoubles.
   */
  safeFetch?: typeof safeFetchJson;
  /** Envio à API do integrador de redes sociais (#465); os testes passam um integrador simulado. */
  safePostJson?: typeof safePostJson;
  /**
   * POST ao serviço de notificação do navegador (#234). Por padrão, safePost com
   * as proteções de rede; os testes passam um que guarda os pedidos.
   */
  pushTransport?: PushTransport;
  /**
   * Limpeza dos dados de terceiros disparada por requisição (ADR-011 §3). Os
   * testes a desligam (false) e chamam a função de limpeza com relógio controlado.
   */
  retention?: boolean;
  /** Teto global de pedidos do anúncio por hora; os testes passam um menor. */
  contactCap?: GlobalCap;
  /** Teto global de pedidos de proprietários por hora (#210); os testes passam um menor. */
  ownerLeadCap?: GlobalCap;
  /** Teto global de alertas criados por hora (#175); os testes passam um menor. */
  alertCap?: GlobalCap;
  /**
   * Disparo dos avisos do alerta (#175) depois das respostas. Ligado por padrão;
   * os testes o desligam e chamam dispatchAlerts, menos os que passam o relógio.
   */
  alertDispatch?: boolean | { clock: () => Date };
  /**
   * Aviso de mudança ao marketplace (ADR-023, #374): pendência marcada pelos
   * POST do painel e envio depois da resposta ou pelo temporizador. Ligado por
   * padrão; os testes o desligam, menos os do aviso, que passam o relógio, o
   * temporizador e o envio (dublê local por safePost com localDoubles).
   */
  marketplaceNotices?: boolean | { clock?: () => Date; timers?: NoticeTimers; send?: SendNotice };
  /**
   * Envio das postagens aprovadas ao integrador (ADR-028, #465), depois da
   * resposta ou pelo temporizador. Ligado por padrão; os testes o desligam,
   * menos os da postagem, que passam o relógio e o temporizador.
   */
  socialPosts?: boolean | { clock?: () => Date; timers?: NoticeTimers };
  /**
   * Resumo semanal disparado pelo acesso (#156). Ligado por padrão; os testes o
   * desligam, menos os do resumo, que passam o relógio.
   */
  weeklyDigest?: boolean | { clock: () => Date };
  /**
   * Lembretes das tarefas (#499) disparados pelo acesso. Ligados por padrão; os testes os
   * desligam, menos os dos lembretes, que passam o relógio.
   */
  taskReminders?: boolean | { clock: () => Date };
  /**
   * Novidades do projeto (#204): os testes passam as chaves públicas de um par
   * gerado na hora e o relógio. Sem NEWS_FEED_URL, a busca fica desligada.
   */
  news?: { keys?: NewsPublicKeys; clock?: () => Date };
  /**
   * Envio das estatísticas anônimas (#205) disparado pelo acesso. Os testes o
   * desligam por padrão (como o resumo semanal) ou passam o relógio.
   */
  installStats?: boolean | { clock: () => Date };
  /**
   * Aviso à lista pública de imobiliárias (ADR-025, #418) disparado pelo acesso.
   * Os testes o desligam por padrão ou passam o relógio.
   */
  agencyDirectory?: boolean | { clock: () => Date };
  /** Restauração da demonstração (ADR-017), só com DEMO_MODE; os testes passam o relógio. */
  demo?: { clock?: () => Date };
}

declare module "fastify" {
  interface FastifyInstance {
    /** Disparo do resumo semanal; null quando desligado ou em manutenção. */
    weeklyDigest: WeeklyDigestScheduler | null;
    /** Disparo dos lembretes das tarefas (#499); null quando desligado ou em manutenção. */
    taskReminders: TaskReminderDispatcher | null;
    /** Disparo dos avisos do alerta de imóvel novo (#175); null quando desligado ou em manutenção. */
    alertDispatcher: AlertDispatcher | null;
    /** Despachante do aviso de mudança ao marketplace (#374); null quando desligado ou em manutenção. */
    marketplaceNotices: NoticeDispatcher | null;
    /** Despachante das postagens aprovadas (#465); null quando desligado, na demonstração ou em manutenção. */
    socialPosts: SocialPostDispatcher | null;
    /** Feed de Novidades do projeto (#204); desligado com NEWS_FEED_URL vazio. */
    newsFeed: NewsFeedService;
    /** Estatísticas anônimas da instalação (#205); envio desligado com STATS_URL vazio e na demonstração. */
    installStats: InstallStatsService;
    /** Lista pública de imobiliárias (#418); null sem AGENCY_DIRECTORY_URL, na demonstração ou em manutenção. */
    agencyDirectory: AgencyDirectoryService | null;
    /** Restauração dos dados fictícios (ADR-017); null fora do site de demonstração. */
    demo: DemoRestorer | null;
    /** Gravações registradas (MÉTODO /rota), só com DEMO_MODE; lidas pelo teste da política. */
    demoWriteRoutes: string[];
  }
}

declare module "fastify" {
  interface FastifyInstance {
    /** Limpeza idempotente dos dados de terceiros vencidos (ADR-011 §3). */
    retention: RetentionScheduler;
    /** Tarefas depois da resposta, como a confirmação por e-mail (#167); os testes esperam por settled(). */
    backgroundTasks: BackgroundTasks;
    /** Versões reduzidas das fotos de imóvel geradas depois de salvar (#388). */
    photoVariants: VariantPregenerator;
    /** Avisos no celular pela notificação do navegador (#234, ADR-022). */
    push: PushService;
    /** Tarefas periódicas ligadas nesta instalação (#502). */
    tasks: TaskRegistry;
    /** Temas do projeto e de THEMES_DIR (#595), lidos só quando alguém pede. */
    themes: ThemeLibrary;
    /** Instala, atualiza e remove temas de THEMES_DIR pelo painel (#594). */
    themeInstaller: ThemeInstaller;
  }
}

/** Monta a aplicação sem abrir porta; os testes usam app.inject(). */
export async function buildApp(
  {
    config,
    db,
    mailer,
    smtpTransport,
    migrationError,
    storage = createStorage(config),
    fetch,
    safeFetch = safeFetchJson,
    safePostJson: sendToIntegrator = safePostJson,
    pushTransport,
    retention = true,
    contactCap,
    ownerLeadCap,
    alertCap = createGlobalCap(ALERT_HOURLY_CAP),
    alertDispatch = true,
    marketplaceNotices = true,
    socialPosts: socialPostDeps = true,
    weeklyDigest = true,
    taskReminders = true,
    news: newsDeps = {},
    installStats: installStatsDeps = true,
    agencyDirectory: agencyDirectoryDeps = true,
    demo: demoDeps = {},
  }: AppDeps,
  options: { logStream?: NodeJS.WritableStream } = {},
) {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      // Sem querystring no log: o link de acesso leva o token na URL.
      serializers: {
        req: (request: FastifyRequest) => ({
          method: request.method,
          url: request.url.split("?")[0] ?? "",
          remoteAddress: request.ip,
        }),
      },
      ...(options.logStream ? { stream: options.logStream } : {}),
    },
    trustProxy: trustProxySetting(config.TRUST_PROXY),
  }).withTypeProvider<TypeBoxTypeProvider>();

  const secure = isSecureBaseUrl(config);
  // O e-mail de envio é opcional (ADR-003): o painel e o instalador consultam app.mailer.
  // A tela "E-mail de envio" grava a configuração e a troca na hora (issue #107).
  const email = await createMailer({
    config,
    db,
    log: app.log,
    ...(smtpTransport ? { transport: smtpTransport } : {}),
  });
  const appMailer = mailer ?? email;
  app.decorate("mailer", appMailer);
  const auth = createAuth({ config, db, mailer: appMailer, log: app.log });
  // "Entrar com Google" (#37): IDENTITY_PROVIDER_URL ou o nome antigo, MARKETPLACE_URL (#330).
  const identityProvider = identityProviderSetting(config);
  if (identityProvider.legacyName) {
    app.log.warn(
      "MARKETPLACE_URL liga a entrada com Google só como nome antigo: configure IDENTITY_PROVIDER_URL com o endereço do provedor de identidade.",
    );
  }
  const csp = contentSecurityPolicy();

  app.addHook("onSend", async (_request, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("permissions-policy", PERMISSIONS_POLICY);
    if (secure) reply.header("strict-transport-security", STRICT_TRANSPORT_SECURITY);
    if (!reply.hasHeader("referrer-policy")) reply.header("referrer-policy", "same-origin");
    // Uma rota pode definir a própria CSP (a página do imóvel com vídeo incorporado).
    if (
      String(reply.getHeader("content-type") ?? "").startsWith("text/html") &&
      !reply.hasHeader("content-security-policy")
    ) {
      reply.header("content-security-policy", csp);
    }
  });

  // Temas do site (ADR-030): lidos na primeira página que precisa de um e guardados na memória.
  const themeFolders = {
    themesDir: config.THEMES_DIR,
    mediaDir: config.MEDIA_DIR,
    production: config.NODE_ENV === "production",
  };
  const themes = createThemeLibrary({
    ...themeFolders,
    alwaysReload: config.NODE_ENV === "development",
  });
  app.decorate("themes", themes);
  const themeInstaller = createThemeInstaller({
    ...themeFolders,
    library: themes,
    enabled: config.THEMES_INSTALL,
    demo: config.DEMO_MODE,
  });
  app.decorate("themeInstaller", themeInstaller);
  // Uma queda no meio de uma troca de tema se desfaz antes da primeira página.
  app.addHook("onReady", async () => {
    await themeInstaller.tidy().catch((error: unknown) => {
      app.log.warn({ err: error }, "temas: não foi possível limpar a pasta dos temas");
    });
  });
  // Identidade do site (instalador e painel); SITE_NAME vale até a instalação.
  const site = createSiteSettings(db, config.SITE_NAME, config.DEMO_MODE, themes);
  // Antes das rotas: cada plugin herda o tratador de erros daqui (#274).
  registerErrorPages(app, { site, baseUrl: config.BASE_URL });

  await app.register(fastifyFormbody);
  await app.register(fastifyCookie, { secret: config.AUTH_SECRET });
  await app.register(fastifyCsrfProtection, {
    cookieKey: secure ? "__Host-imobiliaria-aberta.csrf" : "imobiliaria-aberta.csrf",
    cookieOpts: { signed: true, httpOnly: true, sameSite: "lax", secure, path: "/" },
  });
  // Limites por rota (config.rateLimit), pelo IP calculado com TRUST_PROXY.
  await app.register(fastifyRateLimit, { global: false });

  // Modo de manutenção: sem as migrações, só o instalador (diagnóstico) e o tema respondem.
  const maintenance = migrationError !== undefined;
  if (maintenance) app.addHook("onRequest", maintenanceHook);
  // Entrada só pelo provedor (#414): num site novo, o dono nasce da configuração.
  if (identityProvider.only && !maintenance) await provisionProviderOwner(config, db, app.log);

  // Site de demonstração (ADR-017, #224): o visitante entra no painel por um perfil
  // fictício e grava só o que src/demo/policy.ts libera. Os dados voltam ao original
  // na inicialização (server.ts) e no primeiro acesso depois do prazo, antes da resposta.
  const demo =
    config.DEMO_MODE && !maintenance
      ? createDemoRestorer({
          db,
          storage,
          log: app.log,
          secret: config.AUTH_SECRET,
          ...(demoDeps.clock ? { now: demoDeps.clock } : {}),
        })
      : null;
  app.decorate("demo", demo);
  // Rotas de gravação registradas, para o teste que acusa a que não foi classificada.
  const demoWriteRoutes: string[] = [];
  app.decorate("demoWriteRoutes", demoWriteRoutes);
  if (config.DEMO_MODE) {
    app.addHook("onRoute", (route) => {
      demoWriteRoutes.push(...demoRouteKey(route.method, route.url));
    });
    if (demo) app.addHook("onRequest", async () => demo.ready());
    const limits = createDemoLimits();
    app.addHook(
      "onRequest",
      createDemoHook(limits, () => demo?.nextRestoreAt() ?? 0),
    );
    app.addHook("onSend", hideDemoContacts);
    app.addHook("onClose", async () => demo?.idle());
  }
  if (config.DEMO_MODE && maintenance) {
    // /instalar fica fechado na demonstração: o motivo do banco fora do ar vai para o log,
    // com a mesma mensagem do instalador, que não traz credenciais nem o erro bruto.
    const check = await checkDatabase(db, { migrationFailed: true });
    app.log.error(
      { check: check.status, reason: check.message },
      "Demonstração em manutenção: o banco não respondeu ou as migrações falharam.",
    );
  }

  // Prazos do ADR-011 sem depender de cron: a limpeza roda na inicialização
  // (server.ts) e, depois, no máximo uma vez por hora, disparada por uma
  // requisição, depois da resposta. No modo de manutenção não há tabelas.
  const backgroundTasks = createBackgroundTasks();
  app.decorate("backgroundTasks", backgroundTasks);
  // Um desligamento não corta um e-mail em andamento.
  app.addHook("onClose", async () => backgroundTasks.settled());
  app.decorate(
    "photoVariants",
    createVariantPregenerator({ background: backgroundTasks, storage, log: app.log }),
  );
  // Avisos no celular (#234): o endereço do aparelho vem do navegador, então o
  // envio passa pela lista de serviços (src/push/endpoints.ts) e por safePost.
  const production = config.NODE_ENV === "production";
  app.decorate(
    "push",
    createPushService({
      db,
      secret: config.AUTH_SECRET,
      baseUrl: config.BASE_URL,
      log: app.log,
      transport:
        pushTransport ??
        (({ endpoint, headers, body }) => safePost(endpoint, body, { headers, production })),
    }),
  );
  // Documentos de marketplaces: o do cliente no consentimento (#323) e na
  // releitura do endereço do assistente (#302), e o status da aprovação (#332).
  const fetchClientDocument = clientDocumentFetcher(safeFetch, production);
  const fetchStatus = statusFetcher(safeFetch, production);
  // Registro das tarefas periódicas (#502): o acesso ao site e o disparo externo
  // começam por ele. Cada tarefa entra abaixo, junto do que ela precisa.
  const tasks = new TaskRegistry(app.log);
  app.decorate("tasks", tasks);
  const taskGuard = (id: TaskId) => createTaskGuard({ db, log: app.log, id });
  for (const kind of config.invalidRetention) {
    const { variable, min, max, default: months } = RETENTION[kind];
    app.log.warn(
      `${variable} precisa ser um número inteiro de ${min} a ${max}: vale o padrão, ${months} meses.`,
    );
  }
  // Antes das rotas, para o primeiro termo já mostrar o prazo configurado (#483). Uma falha
  // não derruba o site: a limpeza confere de novo antes de apagar. Na demonstração, espera a
  // carga dos dados, que só aceita um banco vazio.
  const settings = configuredRetention(config);
  if (!maintenance && !config.DEMO_MODE) {
    await applyRetentionSettings(db, app.log, settings, new Date()).catch((error: unknown) => {
      app.log.error(
        { error: error instanceof Error ? error.name : "unknown" },
        "Falha ao conferir os prazos de guarda.",
      );
    });
  }
  const scheduler = createRetentionScheduler({
    db,
    log: app.log,
    settings,
    guard: taskGuard("retention"),
  });
  app.decorate("retention", scheduler);
  if (retention && !maintenance) {
    tasks.register({
      id: "retention",
      trigger: () => scheduler.maybeRun(),
      idle: () => scheduler.idle(),
    });
    app.addHook("onClose", async () => scheduler.idle());
  }

  await app.register(healthRoutes, { db });
  await app.register(homeRoutes, {
    db,
    site,
    baseUrl: config.BASE_URL,
    secret: config.AUTH_SECRET,
    alertCap,
    webMcp: config.WEBMCP_EXPERIMENTAL,
    marketplaceStatus: {
      db,
      secret: config.AUTH_SECRET,
      fetchStatus,
      fetchDocument: fetchClientDocument,
      log: app.log,
    },
  });
  await app.register(aboutRoutes, { site });
  // Lista pública de imobiliárias (ADR-025): sem o serviço configurado, e na
  // demonstração (dados fictícios), o endereço nem existe.
  const directoryTargets = config.DEMO_MODE
    ? null
    : directoryOrigins(config.BASE_URL, config.AGENCY_DIRECTORY_URL);
  if (directoryTargets) {
    await app.register(agencyDirectoryRoutes, { db, site, origins: directoryTargets });
  }
  // Aviso e situação (#418): nada sai sem o aceite do dono.
  const directory =
    directoryTargets && !maintenance
      ? createAgencyDirectory({
          db,
          url: config.AGENCY_DIRECTORY_URL,
          origins: directoryTargets,
          log: app.log,
          guard: taskGuard("agency-directory"),
          ...(typeof agencyDirectoryDeps === "object" ? { now: agencyDirectoryDeps.clock } : {}),
          ...(fetch ? { fetch } : {}),
        })
      : null;
  app.decorate("agencyDirectory", directory);
  if (directory) {
    if (agencyDirectoryDeps) {
      tasks.register({
        id: "agency-directory",
        trigger: () => directory.trigger(),
        idle: () => directory.idle(),
      });
    }
    app.addHook("onClose", async () => directory.idle());
  }
  await app.register(listingRoutes, {
    db,
    site,
    baseUrl: config.BASE_URL,
    secret: config.AUTH_SECRET,
    ...(contactCap ? { contactCap } : {}),
    background: backgroundTasks,
  });
  await app.register(ownerLeadRoutes, {
    db,
    site,
    baseUrl: config.BASE_URL,
    secret: config.AUTH_SECRET,
    ...(ownerLeadCap ? { cap: ownerLeadCap } : {}),
    background: backgroundTasks,
  });
  await app.register(neighborhoodRoutes, { db, site, baseUrl: config.BASE_URL });
  await app.register(seoRoutes, { db, site, baseUrl: config.BASE_URL });
  await app.register(contactErasureRoutes, { db, site, secret: config.AUTH_SECRET });
  await app.register(alertRoutes, {
    db,
    site,
    secret: config.AUTH_SECRET,
    baseUrl: config.BASE_URL,
    cap: alertCap,
    background: backgroundTasks,
  });
  await app.register(privacyRoutes, { db, site });
  await app.register(calendarFeedRoutes, { db, site, baseUrl: config.BASE_URL });
  await app.register(ownerReportRoutes, { db, site });
  await app.register(selectionRoutes, { db, site });
  await app.register(marketplaceFeedRoutes, {
    db,
    site,
    baseUrl: config.BASE_URL,
    secret: config.AUTH_SECRET,
  });
  // Servidor de autorização dos marketplaces (ADR-019, #323): metadados,
  // consentimento do dono, troca do código pela chave do feed e revogação.
  await app.register(oauthRoutes, {
    db,
    auth,
    site,
    baseUrl: config.BASE_URL,
    secret: config.AUTH_SECRET,
    fetchClientDocument,
  });
  // Feed dos portais (#174): a chave do endereço é derivada do AUTH_SECRET.
  const portals = createPortalKeys(config.AUTH_SECRET, config.BASE_URL);
  await app.register(portalFeedRoutes, { db, site, portals, baseUrl: config.BASE_URL });
  // Consultas dos agentes de IA por MCP (ADR-018, #30): 404 até o dono ligar.
  await app.register(agentRoutes, { db, site, baseUrl: config.BASE_URL });
  // Experimento de WebMCP (#295): 404 sem WEBMCP_EXPERIMENTAL e o acesso ligado.
  await app.register(webMcpRoutes, {
    db,
    baseUrl: config.BASE_URL,
    experimental: config.WEBMCP_EXPERIMENTAL,
  });
  await app.register(teamRoutes, { db, site, storage });
  await app.register(contactRoutes, { db, site });
  // Disparo externo das tarefas periódicas (#502): 404 até o dono gerar a chave.
  await app.register(taskRoutes, { db, tasks });
  await app.register(themeRoutes, { site, themes });
  await app.register(assetRoutes);
  await app.register(publicPhotoRoutes, { db, storage });
  await app.register(identityImageRoutes, { site, storage });
  // Painel instalável (#233, ADR-021): manifesto, ícones e service worker, sem sessão.
  await app.register(installableRoutes, { site, storage });
  await app.register(authBridgeRoutes, {
    auth,
    baseUrl: config.BASE_URL,
    providerOnly: identityProvider.only,
  });
  // Entrada por perfil e explicação (#224): só existem com DEMO_MODE.
  if (demo) {
    await app.register(demoRoutes, {
      site,
      auth,
      wizardUrl: config.UPDATE_WIZARD_URL,
      demo,
      restoreToken: config.DEMO_RESTORE_TOKEN,
    });
  }
  // Estatísticas anônimas (#205, ADR-014): só com a escolha "Informar" do dono, e nunca na
  // demonstração, que não é uma instalação em uso.
  const stats = createInstallStats({
    db,
    url: maintenance || config.DEMO_MODE ? "" : config.STATS_URL,
    installMethod: parseInstallMethod(config.INSTALL_METHOD),
    log: app.log,
    guard: taskGuard("install-stats"),
    ...(typeof installStatsDeps === "object" ? { now: installStatsDeps.clock } : {}),
    ...(fetch ? { fetch } : {}),
  });
  app.decorate("installStats", stats);
  if (installStatsDeps && stats.enabled) {
    // Primeiro acesso da semana a qualquer página, depois da resposta.
    tasks.register({
      id: "install-stats",
      trigger: () => stats.trigger(),
      idle: () => stats.idle(),
    });
  }
  app.addHook("onClose", async () => stats.idle());
  await app.register(installerRoutes, {
    stats,
    db,
    auth,
    site,
    config,
    mailer: appMailer,
    email,
    migrationFailed: maintenance,
    providerOnly: identityProvider.only,
    storage,
  });
  await app.register(loginRoutes, {
    db,
    auth,
    site,
    mailer: appMailer,
    baseUrl: config.BASE_URL,
    identityProvider,
  });
  const updates = createUpdateChecker({
    db,
    url: config.UPDATE_CHECK_URL,
    log: app.log,
    ...(fetch ? { fetch } : {}),
  });
  // Novidades (#204, ADR-014): o feed é buscado depois da resposta do painel.
  const news = createNewsFeed({
    db,
    url: maintenance ? "" : config.NEWS_FEED_URL,
    log: app.log,
    ...(newsDeps.keys ? { keys: newsDeps.keys } : {}),
    ...(newsDeps.clock ? { now: newsDeps.clock } : {}),
    ...(fetch ? { fetch } : {}),
  });
  app.decorate("newsFeed", news);
  app.addHook("onClose", async () => news.idle());
  // Integrador de redes sociais do dono (ADR-028, #464), com as proteções de rede
  // de safeFetchJson. Na demonstração, a gravação da chave fica fechada.
  const integratorHttp = { safeFetch, safePost: sendToIntegrator, production };
  const social = createSocialConnection({
    db,
    secret: config.AUTH_SECRET,
    integrators: createIntegrators(integratorHttp),
    compatible: createCompatibleServices(integratorHttp),
    log: app.log,
    run: (task) => backgroundTasks.run(task),
  });
  // Postagens dos imóveis (#465): a aprovação só grava a linha; o despachante
  // envia depois da resposta ou pelo temporizador, sem cron.
  const postOptions = typeof socialPostDeps === "object" ? socialPostDeps : {};
  const postDeps = {
    db,
    storage,
    connection: social,
    push: app.push,
    baseUrl: config.BASE_URL,
    site,
    ...(postOptions.clock ? { now: postOptions.clock } : {}),
  };
  const postDispatcher =
    socialPostDeps && !maintenance && !config.DEMO_MODE
      ? new SocialPostDispatcher(
          { ...postDeps, log: app.log },
          {
            ...(postOptions.timers ? { timers: postOptions.timers } : {}),
            background: backgroundTasks,
            guard: taskGuard("social-posts"),
          },
        )
      : null;
  const socialPosts = createSocialPosts({
    ...postDeps,
    enabled: !config.DEMO_MODE,
    run: (task) => backgroundTasks.run(task),
    wake: () => postDispatcher?.wake(),
  });
  app.decorate("socialPosts", postDispatcher);
  if (postDispatcher) {
    tasks.register({
      id: "social-posts",
      trigger: () => postDispatcher.trigger(),
      idle: () => postDispatcher.idle(),
    });
    // Postagem aprovada antes de reiniciar: a primeira rodada continua do ponto gravado.
    app.addHook("onReady", async () => postDispatcher.trigger());
    app.addHook("onClose", async () => postDispatcher.close());
  }
  await app.register(panelRoutes, {
    db,
    auth,
    site,
    storage,
    updates,
    news,
    stats,
    directory,
    social,
    socialPosts,
    wizardUrl: config.UPDATE_WIZARD_URL,
    baseUrl: config.BASE_URL,
    secret: config.AUTH_SECRET,
    email,
    portals,
    identityProvider,
    demo: config.DEMO_MODE,
    docker: parseInstallMethod(config.INSTALL_METHOD) === "docker",
    invalidRetention: config.invalidRetention,
    // Status da aprovação do marketplace (#332) e descoberta do início pelo painel
    // (#333), com as proteções de rede de safeFetchJson.
    fetchStatus,
    fetchDocument: fetchClientDocument,
    fetchDiscovery: (url) =>
      safeFetch(url, {
        production: config.NODE_ENV === "production",
        maxBytes: DISCOVERY_MAX_BYTES,
        timeoutMs: DISCOVERY_TIMEOUT_MS,
      }),
    prefix: "/painel",
  });

  // Resumo semanal (#156): sem cron na hospedagem compartilhada, o primeiro
  // acesso da semana dispara o envio depois da resposta (handbook de infra, §1).
  const digest =
    weeklyDigest && !maintenance
      ? new WeeklyDigestScheduler(
          {
            db,
            mailer: appMailer,
            site,
            baseUrl: config.BASE_URL,
            log: app.log,
            news,
            invalidRetention: config.invalidRetention,
          },
          typeof weeklyDigest === "object" ? weeklyDigest.clock : undefined,
          taskGuard("weekly-digest"),
        )
      : null;
  app.decorate("weeklyDigest", digest);
  if (digest) {
    tasks.register({
      id: "weekly-digest",
      trigger: () => digest.trigger(),
      idle: () => digest.idle(),
    });
    app.addHook("onClose", async () => digest.idle());
  }

  // Lembretes das tarefas (#499): o primeiro acesso depois da hora marcada os dispara.
  const reminders =
    taskReminders && !maintenance
      ? new TaskReminderDispatcher(
          {
            db,
            mailer: appMailer,
            push: app.push,
            site,
            baseUrl: config.BASE_URL,
            log: app.log,
          },
          typeof taskReminders === "object" ? taskReminders.clock : undefined,
          taskGuard("task-reminders"),
        )
      : null;
  app.decorate("taskReminders", reminders);
  if (reminders) {
    tasks.register({
      id: "task-reminders",
      trigger: () => reminders.trigger(),
      idle: () => reminders.idle(),
    });
    app.addHook("onClose", async () => reminders.idle());
  }

  // Alerta de imóvel novo (#175): sem fila, na mesma estratégia do resumo. Um
  // POST do painel (publicar, editar, importar) faz a rodada sair logo depois
  // da resposta; fora isso, a rodada sai no máximo a cada 15 minutos.
  const alerts =
    alertDispatch && !maintenance
      ? new AlertDispatcher(
          {
            db,
            mailer: appMailer,
            site,
            log: app.log,
            secret: config.AUTH_SECRET,
            baseUrl: config.BASE_URL,
          },
          typeof alertDispatch === "object" ? alertDispatch.clock : undefined,
          taskGuard("alerts"),
        )
      : null;
  app.decorate("alertDispatcher", alerts);
  if (alerts) {
    app.addHook("onResponse", async (request) => {
      if (request.method === "POST" && request.url.startsWith("/painel")) alerts.touch();
    });
    tasks.register({
      id: "alerts",
      trigger: () => alerts.trigger(),
      idle: () => alerts.idle(),
    });
    app.addHook("onClose", async () => alerts.idle());
  }

  // Aviso de mudança ao marketplace (ADR-023, #374): um POST do painel que deu
  // certo só marca a pendência, depois da resposta; o despachante envia pelo
  // onResponse ou pelo temporizador, sem cron e nunca dentro do pedido do dono.
  const noticeOptions = typeof marketplaceNotices === "object" ? marketplaceNotices : {};
  const notices =
    marketplaceNotices && !maintenance
      ? new NoticeDispatcher(
          {
            db,
            secret: config.AUTH_SECRET,
            send: noticeOptions.send ?? noticeSender(config.NODE_ENV === "production"),
            log: app.log,
          },
          {
            ...(noticeOptions.clock ? { clock: noticeOptions.clock } : {}),
            ...(noticeOptions.timers ? { timers: noticeOptions.timers } : {}),
            background: backgroundTasks,
            guard: taskGuard("marketplace-notices"),
          },
        )
      : null;
  app.decorate("marketplaceNotices", notices);
  if (notices) {
    app.addHook("onResponse", async (request, reply) => {
      if (
        request.method === "POST" &&
        request.url.startsWith("/painel") &&
        reply.statusCode < 400
      ) {
        notices.touch();
      }
    });
    tasks.register({
      id: "marketplace-notices",
      trigger: () => notices.trigger(),
      idle: () => notices.idle(),
    });
    // Pendência que sobrou de antes de reiniciar: a primeira rodada programa o temporizador.
    app.addHook("onReady", async () => notices.trigger());
    app.addHook("onClose", async () => notices.close());
  }

  // Depois dos hooks que marcam o que mudou no painel: o acesso ao site começa as
  // tarefas que estiverem na hora, sem segurar a resposta e sem cron.
  app.addHook("onResponse", async () => tasks.trigger());

  return app;
}
