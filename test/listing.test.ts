import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { appSettings, propertyPhotos } from "../src/db/schema.js";
import { listingCode, whatsappMessage } from "../src/routes/listing.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { createMember, updateMember } from "../src/site/team.js";
import { createTestApp, resetAuthData, resetCatalogData, TEST_BASE_URL } from "./helpers.js";

const house: PropertyInput = {
  type: "house",
  title: "Casa com <quintal> no Centro",
  description: "Casa térrea.\nQuintal com árvore.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 2,
  builtArea: 120,
  landArea: 300,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  neighborhood: "Centro",
  reference: "Rua das Flores",
  latitude: "-16.286100",
  longitude: "-39.024700",
  locationPrecision: "point",
};

describe("página do imóvel", async () => {
  const { app, db } = await createTestApp();
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
      ]);
  });

  /** Casa à venda e para alugar, publicadas, com duas fotos. */
  async function seed(property: PropertyInput = house) {
    const id = await createListing(db, property, { purpose: "sale", priceCents: 45_000_000 });
    await addOffer(db, id, { purpose: "rent", priceCents: 300_000 });
    const offers = (await findProperty(db, id))?.offers ?? [];
    for (const offer of offers) await publishOffer(db, id, offer.id);
    const now = new Date();
    await db.insert(propertyPhotos).values(
      [1, 2].map((position) => ({
        id: randomUUID(),
        propertyId: id,
        storageKey: `${randomUUID()}.jpg`,
        format: "jpeg" as const,
        width: 2000,
        height: 1500,
        byteSize: 1000,
        position,
        createdAt: now,
        updatedAt: now,
      })),
    );
    return { id, offers };
  }

  it("responde 404 para um endereço que não existe", async () => {
    expect((await app.inject({ url: `/imoveis/${randomUUID()}` })).statusCode).toBe(404);
    const invalid = await app.inject({ url: "/imoveis/nao-existe" });
    expect(invalid.statusCode).toBe(404);
    expect(invalid.body).toContain("Não achamos esta página");
  });

  it("responde 410 quando nenhuma oferta do imóvel está no ar, e ele sai da busca", async () => {
    const { id, offers } = await seed();
    for (const offer of offers) await withdrawOffer(db, id, offer.id);
    const page = await app.inject({ url: `/imoveis/${id}` });
    expect(page.statusCode).toBe(410);
    expect(page.body).toContain("Este imóvel não está mais disponível");
    expect(page.body).toContain('href="/"');
    expect((await app.inject({ url: "/" })).body).not.toContain(`/imoveis/${id}`);
    expect((await app.inject({ url: `/imoveis/${id}/fotos` })).statusCode).toBe(410);
  });

  it("mostra as ofertas, as características, a descrição, a localização e o carrossel", async () => {
    const { id } = await seed();
    const page = await app.inject({ url: `/imoveis/${id}` });
    expect(page.statusCode).toBe(200);
    const body = page.body.replace(/\s/g, " ");
    expect(body).toContain("<h1>Casa com &lt;quintal> no Centro</h1>");
    expect(body).toContain('<span class="chip chip-brand">À venda</span>');
    expect(body).toContain('<span class="chip chip-brand">Para alugar</span>');
    expect(body).toContain(`Cód. ${listingCode(id)}`);
    expect(page.body).toContain('<p class="pre t2">Casa térrea.\nQuintal com árvore.</p>');
    expect(body).toContain("Rua das Flores");
    expect(page.body).toContain('href="geo:-16.2861,-39.0247"');
    expect(page.body).toContain(
      'href="https://www.openstreetmap.org/?mlat=-16.2861&mlon=-39.0247#map=17/-16.2861/-39.0247"',
    );
    // Carrossel: âncoras #foto-n e "Tela cheia" sem JavaScript; o script melhora.
    expect(page.body).toContain('aria-roledescription="carrossel"');
    expect(page.body).toContain('id="foto-1"');
    expect(page.body).toContain('href="#foto-2" aria-label="Próxima foto"');
    expect(page.body).toContain(`href="/imoveis/${id}/fotos#foto-1" data-lightbox="0"`);
    expect(page.body).toMatch(/<script src="\/assets\/galeria\.js\?v=[0-9a-f]{12}" defer>/);
    // A primeira foto carrega com prioridade; as versões reduzidas vão no srcset.
    expect(page.body).toMatch(/fetchpriority="high"/);
    expect(page.body).toMatch(/srcset="\/fotos\/[0-9a-f-]{36}-480\.jpg 480w/);
    // Lightbox: <dialog> sem imagens grandes até abrir.
    expect(page.body).toContain('<dialog class="lb"');
    expect(page.body).toMatch(
      /<figure class="lb-slide" aria-label="1 de 2"><img alt="[^"]*" width="\d+" height="\d+" data-src="\/fotos\//,
    );
    // Tela cheia sem JavaScript: todas as fotos em coluna.
    const photos = await app.inject({ url: `/imoveis/${id}/fotos` });
    expect(photos.statusCode).toBe(200);
    expect(photos.body).toContain('id="foto-2"');
    expect(photos.body).toContain("Voltar ao anúncio");
  });

  it("destaca a finalidade de quem chega da busca", async () => {
    const { id } = await seed();
    const rent = (await app.inject({ url: `/imoveis/${id}?finalidade=rent` })).body;
    expect(rent).toContain("Aluguel mensal");
    expect(rent.replace(/\s/g, " ")).toContain("Também à venda: R$ 450.000,00");
    const sale = (await app.inject({ url: `/imoveis/${id}?finalidade=sale` })).body;
    expect(sale).toContain("Valor de venda");
    expect(sale.replace(/\s/g, " ")).toContain("Também para alugar: R$ 3.000,00/mês");
  });

  /**
   * Destino do botão do WhatsApp da página: o botão aponta para a rota que conta
   * o clique (ADR-010), que redireciona ao WhatsApp com a mensagem pronta.
   */
  async function chatTarget(page: string): Promise<string> {
    const href = /href="(\/whatsapp\/[0-9a-f-]{36}\?o=[a-z]+)"/.exec(page)?.[1];
    if (!href) throw new Error("Página sem o botão do WhatsApp.");
    const response = await app.inject({ url: href });
    expect(response.statusCode).toBe(303);
    return String(response.headers.location);
  }

  it("abre o WhatsApp do site com a mensagem pronta, ou o do corretor responsável", async () => {
    const { id } = await seed();
    const url = `${TEST_BASE_URL}/imoveis/${id}`;
    const page = (await app.inject({ url: `/imoveis/${id}?finalidade=sale` })).body;
    const target = await chatTarget(page);
    expect(target).toContain("https://wa.me/5573999990000?text=");
    // O preço usa o formatador do site (com espaço não separável depois de R$).
    const message = decodeURIComponent(
      /https:\/\/wa\.me\/5573999990000\?text=(.+)$/.exec(target)?.[1] ?? "",
    ).replace(/\u00a0/g, " ");
    expect(message).toBe(
      `Olá! Vi no site o imóvel "Casa com <quintal> no Centro" (cód. ${listingCode(id)}), à venda por R$ 450.000,00. Ainda está disponível?\n${url}`,
    );
    expect(message).toBe(
      whatsappMessage(
        {
          id,
          property: { title: house.title },
          featured: { purpose: "sale", priceCents: 45_000_000 },
        } as never,
        url,
      ).replace(/\u00a0/g, " "),
    );

    const ana = await createMember(db, {
      name: "Ana Exemplo",
      role: "Vendas",
      creci: "00000-F",
      whatsapp: "5573999990001",
      instagram: null,
      isPublic: true,
    });
    await setResponsibleMember(db, id, ana);
    const withAgent = (await app.inject({ url: `/imoveis/${id}` })).body;
    expect(await chatTarget(withAgent)).toContain("https://wa.me/5573999990001?text=");
    expect(withAgent).not.toContain("https://wa.me/5573999990000?text=");
    expect(withAgent).toContain("Ana Exemplo");
    expect(withAgent).toContain("CRECI 00000-F");
    // Mostra a função cadastrada e nunca um rótulo com gênero.
    expect(withAgent).toContain("Vendas · CRECI 00000-F");
    expect(withAgent).not.toContain("Corretor responsável");

    await updateMember(db, ana as string, {
      name: "Ana Exemplo",
      role: "",
      creci: "00000-F",
      whatsapp: "5573999990001",
      instagram: null,
      isPublic: true,
    });
    const neutral = (await app.inject({ url: `/imoveis/${id}` })).body;
    expect(neutral).toContain("Responsável pelo anúncio · CRECI 00000-F");
    expect(neutral).not.toContain("Corretor responsável");

    await updateMember(db, ana as string, {
      name: "Ana Exemplo",
      role: "Vendas",
      creci: "CRECI-BA 23456-F",
      whatsapp: "5573999990001",
      instagram: null,
      isPublic: true,
    });
    const prefixed = (await app.inject({ url: `/imoveis/${id}` })).body;
    expect(prefixed).toContain("Vendas · CRECI-BA 23456-F");
    expect(prefixed).not.toContain("CRECI CRECI");
  });

  it("traz título, descrição e imagem para a prévia ao compartilhar", async () => {
    const { id } = await seed();
    const page = (await app.inject({ url: `/imoveis/${id}?finalidade=sale` })).body.replace(
      /\u00a0/g,
      " ",
    );
    expect(page).toContain(`<link rel="canonical" href="${TEST_BASE_URL}/imoveis/${id}"/>`);
    expect(page).toContain(
      '<meta property="og:title" content="Casa com <quintal> no Centro · R$ 450.000,00"/>',
    );
    // A descrição gerada traz o tipo, o preço de cada oferta, as características e o local (#152).
    const description =
      "Casa à venda por R$ 450.000,00 e para alugar por R$ 3.000,00/mês. 3 quartos · 2 banheiros";
    expect(page).toContain(`<meta name="description" content="${description}`);
    expect(page).toContain(`<meta property="og:description" content="${description}`);
    expect(page).toMatch(
      new RegExp(
        `<meta property="og:image" content="${TEST_BASE_URL}/fotos/[0-9a-f-]{36}-og\\.jpg"/>`,
      ),
    );
  });

  it("pede revalidação a cada visita, e a oferta que volta ao ar não fica presa no 410", async () => {
    const { id, offers } = await seed();
    const noCache = async (url: string, status: number) => {
      const page = await app.inject({ url });
      expect(page.statusCode).toBe(status);
      expect(page.headers["cache-control"]).toBe("no-cache");
    };
    await noCache(`/imoveis/${id}`, 200);
    await noCache(`/imoveis/${id}/fotos`, 200);
    await noCache(`/imoveis/${randomUUID()}`, 404);
    await noCache("/imoveis/nao-existe", 404);
    await noCache(`/imoveis/${randomUUID()}/fotos`, 404);
    for (const offer of offers) await withdrawOffer(db, id, offer.id);
    await noCache(`/imoveis/${id}`, 410);
    await noCache(`/imoveis/${id}/fotos`, 410);
    const [first] = offers;
    if (first) await publishOffer(db, id, first.id);
    await noCache(`/imoveis/${id}`, 200);
  });

  it("o cartão da busca é um único link para a página, com a finalidade filtrada", async () => {
    const { id } = await seed();
    const search = (await app.inject({ url: "/?finalidade=rent" })).body;
    expect(search).toContain(`<a class="card-link" href="/imoveis/${id}?finalidade=rent">`);
    const cards = search.match(/<article class="card">[\s\S]*?<\/article>/g) ?? [];
    expect(cards).toHaveLength(1);
    expect(cards[0]?.match(/<a /g)).toHaveLength(1);
  });
});
