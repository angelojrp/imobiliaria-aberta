import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { Value } from "typebox/value";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { OfferDetail, SearchOutput } from "../src/agents/contract.js";
import { MCP_VERSION } from "../src/agents/mcp.js";
import { setAgentAccess } from "../src/agents/settings.js";
import { createAlert } from "../src/alerts/alerts.js";
import { dispatchAlerts } from "../src/alerts/notify.js";
import {
  addOffer,
  createListing,
  findProperty,
  findPublicListing,
  type ListingSort,
  listPublishedListings,
  listPublishedOffers,
  publishOffer,
  updateOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { noConditions, type OfferPurpose, panelPriceLabel } from "../src/catalog/model.js";
import { findSimilarListings } from "../src/catalog/similar.js";
import {
  appSettings,
  marketplaceConnections,
  offers,
  portalFeedKeys,
  propertyPhotos,
  searchAlerts,
} from "../src/db/schema.js";
import { listNewPropertyMatches } from "../src/demands/alerts.js";
import { createDemand } from "../src/demands/demands.js";
import type { DemandInput } from "../src/demands/forms.js";
import { FEED_V2_LOOKUP_PATH, FEED_V2_PATH } from "../src/marketplace/contract.js";
import { createManualConnection } from "../src/marketplace/credentials.js";
import { createPortalKeys } from "../src/portals/keys.js";
import { createSiteSettings, identityRows, SITE_KEYS } from "../src/site/settings.js";
import { WEBMCP_SEARCH_PATH } from "../src/webmcp/contract.js";
import {
  browse,
  type CookieJar,
  createListingByPanel,
  csrfToken,
  loginWithLink,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import {
  accepted,
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  TEST_BASE_URL,
} from "./helpers.js";

/**
 * Preço sob consulta (#526): o valor fica no painel. Os valores são únicos no
 * banco de teste, para o teste procurar cada um em toda resposta sem login.
 */

const PORTO_SEGURO = 2925303;
const SALE = 73_123_400;
const RENT = 437_900;
const CONDO = 61_300;
const ON_REQUEST = "Preço sob consulta";

/** O valor em cada forma que uma saída usa: R$ 731.234,00, 731234.00, 731234 e centavos. */
const LEAKS = ["731.234", "731234", "73123400", "4.379", "4379", "437900", "4.992", "4992"];

/** Ids de imóveis e nomes de fotos são aleatórios e podem conter os dígitos de um valor. */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function expectNoPrice(body: string, where: string): void {
  const text = body.replace(UUID, "");
  for (const leak of LEAKS) expect(text.includes(leak), `${where}: ${leak}`).toBe(false);
}

const house: PropertyInput = {
  type: "house",
  title: "Casa Reservada",
  description: "Casa térrea com quintal, varanda e três quartos, perto da praia e do comércio.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120,
  landArea: 300,
  cityCode: PORTO_SEGURO,
  city: "",
  neighborhoodId: null,
  reference: "",
  postalCode: "45810000",
  latitude: null,
  longitude: null,
  locationPrecision: "city",
};

/** Faixa que só o valor oculto da venda atende. */
const demand: DemandInput = {
  purpose: "sale",
  propertyType: null,
  cityCode: PORTO_SEGURO,
  neighborhoodId: null,
  minPriceCents: 70_000_000,
  maxPriceCents: 75_000_000,
  minBedrooms: null,
  minParkingSpaces: null,
  minArea: null,
  clientName: "Cliente Exemplo",
  clientContact: "(73) 99999-0002",
  notes: "",
  visibility: "private",
};

describe("preço sob consulta (#526)", async () => {
  const { app, db, mailer, config } = await createTestApp({ WEBMCP_EXPERIMENTAL: "true" });
  const portals = createPortalKeys(config.AUTH_SECRET, config.BASE_URL);
  let users: SeededUsers;
  let bia: SeededBroker;
  let owner: CookieJar;

  async function reset() {
    await db.delete(marketplaceConnections);
    await db.delete(portalFeedKeys);
    await resetCatalogData(db);
    await resetAuthData(db);
  }

  afterAll(async () => {
    await app.backgroundTasks.settled();
    await reset();
    await app.close();
  });

  beforeEach(async () => {
    await app.backgroundTasks.settled();
    await reset();
    mailer.messages.length = 0;
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Porto Seguro", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
        { key: SITE_KEYS.email, value: "contato@imobiliaria.example.com" },
      ]);
    users = await seedUsers(db);
    bia = await seedBroker(db, "Bia Corretora", "bia@imobiliaria-exemplo.test", "5573999991001");
    owner = await loginWithLink(app, mailer, users.owner.email);
  });

  const ownerActor = () => ({ userId: users.owner.id, role: "owner" as const, memberId: null });

  async function publish(id: string, purpose: OfferPurpose): Promise<string> {
    const offer = (await findProperty(db, id))?.offers.find((item) => item.purpose === purpose);
    if (!offer) throw new Error("Oferta não criada.");
    expect(await publishOffer(db, id, offer.id)).toBe("changed");
    return offer.id;
  }

  async function seed(
    title: string,
    {
      priceCents = SALE,
      hidePrice = true,
      purpose = "sale" as OfferPurpose,
      property = {} as Partial<PropertyInput>,
    } = {},
  ) {
    const id = await createListing(
      db,
      { ...house, title, ...property },
      { purpose, priceCents, hidePrice },
    );
    return { id, offerId: await publish(id, purpose) };
  }

  /** Venda e aluguel sem preço público, com condomínio e cinco fotos. */
  async function seedBoth() {
    const neighborhoodId = await seedNeighborhood(db, "Centro");
    const property = { neighborhoodId, locationPrecision: "neighborhood" as const };
    const { id, offerId } = await seed(house.title, { property });
    await addOffer(db, id, {
      purpose: "rent",
      priceCents: RENT,
      hidePrice: true,
      terms: {
        condoFeeCents: CONDO,
        iptuCents: null,
        iptuPeriod: "month",
        conditions: noConditions(),
      },
    });
    const rentId = await publish(id, "rent");
    const now = new Date();
    for (let position = 1; position <= 5; position++) {
      await db.insert(propertyPhotos).values({
        id: randomUUID(),
        propertyId: id,
        storageKey: `${randomUUID()}.jpg`,
        format: "jpeg",
        width: 1600,
        height: 1067,
        byteSize: 400_000,
        position,
        createdAt: now,
        updatedAt: now,
      });
    }
    return { id, saleId: offerId, rentId };
  }

  const get = (url: string) => app.inject({ method: "GET", url });
  const panel = (url: string, jar = owner) => browse(app, jar, { url });

  async function post(url: string, form: Record<string, string> | [string, string][], jar = owner) {
    const _csrf = await csrfToken(app, jar, "/painel/seguranca");
    const fields = Array.isArray(form) ? form : Object.entries(form);
    return browse(app, jar, { method: "POST", url, form: [["_csrf", _csrf], ...fields] });
  }

  const jsonLd = (html: string) =>
    [...html.matchAll(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs)]
      .map((match) => match[1] ?? "")
      .join("\n");

  describe("site", () => {
    it("o anúncio, a busca e a prévia do link dizem Preço sob consulta, sem o valor", async () => {
      const { id } = await seedBoth();
      for (const url of [
        "/",
        "/?finalidade=sale",
        "/?finalidade=rent",
        "/?ordem=menor-preco",
        `/imoveis/${id}`,
        `/imoveis/${id}?finalidade=sale`,
        `/imoveis/${id}?finalidade=rent`,
        "/sitemap.xml",
      ]) {
        const page = await get(url);
        expect(page.statusCode, url).toBe(200);
        expectNoPrice(page.body, url);
        if (url !== "/sitemap.xml") expect(page.body, url).toContain(ON_REQUEST);
      }
      const { body } = await get(`/imoveis/${id}?finalidade=rent`);
      expect(body.match(/<meta property="og:title" content="([^"]*)"/)?.[1]).toContain(ON_REQUEST);
      expect(decodeURIComponent(body)).toContain("com preço sob consulta");
      // O condomínio aparece; o total com o aluguel, não: a conta revelaria o valor.
      expect(body).toContain("613,00");
      expect(body).toContain("Sob consulta");
    });

    it("os dados estruturados saem sem nenhum campo de preço", async () => {
      const { id } = await seedBoth();
      const hidden = jsonLd((await get(`/imoveis/${id}`)).body);
      expect(hidden).toContain('"Offer"');
      expect(hidden).not.toMatch(/"price|priceCurrency|priceSpecification/);
      expectNoPrice(hidden, "JSON-LD");

      const shown = await seed("Casa com preço", { hidePrice: false, priceCents: 45_000_000 });
      expect(jsonLd((await get(`/imoveis/${shown.id}`)).body)).toMatch(/"price":"?450000/);
    });

    it("a oferta que já existia continua a mostrar o preço", async () => {
      const id = await createListing(
        db,
        { ...house, title: "Casa Antiga" },
        { purpose: "sale", priceCents: 45_000_000 },
      );
      await publish(id, "sale");
      expect((await findProperty(db, id))?.offers[0]?.hidePrice).toBe(false);
      const { body } = await get(`/imoveis/${id}`);
      expect(body).toContain("450.000,00");
      expect(body).not.toContain(ON_REQUEST);
    });

    it("fica fora de qualquer faixa de preço e entra sem o filtro", async () => {
      await seed("Casa Reservada");
      await seed("Casa Visível", { hidePrice: false, priceCents: 73_000_000 });
      const titles = async (query: string) => {
        const { body } = await get(`/?finalidade=sale${query}`);
        return ["Casa Reservada", "Casa Visível"].filter((title) => body.includes(title));
      };
      expect(await titles("")).toEqual(["Casa Reservada", "Casa Visível"]);
      for (const range of [
        "&preco=99.000.000",
        "&preco_min=1",
        "&preco_min=1&preco=99.000.000",
        "&preco_min=700.000&preco=750.000",
      ]) {
        expect(await titles(range), range).toEqual(["Casa Visível"]);
      }
    });

    it("vai para o fim nas duas ordens de preço, sem ordenar pelo valor", async () => {
      const base = Date.now() - 60_000;
      const seeded = [
        ["Oculta barata", 1_000_000, true],
        ["Visível cara", 90_000_000, false],
        ["Oculta cara", 95_000_000, true],
        ["Visível barata", 20_000_000, false],
        ["Oculta média", 50_000_000, true],
      ] as const;
      for (const [index, [title, priceCents, hidePrice]] of seeded.entries()) {
        const { offerId } = await seed(title, { priceCents, hidePrice });
        await db
          .update(offers)
          .set({ publishedAt: new Date(base + index * 1000) })
          .where(eq(offers.id, offerId));
      }
      const order = async (sort: ListingSort) =>
        (await listPublishedListings(db, { purpose: "sale" }, sort)).map(
          (listing) => listing.property.title,
        );
      // As ocultas, da mais recente à mais antiga nas duas.
      const last = ["Oculta média", "Oculta cara", "Oculta barata"];
      expect(await order("price-asc")).toEqual(["Visível barata", "Visível cara", ...last]);
      expect(await order("price-desc")).toEqual(["Visível cara", "Visível barata", ...last]);
    });

    it("os parecidos não seguem o valor oculto", async () => {
      const hidden = await seed("Casa Reservada");
      const near = await seed("Vizinha de preço", { hidePrice: false, priceCents: SALE });
      const far = await seed("Longe do preço", { hidePrice: false, priceCents: 5_000_000 });
      const similarOf = async (id: string) => {
        const listing = await findPublicListing(db, id);
        if (!listing || listing === "gone") throw new Error("sem anúncio");
        return (await findSimilarListings(db, listing)).map((item) => item.id);
      };
      // Do oculto, os mais recentes, perto ou longe do valor; do visível, nunca o oculto.
      expect((await similarOf(hidden.id)).sort()).toEqual([near.id, far.id].sort());
      expect(await similarOf(near.id)).not.toContain(hidden.id);
      // A página do anúncio segue a mesma escolha (#613): o oculto não entra pela faixa.
      const page = async (id: string) => (await app.inject({ url: `/imoveis/${id}` })).body;
      expect(await page(hidden.id)).toContain(`/imoveis/${far.id}?finalidade=sale`);
      expect(await page(near.id)).not.toContain(`/imoveis/${hidden.id}`);
    });
  });

  describe("divulgação", () => {
    it("textos, imagens e ficha saem sem o valor", async () => {
      const { id, saleId, rentId } = await seedBoth();
      for (const url of [
        `/painel/imoveis/${id}/divulgar?finalidade=sale`,
        `/painel/imoveis/${id}/divulgar?finalidade=rent`,
        `/painel/imoveis/${id}/ofertas/${saleId}/ficha`,
        `/painel/imoveis/${id}/ofertas/${rentId}/ficha`,
      ]) {
        const response = await panel(url);
        expect(response.statusCode, url).toBe(200);
        expect(response.body, url).toContain(ON_REQUEST);
        expectNoPrice(response.body, url);
      }
    });

    it("a seleção enviada ao cliente não tem o valor; a tela de quem monta tem", async () => {
      const { id } = await seedBoth();
      const picking = await panel("/painel/selecoes/nova");
      expect(picking.body).toContain(panelPriceLabel("sale", SALE, true));
      const created = await post("/painel/selecoes", [
        ["title", "Casas para ver"],
        ["intro", ""],
        ["propertyId", id],
      ]);
      const page = await panel(String(created.headers.location));
      expect(page.body).toContain(panelPriceLabel("sale", SALE, true));
      const link = page.body.match(
        new RegExp(`value="${TEST_BASE_URL}(/selecao\\?chave=[A-Za-z0-9_-]{43})"`),
      )?.[1];
      const client = await get(link ?? "");
      expect(client.statusCode).toBe(200);
      expect(client.body).toContain(ON_REQUEST);
      expectNoPrice(client.body, "seleção");
    });

    it("quem não mantém o imóvel não vê o valor na demanda; quem mantém vê", async () => {
      await seed("Casa Reservada");
      // A faixa da demanda usa o valor, no painel.
      const mine = await panel(`/painel/demandas/${await createDemand(db, ownerActor(), demand)}`);
      expect(mine.body).toContain("Casa Reservada");
      expect(mine.body).toContain(panelPriceLabel("sale", SALE, true));
      // A mensagem pronta ao cliente leva ao anúncio, sem citar o valor.
      const message = [...mine.body.matchAll(/text=([^"]*)"/g)]
        .map((match) => decodeURIComponent(match[1] ?? ""))
        .find((text) => text.includes("Casa Reservada"));
      expect(message).toBeDefined();
      expectNoPrice(message ?? "", "mensagem");

      const jar = await loginWithLink(app, mailer, bia.email);
      const brokerActor = { userId: bia.id, role: "broker" as const, memberId: bia.memberId };
      const other = await panel(
        `/painel/demandas/${await createDemand(db, brokerActor, demand)}`,
        jar,
      );
      expect(other.body).toContain("Casa Reservada");
      expect(other.body).toContain(ON_REQUEST);
      expectNoPrice(other.body, "demanda de outra pessoa");
    });

    it("o aviso de imóvel que combina com a demanda usa o valor", async () => {
      const { id } = await seed("Casa Reservada");
      await createDemand(db, ownerActor(), demand);
      const matches = await listNewPropertyMatches(db, ownerActor());
      expect(JSON.stringify(matches)).toContain(id);
    });
  });

  it("o alerta com preço não avisa da oferta oculta; o sem preço avisa, sem o valor", async () => {
    const criteria = {
      purpose: "sale" as const,
      propertyType: null,
      neighborhoodId: null,
      locality: null,
    };
    for (const [email, maxPriceCents] of [
      ["com-preco@exemplo.test", 99_000_000],
      ["sem-preco@exemplo.test", null],
    ] as const) {
      await createAlert(
        db,
        email,
        { ...criteria, maxPriceCents },
        accepted("alert-v1"),
        new Date(),
      );
    }
    await db.update(searchAlerts).set({ confirmedAt: new Date(Date.now() - 5000) });
    await seed("Casa Reservada");
    const deps = {
      db,
      mailer,
      site: createSiteSettings(db, "Imobiliária Exemplo"),
      log: app.log,
      secret: config.AUTH_SECRET,
      baseUrl: config.BASE_URL,
    };
    mailer.messages.length = 0;
    expect(await dispatchAlerts(deps, new Date())).toBe(1);
    expect(mailer.messages.map((message) => message.to)).toEqual(["sem-preco@exemplo.test"]);
    const sent = `${mailer.messages[0]?.text}${mailer.messages[0]?.html}`;
    expect(sent).toContain(ON_REQUEST);
    expectNoPrice(sent, "alerta");
  });

  describe("agentes de IA", () => {
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await app.inject({
        method: "POST",
        url: "/mcp",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": MCP_VERSION,
          "mcp-method": "tools/call",
          "mcp-name": name,
        },
        payload: {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name,
            arguments: args,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": MCP_VERSION,
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        },
      });
      expect(response.statusCode).toBe(200);
      expectNoPrice(response.body, name);
      return response.json().result.structuredContent;
    };

    it("a oferta sai com price null e fica fora de maxPrice", async () => {
      await setAgentAccess(db, true);
      const { saleId } = await seedBoth();
      const found = await call("search_offers", { purpose: "sale" });
      expect(Value.Check(SearchOutput, found)).toBe(true);
      expect(found.offers).toHaveLength(1);
      expect(found.offers[0].price).toBeNull();
      const capped = await call("search_offers", { purpose: "sale", maxPrice: 99_000_000 });
      expect(capped.offers).toHaveLength(0);
      const detail = await call("get_offer", { id: saleId });
      expect(Value.Check(OfferDetail, detail)).toBe(true);
      expect(detail.price).toBeNull();
    });

    it("a busca do WebMCP também sai com price null", async () => {
      await setAgentAccess(db, true);
      await seedBoth();
      const search = (input: unknown) =>
        app.inject({
          method: "POST",
          url: WEBMCP_SEARCH_PATH,
          headers: { "content-type": "application/json" },
          payload: JSON.stringify(input),
        });
      const response = await search({ purpose: "sale" });
      expect(response.statusCode).toBe(200);
      expectNoPrice(response.body, "WebMCP");
      expect(response.json().listings[0].offers[0].price).toBeNull();
      const capped = await search({ purpose: "sale", maxPrice: 99_000_000 });
      expect(capped.json().listings).toHaveLength(0);
    });
  });

  describe("destinos", () => {
    it("fica fora dos feeds, e a tela de cada destino diz por quê", async () => {
      const { id, saleId } = await seedBoth();
      const portal = await portals.add(db, users.owner.id, "Portal Exemplo");
      const hub = await createManualConnection(db, users.owner.id, "Vitrine Exemplo");
      if (portal === "limit" || hub === "limit") throw new Error("limite");
      const headers = { authorization: `Bearer ${hub.token}` };
      const { pathname, search } = new URL(portal.url);
      const read = async () => ({
        xml: (await get(`${pathname}${search}`)).body,
        page: await app.inject({ url: FEED_V2_PATH, headers }),
        lookup: await app.inject({ url: `${FEED_V2_LOOKUP_PATH}?ids=${saleId}`, headers }),
      });

      const hidden = await read();
      expect(hidden.xml).not.toContain("<Listing>");
      expect(hidden.page.json().offers).toEqual([]);
      expect(hidden.lookup.json().offers).toEqual([]);
      for (const body of [hidden.xml, hidden.page.body, hidden.lookup.body]) {
        expectNoPrice(body, "feed");
      }
      for (const destination of [portal.id, hub.id]) {
        const { body } = await panel(`/painel/destinos/${destination}?situacao=pendencia`);
        expect(body).toContain("O anúncio não mostra o preço, e sem ele a oferta não vai");
        expect(body).toContain(`/painel/imoveis/${id}/preco?finalidade=sale`);
        expect(body.split('data-count="sent">')[1]?.match(/<b>([^<]+)<\/b>/)?.[1]).toMatch(/^0/);
      }

      // Voltar a mostrar o preço devolve a oferta aos dois feeds.
      await db.update(offers).set({ hidePrice: false }).where(eq(offers.id, saleId));
      const shown = await read();
      expect(shown.xml).toContain('<ListPrice currency="BRL">731234');
      expect(shown.page.json().offers).toHaveLength(1);
      expect(shown.page.json().offers[0]).toMatchObject({ id: saleId, priceCents: SALE });
      expect(shown.lookup.json().offers).toHaveLength(1);
    });
  });

  describe("painel", () => {
    it("o formulário grava a opção, exige o valor e mostra a nota no painel", async () => {
      const id = await createListingByPanel(app, owner, {
        type: "house",
        title: "Casa do Formulário",
        purpose: "sale",
        price: "731.234,00",
        state: "BA",
        cityCode: String(PORTO_SEGURO),
      });
      const offer = async () => (await findProperty(db, id))?.offers[0];
      const offerId = (await offer())?.id ?? "";
      expect((await offer())?.hidePrice).toBe(false);
      const form = await panel(`/painel/imoveis/${id}/preco?finalidade=sale`);
      const action = form.body.match(/action="(\/painel\/imoveis\/[^"]*ofertas\/[^"]*)"/)?.[1];
      expect(action, "formulário da oferta").toContain(offerId);
      expect(form.body).toContain("Não mostrar o preço");
      expect(form.body).not.toMatch(/name="hidePrice"[^>]*checked/);

      const empty = await post(action ?? "", { price: "", hidePrice: "1" });
      expect(empty.statusCode).toBe(400);
      expect(empty.body).toMatch(/name="hidePrice"[^>]*checked/);
      expect((await offer())?.hidePrice).toBe(false);

      expect((await post(action ?? "", { price: "731.234,00", hidePrice: "1" })).statusCode).toBe(
        303,
      );
      expect(await offer()).toMatchObject({ hidePrice: true, priceCents: SALE });
      const again = await panel(`/painel/imoveis/${id}/preco?finalidade=sale`);
      expect(again.body).toMatch(/name="hidePrice"[^>]*checked/);
      const label = panelPriceLabel("sale", SALE, true);
      expect(label).toContain("não aparece no site");
      expect((await panel("/painel/imoveis")).body).toContain(label);

      // Sem a caixa, o preço volta a aparecer.
      await post(action ?? "", { price: "731.234,00" });
      expect((await offer())?.hidePrice).toBe(false);
    });

    it("mudar só o preço por dentro do sistema não desfaz a escolha", async () => {
      const { id, offerId } = await seed("Casa Reservada");
      await updateOffer(db, id, offerId, { priceCents: 74_000_000 });
      expect((await listPublishedOffers(db, { offerId }))[0]?.priceCents).toBeNull();
    });
  });
});
