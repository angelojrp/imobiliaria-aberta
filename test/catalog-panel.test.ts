import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { neighborhoods, offers, properties } from "../src/db/schema.js";
import {
  browse,
  type CookieJar,
  createListingByPanel,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, seedNeighborhood } from "./helpers.js";

const MISSING_ID = "00000000-0000-4000-8000-000000000000";

const listing = {
  type: "house",
  title: "Casa com 3 quartos perto da praia",
  description: "Quintal amplo, a duas quadras do mar.",
  bedrooms: "3",
  bathrooms: "2",
  parkingSpaces: "1",
  builtArea: "120",
  landArea: "360",
  // Santa Cruz Cabrália (BA), da lista do IBGE (#163).
  state: "BA",
  cityCode: "2927705",
  // Bairro da lista do dono (#176): o id é criado a cada teste (beforeEach).
  neighborhoodId: "",
  reference: "Rua das Jangadas, 42",
  latitude: "",
  longitude: "",
  locationPrecision: "neighborhood",
  purpose: "sale",
  price: "450.000",
};

/** Endereço e ponto fictícios para os testes de precisão. */
const POINT = { latitude: "-16,2861", longitude: "-39,0247" };

describe("cadastro de imóveis e ofertas no painel", async () => {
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
    listing.neighborhoodId = await seedNeighborhood(db, "Coroa Vermelha", { cityCode: 2927705 });
  });

  /** Cadastra pelo painel (rascunho e abas) e devolve o id do imóvel. */
  const createListing = (jar: CookieJar, form: Record<string, string> = listing) =>
    createListingByPanel(app, jar, form);

  async function post(jar: CookieJar, url: string, form: Record<string, string> = {}) {
    const csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrf, ...form } });
  }

  async function offerOf(propertyId: string, purpose = "sale") {
    const list = await db.select().from(offers).where(eq(offers.propertyId, propertyId));
    const offer = list.find((item) => item.purpose === purpose);
    if (!offer) throw new Error("oferta não encontrada");
    return offer;
  }

  /**
   * O que o site mostra: a home e a página de cada imóvel listado nela (#21),
   * onde ficam a descrição, os campos adicionais e a localização.
   */
  const siteBody = async () => {
    const page = (await app.inject({ url: "/" })).body;
    const links = [...page.matchAll(/class="card-link" href="(\/imoveis\/[^"?]+)/g)].map(
      (m) => m[1] as string,
    );
    const pages = await Promise.all(links.map(async (url) => (await app.inject({ url })).body));
    return [page, ...pages].join("\n");
  };
  const home = siteBody;
  /** O HTML sem os valores de atributo, que podem conter < sem abrir elemento. */
  const outsideAttributes = (html: string) => html.replace(/="[^"]*"/g, '=""');

  describe("sem sessão", () => {
    it.each(["/painel/imoveis", "/painel/imoveis/novo", `/painel/imoveis/${MISSING_ID}`])(
      "GET %s leva à tela de entrada",
      async (url) => {
        const response = await app.inject({ url });
        expect(response.statusCode).toBe(303);
        expect(response.headers.location).toMatch(/^\/entrar(\?|$)/);
      },
    );

    it.each([
      "/painel/imoveis",
      `/painel/imoveis/${MISSING_ID}/dados`,
      `/painel/imoveis/${MISSING_ID}/localizacao`,
      `/painel/imoveis/${MISSING_ID}/midia`,
      `/painel/imoveis/${MISSING_ID}/ofertas`,
      `/painel/imoveis/${MISSING_ID}/ofertas/${MISSING_ID}/publicar`,
      `/painel/imoveis/${MISSING_ID}/ofertas/${MISSING_ID}/retirar`,
      `/painel/imoveis/${MISSING_ID}/ofertas/${MISSING_ID}`,
      `/painel/imoveis/${MISSING_ID}/ofertas/${MISSING_ID}/disponivel`,
      `/painel/imoveis/${MISSING_ID}/ofertas/${MISSING_ID}/indisponivel`,
    ])("POST %s responde 401 e não grava nada", async (url) => {
      const response = await app.inject({ method: "POST", url, payload: listing });
      expect(response.statusCode).toBe(401);
      expect(await db.select().from(properties)).toHaveLength(0);
    });
  });

  it("recusa cadastro sem token CSRF", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const response = await browse(app, jar, {
      method: "POST",
      url: "/painel/imoveis",
      form: listing,
    });
    expect(response.statusCode).toBe(403);
    expect(await db.select().from(properties)).toHaveLength(0);
  });

  it("assistente cadastra um imóvel com oferta em rascunho, que não aparece no site", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const id = await createListing(jar);

    const [property] = await db.select().from(properties).where(eq(properties.id, id));
    expect(property).toMatchObject({
      type: "house",
      title: listing.title,
      description: listing.description,
      bedrooms: 3,
      bathrooms: 2,
      parkingSpaces: 1,
      builtArea: 120,
      landArea: 360,
    });
    const offer = await offerOf(id);
    expect(offer).toMatchObject({ purpose: "sale", priceCents: 45_000_000, status: "draft" });
    expect(offer.publishedAt).toBeNull();

    const page = await browse(app, jar, { url: `/painel/imoveis/${id}?aviso=imovel-criado` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Rascunho criado.");
    expect(page.body).toContain("Rascunho");
    const price = await browse(app, jar, { url: `/painel/imoveis/${id}/preco` });
    expect(price.body).toContain('value="450.000,00"');

    const list = await browse(app, jar, { url: "/painel/imoveis" });
    expect(list.body).toContain(listing.title);
    expect(list.body).toContain("Rascunho");

    expect(await home()).not.toContain(listing.title);
    expect(await home()).toContain("Nenhum imóvel anunciado no momento.");
  });

  describe("rascunho com 7 campos (#253)", () => {
    const draft = () => ({
      purpose: "rent",
      type: "apartment",
      price: "1.800",
      title: "Apartamento com varanda",
      state: "BA",
      cityCode: "2927705",
      neighborhoodId: "",
    });

    it("pede só o essencial e diz o que fica para depois", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const { body } = await browse(app, jar, { url: "/painel/imoveis/novo" });
      const names = [...body.matchAll(/<(?:input|select|textarea) [^>]*name="(\w+)"/g)].map(
        (match) => match[1],
      );
      expect([...new Set(names)].filter((name) => name !== "_csrf")).toEqual([
        ...Object.keys(draft()),
        "newNeighborhood",
      ]);
      expect(body).toContain("Depois, no rascunho");
      const assistant = await loginWithLink(app, mailer, users.assistant.email);
      const page = await browse(app, assistant, { url: "/painel/imoveis/novo" });
      expect(page.body).not.toContain('name="newNeighborhood"');
      expect(page.body).toContain("Deixe em branco e avise o dono.");
    });

    it("mostra só o município, ou o bairro se houver, nunca a referência ou o ponto", async () => {
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const cases = [
        ["", "city"],
        [listing.neighborhoodId, "neighborhood"],
      ] as const;
      for (const [neighborhoodId, locationPrecision] of cases) {
        // O que não é do rascunho, enviado à mão, é descartado.
        const response = await post(jar, "/painel/imoveis", {
          ...draft(),
          neighborhoodId,
          locationPrecision: "point",
          reference: "Rua das Jangadas, 42",
          ...POINT,
        });
        const id = String(response.headers.location).split("/")[3] ?? "";
        expect(response.headers.location).toBe(`/painel/imoveis/${id}/preco?aviso=imovel-criado`);
        const [property] = await db.select().from(properties).where(eq(properties.id, id));
        expect(property).toMatchObject({
          locationPrecision,
          neighborhoodId: neighborhoodId || null,
          reference: "",
          latitude: null,
        });
        expect((await offerOf(id, "rent")).status).toBe("draft");
        expect((await app.inject({ url: `/imoveis/${id}` })).statusCode).toBe(410);
      }
      expect(await home()).not.toContain("Apartamento com varanda");
    });
  });

  describe("busca na lista (#255)", () => {
    const search = async (jar: CookieJar, q: string, more = "") =>
      (await browse(app, jar, { url: `/painel/imoveis?q=${encodeURIComponent(q)}${more}` })).body;
    const titles = (html: string) =>
      [...html.matchAll(/class="prop-title"[^>]*>([^<]+)</g)].map((match) => match[1]).sort();
    const totals = (html: string) =>
      [...html.matchAll(/<span class="n">(\d+)</g)].map((match) => Number(match[1]));

    async function seedTwo(jar: CookieJar) {
      const first = await createListing(jar, {
        ...listing,
        title: "Sobrado azul",
        reference: "Perto da praça São João",
      });
      const second = await createListing(jar, {
        ...listing,
        title: "Galpão 100% novo",
        neighborhoodId: "",
        reference: "",
        latitude: "",
        longitude: "",
        locationPrecision: "city",
      });
      const offer = await offerOf(second);
      await post(jar, `/painel/imoveis/${second}/ofertas/${offer.id}/publicar`);
      return { first, second };
    }

    it("acha por título, bairro, referência e código, sem curinga", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const { first } = await seedTwo(jar);
      const code = first.slice(0, 8);
      const [area] = await db
        .select()
        .from(neighborhoods)
        .where(eq(neighborhoods.id, listing.neighborhoodId));
      for (const q of ["SOBRADO", area?.name ?? "?", "praca sao joao", code, `Cód. ${code}`]) {
        expect(titles(await search(jar, q)), q).toEqual(["Sobrado azul"]);
      }
      expect(titles(await search(jar, "%"))).toEqual(["Galpão 100% novo"]);
      expect(titles(await search(jar, "_"))).toEqual([]);
    });

    it("combina com a situação, e os totais acompanham o resultado", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      await seedTwo(jar);
      const page = await search(jar, "sobrado");
      expect(totals(page).slice(0, 3)).toEqual([1, 0, 1]);
      expect(page).toMatch(/href="\/painel\/imoveis\?situacao=rascunhos&(?:amp;)?q=sobrado"/);

      const published = await search(jar, "sobrado", "&situacao=publicadas");
      expect(published).toContain("Nenhum imóvel para “sobrado” nesta situação.");
      expect(published).toContain('<input type="hidden" name="situacao" value="publicadas"');
      expect(published).toMatch(/href="\/painel\/imoveis\?situacao=publicadas">\s*Limpar busca/);
    });

    it("sem resultado, diz o que foi buscado, com escape, e oferece limpar", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      await seedTwo(jar);
      const page = await search(jar, "<b>castelo");
      expect(page).toContain("Nenhum imóvel para “&lt;b>castelo”.");
      expect(outsideAttributes(page)).not.toContain("<b>castelo");
      expect(page).toMatch(/href="\/painel\/imoveis">\s*Limpar busca/);
    });

    it("não busca pelos dados do proprietário", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const { first } = await seedTwo(jar);
      const saved = await post(jar, `/painel/imoveis/${first}/proprietario`, {
        name: "Zulmira Exemplo",
        phone: "73999990000",
        email: "zulmira@example.com",
        notes: "",
      });
      expect(saved.statusCode).toBe(303);
      for (const q of ["zulmira", "73999990000", "zulmira@example.com"]) {
        expect(titles(await search(jar, q)), q).toEqual([]);
      }
    });
  });

  it("mostra os erros e mantém o que foi digitado, sem gravar", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
    const response = await browse(app, jar, {
      method: "POST",
      url: "/painel/imoveis",
      form: {
        _csrf: csrf,
        ...listing,
        title: "<a",
        price: '"><img src=x>',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Confira os campos destacados.");
    expect(response.body).toContain("Escreva um título de 3 a 120 caracteres.");
    expect(response.body).toContain("Informe o preço em reais");
    expect(response.body).toContain('value="<a"');
    expect(response.body).toContain("&#34;><img src=x");
    expect(outsideAttributes(response.body)).not.toContain("<img");
    expect(response.body).toMatch(/<option value="house" selected>/);
    expect(response.body).toMatch(/name="purpose" value="sale" required checked/);
    expect(await db.select().from(properties)).toHaveLength(0);
  });

  it("grava a área com casa decimal e a mostra com vírgula no painel e no site", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar, { ...listing, builtArea: "120,5", landArea: "360.5" });
    const [property] = await db.select().from(properties).where(eq(properties.id, id));
    expect(property).toMatchObject({ builtArea: 120.5, landArea: 360.5 });

    const panel = await browse(app, jar, { url: `/painel/imoveis/${id}/dados` });
    expect(panel.body).toContain('name="builtArea" value="120,5"');
    expect(panel.body).toContain('name="landArea" value="360,5"');

    const offer = await offerOf(id);
    await post(jar, `/painel/imoveis/${id}/ofertas/${offer.id}/publicar`);
    const site = await home();
    expect(site).toContain("<span>120,5 m²</span>");
    expect(site).toContain("<span>360,5 m² de terreno</span>");
  });

  it("grava os links de vídeo e de tour 360°, mostra no formulário e apaga ao esvaziar", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    const id = await createListing(jar, {
      ...listing,
      videoUrl: `  ${video}  `,
      tourUrl: "https://my.matterport.com/show/?m=SxQL3iGyoDo",
    });
    const [saved] = await db.select().from(properties).where(eq(properties.id, id));
    expect(saved).toMatchObject({
      videoUrl: video,
      tourUrl: "https://my.matterport.com/show/?m=SxQL3iGyoDo",
    });

    const panel = await browse(app, jar, { url: `/painel/imoveis/${id}/fotos` });
    expect(panel.body).toContain(`name="videoUrl" type="url" value="${video}"`);
    expect(panel.body).toContain("Link do tour 360°");

    const cleared = await post(jar, `/painel/imoveis/${id}/midia`, {
      videoUrl: "",
      tourUrl: "",
    });
    expect(cleared.statusCode).toBe(303);
    const [after] = await db.select().from(properties).where(eq(properties.id, id));
    expect(after).toMatchObject({ videoUrl: null, tourUrl: null });
  });

  it("recusa link de vídeo ou tour que não seja https, sem gravar", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);
    const response = await post(jar, `/painel/imoveis/${id}/midia`, {
      videoUrl: "http://exemplo.com.br/video",
      tourUrl: "javascript:alert(1)",
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Cole o link completo do vídeo, começando com https://.");
    expect(response.body).toContain("Cole o link completo do tour 360°, começando com https://.");
    expect(response.body).toContain('value="http://exemplo.com.br/video"');
    const [property] = await db.select().from(properties);
    expect(property).toMatchObject({ videoUrl: null, tourUrl: null });
  });

  it("ignora campos fora do formulário, como o estado da oferta", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar, { ...listing, status: "published" });
    expect((await offerOf(id)).status).toBe("draft");
    expect(await home()).not.toContain(listing.title);
  });

  it("publica, retira e publica de novo; o site mostra só a oferta publicada", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const id = await createListing(jar);
    const offer = await offerOf(id);
    const offerUrl = `/painel/imoveis/${id}/ofertas/${offer.id}`;

    const published = await post(jar, `${offerUrl}/publicar`);
    expect(published.statusCode).toBe(303);
    expect(published.headers.location).toBe(`/painel/imoveis/${id}?aviso=oferta-publicada`);
    const afterPublish = await offerOf(id);
    expect(afterPublish.status).toBe("published");
    expect(afterPublish.publishedAt).toBeInstanceOf(Date);
    expect(afterPublish.availabilityCheckedAt).toEqual(afterPublish.publishedAt);

    let site = await home();
    expect(site).toContain(listing.title);
    expect(site).toContain('<span class="chip chip-solid">À venda</span>');
    expect(site.replace(/\s/g, " ")).toContain("R$ 450.000,00");
    expect(site).toContain("<span>3 quartos</span>");
    expect(site).toContain("<span>2 banheiros</span>");
    expect(site).toContain("<span>1 vaga</span>");
    expect(site).toContain("<span>120 m²</span>");

    const again = await post(jar, `${offerUrl}/publicar`);
    expect(again.headers.location).toBe(`/painel/imoveis/${id}?aviso=ja-publicada`);
    expect((await offerOf(id)).publishedAt).toEqual(afterPublish.publishedAt);

    const withdrawn = await post(jar, `${offerUrl}/retirar`);
    expect(withdrawn.headers.location).toBe(`/painel/imoveis/${id}?aviso=oferta-retirada`);
    expect((await offerOf(id)).status).toBe("withdrawn");
    site = await home();
    expect(site).not.toContain(listing.title);

    const withdrawnAgain = await post(jar, `${offerUrl}/retirar`);
    expect(withdrawnAgain.headers.location).toBe(`/painel/imoveis/${id}?aviso=nao-publicada`);

    await post(jar, `${offerUrl}/publicar`);
    const republished = await offerOf(id);
    expect(republished.status).toBe("published");
    expect(republished.availabilityCheckedAt).toEqual(republished.publishedAt);
    expect(republished.availabilityCheckedAt?.getTime()).toBeGreaterThan(
      afterPublish.availabilityCheckedAt?.getTime() ?? 0,
    );
    expect(await home()).toContain(listing.title);
  });

  it("liga a edição à página do anúncio só com oferta publicada e disponível (#248)", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const id = await createListing(jar);
    const url = `/painel/imoveis/${id}`;
    expect((await browse(app, jar, { url })).body).not.toContain("Ver anúncio");

    const offer = await offerOf(id);
    await post(jar, `${url}/ofertas/${offer.id}/publicar`);
    expect((await browse(app, jar, { url })).body).toMatch(
      new RegExp(`href="/imoveis/${id}"[^>]*>(?:(?!</a>)[^])*Ver anúncio`),
    );

    await post(jar, `${url}/ofertas/${offer.id}/indisponivel`);
    expect((await browse(app, jar, { url })).body).not.toContain("Ver anúncio");
  });

  it("confirma a disponibilidade e tira do site a oferta indisponível", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const id = await createListing(jar);
    const offer = await offerOf(id);
    const offerUrl = `/painel/imoveis/${id}/ofertas/${offer.id}`;
    expect(offer.available).toBe(true);
    expect(offer.availabilityCheckedAt).toBeNull();
    await post(jar, `${offerUrl}/publicar`);
    expect(await home()).toContain(listing.title);
    expect((await offerOf(id)).availabilityCheckedAt).toBeInstanceOf(Date);
    const published = await browse(app, jar, { url: `/painel/imoveis/${id}` });
    expect(published.body).toContain("última confirmação em");
    expect(published.body).not.toContain("nunca confirmada");

    const unavailable = await post(jar, `${offerUrl}/indisponivel`);
    expect(unavailable.statusCode).toBe(303);
    expect(unavailable.headers.location).toBe(`/painel/imoveis/${id}?aviso=oferta-indisponivel`);
    const after = await offerOf(id);
    expect(after.available).toBe(false);
    expect(after.status).toBe("published");
    expect(after.availabilityCheckedAt).toBeInstanceOf(Date);
    expect(await home()).not.toContain(listing.title);

    // Republicar a indisponível não confirma a disponibilidade.
    await post(jar, `${offerUrl}/retirar`);
    await post(jar, `${offerUrl}/publicar`);
    const republished = await offerOf(id);
    expect(republished.available).toBe(false);
    expect(republished.availabilityCheckedAt).toEqual(after.availabilityCheckedAt);

    const confirmed = await post(jar, `${offerUrl}/disponivel`);
    expect(confirmed.headers.location).toBe(
      `/painel/imoveis/${id}?aviso=disponibilidade-confirmada`,
    );
    expect((await offerOf(id)).available).toBe(true);
    expect(await home()).toContain(listing.title);

    const panel = await browse(app, jar, { url: `/painel/imoveis/${id}` });
    expect(panel.body).toContain("última confirmação em");

    const missing = await post(jar, `/painel/imoveis/${id}/ofertas/${MISSING_ID}/disponivel`);
    expect(missing.headers.location).toBe("/painel/imoveis?aviso=nao-encontrado");
  });

  it("edita os dados do imóvel e o preço, e o site mostra os novos valores", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);
    const offer = await offerOf(id);
    await post(jar, `/painel/imoveis/${id}/ofertas/${offer.id}/publicar`);

    const edited = await post(jar, `/painel/imoveis/${id}/dados`, {
      type: "apartment",
      title: "Apartamento de frente para o mar",
      description: "",
      bedrooms: "2",
      bathrooms: "",
      parkingSpaces: "",
      builtArea: "",
      landArea: "",
    });
    expect(edited.statusCode).toBe(303);
    expect(edited.headers.location).toBe(`/painel/imoveis/${id}/dados?aviso=imovel-salvo`);

    const moved = await post(jar, `/painel/imoveis/${id}/localizacao`, {
      state: "BA",
      cityCode: "2925303",
      neighborhoodId: "",
      reference: "",
      latitude: "",
      longitude: "",
      locationPrecision: "city",
    });
    expect(moved.headers.location).toBe(
      `/painel/imoveis/${id}/localizacao?aviso=localizacao-salva`,
    );

    const price = await post(jar, `/painel/imoveis/${id}/ofertas/${offer.id}`, {
      price: "399.900,50",
    });
    expect(price.headers.location).toBe(
      `/painel/imoveis/${id}/preco?finalidade=sale&aviso=oferta-salva`,
    );

    const [property] = await db.select().from(properties).where(eq(properties.id, id));
    expect(property).toMatchObject({
      type: "apartment",
      title: "Apartamento de frente para o mar",
      bedrooms: 2,
      bathrooms: null,
      builtArea: null,
    });
    expect((await offerOf(id)).priceCents).toBe(39_990_050);
    expect((await offerOf(id)).status).toBe("published");

    const site = (await home()).replace(/\s/g, " ");
    expect(site).toContain("Apartamento de frente para o mar");
    expect(site.replace(/\s/g, " ")).toContain("R$ 399.900,50");
    expect(site).toContain("Porto Seguro – BA");
    expect(site).not.toContain("Coroa Vermelha");
    expect(site).not.toContain(listing.title);
  });

  it("recusa preço inválido na edição e mostra o erro junto da oferta", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);
    const offer = await offerOf(id);

    const response = await post(jar, `/painel/imoveis/${id}/ofertas/${offer.id}`, {
      price: "0",
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Informe o preço em reais");
    expect((await offerOf(id)).priceCents).toBe(45_000_000);
  });

  it("recusa dados inválidos na edição do imóvel", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);

    const response = await post(jar, `/painel/imoveis/${id}/dados`, {
      ...listing,
      title: "Título digitado",
      type: "",
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Escolha o tipo do imóvel.");
    // A mesma aba volta, com o que foi digitado.
    expect(response.body).toMatch(/aria-current="page"[^>]*>Dados</);
    expect(response.body).toContain('value="Título digitado"');
    const [property] = await db.select().from(properties).where(eq(properties.id, id));
    expect(property?.type).toBe("house");
  });

  it("acrescenta a oferta de aluguel e recusa uma segunda oferta de venda", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);

    const page = await browse(app, jar, { url: `/painel/imoveis/${id}/preco?finalidade=rent` });
    expect(page.body).toContain("Nova oferta de aluguel");
    expect(page.body).toContain('name="purpose" value="rent"');
    expect(page.body).toContain("Aceita animais");
    expect(page.body).not.toContain("Aceita financiamento");

    const rent = await post(jar, `/painel/imoveis/${id}/ofertas`, {
      purpose: "rent",
      price: "2.500",
    });
    expect(rent.headers.location).toBe(
      `/painel/imoveis/${id}/preco?finalidade=rent&aviso=oferta-criada`,
    );
    const rentOffer = await offerOf(id, "rent");
    expect(rentOffer).toMatchObject({ priceCents: 250_000, status: "draft" });

    const full = await browse(app, jar, { url: `/painel/imoveis/${id}/preco?finalidade=rent` });
    expect(full.body).not.toContain("Nova oferta");

    const duplicate = await post(jar, `/painel/imoveis/${id}/ofertas`, {
      purpose: "sale",
      price: "500.000",
    });
    expect(duplicate.statusCode).toBe(400);
    expect(duplicate.body).toContain("já tem uma oferta com essa finalidade");
    expect(await db.select().from(offers).where(eq(offers.propertyId, id))).toHaveLength(2);

    // Só a oferta publicada aparece, com o preço mensal.
    await post(jar, `/painel/imoveis/${id}/ofertas/${rentOffer.id}/publicar`);
    const site = (await home()).replace(/\s/g, " ");
    expect(site).toContain('<span class="chip chip-solid">Para alugar</span>');
    expect(site.replace(/\s/g, " ")).toContain('R$ 2.500,00</span><span class="per">/mês</span>');
    expect(site).not.toContain('<span class="chip chip-solid">À venda</span>');
  });

  it("não age sobre imóvel ou oferta inexistente, nem sobre oferta de outro imóvel", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const first = await createListing(jar);
    const second = await createListing(jar, { ...listing, title: "Terreno no centro" });
    const offerOfFirst = await offerOf(first);

    const page = await browse(app, jar, { url: `/painel/imoveis/${MISSING_ID}` });
    expect(page.statusCode).toBe(303);
    expect(page.headers.location).toBe("/painel/imoveis?aviso=nao-encontrado");

    const crossed = await post(
      jar,
      `/painel/imoveis/${second}/ofertas/${offerOfFirst.id}/publicar`,
    );
    expect(crossed.headers.location).toBe("/painel/imoveis?aviso=nao-encontrado");
    expect((await offerOf(first)).status).toBe("draft");

    const crossedPrice = await post(jar, `/painel/imoveis/${second}/ofertas/${offerOfFirst.id}`, {
      price: "1",
    });
    expect(crossedPrice.headers.location).toBe("/painel/imoveis?aviso=nao-encontrado");
    expect((await offerOf(first)).priceCents).toBe(45_000_000);

    const missingOffer = await post(jar, `/painel/imoveis/${MISSING_ID}/ofertas`, {
      purpose: "rent",
      price: "1.000",
    });
    expect(missingOffer.headers.location).toBe("/painel/imoveis?aviso=nao-encontrado");

    const badId = await browse(app, jar, { url: "/painel/imoveis/nao-e-uuid" });
    expect(badId.statusCode).toBe(400);
  });

  describe("localização", () => {
    /** Cadastra, publica e devolve o id do imóvel e o HTML do site. */
    async function publishWith(jar: CookieJar, form: Record<string, string>) {
      const id = await createListing(jar, { ...listing, ...form });
      await post(jar, `/painel/imoveis/${id}/ofertas/${(await offerOf(id)).id}/publicar`);
      return { id, site: await home() };
    }

    it("publica oferta sem coordenadas; o site mostra município e bairro, sem a referência", async () => {
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const { id, site } = await publishWith(jar, {});

      const [property] = await db.select().from(properties).where(eq(properties.id, id));
      expect(property).toMatchObject({
        cityCode: 2927705,
        city: "",
        neighborhoodId: listing.neighborhoodId,
        neighborhood: "",
        reference: "Rua das Jangadas, 42",
        latitude: null,
        longitude: null,
        locationPrecision: "neighborhood",
      });
      expect((await offerOf(id)).status).toBe("published");
      expect(site).toContain(listing.title);
      expect(site).toContain("Coroa Vermelha, Santa Cruz Cabrália – BA");
      expect(site).not.toContain("Rua das Jangadas");
      expect(site).not.toContain("openstreetmap");
    });

    it("mostra só o município quando é o que o corretor autorizou", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const { site } = await publishWith(jar, { ...POINT, locationPrecision: "city" });
      expect(site).toContain("Santa Cruz Cabrália – BA");
      expect(site).not.toContain("Coroa Vermelha");
      expect(site).not.toContain("Rua das Jangadas");
      expect(site).not.toContain("-16.2861");
      expect(site).not.toContain("openstreetmap");
    });

    it("mostra a referência sem o ponto quando a precisão é a referência", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const { site } = await publishWith(jar, { ...POINT, locationPrecision: "reference" });
      expect(site).toContain(
        "Coroa Vermelha, Santa Cruz Cabrália – BA · Referência: Rua das Jangadas, 42",
      );
      expect(site).not.toContain("-16.2861");
      expect(site).not.toContain("openstreetmap");
    });

    it("mostra o ponto no mapa só com a precisão máxima", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const { id, site } = await publishWith(jar, { ...POINT, locationPrecision: "point" });
      const [property] = await db.select().from(properties).where(eq(properties.id, id));
      expect(property).toMatchObject({ latitude: "-16.286100", longitude: "-39.024700" });
      expect(site).toContain("Rua das Jangadas, 42");
      expect(site).toContain("openstreetmap.org/?mlat=-16.2861&mlon=-39.0247");

      const panel = await browse(app, jar, { url: `/painel/imoveis/${id}/localizacao` });
      expect(panel.body).toContain('name="latitude" value="-16.2861"');
      expect(panel.body).toContain("O anúncio mostra esta localização:");
      expect(panel.body).toMatch(/<option value="point" selected>/);
    });

    it("recusa precisão sem o dado correspondente e coordenada inválida, sem gravar", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const id = await createListing(jar);
      const before = await db.select().from(properties);
      const cases: [Record<string, string>, string][] = [
        [{ locationPrecision: "point" }, "informe a latitude e a longitude"],
        [
          { neighborhoodId: "", locationPrecision: "neighborhood" },
          "escolha o bairro ou localidade",
        ],
        [{ neighborhoodId: MISSING_ID }, "Escolha o bairro na lista."],
        [{ neighborhoodId: "Centro" }, "Escolha o bairro na lista."],
        [{ latitude: "-16,2861" }, "Use a longitude em graus decimais"],
        [{ latitude: "-916", longitude: "-39" }, "Use a latitude em graus decimais"],
        [{ state: "" }, "Escolha a UF."],
        [{ cityCode: "" }, "Escolha o município na lista."],
        [{ cityCode: "9999999" }, "Escolha o município na lista."],
        [{ cityCode: "Porto Seguro" }, "Escolha o município na lista."],
        [{ state: "MG" }, "Escolha um município da UF escolhida."],
        [{ locationPrecision: "exact" }, "Escolha o que o anúncio mostra"],
      ];
      for (const [change, message] of cases) {
        const response = await post(jar, `/painel/imoveis/${id}/localizacao`, {
          ...listing,
          ...change,
        });
        expect(response.statusCode, message).toBe(400);
        expect(response.body).toContain(message);
      }
      expect(await db.select().from(properties)).toEqual(before);
    });

    it("lê o ponto do link colado, sem publicar o que o corretor não escolheu", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const { id } = await publishWith(jar, {});
      const url = `/painel/imoveis/${id}/localizacao`;
      const mapLink = "https://www.google.com/maps?q=-16.2861,-39.0247";
      const saved = await post(jar, url, { ...listing, mapLink });
      expect(saved.statusCode).toBe(303);
      const [property] = await db.select().from(properties).where(eq(properties.id, id));
      expect(property).toMatchObject({ latitude: "-16.286100", longitude: "-39.024700" });
      expect(await home()).not.toContain("openstreetmap");
      const panel = await browse(app, jar, { url });
      expect(panel.body).toContain("Ponto informado: -16.2861, -39.0247");
      expect(panel.body).toContain("Conferir no mapa");
      expect(panel.body).toContain("/assets/localizacao.js");

      // Na edição, o link vale mais que os campos já preenchidos.
      await post(jar, url, {
        ...listing,
        ...POINT,
        mapLink: "geo:-17.5,-39.5",
        locationPrecision: "point",
      });
      expect(await home()).not.toContain("-16.2861");
      const [moved] = await db.select().from(properties).where(eq(properties.id, id));
      expect(moved).toMatchObject({ latitude: "-17.500000", longitude: "-39.500000" });
    });

    it("recusa link não reconhecido ou encurtado sem apagar o preenchido", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const id = await createListing(jar);
      const before = await db.select().from(properties);
      for (const [mapLink, message] of [
        ["https://maps.app.goo.gl/AbC", "Abra o link no navegador"],
        ["perto da praia", "Não achamos o ponto neste texto."],
      ] as const) {
        const response = await post(jar, `/painel/imoveis/${id}/localizacao`, {
          ...listing,
          ...POINT,
          mapLink,
        });
        expect(response.statusCode).toBe(400);
        expect(response.body).toContain(message);
        expect(response.body).toContain(`value="${mapLink}"`);
        expect(response.body).toContain('value="-16,2861"');
      }
      expect(await db.select().from(properties)).toEqual(before);
    });

    it("muda a precisão na edição e o site acompanha", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const { id, site } = await publishWith(jar, { ...POINT, locationPrecision: "point" });
      expect(site).toContain("openstreetmap");

      const edited = await post(jar, `/painel/imoveis/${id}/localizacao`, {
        ...listing,
        ...POINT,
        locationPrecision: "city",
      });
      expect(edited.headers.location).toBe(
        `/painel/imoveis/${id}/localizacao?aviso=localizacao-salva`,
      );
      const after = await home();
      expect(after).toContain(listing.title);
      expect(after).not.toContain("Coroa Vermelha");
      expect(after).not.toContain("openstreetmap");

      // Os dados não exibidos continuam guardados.
      const [property] = await db.select().from(properties).where(eq(properties.id, id));
      expect(property).toMatchObject({ reference: "Rua das Jangadas, 42", latitude: "-16.286100" });
    });

    it("não mostra localização de imóvel cadastrado antes dela existir", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const { id } = await publishWith(jar, {});
      await db
        .update(properties)
        .set({
          cityCode: null,
          city: "",
          neighborhoodId: null,
          neighborhood: "",
          reference: "",
          locationPrecision: "city",
        })
        .where(eq(properties.id, id));
      const site = await home();
      expect(site).toContain(listing.title);
      expect(site).not.toContain("Santa Cruz Cabrália");
      const panel = await browse(app, jar, { url: `/painel/imoveis/${id}/localizacao` });
      expect(panel.body).toContain("Localização ainda não informada.");
    });

    it("escapa a localização no site público", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const neighborhoodId = await seedNeighborhood(db, "<b>Centro</b>", { cityCode: 2927705 });
      const { site } = await publishWith(jar, {
        neighborhoodId,
        reference: '"><script>alert(1)</script>',
        locationPrecision: "reference",
      });
      expect(site).toContain("&lt;b>Centro&lt;/b>");
      // Fora dos valores de atributo (meta tags, com as aspas escapadas), nada vira elemento.
      expect(outsideAttributes(site)).not.toContain("<b>Centro");
      expect(outsideAttributes(site)).not.toContain("<script>alert");
    });
  });

  it("escapa o título no painel e no site público", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar, { ...listing, title: '<script>alert("x")</script>' });
    await post(jar, `/painel/imoveis/${id}/ofertas/${(await offerOf(id)).id}/publicar`);

    const panel = await browse(app, jar, { url: "/painel/imoveis" });
    expect(panel.body).toContain("&lt;script>");
    expect(panel.body).not.toContain("<script>alert");
    const site = await home();
    expect(site).toContain("&lt;script>");
    expect(outsideAttributes(site)).not.toContain("<script>alert");
  });

  it("mostra o link para os imóveis no painel e ignora avisos desconhecidos", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const panel = await browse(app, jar, { url: "/painel" });
    expect(panel.body).toContain('href="/painel/imoveis"');

    const list = await browse(app, jar, { url: "/painel/imoveis?aviso=%3Cb%3Einjetado" });
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain("Nenhum imóvel cadastrado ainda.");
    expect(list.body).not.toContain("injetado");
  });
});
