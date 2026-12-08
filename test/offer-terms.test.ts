import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  listPublishedListings,
  publishOffer,
} from "../src/catalog/catalog.js";
import { type PropertyInput, parseOffer, parseTerms } from "../src/catalog/forms.js";
import {
  conditionsFor,
  iptuMonthlyCents,
  markedConditions,
  monthlyCosts,
  noConditions,
} from "../src/catalog/model.js";
import { offers, properties } from "../src/db/schema.js";
import { browse, csrfToken, loginWithLink, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";

const house: PropertyInput = {
  type: "house",
  title: "Casa de exemplo",
  description: "",
  bedrooms: 2,
  bathrooms: 1,
  parkingSpaces: 1,
  builtArea: 80,
  landArea: null,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  neighborhoodId: null,
  reference: "",
  latitude: null,
  longitude: null,
  locationPrecision: "city",
};

const nbsp = (html: string) => html.replace(/\s/g, " ");

describe("custos e condições: regras", () => {
  it("o IPTU anual é mostrado por mês, arredondado", () => {
    expect(iptuMonthlyCents(120_000, "year")).toBe(10_000);
    expect(iptuMonthlyCents(100_000, "year")).toBe(8_333);
    expect(iptuMonthlyCents(15_000, "month")).toBe(15_000);
    expect(iptuMonthlyCents(null, "year")).toBeNull();
  });

  it("o total do aluguel soma aluguel, condomínio e IPTU mensal", () => {
    expect(
      monthlyCosts({
        purpose: "rent",
        priceCents: 250_000,
        condoFeeCents: 45_000,
        iptuCents: 120_000,
        iptuPeriod: "year",
      }),
    ).toEqual({ condoFeeCents: 45_000, iptuMonthlyCents: 10_000, monthlyTotalCents: 305_000 });
    // Só um dos custos informado: o outro não entra na soma.
    expect(
      monthlyCosts({
        purpose: "rent",
        priceCents: 250_000,
        condoFeeCents: 45_000,
        iptuCents: null,
        iptuPeriod: "month",
      })?.monthlyTotalCents,
    ).toBe(295_000);
  });

  it("na venda não há total mensal", () => {
    expect(
      monthlyCosts({
        purpose: "sale",
        priceCents: 45_000_000,
        condoFeeCents: 80_000,
        iptuCents: null,
        iptuPeriod: "month",
      }),
    ).toEqual({ condoFeeCents: 80_000, iptuMonthlyCents: null, monthlyTotalCents: null });
  });

  it("sem condomínio e sem IPTU não há bloco de custos", () => {
    expect(
      monthlyCosts({
        purpose: "rent",
        priceCents: 250_000,
        condoFeeCents: null,
        iptuCents: null,
        iptuPeriod: "month",
      }),
    ).toBeNull();
  });

  it("cada finalidade tem as próprias condições, e a documentação vale para as duas", () => {
    expect(conditionsFor("sale")).toEqual([
      "acceptsFinancing",
      "acceptsFgts",
      "acceptsExchange",
      "documentsOk",
    ]);
    expect(conditionsFor("rent")).toEqual([
      "acceptsPets",
      "furnished",
      "suretyInsurance",
      "securityDeposit",
      "documentsOk",
    ]);
    // Uma marcação de aluguel numa venda é ignorada.
    expect(
      markedConditions("sale", { ...noConditions(), acceptsPets: true, acceptsFgts: true }),
    ).toEqual(["acceptsFgts"]);
  });
});

describe("custos e condições: formulário", () => {
  it("lê condomínio, IPTU e as condições da finalidade", () => {
    const result = parseTerms(
      {
        condoFee: "450,50",
        iptu: "1.200",
        iptuPeriod: "year",
        acceptsPets: "1",
        furnished: "1",
        acceptsFinancing: "1",
        documentsOk: "1",
      },
      "rent",
    );
    expect(result).toEqual({
      ok: true,
      value: {
        condoFeeCents: 45_050,
        iptuCents: 120_000,
        iptuPeriod: "year",
        conditions: {
          ...noConditions(),
          acceptsPets: true,
          furnished: true,
          documentsOk: true,
        },
      },
    });
  });

  it("deixa em branco como não informado e usa IPTU por mês por padrão", () => {
    expect(parseTerms({}, "sale")).toEqual({
      ok: true,
      value: {
        condoFeeCents: null,
        iptuCents: null,
        iptuPeriod: "month",
        conditions: noConditions(),
      },
    });
  });

  it("recusa valores e período inválidos, campo a campo", () => {
    const result = parseTerms({ condoFee: "abc", iptu: "-5", iptuPeriod: "semana" }, "rent");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual(["condoFee", "iptu", "iptuPeriod"]);
    }
  });

  it("a oferta nova leva os custos junto do preço", () => {
    const result = parseOffer({ purpose: "sale", price: "450.000", acceptsFinancing: "1" });
    expect(result).toMatchObject({
      ok: true,
      value: {
        purpose: "sale",
        priceCents: 45_000_000,
        terms: { conditions: { acceptsFinancing: true } },
      },
    });
    const invalid = parseOffer({ purpose: "sale", price: "450.000", condoFee: "x" });
    expect(invalid.ok).toBe(false);
  });
});

describe("custos e condições: painel, anúncio e busca", async () => {
  const { app, db, mailer } = await createTestApp();
  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });
  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    mailer.messages.length = 0;
  });

  async function seed(
    title: string,
    purpose: "sale" | "rent",
    terms?: Parameters<typeof parseTerms>[0],
    priceCents = 250_000,
  ) {
    const parsed = parseTerms(terms ?? {}, purpose);
    if (!parsed.ok) throw new Error("custos inválidos no teste");
    const id = await createListing(
      db,
      { ...house, title },
      { purpose, priceCents, ...(terms ? { terms: parsed.value } : {}) },
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("oferta não criada");
    await publishOffer(db, id, offer.id);
    return { id, offerId: offer.id };
  }

  const titles = (body: string) =>
    [...body.matchAll(/<a class="card-link" href="[^"]*">([^<]*)<\/a>/g)].map((m) => m[1]);

  it("o corretor informa os custos e o anúncio mostra o total mensal correto", async () => {
    const users = await seedUsers(db);
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const { id, offerId } = await seed("Casa para alugar", "rent");

    const csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
    const saved = await browse(app, jar, {
      method: "POST",
      url: `/painel/imoveis/${id}/ofertas/${offerId}`,
      form: {
        _csrf: csrf,
        price: "2.500",
        condoFee: "450",
        iptu: "1.200",
        iptuPeriod: "year",
        acceptsPets: "1",
        securityDeposit: "1",
        documentsOk: "1",
        // Condição de venda numa oferta de aluguel: descartada.
        acceptsFinancing: "1",
      },
    });
    expect(saved.statusCode).toBe(303);
    expect(saved.headers.location).toBe(
      `/painel/imoveis/${id}/preco?finalidade=rent&aviso=oferta-salva`,
    );

    const [stored] = await db.select().from(offers).where(eq(offers.id, offerId));
    expect(stored).toMatchObject({
      condoFeeCents: 45_000,
      iptuCents: 120_000,
      iptuPeriod: "year",
      acceptsPets: true,
      securityDeposit: true,
      documentsOk: true,
      acceptsFinancing: false,
    });

    const panel = await browse(app, jar, { url: `/painel/imoveis/${id}` });
    expect(nbsp(panel.body)).toContain("Total R$ 3.050,00/mês");

    const page = nbsp((await app.inject({ url: `/imoveis/${id}` })).body);
    expect(page).toContain("Quanto custa por mês");
    expect(page).toContain("<dd>R$ 2.500,00</dd>");
    expect(page).toContain("<dd>R$ 450,00</dd>");
    expect(page).toContain("IPTU (por mês)</dt>");
    expect(page).toContain("<dd>R$ 100,00</dd>");
    expect(page).toContain("Total estimado");
    expect(page).toContain("<dd>R$ 3.050,00</dd>");
    expect(page).toContain("Aceita animais");
    expect(page).toContain("Aceita caução");
    expect(page).toContain("Documentação em dia");
    expect(page).not.toContain("Aceita financiamento");
    expect(page).toContain("Total R$ 3.050,00/mês com condomínio e IPTU");

    const card = nbsp((await app.inject({ url: "/" })).body);
    expect(card).toContain("Total R$ 3.050,00/mês com condomínio e IPTU");
  });

  it("recusa custos inválidos na edição, sem gravar", async () => {
    const users = await seedUsers(db);
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const { id, offerId } = await seed("Casa para alugar", "rent");
    const csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
    const response = await browse(app, jar, {
      method: "POST",
      url: `/painel/imoveis/${id}/ofertas/${offerId}`,
      form: { _csrf: csrf, price: "2.600", condoFee: "muito caro" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Informe o valor em reais");
    // A mesma aba volta, com tudo o que foi digitado.
    expect(response.body).toMatch(/aria-current="page"[^>]*>Preço e condições</);
    expect(response.body).toContain('value="2.600"');
    expect(response.body).toContain('value="muito caro"');
    const [stored] = await db.select().from(offers).where(eq(offers.id, offerId));
    expect(stored).toMatchObject({ condoFeeCents: null, priceCents: 250_000 });
  });

  it("cadastra o imóvel novo com os custos e só as condições da finalidade", async () => {
    const users = await seedUsers(db);
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
    const created = await browse(app, jar, {
      method: "POST",
      url: "/painel/imoveis",
      form: {
        _csrf: csrf,
        type: "apartment",
        title: "Apartamento novo",
        description: "",
        state: "BA",
        cityCode: "2925303",
        locationPrecision: "city",
        purpose: "sale",
        price: "300.000",
        condoFee: "600",
        acceptsFinancing: "1",
        acceptsFgts: "1",
        acceptsPets: "1",
      },
    });
    expect(created.statusCode).toBe(303);
    const [offer] = await db.select().from(offers);
    expect(offer).toMatchObject({
      condoFeeCents: 60_000,
      iptuCents: null,
      acceptsFinancing: true,
      acceptsFgts: true,
      acceptsPets: false,
    });
  });

  it("na venda, o anúncio mostra condomínio e IPTU por mês, sem total", async () => {
    const { id } = await seed(
      "Apartamento à venda",
      "sale",
      { condoFee: "800", iptu: "150", acceptsFinancing: "1", acceptsExchange: "1" },
      45_000_000,
    );
    const page = nbsp((await app.inject({ url: `/imoveis/${id}` })).body);
    expect(page).toContain("Quanto custa por mês");
    expect(page).toContain("<dd>R$ 800,00</dd>");
    expect(page).toContain("<dd>R$ 150,00</dd>");
    expect(page).not.toContain("Total estimado");
    expect(page).not.toContain("data-monthly-total");
    expect(page).toContain("Aceita financiamento");
    expect(page).toContain("Aceita permuta");
    const card = (await app.inject({ url: "/" })).body;
    expect(card).not.toContain("data-monthly-total");
  });

  it("ofertas antigas, sem os campos, continuam aparecendo sem o bloco de custos", async () => {
    // Insere como antes da migração: só as colunas que já existiam.
    const propertyId = await createListing(
      db,
      { ...house, title: "Casa antiga" },
      { purpose: "rent", priceCents: 200_000 },
    );
    await db.delete(offers).where(eq(offers.propertyId, propertyId));
    await db.execute(sql`
      insert into offers (id, property_id, purpose, price_cents, status, published_at, available,
        created_at, updated_at)
      values (${randomUUID()}, ${propertyId}, 'rent', 200000, 'published', now(3), true, now(3), now(3))
    `);
    const response = await app.inject({ url: `/imoveis/${propertyId}` });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Casa antiga");
    expect(response.body).not.toContain("Quanto custa por mês");
    expect(response.body).not.toContain('id="condicoes"');
    const home = await app.inject({ url: "/" });
    expect(titles(home.body)).toEqual(["Casa antiga"]);
    expect(home.body).not.toContain("data-monthly-total");
  });

  it("filtra por aceita financiamento e por aceita animais", async () => {
    await seed("Venda com financiamento", "sale", { acceptsFinancing: "1" }, 30_000_000);
    await seed("Venda à vista", "sale", { acceptsExchange: "1" }, 30_000_000);
    await seed("Aluguel com animais", "rent", { acceptsPets: "1" });
    await seed("Aluguel sem animais", "rent", { furnished: "1" });
    await seed("Oferta antiga", "rent");

    const financing = await app.inject({ url: "/?financiamento=1" });
    expect(financing.statusCode).toBe(200);
    expect(titles(financing.body)).toEqual(["Venda com financiamento"]);
    expect(financing.body).toContain("Remover filtro Aceita financiamento");
    expect(financing.body).toContain('name="financiamento" value="1" checked');

    const pets = await app.inject({ url: "/?animais=1" });
    expect(titles(pets.body)).toEqual(["Aluguel com animais"]);
    expect(pets.body).toContain("Remover filtro Aceita animais");

    // Os dois filtros juntos não encontram nada: financiamento é de venda; animais, de aluguel.
    const both = await app.inject({ url: "/?financiamento=1&animais=1" });
    expect(titles(both.body)).toEqual([]);

    // Sem as marcações, tudo aparece.
    expect(titles((await app.inject({ url: "/" })).body)).toHaveLength(5);
    expect((await app.inject({ url: "/?financiamento=2" })).statusCode).toBe(400);
  });

  it("o filtro destaca a oferta que combina num imóvel com venda e aluguel", async () => {
    const { id } = await seed("Casa dupla", "sale", { acceptsFinancing: "1" }, 30_000_000);
    await addOffer(db, id, { purpose: "rent", priceCents: 150_000 });
    const rent = (await findProperty(db, id))?.offers.find((o) => o.purpose === "rent");
    if (rent) await publishOffer(db, id, rent.id);

    const [listing] = await listPublishedListings(db, { acceptsFinancing: true });
    expect(listing?.offers.map((o) => o.purpose)).toEqual(["sale"]);
    expect(listing?.featured.terms.conditions).toEqual(["acceptsFinancing"]);
    const [property] = await db.select().from(properties).where(eq(properties.id, id));
    expect(property).toBeDefined();
  });
});
