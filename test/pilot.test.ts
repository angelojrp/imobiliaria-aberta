import { randomBytes } from "node:crypto";
import { count, isNotNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../src/db/migrate.js";
import {
  destinationOffers,
  marketplaceAuthorizations,
  marketplaceConnections,
  offers,
  properties,
} from "../src/db/schema.js";
import {
  loadPilotData,
  PILOT_HIDDEN_FROM_AGENTS,
  PILOT_SHARED_OFFERS,
  PilotRefused,
} from "../src/demo/pilot.js";
import { FEED_V2_PATH, type FeedPageData } from "../src/marketplace/contract.js";
import { AUTHORIZE_PATH, REVOKE_PATH, TOKEN_PATH } from "../src/marketplace/protocol.js";
import { createStorage } from "../src/media/storage.js";
import type { safeFetchJson } from "../src/net/safe-fetch.js";
import { browse, type CookieJar, csrfFrom, loginWithLink, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, TEST_BASE_URL } from "./helpers.js";

/**
 * Instalação de teste do piloto da busca por agentes (#296, ADR-017 §7): a
 * carga dos dados fictícios num site comum e o caminho do marketplace até o
 * feed v2, com o reinício (que aplica as migrações, como numa atualização).
 */

const MARKETPLACE = "https://vitrine.exemplo.test";
const CLIENT_ID = `${MARKETPLACE}/oauth/client.json`;
const REDIRECT_URI = `${MARKETPLACE}/conexoes/retorno`;
/** Exemplo da RFC 7636: o code_challenge é o S256 do code_verifier. */
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const HIDDEN = PILOT_HIDDEN_FROM_AGENTS[0] as string;

const document = {
  client_id: CLIENT_ID,
  client_name: "Vitrine Exemplo",
  client_uri: MARKETPLACE,
  policy_uri: `${MARKETPLACE}/privacidade`,
  redirect_uris: [REDIRECT_URI],
  scope: "feed.read",
  grant_types: ["authorization_code"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
  imobiliaria_aberta: {
    protocol_versions: ["1"],
    capabilities: ["feed.read", "agents.search"],
    connection_status_endpoint: `${MARKETPLACE}/api/conexoes/status`,
  },
};
const safeFetch = (async () => document) as typeof safeFetchJson;

const start = () => createTestApp({}, { safeFetch });

describe("instalação de teste do piloto (#296)", () => {
  let ctx: Awaited<ReturnType<typeof start>>;
  let owner: CookieJar;

  const load = () => loadPilotData(ctx.db, createStorage(ctx.config));

  beforeAll(async () => {
    ctx = await start();
    await ctx.db.delete(marketplaceAuthorizations);
    await ctx.db.delete(marketplaceConnections);
    await resetCatalogData(ctx.db);
    await resetAuthData(ctx.db);
    const users = await seedUsers(ctx.db);
    await load();
    owner = await loginWithLink(ctx.app, ctx.mailer, users.owner.email);
  });

  afterAll(async () => {
    await ctx.db.delete(marketplaceConnections);
    await resetCatalogData(ctx.db);
    await resetAuthData(ctx.db);
    await ctx.app.close();
  });

  /** Reinicia a instalação no mesmo banco e nas mesmas fotos, aplicando as migrações. */
  async function restart() {
    const { MEDIA_DIR } = ctx.config;
    await ctx.app.close();
    ctx = await createTestApp({ MEDIA_DIR }, { safeFetch });
    await runMigrations(ctx.db);
  }

  const post = (url: string, form: Record<string, string>) =>
    ctx.app.inject({
      method: "POST",
      url,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams(form).toString(),
    });

  /** Consentimento do dono e troca do código pela chave do feed. */
  async function connect(): Promise<string> {
    const query = new URLSearchParams({
      response_type: "code",
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      scope: "feed.read",
      state: "estado-de-teste-0123456789",
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
    });
    const consent = await browse(ctx.app, owner, { url: `${AUTHORIZE_PATH}?${query}` });
    const pedido = /name="pedido" value="([^"]+)"/.exec(consent.body)?.[1] ?? "";
    const decision = await browse(ctx.app, owner, {
      method: "POST",
      url: AUTHORIZE_PATH,
      form: { _csrf: csrfFrom(consent.body), pedido, decisao: "autorizar" },
    });
    const back = new URL(String(decision.headers.refresh).replace(/^0;url=/, ""));
    const response = await post(TOKEN_PATH, {
      grant_type: "authorization_code",
      code: back.searchParams.get("code") ?? "",
      redirect_uri: REDIRECT_URI,
      client_id: CLIENT_ID,
      code_verifier: VERIFIER,
      connection_token: `mkt_conexao_${randomBytes(24).toString("base64url")}`,
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ access_token: string }>().access_token;
  }

  const feed = (token?: string) =>
    ctx.app.inject({
      url: FEED_V2_PATH,
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
    });

  it("carrega o pacote inteiro e marca só as ofertas do piloto", async () => {
    const rows = await ctx.db
      .select({
        id: offers.id,
        marketplace: offers.shareOnMarketplace,
        agents: offers.shareWithAgents,
      })
      .from(offers);
    expect(rows).toHaveLength(19);
    const marked = rows.filter((row) => row.marketplace).map((row) => row.id);
    expect(marked.sort()).toEqual([...PILOT_SHARED_OFFERS].sort());
    expect(rows.filter((row) => !row.agents).map((row) => row.id)).toEqual([HIDDEN]);
    expect((await ctx.app.inject("/")).body).toContain("Imobiliária Exemplo");
    // Instalação comum: sem a entrada por perfil da demonstração.
    expect((await ctx.app.inject("/demonstracao")).statusCode).toBe(404);
  });

  it("entrega ao marketplace conectado pelo OAuth o subconjunto, com URLs públicas", async () => {
    const response = await feed(await connect());
    expect(response.statusCode).toBe(200);
    const page = response.json<FeedPageData>();
    expect(page.offers.map((offer) => offer.id).sort()).toEqual([...PILOT_SHARED_OFFERS].sort());
    expect(
      page.offers.filter((offer) => offer.shareWithAgents === false).map((offer) => offer.id),
    ).toEqual([HIDDEN]);

    const find = (title: string, purpose: string) =>
      page.offers.find((offer) => offer.property.title === title && offer.purpose === purpose);
    expect(find("Apartamento de 2 quartos com varanda", "sale")).toMatchObject({
      priceCents: 31_000_000,
      shareWithAgents: true,
    });
    expect(find("Apartamento compacto de 1 quarto", "rent")).toMatchObject({
      priceCents: 110_000,
      condoFeeCents: 21_000,
      iptu: { amountCents: 3_500, period: "month" },
      shareWithAgents: true,
    });

    for (const offer of page.offers) {
      expect(offer.location.city).toBe("Cidade Exemplo");
      expect(offer.property.description).toContain("Imóvel fictício");
      expect(offer.url.startsWith(`${TEST_BASE_URL}/`)).toBe(true);
      expect((await ctx.app.inject(new URL(offer.url).pathname)).statusCode).toBe(200);
      const [photo] = offer.photos;
      expect(photo?.url.startsWith(`${TEST_BASE_URL}/`)).toBe(true);
      expect((await ctx.app.inject(new URL(photo?.url ?? "").pathname)).statusCode).toBe(200);
    }
  });

  it("responde 401 sem chave, com chave inválida e com chave revogada", async () => {
    const token = await connect();
    expect((await feed()).statusCode).toBe(401);
    expect((await feed(`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`)).statusCode).toBe(
      401,
    );
    expect((await post(REVOKE_PATH, { token, client_id: CLIENT_ID })).statusCode).toBe(200);
    expect((await feed(token)).statusCode).toBe(401);
  });

  it("reinício e atualização preservam a conexão e não reativam a revogada", async () => {
    const revoked = await connect();
    await post(REVOKE_PATH, { token: revoked, client_id: CLIENT_ID });
    const token = await connect();
    const selection = await ctx.db.select().from(destinationOffers);

    await restart();
    // Rodar a carga de novo por engano não muda nada.
    await expect(load()).rejects.toThrow(PilotRefused);

    expect((await feed(token)).json<FeedPageData>().offers).toHaveLength(3);
    expect((await feed(revoked)).statusCode).toBe(401);
    expect(await ctx.db.select().from(destinationOffers)).toHaveLength(selection.length);
    const [ended] = await ctx.db
      .select({ total: count() })
      .from(marketplaceConnections)
      .where(isNotNull(marketplaceConnections.revokedAt));
    expect(ended?.total).toBeGreaterThan(0);
  });

  it("recusa um site que já tem imóveis, sem mudar nada", async () => {
    const [before] = await ctx.db.select({ total: count() }).from(properties);
    await expect(load()).rejects.toThrow(PilotRefused);
    const [after] = await ctx.db.select({ total: count() }).from(properties);
    expect(after?.total).toBe(before?.total);
  });
});
