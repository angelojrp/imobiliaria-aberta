import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  publishOffer,
  setOfferAvailability,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import { type PropertyInput, parseProperty } from "../src/catalog/forms.js";
import { appSettings, propertyPhotos } from "../src/db/schema.js";
import { serializeJsonLd, truncateText } from "../src/seo/listing.js";
import { buildRobots, buildSitemap, SITEMAP_MAX_URLS } from "../src/seo/sitemap.js";
import { identityRows, parseSearchConsoleCode, SITE_KEYS } from "../src/site/settings.js";
import { browse, csrfToken, loginWithLink, type SeededUsers, seedUsers } from "./auth-helpers.js";
import {
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  TEST_BASE_URL,
} from "./helpers.js";

const base: PropertyInput = {
  type: "house",
  title: "Casa com quintal no Centro",
  description:
    "Casa térrea com quintal arborizado, a duas quadras da praia e do comércio, com varanda, churrasqueira e muito espaço para a família.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 2,
  builtArea: 120,
  landArea: 300,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  neighborhoodId: null,
  reference: "Rua das Flores",
  latitude: "-16.286100",
  longitude: "-39.024700",
  locationPrecision: "point",
};

const CODE = "abcDEF0123456789_-abcDEF0123456789_-xyz";

describe("mapa do site, robots e dados estruturados", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
      ]);
  });

  /** Imóvel com a oferta de venda publicada e uma foto. */
  async function seed(
    {
      neighborhood = "Centro",
      ...property
    }: Partial<PropertyInput> & { neighborhood?: string } = {},
    publish = true,
  ) {
    // Bairro da lista do dono (#176), pelo nome.
    const neighborhoodId = await seedNeighborhood(db, neighborhood);
    const id = await createListing(
      db,
      { ...base, neighborhoodId, ...property },
      { purpose: "sale", priceCents: 45_000_000 },
    );
    const offers = (await findProperty(db, id))?.offers ?? [];
    if (publish) for (const offer of offers) await publishOffer(db, id, offer.id);
    const now = new Date();
    await db.insert(propertyPhotos).values({
      id: randomUUID(),
      propertyId: id,
      storageKey: `${randomUUID()}.jpg`,
      format: "jpeg" as const,
      width: 2000,
      height: 1500,
      byteSize: 1000,
      position: 1,
      createdAt: now,
      updatedAt: now,
    });
    return { id, offers };
  }

  const sitemapLocs = (xml: string) => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);

  function jsonLdOf(html: string): { raw: string; data: Record<string, unknown> } {
    const match = html.match(/<script type="application\/ld\+json">([^<]*)<\/script>/);
    if (!match?.[1]) throw new Error("Página sem JSON-LD.");
    return { raw: match[1], data: JSON.parse(match[1]) };
  }

  describe("/sitemap.xml", () => {
    it("lista início, buscas, páginas institucionais e só as ofertas publicadas e disponíveis", async () => {
      const live = await seed({ title: "Casa no ar" });
      const draft = await seed({ title: "Casa em rascunho" }, false);
      const withdrawn = await seed({ title: "Casa retirada" });
      for (const offer of withdrawn.offers) await withdrawOffer(db, withdrawn.id, offer.id);
      const unavailable = await seed({ title: "Casa vendida" });
      for (const offer of unavailable.offers) {
        await setOfferAvailability(db, unavailable.id, offer.id, false);
      }

      const response = await app.inject({ url: "/sitemap.xml" });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toBe("application/xml; charset=utf-8");
      expect(response.headers["cache-control"]).toBe("no-cache");
      const locs = sitemapLocs(response.body);
      // O bairro do imóvel no ar (que mostra o bairro no anúncio) tem página (#176).
      expect(locs).toEqual([
        `${TEST_BASE_URL}/`,
        `${TEST_BASE_URL}/?finalidade=sale`,
        `${TEST_BASE_URL}/bairros`,
        `${TEST_BASE_URL}/anuncie-seu-imovel`,
        `${TEST_BASE_URL}/contato`,
        `${TEST_BASE_URL}/bairros/centro`,
        `${TEST_BASE_URL}/imoveis/${live.id}`,
      ]);
      for (const hidden of [draft.id, withdrawn.id, unavailable.id]) {
        expect(response.body).not.toContain(hidden);
      }
    });

    it("segue o protocolo: urlset, endereços absolutos e escapados, datas W3C e no máximo 50 mil", async () => {
      await seed();
      await seed({ title: "Outra casa" });
      const { body } = await app.inject({ url: "/sitemap.xml" });
      expect(body.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset')).toBe(true);
      expect(body).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
      expect(body.trimEnd().endsWith("</urlset>")).toBe(true);
      const urls = [...body.matchAll(/<url>(.*?)<\/url>/g)].map((m) => m[1] ?? "");
      expect(urls.length).toBeGreaterThan(0);
      expect(urls.length).toBeLessThanOrEqual(SITEMAP_MAX_URLS);
      for (const url of urls) {
        expect(url).toMatch(/^<loc>https:\/\/[^<]+<\/loc>(<lastmod>[^<]+<\/lastmod>)?$/);
        const lastmod = url.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1];
        if (lastmod) {
          expect(lastmod).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
          expect(Number.isNaN(Date.parse(lastmod))).toBe(false);
        }
      }
      // Todo endereço tem um único lugar no mapa.
      const locs = sitemapLocs(body);
      expect(new Set(locs).size).toBe(locs.length);
    });

    it("escapa os caracteres especiais do XML nos endereços", () => {
      const xml = buildSitemap([{ loc: "https://exemplo.test/?a=1&b=<2>" }]);
      expect(xml).toContain("<loc>https://exemplo.test/?a=1&amp;b=&lt;2&gt;</loc>");
    });

    it("a data do imóvel muda quando a oferta muda, e o imóvel sai ao ficar indisponível", async () => {
      const { id, offers } = await seed();
      const first = (await app.inject({ url: "/sitemap.xml" })).body;
      const lastmodOf = (xml: string) =>
        xml.match(new RegExp(`/imoveis/${id}</loc><lastmod>([^<]+)</lastmod>`))?.[1] ?? "";
      const before = Date.parse(lastmodOf(first));
      expect(before).toBeGreaterThan(0);
      await new Promise((resolve) => setTimeout(resolve, 20));
      for (const offer of offers) await setOfferAvailability(db, id, offer.id, false);
      expect((await app.inject({ url: "/sitemap.xml" })).body).not.toContain(id);
      for (const offer of offers) await setOfferAvailability(db, id, offer.id, true);
      const after = Date.parse(lastmodOf((await app.inject({ url: "/sitemap.xml" })).body));
      expect(after).toBeGreaterThan(before);
    });

    it("sem anúncios, traz só o início e as páginas que existem", async () => {
      const { body } = await app.inject({ url: "/sitemap.xml" });
      expect(sitemapLocs(body)).toEqual([
        `${TEST_BASE_URL}/`,
        `${TEST_BASE_URL}/anuncie-seu-imovel`,
        `${TEST_BASE_URL}/contato`,
      ]);
    });

    it("lista a busca por aluguel só quando há oferta de aluguel no ar", async () => {
      const { id } = await seed();
      await addOffer(db, id, { purpose: "rent", priceCents: 300_000 });
      const rent = (await findProperty(db, id))?.offers.find((o) => o.purpose === "rent");
      expect(sitemapLocs((await app.inject({ url: "/sitemap.xml" })).body)).not.toContain(
        `${TEST_BASE_URL}/?finalidade=rent`,
      );
      if (rent) await publishOffer(db, id, rent.id);
      expect(sitemapLocs((await app.inject({ url: "/sitemap.xml" })).body)).toContain(
        `${TEST_BASE_URL}/?finalidade=rent`,
      );
    });
  });

  describe("/robots.txt", () => {
    it("aponta o mapa e bloqueia painel, entrada e instalador", async () => {
      const response = await app.inject({ url: "/robots.txt" });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toBe("text/plain; charset=utf-8");
      expect(response.body).toBe(
        [
          "User-agent: *",
          "Disallow: /painel",
          "Disallow: /entrar",
          "Disallow: /instalar",
          "Disallow: /whatsapp/",
          "",
          `Sitemap: ${TEST_BASE_URL}/sitemap.xml`,
          "",
        ].join("\n"),
      );
      expect(buildRobots("https://outro.test")).toContain(
        "Sitemap: https://outro.test/sitemap.xml",
      );
    });
  });

  describe("dados estruturados (JSON-LD)", () => {
    it("descreve o imóvel e a oferta com preço, área, quartos, cidade e bairro", async () => {
      const { id } = await seed();
      const rentOffer = await addOffer(db, id, { purpose: "rent", priceCents: 300_000 });
      const rent = (await findProperty(db, id))?.offers.find((o) => o.purpose === "rent");
      expect(rentOffer).toBeDefined();
      if (rent) await publishOffer(db, id, rent.id);
      const page = await app.inject({ url: `/imoveis/${id}` });
      const { data } = jsonLdOf(page.body);
      expect(data["@context"]).toBe("https://schema.org");
      expect(data["@type"]).toEqual(["Product", "SingleFamilyResidence"]);
      expect(data.name).toBe("Casa com quintal no Centro");
      expect(data.url).toBe(`${TEST_BASE_URL}/imoveis/${id}`);
      expect(data.numberOfBedrooms).toBe(3);
      expect(data.numberOfBathroomsTotal).toBe(2);
      expect(data.floorSize).toEqual({ "@type": "QuantitativeValue", value: 120, unitCode: "MTK" });
      expect(data.image).toEqual([
        expect.stringMatching(new RegExp(`^${TEST_BASE_URL}/fotos/[0-9a-f-]{36}-1200\\.jpg$`)),
      ]);
      const offers = data.offers as Record<string, unknown>[];
      expect(offers).toHaveLength(2);
      const sale = offers.find((offer) => offer.price === 450000);
      const lease = offers.find((offer) => offer.price === 3000);
      expect(sale).toMatchObject({
        "@type": "Offer",
        url: `${TEST_BASE_URL}/imoveis/${id}?finalidade=sale`,
        priceCurrency: "BRL",
        availability: "https://schema.org/InStock",
        businessFunction: "http://purl.org/goodrelations/v1#Sell",
        availableAtOrFrom: {
          name: "Centro",
          address: { addressLocality: "Porto Seguro", addressRegion: "BA", addressCountry: "BR" },
        },
      });
      expect(lease).toMatchObject({
        url: `${TEST_BASE_URL}/imoveis/${id}?finalidade=rent`,
        businessFunction: "http://purl.org/goodrelations/v1#LeaseOut",
        priceSpecification: { referenceQuantity: { unitCode: "MON" } },
      });
    });

    it("o endereço de cada oferta não depende do ?finalidade= da requisição", async () => {
      const { id } = await seed();
      await addOffer(db, id, { purpose: "rent", priceCents: 300_000 });
      const rent = (await findProperty(db, id))?.offers.find((o) => o.purpose === "rent");
      if (rent) await publishOffer(db, id, rent.id);
      const urlsOf = async (query: string) => {
        const { data } = jsonLdOf((await app.inject({ url: `/imoveis/${id}${query}` })).body);
        return (data.offers as { url: string; price: number }[])
          .map((offer) => `${offer.price} ${offer.url}`)
          .sort();
      };
      const expected = [
        `3000 ${TEST_BASE_URL}/imoveis/${id}?finalidade=rent`,
        `450000 ${TEST_BASE_URL}/imoveis/${id}?finalidade=sale`,
      ];
      for (const query of ["", "?finalidade=sale", "?finalidade=rent"]) {
        expect(await urlsOf(query)).toEqual(expected);
      }
    });

    it("usa só Product, com as medidas em additionalProperty, para terreno", async () => {
      const { id } = await seed({
        type: "land",
        bedrooms: null,
        bathrooms: null,
        parkingSpaces: null,
        builtArea: null,
        landArea: 450,
      });
      const { data } = jsonLdOf((await app.inject({ url: `/imoveis/${id}` })).body);
      expect(data["@type"]).toBe("Product");
      expect(data.numberOfBedrooms).toBeUndefined();
      expect(data.additionalProperty).toEqual([
        { "@type": "PropertyValue", name: "Área do terreno", value: 450, unitCode: "MTK" },
      ]);
    });

    it("não viola a CSP: bloco de dados, sem script inline executável nem 'unsafe-inline'", async () => {
      const { id } = await seed();
      const page = await app.inject({ url: `/imoveis/${id}` });
      const csp = String(page.headers["content-security-policy"]);
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toContain("unsafe-inline");
      expect(csp).not.toContain("unsafe-eval");
      // Os únicos <script> são o bloco ld+json (dado, que a CSP não executa) e os arquivos do site.
      const scripts = [...page.body.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1] ?? "");
      expect(scripts.length).toBeGreaterThan(1);
      for (const attributes of scripts) {
        expect(attributes).toMatch(/type="application\/ld\+json"|src="\/assets\//);
      }
      expect(scripts.filter((attributes) => attributes.includes("ld+json"))).toHaveLength(1);
    });

    it("um título hostil não fecha o bloco de dados nem vira script", async () => {
      const title = "Casa </script><script>alert(1)</script> & aspas \"'";
      const { id } = await seed({ title });
      const page = await app.inject({ url: `/imoveis/${id}` });
      // Dentro do bloco não há "<", ">" nem "&" soltos: o JSON usa escapes \u00XX.
      const { raw, data } = jsonLdOf(page.body);
      expect(raw).not.toMatch(/[<>&]/);
      expect(data.name).toBe(title);
      // Nenhum elemento <script> novo: só o bloco de dados e os arquivos do site.
      const scripts = [...page.body.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1] ?? "");
      for (const attributes of scripts) {
        if (attributes.length > 0) expect(attributes).toMatch(/ld\+json|src="\/assets\//);
      }
    });

    it("traz as coordenadas só quando o corretor autorizou mostrar o ponto", async () => {
      const exact = await seed({ locationPrecision: "point" });
      const exactPage = (await app.inject({ url: `/imoveis/${exact.id}` })).body;
      const { data } = jsonLdOf(exactPage);
      const place = (data.offers as { availableAtOrFrom: { geo: unknown } }[])[0]
        ?.availableAtOrFrom;
      expect(place?.geo).toEqual({
        "@type": "GeoCoordinates",
        latitude: -16.2861,
        longitude: -39.0247,
      });
    });

    it.each(["city", "neighborhood", "reference"] as const)(
      "não traz nenhuma coordenada com a localização aproximada (%s)",
      async (locationPrecision) => {
        const { id } = await seed({ locationPrecision });
        const page = (await app.inject({ url: `/imoveis/${id}` })).body;
        const { raw } = jsonLdOf(page);
        expect(raw).not.toContain("geo");
        expect(raw).not.toContain("GeoCoordinates");
        expect(raw).not.toContain("latitude");
        expect(raw).not.toContain("-16.2861");
        expect(raw).not.toContain("-39.0247");
        // O bairro só sai quando autorizado.
        expect(raw.includes('"name":"Centro"')).toBe(locationPrecision !== "city");
        // E o sitemap nunca leva localização.
        expect((await app.inject({ url: "/sitemap.xml" })).body).not.toContain("-16.2861");
      },
    );

    it("a página de um imóvel fora do ar não traz dados estruturados", async () => {
      const { id, offers } = await seed();
      for (const offer of offers) await withdrawOffer(db, id, offer.id);
      const page = await app.inject({ url: `/imoveis/${id}` });
      expect(page.statusCode).toBe(410);
      expect(page.body).not.toContain("ld+json");
    });
  });

  describe("título e descrição do anúncio", () => {
    it("gera do título, do preço e dos dados quando o corretor não escreveu", async () => {
      const { id } = await seed();
      const page = (await app.inject({ url: `/imoveis/${id}` })).body.replace(/ /g, " ");
      expect(page).toContain(
        "<title>Casa com quintal no Centro · R$ 450.000,00 · Imobiliária Exemplo</title>",
      );
      expect(page).toContain(
        '<meta name="description" content="Casa à venda por R$ 450.000,00. 3 quartos · 2 banheiros · 2 vagas · 120 m² · 300 m² de terreno · Centro, Porto Seguro – BA."/>',
      );
    });

    it("limita a descrição gerada a 160 caracteres", async () => {
      const { id } = await seed({
        neighborhood: "Bairro com um nome bastante comprido para o teste",
      });
      const page = (await app.inject({ url: `/imoveis/${id}` })).body;
      const description = page.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? "";
      expect(description.length).toBeLessThanOrEqual(160);
      expect(description.endsWith("…")).toBe(true);
    });

    it("usa o título e a descrição que o corretor escreveu", async () => {
      const { id } = await seed({
        seoTitle: "Casa perto da praia em Porto Seguro",
        seoDescription: "Três quartos e quintal, a duas quadras do mar.",
      });
      const page = (await app.inject({ url: `/imoveis/${id}` })).body;
      expect(page).toContain("<title>Casa perto da praia em Porto Seguro</title>");
      expect(page).toContain(
        '<meta name="description" content="Três quartos e quintal, a duas quadras do mar."/>',
      );
      const { data } = jsonLdOf(page);
      expect(data.description).toBe("Três quartos e quintal, a duas quadras do mar.");
    });

    it("o corretor edita pelo formulário do painel, com limite de tamanho", async () => {
      const { id } = await seed();
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const form = await browse(app, owner, { url: `/painel/imoveis/${id}/dados` });
      expect(form.body).toContain('name="seoTitle"');
      expect(form.body).toContain('name="seoDescription"');
      const csrf = await csrfToken(app, owner, `/painel/imoveis/${id}/dados`);
      const values = {
        _csrf: csrf,
        type: "house",
        title: "Casa com quintal no Centro",
        description: base.description,
        bedrooms: "3",
        state: "BA",
        cityCode: "2925303",
        locationPrecision: "city",
      };
      const tooLong = await browse(app, owner, {
        method: "POST",
        url: `/painel/imoveis/${id}/dados`,
        form: { ...values, seoTitle: "t".repeat(71) },
      });
      expect(tooLong.statusCode).toBe(400);
      expect(tooLong.body).toContain("O título para o Google pode ter até 70 caracteres.");
      const saved = await browse(app, owner, {
        method: "POST",
        url: `/painel/imoveis/${id}/dados`,
        form: {
          ...values,
          seoTitle: "Casa à venda em Porto Seguro",
          seoDescription: "Texto curto.",
        },
      });
      expect(saved.statusCode).toBe(303);
      expect((await app.inject({ url: `/imoveis/${id}` })).body).toContain(
        "<title>Casa à venda em Porto Seguro</title>",
      );
    });

    it("valida os limites no formulário", () => {
      const body = {
        type: "house",
        title: "Casa com quintal",
        state: "BA",
        cityCode: "2925303",
        locationPrecision: "city",
        seoTitle: "x".repeat(71),
        seoDescription: "y".repeat(161),
      };
      const result = parseProperty(body, {
        ibgeCode: 2925303,
        name: "Porto Seguro",
        stateCode: "BA",
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(Object.keys(result.errors).sort()).toEqual(["seoDescription", "seoTitle"]);
      }
    });
  });

  describe("verificação do Search Console", () => {
    it("o código salvo no painel aparece na página inicial, e só nela", async () => {
      await seed();
      const owner = await loginWithLink(app, mailer, users.owner.email);
      expect((await app.inject({ url: "/" })).body).not.toContain("google-site-verification");
      const csrf = await csrfToken(app, owner, "/painel/google");
      const saved = await browse(app, owner, {
        method: "POST",
        url: "/painel/google",
        form: { _csrf: csrf, code: CODE },
      });
      expect(saved.statusCode).toBe(303);
      expect(saved.headers.location).toBe("/painel/google?aviso=codigo-salvo");
      const home = await app.inject({ url: "/" });
      expect(home.body).toContain(`<meta name="google-site-verification" content="${CODE}"/>`);
      // Busca com filtros e páginas internas não levam a meta.
      expect((await app.inject({ url: "/?finalidade=sale" })).body).not.toContain(
        "google-site-verification",
      );
      expect((await app.inject({ url: "/contato" })).body).not.toContain(
        "google-site-verification",
      );
      const screen = await browse(app, owner, { url: "/painel/google" });
      expect(screen.body).toContain(`value="${CODE}"`);
      expect(screen.body).toContain("Código de verificação no site");
    });

    it("aceita a tag meta inteira e remove com o campo em branco", async () => {
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const csrf = await csrfToken(app, owner, "/painel/google");
      const tag = `<meta name="google-site-verification" content="${CODE}" />`;
      await browse(app, owner, {
        method: "POST",
        url: "/painel/google",
        form: { _csrf: csrf, code: tag },
      });
      expect((await app.inject({ url: "/" })).body).toContain(`content="${CODE}"`);
      const removed = await browse(app, owner, {
        method: "POST",
        url: "/painel/google",
        form: { _csrf: csrf, code: "  " },
      });
      expect(removed.headers.location).toBe("/painel/google?aviso=codigo-removido");
      expect((await app.inject({ url: "/" })).body).not.toContain("google-site-verification");
    });

    it("recusa um código inválido sem gravar nada", async () => {
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const csrf = await csrfToken(app, owner, "/painel/google");
      const bad = await browse(app, owner, {
        method: "POST",
        url: "/painel/google",
        form: { _csrf: csrf, code: '"><script>alert(1)</script>' },
      });
      expect(bad.statusCode).toBe(400);
      expect(bad.body).toContain("Nada foi salvo.");
      // O valor devolvido ao campo não escapa do atributo: a aspa vira entidade.
      expect(bad.body).not.toContain('"><script>alert(1)');
      expect(bad.body).toContain('value="&#34;>');
      expect(await db.select().from(appSettings)).not.toContainEqual(
        expect.objectContaining({ key: SITE_KEYS.searchConsole }),
      );
    });

    it("um valor estranho gravado no banco não chega ao HTML", async () => {
      await db.insert(appSettings).values({ key: SITE_KEYS.searchConsole, value: '"><b>x' });
      expect((await app.inject({ url: "/" })).body).not.toContain("google-site-verification");
    });

    it("lê o código nos formatos aceitos", () => {
      expect(parseSearchConsoleCode(CODE)).toBe(CODE);
      expect(parseSearchConsoleCode(`google-site-verification=${CODE}`)).toBe(CODE);
      expect(parseSearchConsoleCode(`<meta content='${CODE}' name="x">`)).toBe(CODE);
      expect(parseSearchConsoleCode("curto")).toBeUndefined();
      expect(parseSearchConsoleCode("a".repeat(101))).toBeUndefined();
      expect(parseSearchConsoleCode(undefined)).toBeUndefined();
    });
  });

  describe("tela Aparecer no Google", () => {
    it("mostra a situação, o endereço do mapa e os anúncios com descrição curta", async () => {
      await seed({ title: "Casa completa" });
      await seed({ title: "Casa sem texto", description: "Curta." });
      await seed({ title: "Rascunho curto", description: "" }, false);
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const screen = await browse(app, owner, { url: "/painel/google" });
      expect(screen.statusCode).toBe(200);
      expect(screen.body).toContain("Mapa do site publicado");
      expect(screen.body).toContain(`value="${TEST_BASE_URL}/sitemap.xml"`);
      expect(screen.body).toContain("1 anúncio com descrição curta");
      expect(screen.body).toContain("Casa sem texto");
      expect(screen.body).not.toContain("Rascunho curto");
      expect(screen.body).toContain("Sem código de verificação");
      expect(screen.body).toContain('href="/painel/google" aria-current="page"');
      expect(screen.body).toContain("/assets/copiar.js");
    });

    it("avisa quando não há anúncio publicado", async () => {
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const screen = await browse(app, owner, { url: "/painel/google" });
      expect(screen.body).toContain("Nenhum anúncio publicado");
    });

    it("é só do dono, e exige sessão e CSRF", async () => {
      const assistant = await loginWithLink(app, mailer, users.assistant.email);
      expect((await browse(app, assistant, { url: "/painel/google" })).statusCode).toBe(403);
      expect(
        (
          await browse(app, assistant, {
            method: "POST",
            url: "/painel/google",
            form: { code: CODE },
          })
        ).statusCode,
      ).toBe(403);
      expect((await app.inject({ url: "/painel/google" })).statusCode).toBe(303);
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const noCsrf = await browse(app, owner, {
        method: "POST",
        url: "/painel/google",
        form: { code: CODE },
      });
      expect(noCsrf.statusCode).toBe(403);
      // O menu do assistente não mostra a tela.
      const home = (await browse(app, assistant, { url: "/painel" })).body;
      expect(home).not.toContain('href="/painel/google"');
    });
  });

  describe("funções de texto", () => {
    it("corta na última palavra inteira, com reticências", () => {
      expect(truncateText("curto", 10)).toBe("curto");
      expect(truncateText("uma frase bem comprida demais", 15)).toBe("uma frase bem…");
      expect(truncateText("a".repeat(40), 10)).toBe(`${"a".repeat(9)}…`);
    });

    it("serializa o JSON-LD sem os caracteres que fecham o bloco", () => {
      const separators = String.fromCharCode(0x2028, 0x2029);
      const value = { a: `</script><!-- & ${separators} >` };
      const text = serializeJsonLd(value);
      for (const char of ["<", ">", "&", ...separators]) expect(text).not.toContain(char);
      expect(JSON.parse(text)).toEqual(value);
    });
  });
});
