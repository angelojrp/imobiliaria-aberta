import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveDirectoryConsent } from "../src/agency-directory/consent.js";
import { AGENCY_PROFILE_PATH } from "../src/agency-directory/contract.js";
import { type Config, loadConfig, PROJECT_SERVICE_URLS } from "../src/config.js";
import { appSettings, cities, states } from "../src/db/schema.js";
import { DEMO_CITY, DEMO_STATE } from "../src/demo/restore.js";
import { saveConsent as saveStatsConsent } from "../src/install-stats/consent.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { browse, csrfFrom, loginWithLink, type SeededUsers, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, TEST_BASE_URL } from "./helpers.js";

/**
 * Serviço do projeto ligado por padrão (#434): sem as variáveis, as instalações em
 * produção oferecem a lista de imobiliárias e as estatísticas anônimas, e nada sai sem a
 * escolha do dono. O fetch é falso: nenhum teste fala com o serviço de verdade.
 */

const { STATS_URL, AGENCY_DIRECTORY_URL } = PROJECT_SERVICE_URLS;
const NAMES = ["STATS_URL", "AGENCY_DIRECTORY_URL"] as const;
const ORIGINS = { site: TEST_BASE_URL, service: "https://rede.imobiliariaaberta.com.br" };
const DIRECTORY_PAGE = "/painel/lista-de-imobiliarias";
const STATS_PAGE = "/painel/estatisticas-anonimas";
const NOW = new Date("2026-12-14T15:00:00Z");

// Um .env local não pode esconder o padrão.
beforeEach(() => {
  for (const name of NAMES) vi.stubEnv(name, undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("padrão de STATS_URL e AGENCY_DIRECTORY_URL", () => {
  const load = (extra: NodeJS.ProcessEnv) =>
    loadConfig({
      DATABASE_URL: "mysql://u:p@db.exemplo.test/site",
      BASE_URL: "https://site.exemplo.test",
      AUTH_SECRET: "x".repeat(32),
      MEDIA_DIR: "/fotos-do-site",
      ...extra,
    });

  it("em produção, sem as variáveis, é o serviço do projeto", () => {
    const config = load({ NODE_ENV: "production" });
    expect(config.STATS_URL).toBe("https://rede.imobiliariaaberta.com.br/v1/install-stats");
    expect(config.AGENCY_DIRECTORY_URL).toBe(
      "https://rede.imobiliariaaberta.com.br/v1/agency-directory",
    );
  });

  it("a variável vazia desliga só a opção dela", () => {
    for (const name of NAMES) {
      const other = name === "STATS_URL" ? "AGENCY_DIRECTORY_URL" : "STATS_URL";
      const config = load({ NODE_ENV: "production", [name]: "" });
      expect(config[name]).toBe("");
      expect(config[other]).toBe(PROJECT_SERVICE_URLS[other]);
    }
  });

  it("em desenvolvimento e nos testes, fica vazio, a menos que a variável seja definida", () => {
    for (const NODE_ENV of ["development", "test"]) {
      for (const name of NAMES) {
        expect(load({ NODE_ENV })[name]).toBe("");
        expect(load({ NODE_ENV, [name]: undefined })[name]).toBe("");
        const own = "https://servico.exemplo.test/v1";
        expect(load({ NODE_ENV, [name]: own })[name]).toBe(own);
      }
    }
  });
});

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

describe("instalação com o serviço do projeto", () => {
  const calls: string[] = [];
  const fakeFetch = (async (input: string | URL | Request) => {
    calls.push(String(input));
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  let ctx: TestApp;
  let users: SeededUsers;

  /** Instalação em produção; sem `overrides`, nenhuma das duas variáveis existe. */
  async function start(overrides: Partial<Record<keyof Config, string | undefined>> = {}) {
    ctx = await createTestApp(
      {
        NODE_ENV: "production",
        STATS_URL: undefined,
        AGENCY_DIRECTORY_URL: undefined,
        ...overrides,
      },
      {
        fetch: fakeFetch,
        installStats: { clock: () => NOW },
        agencyDirectory: { clock: () => NOW },
      },
    );
    await resetAuthData(ctx.db);
    await resetCatalogData(ctx.db);
    users = await seedUsers(ctx.db);
    await ctx.db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Porto Seguro", color: "#1f5f8b" }),
        { key: SITE_KEYS.creci, value: "J-00000/BA" },
      ]);
  }

  /** Acessa o site e força uma rodada de cada fluxo. */
  async function visit() {
    expect((await ctx.app.inject({ url: "/" })).statusCode).toBe(200);
    await ctx.app.installStats.idle();
    await ctx.app.agencyDirectory?.idle();
    await ctx.app.installStats.run();
    await ctx.app.agencyDirectory?.run();
  }

  const owner = () => loginWithLink(ctx.app, ctx.mailer, users.owner.email);
  const profileStatus = async () => (await ctx.app.inject({ url: AGENCY_PROFILE_PATH })).statusCode;

  beforeEach(() => {
    calls.length = 0;
  });

  afterEach(async () => {
    await resetAuthData(ctx.db);
    await resetCatalogData(ctx.db);
    await ctx.app.close();
  });

  // A demonstração cria uma UF e uma cidade fictícias; as outras suítes contam só as do IBGE.
  afterAll(async () => {
    const { app, db } = await createTestApp();
    await db.delete(cities).where(eq(cities.ibgeCode, DEMO_CITY.ibgeCode));
    await db.delete(states).where(eq(states.code, DEMO_STATE.code));
    await app.close();
  });

  it("sem as variáveis, o dono vê as duas opções, e nada sai sem a escolha dele", async () => {
    await start();
    const jar = await owner();
    expect((await browse(ctx.app, jar, { url: "/painel" })).body).toContain("data-stats-notice");
    expect((await browse(ctx.app, jar, { url: "/instalar/estatisticas" })).statusCode).toBe(200);
    expect((await browse(ctx.app, jar, { url: STATS_PAGE })).body).not.toContain(
      "data-stats-disabled",
    );
    expect((await browse(ctx.app, jar, { url: "/painel/configuracoes" })).body).toContain(
      DIRECTORY_PAGE,
    );
    expect((await browse(ctx.app, jar, { url: DIRECTORY_PAGE })).body).toContain(
      "data-directory-enable",
    );
    await visit();
    expect(calls).toEqual([]);
    expect(await profileStatus()).toBe(404);
  });

  it("aceitar as estatísticas envia só a elas, e a lista continua fechada", async () => {
    await start();
    const jar = await owner();
    const home = await browse(ctx.app, jar, { url: "/painel" });
    await browse(ctx.app, jar, {
      method: "POST",
      url: `${STATS_PAGE}/escolha`,
      form: { _csrf: csrfFrom(home.body), escolha: "informar" },
    });
    await visit();
    expect(calls).toEqual([STATS_URL]);
    expect(await profileStatus()).toBe(404);
  });

  it("aceitar a lista avisa só a ela, e as estatísticas continuam desligadas", async () => {
    await start();
    const jar = await owner();
    const page = await browse(ctx.app, jar, { url: DIRECTORY_PAGE });
    const previa = page.body.match(/name="previa" value="([0-9a-f]{64})"/)?.[1] ?? "";
    await browse(ctx.app, jar, {
      method: "POST",
      url: `${DIRECTORY_PAGE}/ligar`,
      form: { _csrf: csrfFrom(page.body), previa, aceite: "agency-directory-v1" },
    });
    await visit();
    expect(calls).toEqual([AGENCY_DIRECTORY_URL]);
    expect(await profileStatus()).toBe(200);
  });

  it("com STATS_URL vazia, só as estatísticas somem, mesmo com a escolha gravada", async () => {
    await start({ STATS_URL: "" });
    const jar = await owner();
    expect((await browse(ctx.app, jar, { url: "/painel" })).body).not.toContain(
      "data-stats-notice",
    );
    expect((await browse(ctx.app, jar, { url: DIRECTORY_PAGE })).statusCode).toBe(200);
    await saveStatsConsent(ctx.db, { share: true, uf: null }, NOW);
    await visit();
    expect(calls).toEqual([]);
  });

  it("com AGENCY_DIRECTORY_URL vazia, só a lista some, mesmo com o aceite gravado", async () => {
    await start({ AGENCY_DIRECTORY_URL: "" });
    const jar = await owner();
    expect((await browse(ctx.app, jar, { url: "/painel" })).body).toContain("data-stats-notice");
    expect((await browse(ctx.app, jar, { url: DIRECTORY_PAGE })).statusCode).toBe(404);
    await saveDirectoryConsent(ctx.db, ORIGINS, users.owner.id, NOW);
    await visit();
    expect(calls).toEqual([]);
    expect(await profileStatus()).toBe(404);
  });

  it("a demonstração não envia nada, mesmo com as duas escolhas no banco", async () => {
    await start({ DEMO_MODE: "true" });
    await resetAuthData(ctx.db);
    // O primeiro acesso carrega os dados fictícios; as escolhas entram depois.
    await visit();
    await saveStatsConsent(ctx.db, { share: true, uf: null }, NOW);
    await saveDirectoryConsent(ctx.db, ORIGINS, "dono", NOW);
    ctx.app.installStats.invalidate();
    await visit();
    expect(ctx.app.installStats.enabled).toBe(false);
    expect(ctx.app.agencyDirectory).toBeNull();
    expect(calls).toEqual([]);
    expect(await profileStatus()).toBe(404);
  });
});
