import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  publishOffer,
  setOfferAvailability,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import type { OfferPurpose } from "../src/catalog/model.js";
import { propertyPhotos } from "../src/db/schema.js";
import { createTestApp, resetCatalogData, seedNeighborhood, TEST_BASE_URL } from "./helpers.js";

const base: PropertyInput = {
  type: "house",
  title: "",
  description: "",
  bedrooms: null,
  bathrooms: null,
  parkingSpaces: null,
  builtArea: null,
  landArea: null,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  neighborhoodId: null,
  reference: "",
  latitude: null,
  longitude: null,
  locationPrecision: "city",
};

describe("busca no catálogo público", async () => {
  const { app, db } = await createTestApp();

  /** Cadastra um imóvel com uma oferta e a publica (ou não). Retorna os ids. */
  async function seed(
    {
      neighborhood,
      ...property
    }: Partial<PropertyInput> & { title: string; neighborhood?: string },
    purpose: OfferPurpose = "sale",
    publish = true,
  ) {
    const input = { ...base, ...property };
    // Bairro da lista do dono (#176), pelo nome.
    if (neighborhood) {
      input.neighborhoodId = await seedNeighborhood(db, neighborhood, { cityCode: input.cityCode });
    }
    const id = await createListing(db, input, { purpose, priceCents: 100_000 });
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("oferta não criada");
    if (publish) await publishOffer(db, id, offer.id);
    return { id, offerId: offer.id };
  }

  beforeAll(async () => {
    await resetCatalogData(db);
    const house = await seed({
      title: "Casa Arraial",
      neighborhood: "Arraial d'Ajuda",
      locationPrecision: "neighborhood",
    });
    await addOffer(db, house.id, { purpose: "rent", priceCents: 300_000 });
    const rent = (await findProperty(db, house.id))?.offers.find((o) => o.purpose === "rent");
    if (rent) await publishOffer(db, house.id, rent.id);

    await seed({ title: "Apartamento Centro", type: "apartment", cityCode: 2910727 }, "rent");
    await seed({
      title: "Terreno Escondido",
      type: "land",
      neighborhood: "Trancoso",
      locationPrecision: "city",
    });
    // A referência só entra na busca quando a precisão a mostra no anúncio.
    for (const [title, locationPrecision] of [
      ["Terreno Quadra Pública", "reference"],
      ["Terreno Quadra com Ponto", "point"],
      ["Terreno Quadra Bairro", "neighborhood"],
      ["Terreno Quadra Município", "city"],
    ] as const) {
      await seed({
        title,
        type: "land",
        cityCode: 2925501, // Prado (BA)
        neighborhood: "Novo Prado",
        reference: `Quadra 3, lote 50% ${locationPrecision}_x`,
        latitude: "-17.3400",
        longitude: "-39.2200",
        locationPrecision,
      });
    }
    await seed({ title: "Casa Rascunho" }, "sale", false);
    const unavailable = await seed({ title: "Casa Indisponível" });
    await setOfferAvailability(db, unavailable.id, unavailable.offerId, false);
  });
  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  const search = (url: string) => app.inject({ method: "GET", url });
  const titles = (body: string) =>
    [...body.matchAll(/<a class="card-link" href="[^"]*">([^<]*)<\/a>/g)].map((m) => m[1]);

  it("sem filtros, lista cada imóvel uma vez, só com ofertas publicadas e disponíveis", async () => {
    const response = await search("/");
    expect(response.statusCode).toBe(200);
    expect(titles(response.body).sort()).toEqual([
      "Apartamento Centro",
      "Casa Arraial",
      "Terreno Escondido",
      "Terreno Quadra Bairro",
      "Terreno Quadra Município",
      "Terreno Quadra Pública",
      "Terreno Quadra com Ponto",
    ]);
    // A casa à venda e para alugar aparece uma vez, com os dois preços: em destaque, o da
    // oferta publicada mais recente (o aluguel); a venda vem como "também".
    const body = response.body.replace(/\s/g, " ");
    expect(body).toContain('<span>R$ 3.000,00</span><span class="per">/mês</span>');
    expect(body).toContain("Também à venda · R$ 1.000,00");
    expect(response.body).not.toContain("Limpar filtros");
  });

  it("filtra por finalidade e destaca o preço dela no cartão e na página", async () => {
    const response = await search("/?finalidade=rent");
    expect(titles(response.body).sort()).toEqual(["Apartamento Centro", "Casa Arraial"]);
    // Na casa, o preço em destaque é o do aluguel, e a venda vem como "também".
    const body = response.body.replace(/\s/g, " ");
    expect(body).toContain('<span>R$ 3.000,00</span><span class="per">/mês</span>');
    expect(body).toContain("Também à venda · R$ 1.000,00");
    expect(response.body).toMatch(/href="\/imoveis\/[0-9a-f-]{36}\?finalidade=rent">Casa Arraial</);
    expect(response.body).toContain('value="rent" checked');
    expect(response.body).toContain("2 imóveis encontrados.");
  });

  it("filtra por tipo", async () => {
    const response = await search("/?tipo=apartment");
    expect(titles(response.body)).toEqual(["Apartamento Centro"]);
    expect(response.body).toContain("1 imóvel encontrado.");
  });

  it("filtra por município ou bairro, sem diferença de acento e maiúscula", async () => {
    expect(titles((await search("/?local=eunapolis")).body)).toEqual(["Apartamento Centro"]);
    expect(titles((await search("/?local=ARRAIAL%20D%27AJUDA")).body)).toEqual(["Casa Arraial"]);
    const porto = await search("/?local=%20porto%20%20seguro%20");
    expect(titles(porto.body).sort()).toEqual(["Casa Arraial", "Terreno Escondido"]);
    expect(porto.body).toContain('value="porto seguro"');
  });

  it("não encontra pelo bairro que o anúncio não mostra", async () => {
    const response = await search("/?local=Trancoso");
    expect(titles(response.body)).toEqual([]);
    expect(response.body).toContain("Nenhum imóvel encontrado com esses filtros.");
  });

  it("filtra pela referência quando a precisão a mostra no anúncio", async () => {
    const response = await search("/?local=QUADRA%20%203");
    expect(titles(response.body).sort()).toEqual([
      "Terreno Quadra Pública",
      "Terreno Quadra com Ponto",
    ]);
    expect(response.body).toContain("2 imóveis encontrados.");
  });

  it("não encontra pela referência que o anúncio não mostra", async () => {
    for (const query of ["neighborhood", "city"]) {
      expect(titles((await search(`/?local=${query}_x`)).body)).toEqual([]);
    }
    expect(titles((await search("/?local=lote")).body).sort()).toEqual([
      "Terreno Quadra Pública",
      "Terreno Quadra com Ponto",
    ]);
  });

  it("trata % e _ da busca como texto", async () => {
    expect(titles((await search("/?local=50%25%20reference_x")).body)).toEqual([
      "Terreno Quadra Pública",
    ]);
    expect(titles((await search("/?local=quadra_3")).body)).toEqual([]);
    expect(titles((await search("/?local=quadra%25lote")).body)).toEqual([]);
  });

  it("combina os filtros", async () => {
    const response = await search("/?finalidade=sale&tipo=house&local=porto");
    expect(titles(response.body)).toEqual(["Casa Arraial"]);
    expect(response.body).toContain('<span class="chip chip-solid">À venda</span>');
    expect(response.body).toContain('<a href="/" class="btn btn-ghost btn-sm">Limpar filtros</a>');
  });

  it("informa quando não há resultado e oferece limpar os filtros", async () => {
    const response = await search("/?finalidade=rent&tipo=land");
    expect(response.statusCode).toBe(200);
    expect(titles(response.body)).toEqual([]);
    expect(response.body).toContain("Nenhum imóvel encontrado com esses filtros.");
    expect(response.body).toContain('<a href="/" class="btn btn-ghost btn-sm">Limpar filtros</a>');
  });

  it("não encontra ofertas em rascunho ou indisponíveis", async () => {
    const body = (await search("/?finalidade=sale&tipo=house&local=porto")).body;
    expect(body).not.toContain("Casa Rascunho");
    expect(body).not.toContain("Casa Indisponível");
  });

  it("mostra o título da busca e um link para tirar cada filtro", async () => {
    const response = await search("/?finalidade=sale&tipo=house");
    expect(response.body).toContain("<h1>Casas à venda</h1>");
    expect(response.body).toContain("<title>Casas à venda · ");
    expect(response.body).toContain(
      '<a class="chip chip-x" href="/?tipo=house" aria-label="Remover filtro À venda">',
    );
    expect(response.body).toContain(
      '<a class="chip chip-x" href="/?finalidade=sale" aria-label="Remover filtro Casa">',
    );
    // Com uma página só, o menu traz Imóveis e a Área do corretor (#90).
    expect(response.body).toContain('href="/painel" rel="nofollow">Área do corretor</a>');
  });

  it("sem filtros, mostra a chamada, a busca e os atalhos por tipo", async () => {
    const response = await search("/");
    expect(response.body).toContain('role="search"');
    expect(response.body).toContain('<h2 id="recentes">Imóveis recentes</h2>');
    expect(response.body).toContain('href="/?tipo=house"');
    expect(response.body).toContain('href="/?tipo=apartment"');
  });

  it("Mais filtros começa aberto só quando um filtro de dentro está ativo (#256)", async () => {
    for (const url of ["/", "/?finalidade=sale", "/?local=Centro"]) {
      const { body } = await search(url);
      expect(body).toContain('<details class="more">');
    }
    for (const filter of ["tipo=house", "preco=450.000", "financiamento=1", "animais=1"]) {
      const { body } = await search(`/?local=Centro&${filter}`);
      expect(body).toContain('<details class="more" open>');
    }
  });

  it("uma busca só por página, com os mesmos campos no celular e no computador (#256)", async () => {
    for (const url of ["/", "/?finalidade=sale"]) {
      const { body } = await search(url);
      expect(body.match(/role="search"/g)).toHaveLength(1);
      for (const name of ["tipo", "local", "preco", "financiamento", "animais"]) {
        expect(body.match(new RegExp(` name="${name}"`, "g"))).toHaveLength(1);
      }
    }
  });

  it("campos vazios do formulário equivalem a sem filtro", async () => {
    const response = await search("/?finalidade=&tipo=&local=");
    expect(titles(response.body)).toHaveLength(7);
    expect(response.body).not.toContain("Limpar filtros");
  });

  it("recusa filtro desconhecido com 400, sem refletir o valor", async () => {
    for (const url of [
      "/?tipo=castelo%3Cb%3E",
      "/?finalidade=troca",
      `/?local=${"a".repeat(101)}`,
    ]) {
      const response = await search(url);
      expect(response.statusCode).toBe(400);
      expect(response.headers["content-type"]).toContain("text/html");
      expect(response.body).toContain("A busca tem um filtro inválido.");
      expect(response.body).not.toContain("castelo");
      expect(titles(response.body)).toEqual([]);
    }
  });

  it("escapa o texto buscado no formulário", async () => {
    const response = await search("/?local=%22%3E%3Cscript%3E");
    expect(response.statusCode).toBe(200);
    // As aspas saem escapadas: o texto não fecha o atributo value.
    expect(response.body).toContain('value="&#34;><script>"');
    expect(response.body).not.toContain('value="">');
  });

  describe("páginas (#274)", () => {
    const order: (string | undefined)[] = [];
    beforeAll(async () => {
      // 7 imóveis do começo + 19 = 26: três páginas.
      for (let index = 1; index <= 19; index++) {
        const title = `Sítio ${String(index).padStart(2, "0")}`;
        const { id } = await seed({ title, type: "rural" });
        // O primeiro e mais antigo é o único com foto.
        if (index === 1) {
          await db.insert(propertyPhotos).values({
            id: randomUUID(),
            propertyId: id,
            storageKey: randomUUID(),
            format: "jpeg",
            width: 1200,
            height: 800,
            byteSize: 1,
            position: 1,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
      }
      for (const page of ["/", "/?pagina=2", "/?pagina=3"]) {
        order.push(...titles((await search(page)).body));
      }
    });

    it("divide a home em páginas de 12, sem repetir nem perder imóvel", async () => {
      expect(order).toHaveLength(26);
      expect(new Set(order).size).toBe(26);
      const first = (await search("/")).body;
      expect(titles(first)).toHaveLength(12);
      expect(first).toContain('href="/?pagina=2#lista" rel="next"');
      expect(first).not.toContain('rel="prev"');
      expect(first).toContain("1 de 3");
      const last = (await search("/?pagina=3")).body;
      expect(titles(last)).toHaveLength(2);
      expect(last).toContain('href="/?pagina=2#lista" rel="prev"');
      expect(last).not.toContain('rel="next"');
      expect((await search("/?pagina=2")).body).toContain('href="/#lista" rel="prev"');
    });

    it("anúncio sem foto vem depois dos que têm", () => {
      expect(order[0]).toBe("Sítio 01");
    });

    it("a página mantém os filtros, e trocar um filtro volta à primeira", async () => {
      const { body } = await search("/?tipo=rural&pagina=2");
      expect(titles(body)).toHaveLength(7);
      expect(body).toContain("19 imóveis encontrados.");
      expect(body).toContain('href="/?tipo=rural#lista" rel="prev"');
      expect(body).not.toContain('name="pagina"');
      expect(body).toContain('<a class="chip chip-x" href="/" aria-label="Remover filtro ');
    });

    it("cada página tem canônico e título próprios; o mapa do site não muda", async () => {
      const canonical = (body: string) => /rel="canonical" href="([^"]*)"/.exec(body)?.[1];
      const home = (await search("/?pagina=1")).body;
      expect(canonical(home)).toBe(`${TEST_BASE_URL}/`);
      const second = (await search("/?pagina=2")).body;
      expect(canonical(second)).toBe(`${TEST_BASE_URL}/?pagina=2`);
      expect(second).toContain("<title>Imóveis à venda e para alugar, página 2 · ");
      expect((await search("/sitemap.xml")).body).not.toContain("pagina=");
    });

    it("página além da última leva à última; valor inválido responde 400", async () => {
      const beyond = await search("/?tipo=rural&pagina=9");
      expect(beyond.statusCode).toBe(302);
      expect(beyond.headers.location).toBe("/?tipo=rural&pagina=2");
      expect((await search("/?tipo=apartment&pagina=2")).headers.location).toBe("/?tipo=apartment");
      for (const page of ["0", "-1", "abc"]) {
        expect((await search(`/?pagina=${page}`)).statusCode).toBe(400);
      }
    });
  });
});
