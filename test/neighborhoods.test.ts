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
  DuplicateNeighborhoodError,
  linkLegacyNeighborhoods,
  listNeighborhoods,
  updateNeighborhood,
} from "../src/catalog/neighborhoods.js";
import { findCity } from "../src/catalog/places.js";
import { appSettings, neighborhoods, properties } from "../src/db/schema.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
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
    it("o dono cria, edita e exclui bairros; o bairro com imóvel não sai", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const empty = await browse(app, jar, { url: "/painel/imoveis/bairros" });
      expect(empty.statusCode).toBe(200);
      expect(empty.body).toContain("Nenhum bairro cadastrado.");
      expect(empty.body).toContain('href="/painel/configuracoes" aria-current="page"');

      const created = await post(jar, "/painel/imoveis/bairros", {
        state: "BA",
        cityCode: String(PORTO_SEGURO),
        name: "  Praia   do Forte ",
        description: "Perto do mar.",
      });
      expect(created.statusCode).toBe(303);
      expect(created.headers.location).toBe("/painel/imoveis/bairros?aviso=bairro-criado");
      const [item] = await listNeighborhoods(db);
      expect(item).toMatchObject({
        name: "Praia do Forte",
        slug: "praia-do-forte",
        description: "Perto do mar.",
      });

      const duplicate = await post(jar, "/painel/imoveis/bairros", {
        state: "BA",
        cityCode: String(PORTO_SEGURO),
        name: "praia do forte",
      });
      expect(duplicate.statusCode).toBe(400);
      expect(duplicate.body).toContain("Esse bairro já está na lista deste município.");

      for (const [form, message] of [
        [{ state: "BA", cityCode: String(PORTO_SEGURO), name: "" }, "Escreva o nome do bairro"],
        [
          { state: "MG", cityCode: String(PORTO_SEGURO), name: "Centro" },
          "Escolha um município da UF escolhida.",
        ],
        [{ state: "BA", cityCode: "", name: "Centro" }, "Escolha o município na lista."],
        [
          {
            state: "BA",
            cityCode: String(PORTO_SEGURO),
            name: "Centro",
            description: "x".repeat(601),
          },
          "O texto pode ter até 600",
        ],
      ] as const) {
        const response = await post(jar, "/painel/imoveis/bairros", form);
        expect(response.statusCode, message).toBe(400);
        expect(response.body).toContain(message);
      }
      // "Atualizar municípios" sem JavaScript remonta a tela sem gravar.
      const refresh = await post(jar, "/painel/imoveis/bairros", {
        state: "BA",
        acao: "municipios",
        name: "X",
      });
      expect(refresh.statusCode).toBe(200);
      expect(refresh.body).toContain("Porto Seguro</option>");
      expect(await listNeighborhoods(db)).toHaveLength(1);

      const id = item?.id as string;
      const edited = await post(jar, `/painel/imoveis/bairros/${id}`, {
        name: "Praia do Forte",
        description: "Texto novo.",
      });
      expect(edited.headers.location).toBe("/painel/imoveis/bairros?aviso=bairro-salvo");

      // Em uso por um imóvel: não sai.
      const property = await seed({ title: "Casa", neighborhoodId: id });
      const inUse = await post(jar, `/painel/imoveis/bairros/${id}/excluir`);
      expect(inUse.headers.location).toBe("/painel/imoveis/bairros?aviso=bairro-em-uso");
      expect(await listNeighborhoods(db)).toHaveLength(1);
      const confirm = await browse(app, jar, { url: `/painel/imoveis/bairros/${id}/excluir` });
      expect(confirm.body).toContain("Excluir o bairro Praia do Forte?");

      await db
        .update(properties)
        .set({ neighborhoodId: null })
        .where(eq(properties.id, property.id));
      const deleted = await post(jar, `/painel/imoveis/bairros/${id}/excluir`);
      expect(deleted.headers.location).toBe("/painel/imoveis/bairros?aviso=bairro-excluido");
      expect(await listNeighborhoods(db)).toHaveLength(0);
    });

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
        name: "Centro",
      });
      expect(refused.statusCode).toBe(403);
      expect(await listNeighborhoods(db)).toHaveLength(0);
      // O menu do assistente não mostra o item.
      const panel = await browse(app, assistant, { url: "/painel" });
      expect(panel.body).not.toContain('href="/painel/imoveis/bairros"');
    });

    it("o formulário do imóvel escolhe o bairro na lista, do município do imóvel", async () => {
      const centro = await seedNeighborhood(db, "Centro");
      const coroa = await seedNeighborhood(db, "Coroa Vermelha", { cityCode: CABRALIA });
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const form = await browse(app, jar, { url: "/painel/imoveis/novo" });
      expect(form.body).toContain('<select name="neighborhoodId"');
      expect(form.body).toContain('<optgroup label="Porto Seguro – BA">');
      expect(form.body).toContain(`<option value="${coroa}">Coroa Vermelha</option>`);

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
      expect(edit.body).toContain(`<option value="${centro}" selected>Centro</option>`);
      expect(edit.body).toContain("Centro, Porto Seguro – BA");
    });
  });
});
