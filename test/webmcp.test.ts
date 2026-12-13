import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { Window } from "happy-dom";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AGENT_GLOBAL_LIMIT_PER_HOUR, SEARCH_RESULTS_MAX } from "../src/agents/contract.js";
import { setAgentAccess } from "../src/agents/settings.js";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { noConditions, type OfferPurpose } from "../src/catalog/model.js";
import { appSettings, offers } from "../src/db/schema.js";
import { identityRows } from "../src/site/settings.js";
import { WEBMCP_SEARCH_PATH } from "../src/webmcp/contract.js";
import {
  createTestApp,
  expectNoThirdPartyData,
  resetCatalogData,
  seedNeighborhood,
  seedThirdPartyData,
  TEST_BASE_URL,
} from "./helpers.js";

const house: PropertyInput = {
  type: "house",
  title: "Casa com quintal",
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

type App = Awaited<ReturnType<typeof createTestApp>>["app"];
type Json = Record<string, unknown>;
interface Found {
  total: number;
  page: number;
  pages: number;
  searchUrl: string;
  listings: (Json & {
    url: string;
    title: string;
    offers: { purpose: string; price: number; priceUnit: string }[];
  })[];
}

const search = (app: App, input: unknown, headers: Record<string, string> = {}) =>
  app.inject({
    method: "POST",
    url: WEBMCP_SEARCH_PATH,
    headers: { "content-type": "application/json", ...headers },
    payload: JSON.stringify(input),
  });

/** Endereços dos cartões que o formulário mostra para a querystring. */
async function formCards(app: App, query: string): Promise<string[]> {
  const response = await app.inject({ method: "GET", url: query ? `/?${query}` : "/" });
  expect(response.statusCode).toBe(200);
  return [...response.body.matchAll(/class="card-link" href="([^"]+)"/g)].map(
    ([, href]) => new URL(href ?? "", TEST_BASE_URL).href,
  );
}

/** O bloco de dados da página inicial, se houver. */
function toolData(html: string) {
  const json = /<script type="application\/json" id="webmcp-tool">(.*?)<\/script>/s.exec(html)?.[1];
  return json ? JSON.parse(json) : null;
}

describe("WebMCP na busca pública (#295, experimento)", async () => {
  const { app, db } = await createTestApp({ WEBMCP_EXPERIMENTAL: "true" });
  const off = await createTestApp();
  afterAll(async () => {
    // O banco é compartilhado: sem isto, o site de teste segue instalado para o próximo arquivo.
    await db.delete(appSettings);
    await resetCatalogData(db);
    await app.close();
    await off.app.close();
  });

  async function reset() {
    await resetCatalogData(db);
    await db.delete(appSettings);
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Porto Seguro", color: "#1f5f8b" }),
      );
  }

  async function seed(
    property: Partial<PropertyInput> = {},
    { purpose = "sale" as OfferPurpose, priceCents = 45_000_000, publish = true } = {},
    hood = "Centro",
  ) {
    const neighborhoodId = await seedNeighborhood(db, hood);
    const id = await createListing(
      db,
      { ...house, neighborhoodId, ...property },
      {
        purpose,
        priceCents,
        terms: {
          condoFeeCents: null,
          iptuCents: null,
          iptuPeriod: "year",
          conditions: {
            ...noConditions(),
            acceptsFinancing: purpose === "sale",
            acceptsPets: purpose !== "sale",
          },
          ...(purpose === "seasonal"
            ? { seasonal: { maxGuests: 6, minNights: 2, cleaningFeeCents: null, rules: "" } }
            : {}),
        },
      },
    );
    const offerId = (await findProperty(db, id))?.offers[0]?.id;
    if (!offerId) throw new Error("oferta não criada");
    if (publish) await publishOffer(db, id, offerId);
    return { id, offerId };
  }

  describe("desligado", () => {
    beforeAll(async () => {
      await reset();
      await seed();
    });

    it("sem WEBMCP_EXPERIMENTAL, a página não registra nada e a consulta responde 404", async () => {
      await setAgentAccess(db, true);
      const home = await off.app.inject({ method: "GET", url: "/" });
      expect(toolData(home.body)).toBeNull();
      expect(home.body).not.toContain("webmcp");
      expect((await search(off.app, {})).statusCode).toBe(404);
    });

    it("com o acesso de agentes desligado pelo dono, idem", async () => {
      await setAgentAccess(db, false);
      const home = await app.inject({ method: "GET", url: "/" });
      expect(home.body).not.toContain("webmcp");
      expect((await search(app, {})).statusCode).toBe(404);
    });
  });

  describe("ligado", () => {
    beforeAll(async () => {
      await reset();
      await setAgentAccess(db, true);
      // Mais de uma página (12 por página), com as três finalidades e dois bairros.
      for (let index = 1; index <= 13; index++) {
        await seed(
          { title: `Casa ${index}`, bedrooms: 2 + (index % 3), parkingSpaces: index % 3 },
          { priceCents: 30_000_000 + index * 1_000_000 },
          index % 2 ? "Centro" : "Praia Azul",
        );
      }
      await seed({ title: "Terreno", type: "land", bedrooms: null }, { priceCents: 12_000_050 });
      await seed({ title: "Aluguel" }, { purpose: "rent", priceCents: 250_000 });
      await seed({ title: "Temporada" }, { purpose: "seasonal", priceCents: 50_000 });
      await seed({ title: "Rascunho" }, { publish: false });
    });

    it("registra na página inicial a ferramenta, com os bairros do formulário", async () => {
      const home = await app.inject({ method: "GET", url: "/?finalidade=sale" });
      expect(home.body).toMatch(/<script src="\/assets\/webmcp\.js\?v=\w+" defer/);
      expect(home.headers["content-security-policy"]).toContain("script-src 'self'");

      const { endpoint, tool } = toolData(home.body);
      expect(endpoint).toBe(WEBMCP_SEARCH_PATH);
      // Regra de nome da especificação: até 128, letras, dígitos, "_", "-" e ".".
      expect(tool.name).toMatch(/^[A-Za-z0-9_.-]{1,128}$/);
      expect(tool.annotations).toEqual({ readOnlyHint: true, untrustedContentHint: true });
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(tool.inputSchema.properties.neighborhoods.items.enum).toEqual(
        expect.arrayContaining(["centro", "praia-azul"]),
      );
    });

    it.each<[string, Json, string]>([
      ["finalidade", { purpose: "sale" }, "finalidade=sale"],
      ["temporada", { purpose: "seasonal", minGuests: 4 }, "finalidade=seasonal&hospedes=4"],
      ["tipo", { type: "land" }, "tipo=land"],
      ["localidade", { locality: "praia" }, "local=praia"],
      ["bairros", { neighborhoods: ["praia-azul"] }, "bairro=praia-azul"],
      [
        "faixa de preço",
        { purpose: "sale", minPrice: 120000.5, maxPrice: 350000 },
        "finalidade=sale&preco_min=120.000,50&preco=350.000",
      ],
      [
        "quartos e vagas",
        { type: "house", minBedrooms: 4, minParkingSpaces: 2 },
        "tipo=house&quartos=4&vagas=2",
      ],
      [
        "financiamento",
        { purpose: "sale", acceptsFinancing: true },
        "finalidade=sale&financiamento=1",
      ],
      ["animais", { purpose: "rent", acceptsPets: true }, "finalidade=rent&animais=1"],
      ["ordem", { purpose: "sale", sort: "price-asc" }, "finalidade=sale&ordem=menor-preco"],
      [
        "segunda página",
        { purpose: "sale", sort: "price-desc", page: 2 },
        "finalidade=sale&ordem=maior-preco&pagina=2",
      ],
    ])("%s: os mesmos anúncios do formulário", async (_name, input, query) => {
      const response = await search(app, input);
      expect(response.statusCode).toBe(200);
      const found = response.json() as Found;
      const urls = found.listings.map((listing) => listing.url);
      expect(urls.length).toBeGreaterThan(0);
      expect(urls).toEqual(await formCards(app, query));
      // O endereço devolvido leva à mesma lista no site.
      const { search: resultsQuery } = new URL(found.searchUrl);
      expect(await formCards(app, resultsQuery.slice(1))).toEqual(urls);
    });

    it("devolve só o que o cartão mostra, com a localização cortada e o preço com unidade", async () => {
      const response = await search(app, { purpose: "seasonal" });
      const [listing] = (response.json() as Found).listings;
      expect(listing).toEqual({
        url: expect.stringMatching(
          new RegExp(`^${TEST_BASE_URL}/imoveis/[0-9a-f-]{36}\\?finalidade=seasonal$`),
        ),
        title: "Temporada",
        type: "house",
        city: "Porto Seguro",
        state: "BA",
        neighborhood: "Centro",
        bedrooms: 3,
        bathrooms: 2,
        parkingSpaces: 1,
        builtArea: 120,
        landArea: 300,
        offers: [{ purpose: "seasonal", price: 500, priceUnit: "day" }],
      });
      // Precisão "bairro": nem referência, nem coordenadas, nem texto do anúncio.
      for (const secret of ["Escondida", "-16.44", "-39.06", "Casa ventilada"]) {
        expect(response.body).not.toContain(secret);
      }
      expect(response.headers["set-cookie"]).toBeUndefined();
      expect(response.headers["cache-control"]).toBe("no-store");
    });

    it("busca vazia responde sem anúncios, como o formulário", async () => {
      const response = await search(app, { locality: "Lugar Nenhum" });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ total: 0, page: 1, pages: 1, listings: [] });
      expect(await formCards(app, "local=Lugar+Nenhum")).toEqual([]);
    });

    it.each<[string, unknown, RegExp]>([
      ["sem filtro", {}, /pelo menos um filtro/],
      [
        "só filtros que refinam",
        { minBedrooms: 2, sort: "price-asc", locality: "  ", neighborhoods: [] },
        /pelo menos um filtro/,
      ],
      ["página além do teto", { purpose: "sale", page: 6 }, /page/],
      ["filtro desconhecido", { status: "draft" }, /Argumentos inválidos/],
      ["tipo errado", { minBedrooms: "3" }, /minBedrooms/],
      ["finalidade fora da lista", { purpose: "swap" }, /purpose/],
      ["corpo que não é objeto", [1], /Argumentos inválidos/],
      ["preço abaixo de um centavo", { maxPrice: 0 }, /maxPrice/],
      [
        "faixa invertida",
        { purpose: "sale", minPrice: 500000, maxPrice: 100 },
        /maior que o preço até/,
      ],
      ["bairro desconhecido", { neighborhoods: ["nao-existe"] }, /Bairro desconhecido/],
    ])("recusa com o motivo: %s", async (_name, input, message) => {
      const response = await search(app, input);
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toMatch(message);
      expect(response.body).not.toContain("listings");
    });

    it("recusa outra origem, outro método e corpo grande", async () => {
      const sale = { purpose: "sale" };
      expect((await search(app, sale, { origin: "https://outro.test" })).statusCode).toBe(403);
      expect((await search(app, sale, { origin: TEST_BASE_URL })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: WEBMCP_SEARCH_PATH })).statusCode).toBe(404);
      const large = await search(app, { locality: "x".repeat(20_000) });
      expect(large.statusCode).toBe(413);
      expect(large.json()).toEqual({ error: "Pedido inválido." });
    });

    it("não leva dados de terceiros (teste-sentinela do ADR-011)", async () => {
      const { id, offerId } = await seed({ title: "Imóvel rural", type: "rural" });
      await seedThirdPartyData(db, { propertyId: id, offerId }, "Sentinela295");
      const response = await search(app, { type: "rural" });
      expect(response.json()).toMatchObject({ total: 1 });
      expectNoThirdPartyData(response.body, "Sentinela295");
    });

    it("não entrega a oferta que o dono ocultou dos agentes; o formulário a mantém", async () => {
      const hidden = await seed({ title: "Cobertura reservada", type: "apartment" });
      await db.update(offers).set({ shareWithAgents: false }).where(eq(offers.id, hidden.offerId));

      const response = await search(app, { type: "apartment" });
      expect(response.json()).toMatchObject({ total: 0, listings: [] });
      expect(await formCards(app, "tipo=apartment")).toEqual([
        `${TEST_BASE_URL}/imoveis/${hidden.id}`,
      ]);
    });
  });

  describe("tetos contra a cópia do catálogo (#334)", () => {
    beforeAll(async () => {
      await reset();
      await setAgentAccess(db, true);
    });

    it("cada busca para nos primeiros imóveis, na ordem do formulário", async () => {
      for (let index = 1; index <= SEARCH_RESULTS_MAX + 3; index++) {
        await seed({ title: `Casa ${index}` });
      }
      const last = (await search(app, { purpose: "sale", page: 5 })).json() as Found;
      expect(last).toMatchObject({ total: SEARCH_RESULTS_MAX + 3, page: 5, pages: 5 });
      expect(last.listings).toHaveLength(SEARCH_RESULTS_MAX - 48);
      const cards = await formCards(app, "finalidade=sale&pagina=5");
      expect(last.listings.map((listing) => listing.url)).toEqual(cards.slice(0, 2));
    }, 30_000);

    it("tem um teto por hora somando todos os clientes, e o site continua no ar", async () => {
      const other = await createTestApp({ WEBMCP_EXPERIMENTAL: "true" });
      try {
        const send = (i: number) =>
          other.app.inject({
            method: "POST",
            url: WEBMCP_SEARCH_PATH,
            // IPs diferentes, cada um bem abaixo do limite por minuto.
            remoteAddress: `10.0.${Math.floor(i / 100)}.1`,
            payload: {},
          });
        for (let i = 0; i < AGENT_GLOBAL_LIMIT_PER_HOUR; i++) {
          expect((await send(i)).statusCode).toBe(400);
        }
        const limited = await send(AGENT_GLOBAL_LIMIT_PER_HOUR);
        expect(limited.statusCode).toBe(429);
        expect(Number(limited.headers["retry-after"])).toBeGreaterThan(60);
        expect(limited.json().error).toMatch(/Muitas consultas/);
        expect((await other.app.inject({ method: "GET", url: "/" })).statusCode).toBe(200);
      } finally {
        await other.app.close();
      }
    }, 30_000);
  });

  describe("script da página (assets/webmcp.js)", () => {
    const script = readFileSync(new URL("../assets/webmcp.js", import.meta.url), "utf8");
    interface Tool {
      name: string;
      execute: (input?: Json) => Promise<Json>;
    }
    let html: string;

    beforeEach(async () => {
      await reset();
      await setAgentAccess(db, true);
      await seed();
      html = (await app.inject({ method: "GET", url: "/" })).body;
    });

    /** Roda o script sobre o corpo da página, com o fetch ligado à aplicação. */
    function run(modelContext?: unknown) {
      const window = new Window({ url: TEST_BASE_URL });
      const { document } = window;
      document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>"));
      if (modelContext) Object.assign(document, { modelContext });
      const fetch = async (url: string, init: Record<string, unknown>) => {
        expect(init.credentials).toBe("omit");
        const response = await app.inject({
          method: "POST",
          url,
          headers: init.headers as Record<string, string>,
          payload: init.body as string,
        });
        return { json: async () => response.json() };
      };
      new Function("document", "fetch", script)(document, fetch);
      return document;
    }

    it("registra a ferramenta e responde com a busca do site", async () => {
      const registered: Tool[] = [];
      run({ registerTool: async (tool: Tool) => registered.push(tool) });

      expect(registered.map((tool) => tool.name)).toEqual(["search_listings"]);
      const [tool] = registered;
      expect(await tool?.execute({ purpose: "sale" })).toMatchObject({ total: 1 });
      expect(await tool?.execute()).toEqual({
        error: expect.stringContaining("pelo menos um filtro"),
      });
      expect(await tool?.execute({ status: "draft" })).toEqual({
        error: expect.stringContaining("Argumentos inválidos"),
      });
    });

    it("sem suporte no navegador ou com o registro recusado, o formulário segue na página", () => {
      for (const modelContext of [
        undefined,
        {},
        {
          registerTool: () => {
            throw new Error("NotAllowedError");
          },
        },
      ]) {
        const document = run(modelContext);
        expect(document.querySelector('form[role="search"]')).not.toBeNull();
      }
    });
  });
});
