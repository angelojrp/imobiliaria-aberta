import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseAlertCarry, unsavedFilterLabels } from "../src/alerts/model.js";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import type { OfferPurpose } from "../src/catalog/model.js";
import { listNeighborhoods } from "../src/catalog/neighborhoods.js";
import { signFormStamp } from "../src/contacts/form-guard.js";
import { browse, CookieJar, csrfFrom } from "./auth-helpers.js";
import { createTestApp, resetCatalogData, seedNeighborhood, termFrom } from "./helpers.js";

const base: PropertyInput = {
  type: "apartment",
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
  locationPrecision: "neighborhood",
};

/** Filtros da busca: quartos, vagas, faixa de preço, vários bairros e ordem (#235). */
describe("filtros e ordem da busca (#235)", async () => {
  const { app, db, config } = await createTestApp();
  const slugs: Record<string, string> = {};

  async function seed(
    title: string,
    options: {
      bedrooms?: number | null;
      parking?: number | null;
      priceCents: number;
      neighborhood?: string;
      precision?: PropertyInput["locationPrecision"];
      purpose?: OfferPurpose;
    },
  ) {
    const input: PropertyInput = {
      ...base,
      title,
      bedrooms: options.bedrooms ?? null,
      parkingSpaces: options.parking ?? null,
      locationPrecision: options.precision ?? "neighborhood",
    };
    if (options.neighborhood)
      input.neighborhoodId = await seedNeighborhood(db, options.neighborhood);
    const id = await createListing(db, input, {
      purpose: options.purpose ?? "sale",
      priceCents: options.priceCents,
    });
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("oferta não criada");
    await publishOffer(db, id, offer.id);
    return id;
  }

  beforeAll(async () => {
    await resetCatalogData(db);
    await seed("Apto Dois Quartos", {
      bedrooms: 2,
      parking: 1,
      priceCents: 30_000_000,
      neighborhood: "Centro",
    });
    await seed("Apto Três Quartos", {
      bedrooms: 3,
      parking: 2,
      priceCents: 50_000_000,
      neighborhood: "Pituba",
    });
    await seed("Apto Sem Dados", { priceCents: 15_000_000, neighborhood: "Centro" });
    await seed("Apto Um Quarto", {
      bedrooms: 1,
      parking: 0,
      priceCents: 70_000_000,
      neighborhood: "Barra",
      // Com a precisão do município, o anúncio não mostra o bairro: a busca por bairro não o acha.
      precision: "city",
    });
    for (const item of await listNeighborhoods(db)) slugs[item.name] = item.slug;
  });
  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  const search = (url: string) => app.inject({ method: "GET", url });
  const titles = (body: string) =>
    [...body.matchAll(/<a class="card-link" href="[^"]*">([^<]*)<\/a>/g)].map((m) => m[1]);

  describe("quartos e vagas", () => {
    it("mostra só os imóveis com quartos a partir do mínimo, e some o que não informa", async () => {
      const response = await search("/?quartos=2");
      expect(response.statusCode).toBe(200);
      expect(titles(response.body).sort()).toEqual(["Apto Dois Quartos", "Apto Três Quartos"]);
      expect(titles((await search("/?quartos=3")).body)).toEqual(["Apto Três Quartos"]);
      expect(titles((await search("/?quartos=1")).body)).toHaveLength(3);
      expect(response.body).toContain("2+ quartos");
    });

    it("filtra por vagas, e vaga 0 ou não informada não passa", async () => {
      expect(titles((await search("/?vagas=1")).body).sort()).toEqual([
        "Apto Dois Quartos",
        "Apto Três Quartos",
      ]);
      expect(titles((await search("/?vagas=2")).body)).toEqual(["Apto Três Quartos"]);
      expect((await search("/?vagas=1")).body).toContain("1+ vaga");
    });

    it("combina quartos, vagas e os outros filtros", async () => {
      expect(titles((await search("/?quartos=2&vagas=2")).body)).toEqual(["Apto Três Quartos"]);
      expect(titles((await search("/?quartos=2&tipo=house")).body)).toEqual([]);
    });

    it("mostra os campos, com o valor escolhido, e deixa 'Mais filtros' aberto", async () => {
      const { body } = await search("/?quartos=3&vagas=2");
      expect(body).toContain('<select class="select" id="busca-quartos" name="quartos">');
      expect(body).toContain('<option value="3" selected>3+</option>');
      expect(body).toContain('<option value="2" selected>2+</option>');
      expect(body).toContain('<details class="more" open>');
      // Cada campo aparece uma vez: a mesma busca no celular e no computador.
      for (const name of ["quartos", "vagas", "preco_min", "preco"]) {
        expect(body.match(new RegExp(` name="${name}"`, "g"))).toHaveLength(1);
      }
    });

    it("o chip tira só o seu filtro", async () => {
      const { body } = await search("/?quartos=2&vagas=1&tipo=apartment");
      expect(body).toContain(
        '<a class="chip chip-x" href="/?tipo=apartment&vagas=1" aria-label="Remover filtro 2+ quartos">',
      );
    });

    it("recusa valor inválido com 400", async () => {
      for (const url of [
        "/?quartos=0",
        "/?quartos=abc",
        "/?vagas=-1",
        "/?quartos=21",
        "/?vagas=1.5",
      ]) {
        const response = await search(url);
        expect(response.statusCode, url).toBe(400);
        expect(response.body).toContain("A busca tem um filtro inválido.");
      }
    });
  });

  describe("faixa de preço", () => {
    it("filtra por preço a partir de, e com o até forma a faixa", async () => {
      expect(titles((await search("/?preco_min=400.000")).body).sort()).toEqual([
        "Apto Três Quartos",
        "Apto Um Quarto",
      ]);
      const range = await search("/?preco_min=200.000&preco=600.000");
      expect(titles(range.body).sort()).toEqual(["Apto Dois Quartos", "Apto Três Quartos"]);
      expect(range.body).toContain("A partir de R$");
      expect(range.body).toContain("Até R$");
      // Os limites valem inclusive.
      expect(titles((await search("/?preco_min=300.000&preco=300.000")).body)).toEqual([
        "Apto Dois Quartos",
      ]);
    });

    it("preço mínimo maior que o máximo mostra uma mensagem clara, sem lista", async () => {
      const response = await search("/?preco_min=600.000&preco=200.000");
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain(
        "O preço a partir de é maior que o preço até. Ajuste os valores e busque de novo.",
      );
      expect(response.body).toContain('role="alert"');
      expect(titles(response.body)).toEqual([]);
      // O formulário volta com o que foi digitado e os campos marcados como inválidos.
      expect(response.body).toContain('value="600.000"');
      expect(response.body).toContain('value="200.000"');
      expect(response.body).toContain('aria-describedby="busca-preco-erro"');
      expect(response.body).not.toContain("A busca tem um filtro inválido.");
    });

    it("recusa preço mínimo inválido", async () => {
      for (const url of ["/?preco_min=abc", "/?preco_min=0"]) {
        expect((await search(url)).statusCode, url).toBe(400);
      }
    });

    it("link antigo, só com preço até, continua igual", async () => {
      const response = await search("/?preco=450.000");
      expect(response.statusCode).toBe(200);
      expect(titles(response.body).sort()).toEqual(["Apto Dois Quartos", "Apto Sem Dados"]);
    });
  });

  describe("vários bairros", () => {
    it("aceita mais de um bairro e mostra um chip para cada um", async () => {
      const url = `/?bairro=${slugs.Centro}&bairro=${slugs.Pituba}`;
      const response = await search(url);
      expect(response.statusCode).toBe(200);
      expect(titles(response.body).sort()).toEqual([
        "Apto Dois Quartos",
        "Apto Sem Dados",
        "Apto Três Quartos",
      ]);
      expect(response.body).toContain("<h1>Imóveis à venda e para alugar em Centro e Pituba</h1>");
      // Tirar um bairro deixa o outro.
      expect(response.body).toContain(
        `<a class="chip chip-x" href="/?bairro=${slugs.Pituba}" aria-label="Remover filtro Centro">`,
      );
      expect(response.body).toContain(
        `<a class="chip chip-x" href="/?bairro=${slugs.Centro}" aria-label="Remover filtro Pituba">`,
      );
    });

    it("link de um bairro só (página do bairro, alerta) continua valendo", async () => {
      const response = await search(`/?bairro=${slugs.Pituba}`);
      expect(titles(response.body)).toEqual(["Apto Três Quartos"]);
      expect(response.body).toContain("Imóveis à venda e para alugar em Pituba");
    });

    it("lista os bairros como caixas de marcação, com os escolhidos marcados", async () => {
      const { body } = await search(`/?bairro=${slugs.Pituba}`);
      expect(body).toContain('<legend class="label">Bairros</legend>');
      expect(body).toContain(
        `<input type="checkbox" name="bairro" value="${slugs.Pituba}" checked/>`,
      );
      expect(body).toContain(`<input type="checkbox" name="bairro" value="${slugs.Centro}"/>`);
      // O bairro de um anúncio que não o mostra (precisão do município) fica fora da lista.
      expect(body).not.toContain(`value="${slugs.Barra}"`);
      expect(body).toContain('<details class="more" open>');
    });

    it("respeita a precisão da localização do anúncio", async () => {
      const response = await search(`/?bairro=${slugs.Barra}&bairro=${slugs.Centro}`);
      expect(titles(response.body).sort()).toEqual(["Apto Dois Quartos", "Apto Sem Dados"]);
      expect(response.body).not.toContain("Apto Um Quarto");
    });

    it("combina os bairros com os outros filtros", async () => {
      const url = `/?bairro=${slugs.Centro}&bairro=${slugs.Pituba}&quartos=3`;
      expect(titles((await search(url)).body)).toEqual(["Apto Três Quartos"]);
    });

    it("bairro desconhecido ou fora do formato responde 400, sem refletir o valor", async () => {
      for (const url of [
        `/?bairro=${slugs.Centro}&bairro=nao-existe`,
        "/?bairro=%3Cb%3E",
        `/?${Array.from({ length: 21 }, (_, i) => `bairro=b${i}`).join("&")}`,
      ]) {
        const response = await search(url);
        expect(response.statusCode, url).toBe(400);
        expect(response.body).not.toContain("nao-existe");
      }
    });
  });

  describe("ordem", () => {
    it("ordena do menor para o maior preço, e ao contrário", async () => {
      expect(titles((await search("/?ordem=menor-preco")).body)).toEqual([
        "Apto Sem Dados",
        "Apto Dois Quartos",
        "Apto Três Quartos",
        "Apto Um Quarto",
      ]);
      expect(titles((await search("/?ordem=maior-preco")).body)).toEqual([
        "Apto Um Quarto",
        "Apto Três Quartos",
        "Apto Dois Quartos",
        "Apto Sem Dados",
      ]);
    });

    it("mantém os filtros nos links de ordem e marca a atual", async () => {
      const { body } = await search("/?quartos=2&ordem=maior-preco");
      expect(body).toContain('<nav class="sort-links" aria-label="Ordenar resultados">');
      expect(body).toContain('<a href="/?quartos=2">Mais recentes</a>');
      expect(body).toContain('<a href="/?quartos=2&ordem=menor-preco">Menor preço</a>');
      expect(body).toContain('<a href="/?quartos=2&ordem=maior-preco" aria-current="true">');
      // A busca por formulário não perde a ordem.
      expect(body).toContain('<input type="hidden" name="ordem" value="maior-preco"/>');
    });

    it("a ordem fica na página, mas não no endereço canônico", async () => {
      const { body } = await search("/?quartos=2&ordem=menor-preco");
      expect(/rel="canonical" href="([^"]*)"/.exec(body)?.[1]).toContain("/?quartos=2");
      expect(/rel="canonical" href="([^"]*)"/.exec(body)?.[1]).not.toContain("ordem");
    });

    it("ordem só, sem filtro, lista todos sem mostrar chips", async () => {
      const response = await search("/?ordem=menor-preco");
      expect(response.statusCode).toBe(200);
      expect(titles(response.body)).toHaveLength(4);
      expect(response.body).not.toContain("Limpar filtros");
    });

    it("a ordem padrão aparece na home e nos resultados", async () => {
      expect((await search("/")).body).toContain('aria-label="Ordenar resultados"');
      expect((await search("/")).body).toContain(
        '<a href="/" aria-current="true">Mais recentes</a>',
      );
    });

    it("recusa ordem desconhecida com 400", async () => {
      const response = await search("/?ordem=aleatoria");
      expect(response.statusCode).toBe(400);
      expect(response.body).not.toContain("aleatoria");
    });
  });

  describe("sem JavaScript", () => {
    it("a busca é um formulário GET e cada filtro novo tem o próprio link de remoção", async () => {
      const { body } = await search(`/?quartos=2&vagas=1&preco_min=100.000&bairro=${slugs.Centro}`);
      expect(body).toContain('<form class="search" method="get" action="/"');
      for (const label of ["2+ quartos", "1+ vaga", "A partir de R$", "Centro"]) {
        expect(body).toContain(`aria-label="Remover filtro ${label}`);
      }
    });
  });

  describe("alerta de imóvel novo", () => {
    /** Busca sem resultado, com um critério que o alerta guarda e outro que não. */
    const empty = "/?finalidade=sale&tipo=apartment&preco=900.000&quartos=9";

    it("continua com os critérios atuais e avisa dos filtros que não guarda", async () => {
      const { body } = await search(empty);
      expect(body).toContain("Me avise quando aparecer um imóvel assim");
      expect(body).toContain("O alerta ainda não guarda: quartos.");
      expect(body).toContain('name="busca" value="quartos=9"');
      // Os critérios guardados continuam os da busca.
      expect(body).toContain(">Apartamento</li>");
    });

    it("avisa de todos os filtros que ficam de fora", async () => {
      const { body } = await search(
        `${empty}&vagas=8&preco_min=800.000&bairro=${slugs.Centro}&bairro=${slugs.Pituba}`,
      );
      expect(body).toContain(
        "O alerta ainda não guarda: mais de um bairro, preço a partir de, quartos, vagas.",
      );
    });

    it("um só bairro é guardado e não gera aviso", async () => {
      const { body } = await search(
        `/?finalidade=sale&tipo=apartment&preco=100.000&bairro=${slugs.Centro}`,
      );
      expect(body).toContain("Me avise quando aparecer um imóvel assim");
      expect(body).not.toContain("O alerta ainda não guarda");
    });

    it("sem nenhum critério que o alerta guarde, o bloco não aparece", async () => {
      const { body } = await search("/?quartos=9");
      expect(body).toContain("Nenhum imóvel com esses filtros");
      expect(body).not.toContain("Criar alerta");
    });

    it("financiamento e animais seguem escondendo o bloco", async () => {
      expect((await search(`${empty}&animais=1`)).body).not.toContain("Criar alerta");
    });

    it("o aviso e 'Ajustar critérios' voltam à mesma busca, e o POST preserva os filtros", async () => {
      const jar = new CookieJar();
      const page = await browse(app, jar, { url: `${empty}&ordem=menor-preco` });
      expect(page.body).toContain(
        'href="/?finalidade=sale&tipo=apartment&preco=900.000&quartos=9&ordem=menor-preco"',
      );
      const response = await browse(app, jar, {
        method: "POST",
        url: "/alertas",
        form: {
          _csrf: csrfFrom(page.body),
          termo: termFrom(page.body),
          t: signFormStamp(config.AUTH_SECRET, new Date(Date.now() - 10_000)),
          finalidade: "sale",
          tipo: "apartment",
          preco: "900.000",
          busca: "quartos=9&ordem=menor-preco",
          email: "visitante@exemplo.test",
          consentimento: "sim",
        },
      });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe(
        "/?finalidade=sale&tipo=apartment&preco=900.000&alerta=enviado&quartos=9&ordem=menor-preco#alerta",
      );
      // A página volta mostrando que o e-mail de confirmação foi enviado.
      const back = await browse(app, jar, { url: String(response.headers.location) });
      expect(back.body).toContain("Confira seu e-mail");
    });
  });

  describe("busca do alerta (parseAlertCarry)", () => {
    it("deixa passar só os campos conhecidos e válidos", () => {
      expect(
        parseAlertCarry(
          "quartos=2&vagas=x&preco_min=100.000&preco_min2=1&ordem=menor-preco&evil=1&bairro=a&bairro=b",
        ),
      ).toBe("quartos=2&preco_min=100.000&ordem=menor-preco&bairro=a&bairro=b");
      // Um bairro só não viaja: o alerta o guarda.
      expect(parseAlertCarry("bairro=a")).toBe("");
      expect(parseAlertCarry("ordem=outra&preco_min=<b>")).toBe("");
      expect(parseAlertCarry("bairro=A%20B&bairro=b")).toBe("");
    });

    it("descreve o que fica de fora, sem a ordem", () => {
      expect(unsavedFilterLabels("ordem=menor-preco")).toEqual([]);
      expect(unsavedFilterLabels("quartos=2&vagas=1")).toEqual(["quartos", "vagas"]);
    });
  });
});
