import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  findPublicListing,
  type PublicListing,
  publishOffer,
  updateOffer,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { noConditions } from "../src/catalog/model.js";
import { appSettings, offerDailyStats, propertyPhotos, teamMembers } from "../src/db/schema.js";
import { hashtag, shareImageData, shareTexts, shortCode, shortLink } from "../src/share/texts.js";
import { CRECI_MAX, identityRows, NAME_MAX, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  loginWithLink,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import {
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  TEST_BASE_URL,
} from "./helpers.js";

const house: PropertyInput = {
  type: "house",
  title: "Casa com <quintal> e 3 quartos",
  description: "Casa térrea.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120,
  landArea: 300,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  // Bairro da lista (#176): o "Centro" é criado no beforeEach.
  neighborhoodId: null,
  reference: "Rua Exemplo, 100",
  latitude: "-16.450123",
  longitude: "-39.064321",
  locationPrecision: "neighborhood",
};

/** O Intl separa "R$" do número com espaço sem quebra; os testes comparam com espaço comum. */
const plain = (text: string) => text.replace(/\u00a0/g, " ");

const SITE = { name: "Imobiliária Exemplo", creci: undefined };

const BROWSER =
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";

describe("divulgar o anúncio nas redes (#172)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetCatalogData(db);
    house.neighborhoodId = await seedNeighborhood(db, "Centro");
    await resetAuthData(db);
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
      ]);
  });

  /** Casa à venda publicada, com financiamento e FGTS e uma foto. */
  async function seed({
    publish = true,
    author,
  }: {
    publish?: boolean;
    author?: SeededBroker;
  } = {}) {
    const id = await createListing(
      db,
      house,
      { purpose: "sale", priceCents: 48_000_000 },
      author ? { userId: author.id, responsibleMemberId: author.memberId } : undefined,
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("sem oferta");
    await updateOffer(db, id, offer.id, {
      priceCents: offer.priceCents,
      terms: {
        condoFeeCents: null,
        iptuCents: 120_000,
        iptuPeriod: "year",
        conditions: { ...noConditions(), acceptsFinancing: true, acceptsFgts: true },
      },
    });
    if (publish) await publishOffer(db, id, offer.id);
    const now = new Date();
    await db.insert(propertyPhotos).values({
      id: randomUUID(),
      propertyId: id,
      storageKey: `${randomUUID()}.jpg`,
      format: "jpeg",
      width: 2000,
      height: 1500,
      byteSize: 1000,
      position: 1,
      createdAt: now,
      updatedAt: now,
    });
    return { id, offerId: offer.id };
  }

  async function publicListing(id: string): Promise<PublicListing> {
    const found = await findPublicListing(db, id);
    if (!found || found === "gone") throw new Error("sem anúncio");
    return found;
  }

  describe("textos prontos", () => {
    it("monta o texto de cada canal com título, local, preço, características, condições e o link do canal", async () => {
      const { id } = await seed();
      const listing = await publicListing(id);
      const code = id.slice(0, 8).toUpperCase();
      const texts = Object.fromEntries(
        Object.entries(shareTexts(listing, TEST_BASE_URL, SITE)).map(([key, text]) => [
          key,
          plain(text),
        ]),
      ) as ReturnType<typeof shareTexts>;

      expect(texts.whatsapp).toBe(
        [
          "*Casa com <quintal> e 3 quartos*",
          "Casa à venda · R$ 480.000,00",
          "Centro, Porto Seguro – BA",
          "",
          "• 3 quartos · 2 banheiros · 1 vaga · 120 m² · 300 m² de terreno",
          "• IPTU R$ 100,00/mês",
          "• Aceita financiamento · Aceita FGTS",
          "",
          "Fotos e detalhes:",
          `${TEST_BASE_URL}/i/${code}?o=wa`,
        ].join("\n"),
      );
      // Instagram: sem negrito, link com o=ig e hashtags sem acento.
      expect(texts.instagram).not.toContain("*");
      expect(texts.instagram).toContain(`Fotos e detalhes: ${TEST_BASE_URL}/i/${code}?o=ig`);
      expect(texts.instagram).toContain("#imoveis #casaavenda #portoseguro #centro");
      // Texto curto: uma linha só.
      expect(texts.short).toBe(
        `Casa à venda · R$ 480.000,00 · Centro · 3 quartos, 2 banheiros, 1 vaga · ${TEST_BASE_URL}/i/${code}?o=wa`,
      );
      // A referência da rua nunca entra no texto (só a página do imóvel mostra).
      for (const text of Object.values(texts)) expect(text).not.toContain("Rua Exemplo");
    });

    it("com venda e aluguel no ar, o link leva a finalidade da oferta divulgada", async () => {
      const { id } = await seed();
      await addOffer(db, id, { purpose: "rent", priceCents: 300_000 });
      const rent = (await findProperty(db, id))?.offers.find((o) => o.purpose === "rent");
      if (!rent) throw new Error("sem aluguel");
      await publishOffer(db, id, rent.id);
      const found = await findPublicListing(db, id, "rent");
      if (!found || found === "gone") throw new Error("sem anúncio");
      expect(shortLink(TEST_BASE_URL, found, "ig")).toBe(
        `${TEST_BASE_URL}/i/${shortCode(id)}?o=ig&finalidade=rent`,
      );
      expect(plain(shareTexts(found, TEST_BASE_URL, SITE).whatsapp)).toContain(
        "Casa para alugar · R$ 3.000,00/mês",
      );
    });

    it("hashtag sem acento, espaço nem pontuação; os dados da imagem vêm do anúncio", async () => {
      expect(hashtag("São José d'Ajuda")).toBe("#saojosedajuda");
      expect(hashtag("  ")).toBe("");
      const { id } = await seed();
      const image = shareImageData(await publicListing(id), SITE);
      expect({ ...image, price: plain(image.price) }).toEqual({
        purpose: "Venda",
        price: "R$ 480.000,00",
        place: "Centro · Porto Seguro – BA",
        features: "3 quartos · 2 banheiros · 1 vaga",
        siteName: "Imobiliária Exemplo",
        creci: "",
        creciName: "",
      });
    });
  });

  describe("CRECI na divulgação (#525)", () => {
    /** Nome e CRECI nos tamanhos máximos que o painel aceita. */
    const longName = "N".repeat(NAME_MAX);
    const longCreci = "9".repeat(CRECI_MAX);

    it("os textos terminam com o nome e o CRECI do site; a imagem leva o CRECI", async () => {
      const { id } = await seed();
      const listing = await publicListing(id);
      const identity = { name: SITE.name, creci: "12345-F" };
      const texts = shareTexts(listing, TEST_BASE_URL, identity);
      for (const text of Object.values(texts)) {
        expect(text.endsWith("Imobiliária Exemplo · CRECI 12345-F")).toBe(true);
      }
      expect(shareImageData(listing, identity)).toMatchObject({
        creci: "CRECI 12345-F",
        creciName: "",
      });
    });

    it("o CRECI do responsável vale antes do do site, com o nome dele; sem o dele, vale o do site", async () => {
      const broker = await seedBroker(db);
      await db.update(teamMembers).set({ creci: "CRECI-BA 222-F", isPublic: true });
      const { id } = await seed({ author: broker });
      const listing = await publicListing(id);
      const identity = { name: SITE.name, creci: "111-J" };
      const name = listing.responsible?.name;
      expect(name).toBeTruthy();
      expect(shareTexts(listing, TEST_BASE_URL, identity).short).toMatch(
        new RegExp(`${name} · CRECI-BA 222-F$`),
      );
      expect(shareImageData(listing, identity).creciName).toBe(name);

      await db.update(teamMembers).set({ creci: null });
      expect(shareTexts(await publicListing(id), TEST_BASE_URL, identity).short).toMatch(
        /Imobiliária Exemplo · CRECI 111-J$/,
      );
    });

    it("nome e CRECI longos cabem no limite de cada rede", async () => {
      const { id } = await seed();
      const texts = shareTexts(await publicListing(id), TEST_BASE_URL, {
        name: longName,
        creci: longCreci,
      });
      // WhatsApp: a mensagem; Instagram: a legenda; texto curto: o status do WhatsApp.
      const limits = { whatsapp: 65_536, instagram: 2200, short: 700 };
      for (const channel of ["whatsapp", "instagram", "short"] as const) {
        expect(texts[channel]).toContain(`${longName} · CRECI ${longCreci}`);
        expect([...texts[channel]].length, channel).toBeLessThanOrEqual(limits[channel]);
      }
    });

    it("sem CRECI, a tela avisa e aponta onde preencher; com ele, não avisa", async () => {
      const { id } = await seed();
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const url = `/painel/imoveis/${id}/divulgar`;
      const missing = await browse(app, owner, { url });
      expect(missing.body).toContain("saindo sem CRECI");
      expect(missing.body).toContain('href="/painel/site/sobre"');
      expect(missing.body).toContain('data-creci=""');

      await db.insert(appSettings).values({ key: SITE_KEYS.creci, value: "12345-F" });
      const filled = await browse(app, owner, { url });
      expect(filled.body).not.toContain("saindo sem CRECI");
      expect(filled.body).toContain('data-creci="CRECI 12345-F"');
      expect(filled.body).toContain("Imobiliária Exemplo · CRECI 12345-F");
    });

    it("ao corretor, o aviso aponta o próprio perfil quando o nome dele sai no site", async () => {
      const broker = await seedBroker(db);
      await db.update(teamMembers).set({ creci: null, isPublic: true });
      const { id } = await seed({ author: broker });
      const session = await loginWithLink(app, mailer, broker.email);
      const page = await browse(app, session, { url: `/painel/imoveis/${id}/divulgar` });
      expect(page.body).toContain('href="/painel/perfil"');
      expect(page.body).not.toContain('href="/painel/site/sobre"');
    });
  });

  describe("link curto /i/<referência>", () => {
    async function counters() {
      const rows = await db.select().from(offerDailyStats);
      return Object.fromEntries(rows.map((row) => [row.source, row.views]));
    }

    it("redireciona ao anúncio mantendo a origem, e a visita conta na origem certa", async () => {
      const { id } = await seed();
      const code = id.slice(0, 8).toUpperCase();
      const response = await app.inject({ url: `/i/${code}?o=wa` });
      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe(`/imoveis/${id}?o=wa`);
      expect(response.headers["cache-control"]).toBe("no-store");
      // O código vale também em minúsculas; a finalidade passa adiante.
      const lower = await app.inject({ url: `/i/${code.toLowerCase()}?o=ig&finalidade=sale` });
      expect(lower.headers.location).toBe(`/imoveis/${id}?o=ig&finalidade=sale`);
      // Origem ou finalidade fora da lista: descartadas, sem erro.
      const odd = await app.inject({ url: `/i/${code}?o=${"x".repeat(80)}&finalidade=venda` });
      expect(odd.statusCode).toBe(302);
      expect(odd.headers.location).toBe(`/imoveis/${id}`);
      // O link curto em si não conta nada.
      expect(await counters()).toEqual({});

      for (const url of [`/imoveis/${id}?o=wa`, `/imoveis/${id}?o=ig&finalidade=sale`]) {
        const page = await app.inject({ url, headers: { "user-agent": BROWSER } });
        expect(page.statusCode).toBe(200);
      }
      expect(await counters()).toEqual({ wa: 1, ig: 1 });
    });

    it("responde 404 ao código fora do formato, desconhecido ou de rascunho nunca publicado", async () => {
      const { id } = await seed({ publish: false });
      for (const url of [`/i/${id.slice(0, 8)}`, "/i/00000000", "/i/xyz", `/i/${id}`]) {
        const response = await app.inject({ url });
        expect(response.statusCode, url).toBe(404);
        expect(response.body, url).toContain("Página não encontrada");
        expect(response.body, url).not.toContain(id);
      }
    });

    it("anúncio retirado do site: o link leva à página do imóvel, que responde 410", async () => {
      const { id, offerId } = await seed();
      await withdrawOffer(db, id, offerId);
      const response = await app.inject({ url: `/i/${id.slice(0, 8)}?o=wa` });
      expect(response.statusCode).toBe(302);
      const page = await app.inject({ url: response.headers.location as string });
      expect(page.statusCode).toBe(410);
    });
  });

  describe("tela Divulgar do painel", () => {
    const shareUrl = (id: string) => `/painel/imoveis/${id}/divulgar`;

    it("sem sessão, leva à entrada", async () => {
      const { id } = await seed();
      const response = await app.inject({ url: shareUrl(id) });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toMatch(/^\/entrar(\?|$)/);
    });

    it("mostra os três textos editáveis, os links do canal e as imagens montadas no navegador", async () => {
      const { id } = await seed();
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const response = await browse(app, owner, { url: shareUrl(id) });
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      const html = plain(response.body);
      const code = id.slice(0, 8).toUpperCase();
      expect(html).toContain("Divulgar este imóvel");
      for (const channel of ["whatsapp", "instagram", "short"]) {
        expect(html).toContain(`id="texto-${channel}-campo"`);
      }
      expect(html).toContain(`${TEST_BASE_URL}/i/${code}?o=wa`);
      expect(html).toContain(`${TEST_BASE_URL}/i/${code}?o=ig`);
      // O título vai escapado no textarea.
      expect(html).toContain("*Casa com &lt;quintal> e 3 quartos*");
      expect(html).not.toContain("<quintal>");
      // Botões de copiar e compartilhar e as imagens nascem escondidos: o script os mostra.
      expect(html).toContain("data-share-copy hidden");
      expect(html).toContain("Copiar texto");
      expect(html).toContain("Compartilhar pelo celular");
      expect(html).toMatch(/<canvas width="1080" height="1080"[^>]*data-share-canvas="feed"/);
      expect(html).toMatch(/<canvas width="1080" height="1920"[^>]*data-share-canvas="story"/);
      expect(html).toContain('data-price="R$ 480.000,00"');
      expect(html).toContain('data-site="Imobiliária Exemplo"');
      expect(html).toMatch(
        /<option value="\/fotos\/[0-9a-f-]+-1600\.jpg">Foto principal<\/option>/,
      );
      expect(html).toContain("Baixar as duas imagens");
      // Palavras do corretor (#529): o código de origem vai só nos links, não na explicação.
      expect(html).toContain("Cada canal tem o seu link");
      expect(html).not.toContain("o=wa no WhatsApp");
      expect(html).toContain("QR Code para celular");
      expect(html).toContain("QR Code para gráfica");
      expect(html).toContain("/assets/divulgar.js");
      // CSP atual: sem script inline nem origem externa; o canvas usa só a foto do site.
      expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
      expect(response.headers["content-security-policy"]).toContain("script-src 'self'");
      expect(response.headers["content-security-policy"]).not.toContain("frame-src");
    });

    it("sem oferta no ar, volta à página do imóvel com o aviso", async () => {
      const { id } = await seed({ publish: false });
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const response = await browse(app, owner, { url: shareUrl(id) });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe(`/painel/imoveis/${id}?aviso=divulgar-indisponivel`);
      const page = await browse(app, owner, { url: `/painel/imoveis/${id}` });
      expect(page.body).not.toContain(`href="/painel/imoveis/${id}/divulgar"`);
    });

    it("a página do imóvel leva à tela Divulgar quando há oferta no ar", async () => {
      const { id } = await seed();
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const page = await browse(app, owner, { url: `/painel/imoveis/${id}` });
      expect(page.body).toContain(`href="/painel/imoveis/${id}/divulgar"`);
    });

    it("o corretor divulga o imóvel que mantém e recebe 404 no alheio", async () => {
      const broker = await seedBroker(db);
      const own = await seed({ author: broker });
      const other = await seed();
      const session = await loginWithLink(app, mailer, broker.email);
      expect((await browse(app, session, { url: shareUrl(own.id) })).statusCode).toBe(200);
      const denied = await browse(app, session, { url: shareUrl(other.id) });
      expect(denied.statusCode).toBe(404);
    });

    it("id malformado ou imóvel inexistente: volta à lista", async () => {
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const missing = await browse(app, owner, { url: shareUrl(randomUUID()) });
      expect(missing.statusCode).toBe(303);
      expect(missing.headers.location).toBe("/painel/imoveis?aviso=nao-encontrado");
    });
  });
});
