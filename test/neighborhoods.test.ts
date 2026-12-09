import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  publishOffer,
  setOfferAvailability,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { slugify } from "../src/catalog/model.js";
import {
  createNeighborhood,
  createNeighborhoods,
  DuplicateNeighborhoodError,
  linkLegacyNeighborhoods,
  listNeighborhoods,
  similarityKey,
  updateNeighborhood,
} from "../src/catalog/neighborhoods.js";
import { findCity } from "../src/catalog/places.js";
import { appSettings, demands, neighborhoods, properties, searchAlerts } from "../src/db/schema.js";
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
import { createTestApp, resetAuthData, resetCatalogData, seedNeighborhood } from "./helpers.js";

const PORTO_SEGURO = 2925303;
const CABRALIA = 2927705;

const base: PropertyInput = {
  type: "house",
  title: "",
  description: "",
  bedrooms: 2,
  bathrooms: 1,
  parkingSpaces: null,
  builtArea: null,
  landArea: null,
  cityCode: PORTO_SEGURO,
  city: "",
  neighborhoodId: null,
  reference: "",
  latitude: null,
  longitude: null,
  locationPrecision: "neighborhood",
};

describe("bairro padronizado e páginas por bairro (#176)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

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

  /** Cadastra um imóvel com uma oferta, publicada (ou não). Retorna os ids. */
  async function seed(
    property: Partial<PropertyInput> & { title: string },
    purpose: "sale" | "rent" = "sale",
    publish = true,
  ) {
    const id = await createListing(db, { ...base, ...property }, { purpose, priceCents: 100_000 });
    const offerId = (await findProperty(db, id))?.offers[0]?.id as string;
    if (publish) await publishOffer(db, id, offerId);
    return { id, offerId };
  }

  const get = (url: string) => app.inject({ method: "GET", url });
  const titles = (body: string) =>
    [...body.matchAll(/<a class="card-link" href="[^"]*">([^<]*)<\/a>/g)].map((m) => m[1]);
  const navOf = (body: string) =>
    /<nav class="hdr-nav" aria-label="Principal">([\s\S]*?)<\/nav>/.exec(body)?.[1] ?? "";

  describe("lista de bairros", () => {
    it("gera o endereço do nome e, se ele se repetir, acrescenta o município", async () => {
      expect(slugify("Arraial d'Ajuda")).toBe("arraial-d-ajuda");
      expect(slugify("  São João  do Sul ")).toBe("sao-joao-do-sul");
      expect(slugify("!!!")).toBe("");
      // Cabe no limite de parâmetro de rota do Fastify (100), sem hífen no fim.
      const long = slugify(`${"Bairro ".repeat(20)}Santa Cruz Cabrália`);
      expect(long.length).toBeLessThanOrEqual(100);
      expect(long.endsWith("-")).toBe(false);
      const porto = await findCity(db, PORTO_SEGURO);
      const cabralia = await findCity(db, CABRALIA);
      if (!porto || !cabralia) throw new Error("municípios de teste fora da lista");
      await createNeighborhood(db, porto, { name: "Centro", description: "" });
      await createNeighborhood(db, cabralia, { name: "Centro", description: "" });
      const slugs = (await listNeighborhoods(db)).map((item) => item.slug).sort();
      expect(slugs).toEqual(["centro", "centro-santa-cruz-cabralia"]);
      // O mesmo nome no mesmo município, sem diferença de acento ou caixa, é recusado.
      await expect(
        createNeighborhood(db, porto, { name: "CENTRO", description: "" }),
      ).rejects.toThrow(DuplicateNeighborhoodError);
    });

    it("renomear muda o endereço; o nome de outro bairro do município é recusado", async () => {
      const id = await seedNeighborhood(db, "Centro");
      await seedNeighborhood(db, "Cidade Alta");
      expect(
        await updateNeighborhood(db, id, {
          name: "Centro Histórico",
          description: "Ruas antigas.",
        }),
      ).toBe(true);
      const [row] = await db.select().from(neighborhoods).where(eq(neighborhoods.id, id));
      expect(row).toMatchObject({ slug: "centro-historico", description: "Ruas antigas." });
      await expect(
        updateNeighborhood(db, id, { name: "cidade alta", description: "" }),
      ).rejects.toThrow(DuplicateNeighborhoodError);
    });
  });

  describe("nomes parecidos (#274)", () => {
    it("junta abreviações e acentos, e separa numerais", () => {
      for (const [a, b] of [
        ["S. José", "São José"],
        ["Sta. Luzia", "Santa Luzia"],
        ["Jd. América", "Jardim América"],
        ["Vl Nova", "Vila Nova"],
        ["V. Nova", "Vila Nova"],
        ["Pq. das Flores", "Parque Flores"],
        ["Jardim Ipê II", "Jd Ipê 2"],
        ["Beira-Mar", "Beiramar"],
      ] as const) {
        expect(similarityKey(a), a).toBe(similarityKey(b));
      }
      for (const [a, b] of [
        ["Jardim Ipê", "Jardim Ipê II"],
        ["Jardim Ipê II", "Jardim Ipê III"],
        ["Vila Nova", "Jardim Nova"],
      ] as const) {
        expect(similarityKey(a), a).not.toBe(similarityKey(b));
      }
    });
  });

  describe("endereço antigo (#274)", () => {
    it("redireciona para o atual com 301, sem revelar bairro sem página", async () => {
      const id = await seedNeighborhood(db, "Jd. América");
      await updateNeighborhood(db, id, { name: "Jardim América", description: "" });
      // Sem imóvel anunciado, o bairro não tem página em nenhum dos dois endereços.
      expect((await get("/bairros/jd-america")).statusCode).toBe(404);
      await seed({ title: "Casa", neighborhoodId: id });
      const old = await get("/bairros/jd-america");
      expect(old.statusCode).toBe(301);
      expect(old.headers.location).toBe("/bairros/jardim-america");
      expect(old.headers["cache-control"]).toBe("no-cache");
      const search = await get("/?bairro=jd-america&finalidade=sale");
      expect(search.statusCode).toBe(301);
      expect(search.headers.location).toBe("/?bairro=jardim-america&finalidade=sale");
      expect(search.headers["cache-control"]).toBe("no-cache");

      // Voltar ao nome antigo e dar o nome a outro bairro não criam laço.
      await updateNeighborhood(db, id, { name: "Jd. América", description: "" });
      expect((await get("/bairros/jd-america")).statusCode).toBe(200);
      expect((await get("/bairros/jardim-america")).headers.location).toBe("/bairros/jd-america");
      const other = await seedNeighborhood(db, "Jardim América");
      await seed({ title: "Outra", neighborhoodId: other });
      expect((await get("/bairros/jardim-america")).statusCode).toBe(200);
    });
  });

  describe("migração do texto livre", () => {
    it("leva os bairros digitados para a lista, junta grafias iguais e espera o município", async () => {
      const past = new Date("2026-01-02T03:04:05.000Z");
      const legacy = async (title: string, text: string, cityCode: number | null) => {
        const id = await createListing(
          db,
          { ...base, title, cityCode: cityCode ?? PORTO_SEGURO },
          {
            purpose: "sale",
            priceCents: 100_000,
          },
        );
        await db
          .update(properties)
          .set({ neighborhood: text, cityCode, updatedAt: past })
          .where(eq(properties.id, id));
        return id;
      };
      const existing = await seedNeighborhood(db, "Coroa Vermelha", { cityCode: CABRALIA });
      const a = await legacy("Casa A", "Centro", PORTO_SEGURO);
      const b = await legacy("Casa B", "  centro ", PORTO_SEGURO);
      const c = await legacy("Casa C", "Coroa  vermelha", CABRALIA);
      const d = await legacy("Casa D", "Centro", CABRALIA);
      const pending = await legacy("Casa E", "Trancoso", null);

      expect(await linkLegacyNeighborhoods(db)).toBe(4);
      const stored = async (id: string) =>
        (await db.select().from(properties).where(eq(properties.id, id)))[0];
      const [sa, sb, sc, sd, se] = await Promise.all([a, b, c, d, pending].map(stored));
      expect(sa).toMatchObject({ neighborhood: "", updatedAt: past });
      expect(sb?.neighborhoodId).toBe(sa?.neighborhoodId);
      expect(sc?.neighborhoodId).toBe(existing);
      expect(sd?.neighborhoodId).not.toBe(sa?.neighborhoodId);
      // Sem município confirmado, o texto espera.
      expect(se).toMatchObject({ neighborhoodId: null, neighborhood: "Trancoso" });
      const names = (await listNeighborhoods(db)).map((item) => `${item.name} (${item.city.name})`);
      expect(names.sort()).toEqual([
        "Centro (Porto Seguro)",
        "Centro (Santa Cruz Cabrália)",
        "Coroa Vermelha (Santa Cruz Cabrália)",
      ]);
      // Rodar de novo não muda nada.
      expect(await linkLegacyNeighborhoods(db)).toBe(0);

      // Confirmar o município pelo formulário leva o bairro antigo para a lista,
      // mesmo com o anúncio mostrando o bairro: o texto antigo vale como bairro
      // até ser ligado, e quem não é dono não cadastraria o bairro que falta.
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const form = await browse(app, jar, { url: `/painel/imoveis/${pending}/localizacao` });
      expect(form.body).toContain("Bairro informado antes da lista: Trancoso.");
      const saved = await post(jar, `/painel/imoveis/${pending}/localizacao`, {
        type: "house",
        title: "Casa E",
        state: "BA",
        cityCode: String(PORTO_SEGURO),
        neighborhoodId: "",
        locationPrecision: "neighborhood",
      });
      expect(saved.statusCode).toBe(303);
      const linked = await stored(pending);
      expect(linked).toMatchObject({ neighborhood: "", locationPrecision: "neighborhood" });
      const trancoso = (await listNeighborhoods(db)).find((item) => item.name === "Trancoso");
      expect(linked?.neighborhoodId).toBe(trancoso?.id);
    });
  });

  async function post(jar: CookieJar, url: string, form: Record<string, string> = {}) {
    const csrf = await csrfToken(app, jar, "/painel/seguranca");
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrf, ...form } });
  }

  describe("página pública do bairro", () => {
    it("mostra trilha, título, texto, contagem por finalidade, cartões e o link da busca", async () => {
      const centro = await seedNeighborhood(db, "Centro", {
        description: "Perto da praia e do comércio. <b>Texto</b> do corretor.",
      });
      const house = await seed({ title: "Casa Centro", neighborhoodId: centro });
      await addOffer(db, house.id, { purpose: "rent", priceCents: 300_000 });
      const rent = (await findProperty(db, house.id))?.offers.find((o) => o.purpose === "rent");
      if (rent) await publishOffer(db, house.id, rent.id);
      await seed(
        { title: "Apartamento Centro", neighborhoodId: centro, type: "apartment" },
        "rent",
      );
      await seed({ title: "Terreno Centro", neighborhoodId: centro, locationPrecision: "point" });

      const page = await get("/bairros/centro");
      expect(page.statusCode).toBe(200);
      expect(page.headers["cache-control"]).toBe("no-cache");
      const body = page.body;
      expect(body).toContain('<a href="/">Início</a> › <a href="/bairros">Bairros</a> ›');
      expect(body).toContain('<span aria-current="page">Centro</span>');
      expect(body).toContain("<h1>Imóveis em Centro</h1>");
      expect(body).toContain("Perto da praia e do comércio. &lt;b>Texto&lt;/b> do corretor.");
      expect(body).toContain('<li class="chip chip-brand">2 à venda</li>');
      expect(body).toContain('<li class="chip chip-brand">2 para alugar</li>');
      expect(titles(body).sort()).toEqual(["Apartamento Centro", "Casa Centro", "Terreno Centro"]);
      expect(body).toContain('href="/?bairro=centro"');
      expect(body).toContain("Ver os 3 imóveis do bairro");
      expect(body).toContain(
        '<link rel="canonical" href="https://imobiliaria-exemplo.test/bairros/centro"/>',
      );
      expect(body).toContain("Porto Seguro – BA");

      // A lista de bairros e o menu.
      const list = await get("/bairros");
      expect(list.statusCode).toBe(200);
      expect(list.body).toContain('href="/bairros/centro"');
      expect(list.body).toContain("2 à venda · 2 para alugar");
      expect(navOf(list.body)).toContain('<a href="/bairros" aria-current="page">Bairros</a>');
      expect(navOf((await get("/")).body)).toContain('<a href="/bairros">Bairros</a>');

      // A busca filtrada pelo bairro traz os mesmos imóveis, com o nome no título e no filtro.
      const search = await get("/?bairro=centro");
      expect(search.statusCode).toBe(200);
      expect(titles(search.body).sort()).toEqual([
        "Apartamento Centro",
        "Casa Centro",
        "Terreno Centro",
      ]);
      expect(search.body).toContain("<h1>Imóveis à venda e para alugar em Centro</h1>");
      expect(search.body).toContain('aria-label="Remover filtro Centro"');
      expect(search.body).toContain('<input type="hidden" name="bairro" value="centro"/>');
      const rentOnly = await get("/?bairro=centro&finalidade=rent");
      expect(titles(rentOnly.body).sort()).toEqual(["Apartamento Centro", "Casa Centro"]);

      // A página do imóvel liga ao bairro.
      expect((await get(`/imoveis/${house.id}`)).body).toContain(
        '<a class="small" href="/bairros/centro">Mais imóveis em Centro</a>',
      );
    });

    it("não conta imóvel que esconde o bairro no anúncio nem oferta fora do ar", async () => {
      const centro = await seedNeighborhood(db, "Centro");
      const hidden = await seed({
        title: "Casa Reservada",
        neighborhoodId: centro,
        locationPrecision: "city",
      });
      await seed({ title: "Casa Rascunho", neighborhoodId: centro }, "sale", false);
      const unavailable = await seed({ title: "Casa Indisponível", neighborhoodId: centro });
      await setOfferAvailability(db, unavailable.id, unavailable.offerId, false);

      // Só imóveis que não contam: o bairro não tem página, não entra no menu nem no mapa.
      for (const url of ["/bairros/centro", "/bairros"]) {
        expect((await get(url)).statusCode).toBe(404);
      }
      expect(navOf((await get("/")).body)).not.toContain("Bairros");
      const sitemap = (await get("/sitemap.xml")).body;
      expect(sitemap).not.toContain("/bairros");
      // A busca pelo bairro também não revela o imóvel que esconde o bairro.
      expect(titles((await get("/?bairro=centro")).body)).toEqual([]);
      // Nem a página do imóvel liga ao bairro.
      expect((await get(`/imoveis/${hidden.id}`)).body).not.toContain("/bairros/centro");

      // Com um imóvel que mostra o bairro, a página aparece só com ele.
      const shown = await seed({ title: "Casa Visível", neighborhoodId: centro });
      const page = await get("/bairros/centro");
      expect(page.statusCode).toBe(200);
      expect(titles(page.body)).toEqual(["Casa Visível"]);
      expect(page.body).toContain('<li class="chip chip-brand">1 à venda</li>');
      expect(page.body).not.toContain("para alugar</li>");
      expect(page.body).toContain("Ver o imóvel do bairro");
      expect(page.body).not.toContain("Casa Reservada");

      // Retirar a oferta tira a página do ar na hora.
      await withdrawOffer(db, shown.id, shown.offerId);
      expect((await get("/bairros/centro")).statusCode).toBe(404);
    });

    it("cada bairro com oferta no ar entra no mapa do site; o sem oferta, não", async () => {
      const centro = await seedNeighborhood(db, "Centro");
      await seedNeighborhood(db, "Cidade Alta");
      const arraial = await seedNeighborhood(db, "Arraial d'Ajuda");
      await seed({ title: "Casa Centro", neighborhoodId: centro });
      await seed({
        title: "Casa Arraial",
        neighborhoodId: arraial,
        locationPrecision: "reference",
        reference: "Rua X",
      });
      const sitemap = (await get("/sitemap.xml")).body;
      expect(sitemap).toContain("<loc>https://imobiliaria-exemplo.test/bairros</loc>");
      expect(sitemap).toMatch(
        /<url><loc>https:\/\/imobiliaria-exemplo\.test\/bairros\/centro<\/loc><lastmod>[^<]+<\/lastmod><\/url>/,
      );
      expect(sitemap).toContain(
        "<loc>https://imobiliaria-exemplo.test/bairros/arraial-d-ajuda</loc>",
      );
      expect(sitemap).not.toContain("cidade-alta");
    });

    it("responde 404 para bairro inexistente ou endereço fora do formato, e 400 na busca", async () => {
      for (const url of ["/bairros/nao-existe", "/bairros/Centro", "/bairros/a--b"]) {
        expect((await get(url)).statusCode, url).toBe(404);
      }
      for (const url of ["/?bairro=nao-existe", "/?bairro=%3Cb%3E"]) {
        const response = await get(url);
        expect(response.statusCode, url).toBe(400);
        expect(response.body).toContain("A busca tem um filtro inválido.");
        expect(response.body).not.toContain("nao-existe");
      }
    });
  });

  describe("painel", () => {
    const LIST = "/painel/imoveis/bairros";
    const LIST_NEW = `${LIST}/novo`;
    const items = (body: string) =>
      [...body.matchAll(/<span class="item-name">([^<]*)<\/span>/g)].map((m) => m[1]);

    it("cria vários bairros de uma vez e pula os que já estão na lista", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const empty = await browse(app, jar, { url: LIST });
      expect(empty.statusCode).toBe(200);
      expect(empty.body).toContain("Nenhum bairro na lista ainda.");
      expect(empty.body).toContain('href="/painel/configuracoes" aria-current="page"');

      const place = { state: "BA", cityCode: String(PORTO_SEGURO) };
      const created = await post(jar, LIST, {
        ...place,
        names: "  Praia   do Forte \r\n\r\n- Centro\npraia do forte\n",
      });
      expect(created.statusCode).toBe(303);
      expect(created.headers.location).toBe(`${LIST}?aviso=criados&criados=2&existiam=1`);
      expect((await listNeighborhoods(db)).map((item) => [item.name, item.slug])).toEqual([
        ["Centro", "centro"],
        ["Praia do Forte", "praia-do-forte"],
      ]);
      const list = await browse(app, jar, { url: String(created.headers.location) });
      expect(list.body).toContain("2 bairros criados. 1 nome já estava na lista");
      // Um município só: sem o título do grupo.
      expect(list.body).not.toContain("<h2>");

      const many = Array.from({ length: 101 }, (_, n) => `Bairro ${n}`).join("\n");
      for (const [form, message] of [
        [{ ...place, names: " \n " }, "Escreva o nome de pelo menos um bairro."],
        [{ ...place, names: "Centro\n!!!" }, "A linha “!!!” não tem letra nem número."],
        [{ ...place, names: "x".repeat(101) }, "Cada nome pode ter até 100 caracteres."],
        [{ ...place, names: many }, "São 101 nomes. Envie até 100 por vez."],
        [{ ...place, state: "MG", names: "Novo" }, "Escolha um município da UF escolhida."],
        [{ ...place, cityCode: "", names: "Novo" }, "Escolha o município na lista."],
      ] as const) {
        const response = await post(jar, LIST, form);
        expect(response.statusCode, message).toBe(400);
        expect(response.body).toContain(message);
      }
      // "Atualizar municípios" sem JavaScript remonta a tela sem gravar.
      const refresh = await post(jar, LIST, { state: "BA", acao: "municipios", names: "X" });
      expect(refresh.statusCode).toBe(200);
      expect(refresh.body).toContain("Porto Seguro</option>");
      expect(refresh.body).toContain(">X</textarea>");
      expect(await listNeighborhoods(db)).toHaveLength(2);
    });

    it("a lista tem busca, filtros e páginas, e volta ao item salvo", async () => {
      const porto = await findCity(db, PORTO_SEGURO);
      const cabralia = await findCity(db, CABRALIA);
      if (!porto || !cabralia) throw new Error("municípios de teste fora da lista");
      const names = Array.from({ length: 90 }, (_, n) => `Vila ${String(n).padStart(2, "0")}`);
      await createNeighborhoods(db, porto, [...names, "São José", "S. José"]);
      await createNeighborhoods(db, cabralia, ["Coroa Vermelha"]);
      const all = await listNeighborhoods(db);
      const id = (name: string) => all.find((item) => item.name === name)?.id as string;
      await seed({ title: "Casa", neighborhoodId: id("São José") });
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const open = async (query = "") => (await browse(app, jar, { url: `${LIST}${query}` })).body;

      const first = await open();
      expect(items(first)).toHaveLength(40);
      expect(first).toContain("1 de 3");
      expect(first).toContain(`href="${LIST}?pagina=2"`);
      expect(items(await open("?pagina=3"))).toHaveLength(13);
      expect(await open("?pagina=3")).toContain("Santa Cruz Cabrália – BA");
      expect(items(await open("?q=jose"))).toEqual(["S. José", "São José"]);
      expect(items(await open("?q=cabralia"))).toEqual(["Coroa Vermelha"]);
      expect(items(await open("?q=jose&filtro=sem-imovel"))).toEqual(["S. José"]);
      expect(items(await open("?filtro=parecidos"))).toEqual(["S. José", "São José"]);
      const none = await open(`?q=${encodeURIComponent("<b>luz")}`);
      expect(none).toContain("Nenhum bairro para “&lt;b>luz”.");
      expect(none).toContain(`href="${LIST}/novo?nome=%3Cb%3Eluz"`);

      const saved = await post(jar, `${LIST}/${id("Vila 50")}`, {
        name: "Vila 50",
        description: "",
      });
      expect(saved.headers.location).toBe(
        `${LIST}?aviso=salvo&item=${id("Vila 50")}#item-${id("Vila 50")}`,
      );
      const back = await open(`?aviso=salvo&item=${id("Vila 50")}`);
      expect(back).toContain("2 de 3");
      expect(back).toContain(`<li id="item-${id("Vila 50")}" class="is-saved">`);
    });

    it("a página do bairro edita, mostra os imóveis e recusa o nome repetido", async () => {
      const centro = await seedNeighborhood(db, "Centro");
      await seedNeighborhood(db, "Cidade Alta");
      const house = await seed({ title: "Casa Centro", neighborhoodId: centro });
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const page = await browse(app, jar, { url: `${LIST}/${centro}` });
      expect(page.body).toContain(`<a href="/painel/imoveis/${house.id}">Casa Centro</a>`);
      expect(page.body).toContain('href="/bairros/centro"');
      const duplicate = await post(jar, `${LIST}/${centro}`, { name: "cidade alta" });
      expect(duplicate.statusCode).toBe(400);
      expect(duplicate.body).toContain("Esse bairro já está na lista deste município.");
      expect(duplicate.body).toContain('value="cidade alta"');
      const long = await post(jar, `${LIST}/${centro}`, {
        name: "Centro",
        description: "x".repeat(601),
      });
      expect(long.body).toContain("O texto pode ter até 600");
      const missing = await browse(app, jar, { url: `${LIST}/${randomUUID()}` });
      expect(missing.headers.location).toBe(`${LIST}?aviso=nao-encontrado`);
    });

    it("excluir diz a consequência; com imóveis, leva a unir", async () => {
      const centro = await seedNeighborhood(db, "Centro");
      const property = await seed({ title: "Casa", neighborhoodId: centro });
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const inUse = await post(jar, `${LIST}/${centro}/excluir`);
      expect(inUse.headers.location).toBe(`${LIST}/${centro}/excluir`);
      expect((await browse(app, jar, { url: `${LIST}/${centro}/excluir` })).body).toContain(
        "Centro tem 1 imóvel",
      );
      await db
        .update(properties)
        .set({ neighborhoodId: null })
        .where(eq(properties.id, property.id));
      await linkAlertAndDemand(centro);
      const confirm = await browse(app, jar, { url: `${LIST}/${centro}/excluir` });
      expect(confirm.body).toContain("1 demanda fica sem bairro.");
      expect(confirm.body).toContain("1 visitante deixa de receber alertas deste bairro.");
      // Só a contagem: a tela não mostra quem se inscreveu.
      expect(confirm.body).not.toContain("visitante@example.test");
      const deleted = await post(jar, `${LIST}/${centro}/excluir`);
      expect(deleted.headers.location).toBe(`${LIST}?aviso=excluido`);
      expect(await listNeighborhoods(db)).toHaveLength(0);
    });

    it("une dois bairros: imóveis, demandas, alertas e endereços passam para o destino", async () => {
      const source = await seedNeighborhood(db, "S. José", { description: "Texto da origem." });
      const target = await seedNeighborhood(db, "São José");
      const elsewhere = await seedNeighborhood(db, "Centro", { cityCode: CABRALIA });
      await updateNeighborhood(db, source, { name: "Sto. José", description: "Texto da origem." });
      const house = await seed({ title: "Casa", neighborhoodId: source });
      const { alertId, demandId } = await linkAlertAndDemand(source);
      const jar = await loginWithLink(app, mailer, users.owner.email);

      const page = await browse(app, jar, { url: `${LIST}/${source}` });
      expect(page.body).toContain(`href="${LIST}/${source}/unir?destino=${target}"`);
      const choose = await browse(app, jar, { url: `${LIST}/${source}/unir` });
      expect(choose.body).toContain(`<option value="${target}">São José</option>`);
      expect(choose.body).not.toContain(elsewhere);
      const review = await browse(app, jar, { url: `${LIST}/${source}/unir?destino=${target}` });
      expect(review.body).toContain(
        "1 imóvel, 1 demanda e 1 alerta de visitante passam para São José.",
      );

      // Outro município, ele mesmo ou bairro inexistente: nada muda.
      for (const destino of [elsewhere, source, randomUUID()]) {
        const refused = await post(jar, `${LIST}/${source}/unir`, { destino });
        expect(refused.headers.location).toBe(`${LIST}?aviso=nao-encontrado`);
      }
      expect(await listNeighborhoods(db)).toHaveLength(3);

      const merged = await post(jar, `${LIST}/${source}/unir`, { destino: target });
      expect(merged.headers.location).toBe(`${LIST}?aviso=unido&item=${target}`);
      expect((await browse(app, jar, { url: String(merged.headers.location) })).body).toContain(
        "Bairros unidos em São José.",
      );
      const rows = await listNeighborhoods(db);
      expect(rows.map((item) => item.id).sort()).toEqual([target, elsewhere].sort());
      expect(rows.find((item) => item.id === target)?.description).toBe("Texto da origem.");
      expect((await findProperty(db, house.id))?.neighborhoodId).toBe(target);
      const [demand] = await db.select().from(demands).where(eq(demands.id, demandId));
      const [alert] = await db.select().from(searchAlerts).where(eq(searchAlerts.id, alertId));
      expect(demand?.neighborhoodId).toBe(target);
      expect(alert?.neighborhoodId).toBe(target);
      for (const slug of ["s-jose", "sto-jose"]) {
        const old = await get(`/bairros/${slug}`);
        expect(old.statusCode, slug).toBe(301);
        expect(old.headers.location).toBe("/bairros/sao-jose");
      }
    });

    it("só o dono abre, cria, edita, une e exclui", async () => {
      const centro = await seedNeighborhood(db, "Centro");
      const outro = await seedNeighborhood(db, "Outro");
      const broker = await seedBroker(db);
      for (const email of [users.assistant.email, broker.email]) {
        const jar = await loginWithLink(app, mailer, email);
        for (const path of ["/novo", `/${centro}`, `/${centro}/unir`, `/${centro}/excluir`]) {
          expect((await browse(app, jar, { url: `${LIST}${path}` })).statusCode, path).toBe(403);
        }
        for (const path of ["", `/${centro}`, `/${centro}/unir`, `/${centro}/excluir`]) {
          const form = { name: "X", names: "X", destino: outro };
          expect((await post(jar, `${LIST}${path}`, form)).statusCode, path).toBe(403);
        }
      }
      for (const path of ["/novo", `/${centro}`, `/${centro}/unir`, `/${centro}/excluir`]) {
        expect((await get(`${LIST}${path}`)).headers.location, path).toContain("/entrar");
      }
      expect(await listNeighborhoods(db)).toHaveLength(2);
    });

    /** Uma demanda e um alerta confirmado ligados ao bairro. */
    async function linkAlertAndDemand(neighborhoodId: string) {
      const now = new Date();
      const [alertId, demandId] = [randomUUID(), randomUUID()];
      await db.insert(demands).values({
        id: demandId,
        purpose: "sale",
        cityCode: PORTO_SEGURO,
        neighborhoodId,
        notes: "",
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(searchAlerts).values({
        id: alertId,
        email: "visitante@example.test",
        neighborhoodId,
        consentVersion: "alert-v1",
        consentAt: now,
        createdAt: now,
        confirmedAt: now,
      });
      return { alertId, demandId };
    }

    it("só o dono mantém a lista; sem sessão, vai para a entrada", async () => {
      const anonymous = await get("/painel/imoveis/bairros");
      expect(anonymous.statusCode).toBe(303);
      expect(anonymous.headers.location).toContain("/entrar");
      const assistant = await loginWithLink(app, mailer, users.assistant.email);
      expect((await browse(app, assistant, { url: "/painel/imoveis/bairros" })).statusCode).toBe(
        403,
      );
      const refused = await post(assistant, "/painel/imoveis/bairros", {
        state: "BA",
        cityCode: String(PORTO_SEGURO),
        names: "Centro",
      });
      expect(refused.statusCode).toBe(403);
      expect(await listNeighborhoods(db)).toHaveLength(0);
      // O menu do assistente não mostra o item.
      const panel = await browse(app, assistant, { url: "/painel" });
      expect(panel.body).not.toContain('href="/painel/imoveis/bairros"');
    });

    it("a lista curta vem sem busca, e sem filtros quando não há o que filtrar (#274)", async () => {
      const centro = await seedNeighborhood(db, "Centro");
      await seed({ title: "Casa", neighborhoodId: centro });
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const list = async (query = "") => (await browse(app, jar, { url: LIST + query })).body;
      expect(await list()).not.toContain("Filtrar bairros");
      expect(await list()).not.toContain("Buscar bairros");
      expect(await list("?q=centro")).toContain("Buscar bairros");
      await seedNeighborhood(db, "Sem casa");
      expect(await list()).toContain("Filtrar bairros");
      for (let i = 0; i < 9; i++) await seedNeighborhood(db, `Bairro ${"abcdefghi"[i]}`);
      expect(await list()).toContain("Buscar bairros");
    });

    it("o dono escreve o bairro que falta no cadastro e na Localização (#274)", async () => {
      const centro = await seedNeighborhood(db, "Centro");
      const draft = {
        type: "house",
        title: "Casa com quintal",
        state: "BA",
        cityCode: String(PORTO_SEGURO),
        purpose: "sale",
        price: "300.000",
      };
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const last = async () => (await db.select().from(properties)).at(-1);

      // Formulário recusado não cria bairro e devolve o que foi escrito.
      const refused = await post(owner, "/painel/imoveis", {
        ...draft,
        price: "",
        newNeighborhood: "Vila Nova",
      });
      expect(refused.statusCode).toBe(400);
      expect(refused.body).toContain('value="Vila Nova"');
      const symbols = await post(owner, "/painel/imoveis", { ...draft, newNeighborhood: "!!!" });
      expect(symbols.statusCode).toBe(400);
      expect(symbols.body).toContain("Escreva o nome do bairro ou localidade.");
      expect(await listNeighborhoods(db)).toHaveLength(1);

      // O nome igual aproveita o da lista; o novo entra no município do imóvel.
      await post(owner, "/painel/imoveis", { ...draft, newNeighborhood: " centro " });
      expect(await last()).toMatchObject({
        neighborhoodId: centro,
        locationPrecision: "neighborhood",
      });
      const id = (await last())?.id as string;
      const location = { ...draft, locationPrecision: "neighborhood" };
      await post(owner, `/painel/imoveis/${id}/localizacao`, {
        ...location,
        neighborhoodId: centro,
        newNeighborhood: "Vila  Nova",
      });
      const created = (await listNeighborhoods(db)).find((item) => item.name === "Vila Nova");
      expect(created?.cityCode).toBe(PORTO_SEGURO);
      expect((await findProperty(db, id))?.neighborhoodId).toBe(created?.id);

      // Quem não é dono não cria: o campo é ignorado.
      const broker = await seedBroker(db);
      for (const email of [users.assistant.email, broker.email]) {
        const jar = await loginWithLink(app, mailer, email);
        const response = await post(jar, "/painel/imoveis", { ...draft, newNeighborhood: "Outro" });
        expect(response.statusCode).toBe(303);
      }
      expect(await listNeighborhoods(db)).toHaveLength(2);
    });

    it("os formulários começam no município da pessoa (#274)", async () => {
      const selected = (body: string) => /<option value="(\d+)" selected/.exec(body)?.[1];
      const forms = ["/painel/imoveis/novo", "/painel/demandas/nova"];
      const owner = await loginWithLink(app, mailer, users.owner.email);
      // Sem imóvel nem UF padrão, nada vem escolhido.
      expect(selected((await browse(app, owner, { url: LIST_NEW })).body)).toBeUndefined();
      // A primeira cidade de atuação da Identidade, na UF padrão.
      await db.insert(appSettings).values({ key: SITE_KEYS.state, value: "BA" });
      for (const url of [...forms, LIST_NEW]) {
        expect(selected((await browse(app, owner, { url })).body), url).toBe(String(PORTO_SEGURO));
      }
      // O último imóvel que a pessoa cadastrou vale mais; o corretor não herda o de outro.
      await createListing(
        db,
        { ...base, title: "Casa", cityCode: CABRALIA },
        { purpose: "sale", priceCents: 100_000 },
        { userId: users.owner.id },
      );
      await seed({ title: "Mais nova, de outra pessoa" });
      const broker = await seedBroker(db);
      const jar = await loginWithLink(app, mailer, broker.email);
      for (const url of forms) {
        expect(selected((await browse(app, owner, { url })).body), url).toBe(String(CABRALIA));
        expect(selected((await browse(app, jar, { url })).body), url).toBe(String(PORTO_SEGURO));
      }
    });

    it("o formulário do imóvel escolhe o bairro na lista, do município do imóvel", async () => {
      const centro = await seedNeighborhood(db, "Centro");
      const coroa = await seedNeighborhood(db, "Coroa Vermelha", { cityCode: CABRALIA });
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const form = await browse(app, jar, { url: "/painel/imoveis/novo" });
      expect(form.body).toContain('<select name="neighborhoodId"');
      expect(form.body).toContain('<optgroup label="Porto Seguro – BA">');
      expect(form.body).toContain(
        `<option value="${coroa}" data-city="${CABRALIA}">Coroa Vermelha</option>`,
      );

      const listing = {
        type: "house",
        title: "Casa com quintal no Centro",
        state: "BA",
        cityCode: String(PORTO_SEGURO),
        locationPrecision: "neighborhood",
        purpose: "sale",
        price: "300.000",
      };
      const wrongCity = await post(jar, "/painel/imoveis", { ...listing, neighborhoodId: coroa });
      expect(wrongCity.statusCode).toBe(400);
      expect(wrongCity.body).toContain("Escolha um bairro do município escolhido.");
      expect(await db.select().from(properties)).toHaveLength(0);

      const created = await post(jar, "/painel/imoveis", { ...listing, neighborhoodId: centro });
      expect(created.statusCode).toBe(303);
      const [row] = await db.select().from(properties);
      expect(row).toMatchObject({ neighborhoodId: centro, neighborhood: "" });
      const edit = await browse(app, jar, { url: `/painel/imoveis/${row?.id}/localizacao` });
      expect(edit.body).toContain(
        `<option value="${centro}" selected data-city="${PORTO_SEGURO}">Centro</option>`,
      );
      expect(edit.body).toContain("Centro, Porto Seguro – BA");
    });
  });
});
