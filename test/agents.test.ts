import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { Value } from "typebox/value";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  Advertiser,
  AGENT_CONTRACT_VERSION,
  AGENT_GLOBAL_LIMIT_PER_HOUR,
  AGENT_PATH,
  AGENT_RATE_LIMIT_PER_MINUTE,
  AGENT_TOOLS,
  OfferDetail,
  SEARCH_RESULTS_MAX,
  SearchOutput,
} from "../src/agents/contract.js";
import { createHourlyQuota } from "../src/agents/limit.js";
import {
  HEADER_MISMATCH,
  LEGACY_VERSIONS,
  MCP_VERSION,
  RATE_LIMITED,
  UNSUPPORTED_VERSION,
} from "../src/agents/mcp.js";
import { FILTER_REQUIRED, OFFER_NOT_FOUND } from "../src/agents/queries.js";
import { setAgentAccess } from "../src/agents/settings.js";
import {
  createAttribute,
  createListing,
  findProperty,
  publishOffer,
  setOfferAvailability,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { noConditions, type OfferPurpose } from "../src/catalog/model.js";
import { appSettings, offers, propertyAttributeValues } from "../src/db/schema.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import {
  createTestApp,
  expectNoThirdPartyData,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  seedThirdPartyData,
  TEST_BASE_URL,
} from "./helpers.js";

const house: PropertyInput = {
  type: "house",
  title: "Casa de 3 quartos com quintal",
  description: "Casa ventilada, com varanda e quintal.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120,
  landArea: 300,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  neighborhoodId: null,
  reference: "Rua Escondida, 123",
  latitude: "-16.443210",
  longitude: "-39.065430",
  locationPrecision: "neighborhood",
};

const UNKNOWN_ID = "6f1c2a7e-0000-4000-8000-00000000ffff";

type App = Awaited<ReturnType<typeof createTestApp>>["app"];
type Json = Record<string, unknown>;

/** Pedido da geração atual do MCP, com os cabeçalhos e o _meta exigidos. */
function modern(
  app: App,
  method: string,
  params: Json = {},
  { headers = {}, meta = {} }: { headers?: Record<string, string>; meta?: Json } = {},
) {
  return app.inject({
    method: "POST",
    url: AGENT_PATH,
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": MCP_VERSION,
      "mcp-method": method,
      ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}),
      ...headers,
    },
    payload: {
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": MCP_VERSION,
          "io.modelcontextprotocol/clientCapabilities": {},
          ...meta,
        },
      },
    },
  });
}

function legacy(app: App, message: unknown, headers: Record<string, string> = {}) {
  return app.inject({
    method: "POST",
    url: AGENT_PATH,
    headers: { "content-type": "application/json", ...headers },
    payload: JSON.stringify(message),
  });
}

describe("agentes de IA (MCP)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  let owner: CookieJar;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Porto Seguro", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
      ]);
  });

  async function call(name: string, args: Json = {}) {
    const response = await modern(app, "tools/call", { name, arguments: args });
    expect(response.statusCode).toBe(200);
    const { result } = response.json();
    return { ...result, text: result.content[0].text as string };
  }

  const searchTitles = async (args: Json = { purpose: "sale" }) =>
    (await call("search_offers", args)).structuredContent.offers.map(
      (offer: { title: string }) => offer.title,
    );

  async function seedOffer(
    property: Partial<PropertyInput> = {},
    { purpose = "sale" as OfferPurpose, priceCents = 45_000_050, publish = true } = {},
  ) {
    const neighborhoodId = await seedNeighborhood(db, "Centro");
    const id = await createListing(
      db,
      { ...house, neighborhoodId, ...property },
      {
        purpose,
        priceCents,
        terms: {
          condoFeeCents: 65_000,
          iptuCents: 180_000,
          iptuPeriod: "year",
          conditions: { ...noConditions(), acceptsFinancing: true, acceptsPets: true },
        },
      },
    );
    const offerId = (await findProperty(db, id))?.offers[0]?.id;
    if (!offerId) throw new Error("oferta não criada");
    if (publish) await publishOffer(db, id, offerId);
    return { id, offerId };
  }

  describe("acesso desligado (padrão)", () => {
    it("responde 404 a qualquer pedido, como um endereço que não existe", async () => {
      const { offerId } = await seedOffer();
      for (const response of [
        await modern(app, "server/discover"),
        await modern(app, "tools/call", { name: "get_offer", arguments: { id: offerId } }),
        await legacy(app, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
        await app.inject({ method: "GET", url: AGENT_PATH }),
      ]) {
        expect(response.statusCode).toBe(404);
        expect(response.body).not.toContain("jsonrpc");
        expect(response.body).not.toContain(offerId);
      }
    });

    it("desligar vale já no pedido seguinte", async () => {
      await setAgentAccess(db, true);
      expect((await modern(app, "tools/list")).statusCode).toBe(200);
      await setAgentAccess(db, false);
      expect((await modern(app, "tools/list")).statusCode).toBe(404);
    });
  });

  describe("consultas", () => {
    beforeEach(() => setAgentAccess(db, true));

    it("busca e detalha uma oferta, com os valores em reais", async () => {
      const { id, offerId } = await seedOffer();
      const search = await call("search_offers", { purpose: "sale", locality: "centro" });
      expect(search.isError).toBe(false);
      expect(Value.Check(SearchOutput, search.structuredContent)).toBe(true);
      expect(JSON.parse(search.text)).toEqual(search.structuredContent);
      expect(search.structuredContent).toMatchObject({
        total: 1,
        offers: [{ id: offerId, propertyId: id, price: 450_000.5, neighborhood: "Centro" }],
      });

      const { structuredContent: offer } = await call("get_offer", { id: offerId });
      expect(Value.Check(OfferDetail, offer)).toBe(true);
      expect(offer).toMatchObject({
        url: `${TEST_BASE_URL}/imoveis/${id}?finalidade=sale`,
        condoFee: 650,
        iptu: { amount: 1800, period: "year" },
        // acceptsPets é condição de aluguel: não vale na venda.
        conditions: ["acceptsFinancing"],
      });
    });

    it("mostra o anunciante", async () => {
      const { structuredContent } = await call("get_advertiser");
      expect(Value.Check(Advertiser, structuredContent)).toBe(true);
      expect(structuredContent).toMatchObject({
        name: "Imobiliária Exemplo",
        whatsapp: "5573999990000",
        cities: ["Porto Seguro"],
      });
    });

    it("soma os filtros e pagina", async () => {
      await seedOffer({ title: "Casa cara" }, { priceCents: 90_000_000 });
      await seedOffer({ title: "Casa pequena", bedrooms: 1 }, { priceCents: 20_000_000 });
      await seedOffer({ title: "Terreno", type: "land", bedrooms: null });
      await seedOffer({ title: "Aluguel" }, { purpose: "rent", priceCents: 250_000 });
      expect(await searchTitles({ type: "house", purpose: "sale", minBedrooms: 2 })).toEqual([
        "Casa cara",
      ]);
      expect(await searchTitles({ purpose: "sale", maxPrice: 200_000 })).toEqual(["Casa pequena"]);
      expect(await searchTitles({ purpose: "rent", acceptsPets: true })).toEqual(["Aluguel"]);
      const page = { purpose: "sale", limit: 2 };
      const first = (await call("search_offers", page)).structuredContent;
      const second = (await call("search_offers", { ...page, offset: 2 })).structuredContent;
      expect([first.total, first.offers.length, second.offers.length]).toEqual([3, 2, 1]);
      const ids = [...first.offers, ...second.offers].map((offer: { id: string }) => offer.id);
      expect(new Set(ids).size).toBe(3);
    });

    it("recusa a busca sem finalidade, tipo ou localidade, dizendo os filtros (#334)", async () => {
      await seedOffer();
      for (const args of [
        {},
        { limit: 50 },
        { maxPrice: 1_000_000, minBedrooms: 0 },
        { acceptsPets: true },
        { minGuests: 1 },
        { locality: "   " },
      ]) {
        const result = await call("search_offers", args);
        expect(result.isError).toBe(true);
        expect(result.text).toBe(FILTER_REQUIRED);
        expect(result.structuredContent).toBeUndefined();
      }
      for (const args of [{ purpose: "sale" }, { type: "house" }, { locality: "porto" }]) {
        expect(await searchTitles(args)).toHaveLength(1);
      }
    });

    it("não passa do teto de ofertas numa busca, qualquer que seja a página (#334)", async () => {
      for (let i = 0; i <= SEARCH_RESULTS_MAX; i++) await seedOffer();
      const seen = new Set<string>();
      for (let offset = 0; offset < SEARCH_RESULTS_MAX; offset += 20) {
        const { structuredContent } = await call("search_offers", {
          purpose: "sale",
          limit: 20,
          offset,
        });
        expect(structuredContent.total).toBe(SEARCH_RESULTS_MAX + 1);
        for (const offer of structuredContent.offers) {
          expect(offer.url).toContain(`${TEST_BASE_URL}/imoveis/`);
          seen.add(offer.id);
        }
      }
      expect(seen.size).toBe(SEARCH_RESULTS_MAX);
      const beyond = await call("search_offers", { purpose: "sale", offset: SEARCH_RESULTS_MAX });
      expect(beyond.isError).toBe(true);
      expect(beyond.text).toContain("/offset");
    });

    it("nega, com a mesma resposta, o que não está no ar ou o dono ocultou", async () => {
      const hidden = await seedOffer({ title: "Oculta" });
      await db.update(offers).set({ shareWithAgents: false }).where(eq(offers.id, hidden.offerId));
      const draft = await seedOffer({ title: "Rascunho" }, { publish: false });
      const withdrawn = await seedOffer({ title: "Retirada" });
      await withdrawOffer(db, withdrawn.id, withdrawn.offerId);
      const unavailable = await seedOffer({ title: "Indisponível" });
      await setOfferAvailability(db, unavailable.id, unavailable.offerId, false);
      await seedOffer({ title: "Visível" });

      expect(await searchTitles()).toEqual(["Visível"]);
      for (const id of [
        hidden.offerId,
        draft.offerId,
        withdrawn.offerId,
        unavailable.offerId,
        UNKNOWN_ID,
      ]) {
        const result = await call("get_offer", { id });
        expect(result.isError).toBe(true);
        expect(result.text).toBe(OFFER_NOT_FOUND);
        expect(result.structuredContent).toBeUndefined();
      }
    });

    it("não mostra nem acha pela localização além da autorizada, nem campos internos", async () => {
      const { id, offerId } = await seedOffer({ locationPrecision: "city" });
      const attributeId = await createAttribute(db, {
        propertyType: "house",
        label: "Chaves com",
        valueType: "text",
        unit: "",
        isPublic: false,
      });
      await db.insert(propertyAttributeValues).values({
        propertyId: id,
        attributeId,
        textValue: "Vizinho Interno",
        updatedAt: new Date(),
      });
      const { text, structuredContent } = await call("get_offer", { id: offerId });
      for (const secret of ["Centro", "Escondida", "16.44", "39.06", "Vizinho Interno"]) {
        expect(text).not.toContain(secret);
      }
      expect(structuredContent.location).toEqual({
        precision: "city",
        reference: null,
        latitude: null,
        longitude: null,
      });
      expect(await searchTitles({ locality: "Centro" })).toEqual([]);
      expect(await searchTitles({ locality: "Escondida" })).toEqual([]);
      expect(await searchTitles({ locality: "porto seguro" })).toHaveLength(1);
    });

    it("não leva dados de terceiros (teste-sentinela do ADR-011)", async () => {
      const { id, offerId } = await seedOffer();
      await seedThirdPartyData(db, { propertyId: id, offerId }, "Sentinela30");
      for (const [name, args] of [
        ["search_offers", { purpose: "sale" }],
        ["get_offer", { id: offerId }],
        ["get_advertiser", {}],
      ] as const) {
        const { text, isError } = await call(name, args);
        expect(isError).toBe(false);
        expectNoThirdPartyData(text, "Sentinela30");
      }
    });

    it("recusa argumentos fora do contrato, sem converter tipos", async () => {
      for (const [name, args] of [
        ["search_offers", { status: "draft" }],
        ["search_offers", { limit: 51 }],
        ["search_offers", { maxPrice: "200000" }],
        ["get_offer", {}],
        ["get_offer", { id: "1 OR 1=1" }],
      ] as const) {
        const result = await call(name, args);
        expect(result.isError).toBe(true);
        expect(result.text).toContain("Argumentos inválidos.");
      }
    });

    it("não tem ferramenta fora da lista", async () => {
      for (const name of ["list_contacts", "update_offer"]) {
        const response = await modern(app, "tools/call", { name, arguments: {} });
        expect(response.json().error).toEqual({ code: -32602, message: "Unknown tool" });
      }
    });
  });

  describe("protocolo", () => {
    beforeEach(() => setAgentAccess(db, true));

    it("descobre o servidor e lista as ferramentas, todas de leitura", async () => {
      const discover = await modern(app, "server/discover");
      expect(discover.headers["content-type"]).toContain("application/json");
      expect(discover.json()).toMatchObject({
        jsonrpc: "2.0",
        id: 1,
        result: {
          resultType: "complete",
          supportedVersions: [MCP_VERSION],
          capabilities: { tools: {} },
          cacheScope: "public",
        },
      });
      const { tools } = (await modern(app, "tools/list")).json().result;
      expect(tools.map((tool: { name: string }) => tool.name)).toEqual([
        "search_offers",
        "get_offer",
        "get_advertiser",
      ]);
      for (const tool of tools) expect(tool.annotations.readOnlyHint).toBe(true);
    });

    it("confere versão, _meta e cabeçalhos", async () => {
      const version = "io.modelcontextprotocol/protocolVersion";
      const cases = [
        [await modern(app, "tools/list", {}, { headers: { "mcp-method": "x" } }), HEADER_MISMATCH],
        [
          await modern(
            app,
            "tools/call",
            { name: "get_advertiser" },
            { headers: { "mcp-name": "get_offer" } },
          ),
          HEADER_MISMATCH,
        ],
        [
          await modern(app, "tools/list", {}, { meta: { [version]: "2099-01-01" } }),
          HEADER_MISMATCH,
        ],
        [
          await modern(
            app,
            "tools/list",
            {},
            {
              headers: { "mcp-protocol-version": "2099-01-01" },
              meta: { [version]: "2099-01-01" },
            },
          ),
          UNSUPPORTED_VERSION,
        ],
        [
          await modern(
            app,
            "tools/list",
            {},
            { meta: { "io.modelcontextprotocol/clientCapabilities": undefined } },
          ),
          -32602,
        ],
      ] as const;
      for (const [response, code] of cases) {
        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({ id: 1, error: { code } });
      }
      const encoded = `=?base64?${Buffer.from("get_advertiser").toString("base64")}?=`;
      const ok = await modern(
        app,
        "tools/call",
        { name: "get_advertiser" },
        { headers: { "mcp-name": encoded } },
      );
      expect(ok.statusCode).toBe(200);
      const unknown = await modern(app, "resources/list");
      expect(unknown.statusCode).toBe(404);
      expect(unknown.json().error.code).toBe(-32601);
    });

    it("atende clientes da geração anterior, sem sessão", async () => {
      await seedOffer();
      for (const [asked, given] of [
        ["2025-06-18", "2025-06-18"],
        ["2024-11-05", LEGACY_VERSIONS[0]],
      ]) {
        const response = await legacy(app, {
          jsonrpc: "2.0",
          id: "a",
          method: "initialize",
          params: {
            protocolVersion: asked,
            capabilities: {},
            clientInfo: { name: "t", version: "1" },
          },
        });
        expect(response.headers["mcp-session-id"]).toBeUndefined();
        expect(response.json()).toMatchObject({ id: "a", result: { protocolVersion: given } });
      }
      const ready = await legacy(app, { jsonrpc: "2.0", method: "notifications/initialized" });
      expect([ready.statusCode, ready.body]).toEqual([202, ""]);
      const search = await legacy(
        app,
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "search_offers", arguments: { purpose: "sale" } },
        },
        { "mcp-protocol-version": LEGACY_VERSIONS[0] },
      );
      expect(search.json()).toMatchObject({ id: 2, result: { structuredContent: { total: 1 } } });
      const wrong = await legacy(
        app,
        { jsonrpc: "2.0", id: 3, method: "tools/list" },
        { "mcp-protocol-version": "1999-01-01" },
      );
      expect(wrong.statusCode).toBe(400);
    });

    it("recusa outro método HTTP, outra origem e mensagens malformadas", async () => {
      const get = await app.inject({ method: "GET", url: AGENT_PATH });
      expect([get.statusCode, get.headers.allow]).toEqual([405, "POST"]);
      const foreign = await modern(
        app,
        "tools/list",
        {},
        { headers: { origin: "https://outro-site.test" } },
      );
      expect(foreign.statusCode).toBe(403);
      const own = await modern(app, "tools/list", {}, { headers: { origin: TEST_BASE_URL } });
      expect(own.statusCode).toBe(200);
      const broken = await app.inject({
        method: "POST",
        url: AGENT_PATH,
        headers: { "content-type": "application/json" },
        payload: "{",
      });
      expect([broken.statusCode, broken.json().error.code]).toEqual([400, -32700]);
      for (const message of [[], "x", { id: 1, method: "ping" }, { jsonrpc: "2.0", id: 1 }]) {
        expect((await legacy(app, message)).statusCode).toBe(400);
      }
      const large = await legacy(app, {
        jsonrpc: "2.0",
        id: 1,
        method: "ping",
        params: { x: "a".repeat(20_000) },
      });
      expect(large.statusCode).toBe(413);
    });

    it("limita os pedidos", async () => {
      const other = await createTestApp();
      try {
        const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
        for (let i = 0; i < AGENT_RATE_LIMIT_PER_MINUTE; i++) {
          expect((await legacy(other.app, ping)).statusCode).toBe(200);
        }
        const limited = await legacy(other.app, ping);
        expect(limited.statusCode).toBe(429);
        expect(limited.headers["retry-after"]).toBeDefined();
        expect(limited.json()).toMatchObject({ jsonrpc: "2.0", error: { code: RATE_LIMITED } });
        expect((await other.app.inject({ method: "GET", url: "/" })).statusCode).toBe(200);
      } finally {
        await other.app.close();
      }
    });

    it("soma os pedidos de todos os IPs num teto por hora (#334)", async () => {
      const other = await createTestApp();
      try {
        const send = (i: number) =>
          other.app.inject({
            method: "POST",
            url: AGENT_PATH,
            // IPs diferentes, cada um bem abaixo do limite por minuto.
            remoteAddress: `10.0.${Math.floor(i / 100)}.1`,
            payload: { jsonrpc: "2.0", id: i, method: "ping" },
          });
        for (let i = 0; i < AGENT_GLOBAL_LIMIT_PER_HOUR; i++) {
          expect((await send(i)).statusCode).toBe(200);
        }
        const limited = await send(AGENT_GLOBAL_LIMIT_PER_HOUR);
        expect(limited.statusCode).toBe(429);
        expect(Number(limited.headers["retry-after"])).toBeGreaterThan(60);
        expect(limited.json()).toMatchObject({
          jsonrpc: "2.0",
          id: AGENT_GLOBAL_LIMIT_PER_HOUR,
          error: { code: RATE_LIMITED },
        });
        expect((await other.app.inject({ method: "GET", url: "/" })).statusCode).toBe(200);
      } finally {
        await other.app.close();
      }
    }, 30_000);

    it("o teto por hora volta a liberar na janela seguinte", () => {
      let now = 1_000_000_000;
      const quota = createHourlyQuota(2, () => now);
      expect([quota(), quota(), quota()]).toEqual([0, 0, 3600]);
      now += 3_599_000;
      expect(quota()).toBe(1);
      now += 1000;
      expect(quota()).toBe(0);
    });

    it("docs/api/agents está em dia com o código (npm run agents:schema)", () => {
      const file = new URL("../docs/api/agents/mcp-tools.json", import.meta.url);
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(
        JSON.parse(JSON.stringify({ version: AGENT_CONTRACT_VERSION, tools: AGENT_TOOLS })),
      );
    });
  });

  describe("tela do painel", () => {
    const post = async (jar: CookieJar, url: string, fields: [string, string][]) => {
      const _csrf = await csrfToken(app, jar, "/painel/seguranca");
      return browse(app, jar, { method: "POST", url, form: [["_csrf", _csrf], ...fields] });
    };

    it("o dono liga, oculta uma oferta e desliga", async () => {
      owner = await loginWithLink(app, mailer, users.owner.email);
      const { id, offerId } = await seedOffer();
      const google = await browse(app, owner, { url: "/painel/google" });
      expect(google.body).toContain('href="/painel/agentes"');
      let page = await browse(app, owner, { url: "/painel/agentes" });
      expect(page.body).toContain("Desligado");
      expect(page.body).not.toContain(`${TEST_BASE_URL}${AGENT_PATH}`);
      // O guia aparece já com o acesso desligado: ele ensina a ligar (#548).
      expect(page.body).toContain("/blob/main/docs/guides/assistentes-de-ia.md");

      const on = await post(owner, "/painel/agentes/acesso", [["liberar", "1"]]);
      expect(on.headers.location).toBe("/painel/agentes?aviso=ligado");
      page = await browse(app, owner, { url: "/painel/agentes" });
      expect(page.body).toContain(`${TEST_BASE_URL}${AGENT_PATH}`);
      expect(page.body).toContain(`name="enviar" value="${offerId}" checked`);
      // Até onde vão o botão e a escolha por oferta (ADR-026 §3).
      expect(page.body).toContain("Este botão vale só para as consultas ao seu site.");
      expect(page.body).toContain("todos os marketplaces conectados que respondem a agentes de IA");
      expect(await searchTitles()).toHaveLength(1);

      const other = await seedOffer({ title: "Outra" });
      // Desmarca a primeira e mantém a outra, num envio só.
      const hide = await post(owner, "/painel/agentes/ofertas", [
        ["oferta", offerId],
        ["oferta", other.offerId],
        ["enviar", other.offerId],
      ]);
      expect(hide.headers.location).toBe("/painel/agentes?aviso=salva");
      expect(await searchTitles()).toEqual(["Outra"]);
      // A oferta oculta continua nos destinos: a escolha de marketplaces e portais não muda.
      expect((await findProperty(db, id))?.offers[0]).toMatchObject({
        shareWithAgents: false,
        shareOnMarketplace: true,
        shareOnPortals: true,
      });

      await post(owner, "/painel/agentes/acesso", [["liberar", "0"]]);
      expect((await modern(app, "tools/list")).statusCode).toBe(404);
    });

    it("é só do dono e exige CSRF", async () => {
      const { id, offerId } = await seedOffer();
      const assistant = await loginWithLink(app, mailer, users.assistant.email);
      const broker = await loginWithLink(app, mailer, (await seedBroker(db)).email);
      for (const jar of [assistant, broker]) {
        expect((await browse(app, jar, { url: "/painel/agentes" })).statusCode).toBe(403);
        expect((await post(jar, "/painel/agentes/acesso", [["liberar", "1"]])).statusCode).toBe(
          403,
        );
        const hide = await post(jar, "/painel/agentes/ofertas", [["oferta", offerId]]);
        expect(hide.statusCode).toBe(403);
      }
      owner = await loginWithLink(app, mailer, users.owner.email);
      const forged = await browse(app, owner, {
        method: "POST",
        url: "/painel/agentes/acesso",
        form: { liberar: "1" },
      });
      expect(forged.statusCode).toBe(403);
      expect((await modern(app, "tools/list")).statusCode).toBe(404);
      expect((await findProperty(db, id))?.offers[0]?.shareWithAgents).toBe(true);
    });
  });
});
