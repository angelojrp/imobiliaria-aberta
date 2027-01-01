import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  publishOffer,
  setOfferAvailability,
  setResponsibleMember,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { appSettings, properties, propertyPhotos } from "../src/db/schema.js";
import { listingCode, whatsappMessage } from "../src/routes/listing.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { createMember, updateMember } from "../src/site/team.js";
import { cssRules, SITE_CSS } from "./css-helpers.js";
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
  neighborhoodId: null,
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

  it("mosaico: Ver N fotos leva à galeria sem JavaScript, com uma, com várias ou sem fotos (#257)", async () => {
    const { id } = await seed();
    const body = async () => (await app.inject({ url: `/imoveis/${id}` })).body;
    const link = new RegExp(`class="[^"]*gal-all" href="/imoveis/${id}/fotos" data-lightbox="0"`);
    const two = await body();
    expect(two).toMatch(link);
    expect(two).toContain("Ver 2 fotos");
    await db
      .delete(propertyPhotos)
      .where(and(eq(propertyPhotos.propertyId, id), eq(propertyPhotos.position, 2)));
    const one = await body();
    expect(one).toMatch(link);
    expect(one).toContain("Ver foto inteira");
    await db.delete(propertyPhotos).where(eq(propertyPhotos.propertyId, id));
    const none = await body();
    expect(none).not.toContain("gal-all");
    expect(none).not.toContain("gal-track");
  });

  it("destaca a finalidade de quem chega da busca", async () => {
    const { id } = await seed();
    const rent = (await app.inject({ url: `/imoveis/${id}?finalidade=rent` })).body;
    expect(rent).toContain("Aluguel mensal");
    expect(rent.replace(/\s/g, " ")).toContain("Também à venda: R$ 450.000");
    const sale = (await app.inject({ url: `/imoveis/${id}?finalidade=sale` })).body;
    expect(sale).toContain("Valor de venda");
    expect(sale.replace(/\s/g, " ")).toContain("Também para alugar: R$ 3.000/mês");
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
      `Olá! Vi no site o imóvel "Casa com <quintal> no Centro" (cód. ${listingCode(id)}), à venda por R$ 450.000. Ainda está disponível?\n${url}`,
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
      '<meta property="og:title" content="Casa com <quintal> no Centro · R$ 450.000"/>',
    );
    // A descrição gerada traz o tipo, o preço de cada oferta, as características e o local (#152).
    const description =
      "Casa à venda por R$ 450.000 e para alugar por R$ 3.000/mês. 3 quartos · 2 banheiros";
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

  describe("página curta e sem repetições (#614)", () => {
    const section = 'aria-labelledby="localizacao"';

    it("mostra a seção Localização só quando ela acrescenta algo à linha do topo", async () => {
      const page = async (property: Partial<PropertyInput>) => {
        const { id } = await seed({ ...house, ...property });
        return (await app.inject({ url: `/imoveis/${id}` })).body;
      };
      const none = { reference: "", latitude: null, longitude: null } as const;
      for (const property of [
        { ...none, locationPrecision: "point" as const },
        // Referência e ponto gravados, mas não autorizados no anúncio.
        { locationPrecision: "neighborhood" as const },
      ]) {
        const body = await page(property);
        expect(body).not.toContain(section);
        expect(body).toContain('class="loc"');
      }
      const reference = await page({ locationPrecision: "reference" });
      expect(reference).toContain(section);
      expect(reference).toContain("Referência: Rua das Flores");
      // Só com o ponto, a seção traz o mapa sem repetir o endereço do topo.
      const point = await page({ reference: "" });
      expect(point).toContain(section);
      expect(point).toContain('href="geo:-16.2861,-39.0247"');
      const block = /aria-labelledby="localizacao">.*?<\/section>/s.exec(point)?.[0] ?? "";
      expect(block).not.toContain("Porto Seguro");
    });

    it("leva ao topo do celular um botão de WhatsApp, observado pela barra fixa", async () => {
      const { id } = await seed();
      const body = (await app.inject({ url: `/imoveis/${id}` })).body;
      const top = /<div class="hide-wide stack pp-price">.*?<\/div>/s.exec(body)?.[0] ?? "";
      expect(top).toContain("data-top-chat");
      expect(top).toMatch(/href="\/whatsapp\/[0-9a-f-]{36}\?o=direct"/);
      expect(top).toContain('href="#pedido"');
      expect(body.match(/data-top-chat/g)).toHaveLength(1);
      expect(body).toContain('class="cta-bar"');
      // A barra sai do HTML visível: só o script a esconde.
      expect(body).not.toMatch(/class="cta-bar"[^>]* hidden/);
      expect(body).toMatch(/<script src="\/assets\/barra-contato\.js\?v=[0-9a-f]{12}" defer>/);
    });

    it("sem WhatsApp, a página não ganha o botão, a barra nem o script", async () => {
      await db.delete(appSettings).where(eq(appSettings.key, SITE_KEYS.whatsapp));
      const { id } = await seed();
      const body = (await app.inject({ url: `/imoveis/${id}` })).body;
      expect(body).not.toContain("data-top-chat");
      expect(body).not.toContain("cta-bar");
      expect(body).not.toContain("barra-contato.js");
    });

    it("o formulário começa recolhido em toda largura e abre pelo link direto, sem script", () => {
      const rules = cssRules(SITE_CSS);
      const hidden = rules
        .filter((rule) => rule.declarations.get("display") === "none")
        .flatMap((rule) => rule.selectors);
      expect(hidden).toContain(".visit:not([open]) + .contact-req:not(:target)");
      expect(hidden).toContain(".visit:not([open]):has(+ .contact-req:target)");
      expect(hidden).toContain(".cta-bar[hidden]");
      // Nenhuma largura esconde o botão que abre o formulário.
      expect(hidden).not.toContain(".visit");
    });
  });

  describe("barra fixa do celular (assets/barra-contato.js, #614)", () => {
    const SCRIPT = readFileSync(new URL("../assets/barra-contato.js", import.meta.url), "utf8");

    interface Entry {
      isIntersecting?: boolean;
      intersectionRatio?: number;
      boundingClientRect?: { bottom: number };
      rootBounds?: { bottom: number };
    }

    function open() {
      const barPrice = { hidden: false };
      const bar = { hidden: false, querySelector: () => barPrice };
      const chat = {};
      const price = {};
      const observers = new Map<unknown, (entries: Entry[]) => void>();
      class Observer {
        constructor(private callback: (entries: Entry[]) => void) {}
        observe(element: unknown) {
          observers.set(element, this.callback);
        }
      }
      const elements: Record<string, unknown> = {
        "[data-top-chat]": chat,
        ".cta-bar": bar,
        ".pp-price .price-lg": price,
      };
      const document = { querySelector: (selector: string) => elements[selector] };
      new Function("document", "IntersectionObserver", SCRIPT)(document, Observer);
      /** O botão do topo, numa tela de 844 px de altura. */
      const button = (bottom: number, isIntersecting = true) => ({
        isIntersecting,
        boundingClientRect: { bottom },
        rootBounds: { bottom: 844 },
      });
      return {
        bar,
        barPrice,
        button,
        chat: (...entries: Entry[]) => observers.get(chat)?.(entries),
        price: (intersectionRatio: number) => observers.get(price)?.([{ intersectionRatio }]),
      };
    }

    it("some com o botão do topo na tela e volta quando ele sai por cima", () => {
      const page = open();
      expect(page.bar.hidden).toBe(false);
      page.chat(page.button(800));
      expect(page.bar.hidden).toBe(true);
      // Vale a última mudança: o botão saiu da tela.
      page.chat(page.button(800), page.button(-10, false));
      expect(page.bar.hidden).toBe(false);
    });

    it("com o botão cortado embaixo, fica à vista e sem repetir o preço do topo", () => {
      const page = open();
      page.chat(page.button(880));
      page.price(1);
      expect(page.bar.hidden).toBe(false);
      expect(page.barPrice.hidden).toBe(true);
      page.price(0);
      expect(page.barPrice.hidden).toBe(false);
    });
  });

  describe("vídeo e tour 360° por link (#173)", () => {
    const YOUTUBE = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    const MATTERPORT = "https://my.matterport.com/show/?m=SxQL3iGyoDo";
    const OTHER = "https://videos.exemplo.com.br/casa.mp4";

    async function withLinks(links: { videoUrl?: string; tourUrl?: string }) {
      const { id } = await seed();
      await db.update(properties).set(links).where(eq(properties.id, id));
      return id;
    }

    it("sem links, a página não ganha abas, script nem frame-src", async () => {
      const { id } = await seed();
      const page = await app.inject({ url: `/imoveis/${id}` });
      expect(page.body).not.toContain("media-tabs");
      expect(page.body).not.toContain("/assets/midia.js");
      expect(page.headers["content-security-policy"]).not.toContain("frame-src");
    });

    it("mostra as abas e o play com o aviso, sem nenhum recurso externo antes do toque", async () => {
      const id = await withLinks({ videoUrl: YOUTUBE, tourUrl: MATTERPORT });
      const page = await app.inject({ url: `/imoveis/${id}` });
      expect(page.statusCode).toBe(200);
      const body = page.body.replace(/\s+/g, " ");
      expect(body).toContain('href="#midia-fotos"');
      expect(body).toContain("Fotos (2)");
      expect(body).toContain('href="#midia-video"');
      expect(body).toContain("Vídeo");
      expect(body).toContain('href="#midia-tour"');
      expect(body).toContain("Tour 360°");
      expect(body).toContain("só carrega quando você tocar no botão");
      expect(body).toMatch(/<script src="\/assets\/midia\.js\?v=[0-9a-f]{12}" defer>/);
      // O iframe nasce no toque (midia.js): o HTML não tem iframe, e nada aponta para o serviço
      // além do endereço para o qual o iframe será criado e do link que abre fora do site.
      expect(page.body).not.toContain("<iframe");
      const external = [...page.body.matchAll(/\s(src|srcset|data)="(https?:\/\/[^"]+)"/g)];
      expect(external).toEqual([]);
      expect(page.body).toContain(
        'data-embed="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"',
      );
      expect(page.body).toContain('data-embed="https://my.matterport.com/show/?m=SxQL3iGyoDo"');
      // O poster é a foto do próprio site; o play aponta para o link original (sem JavaScript).
      expect(page.body).toMatch(/<div class="media-stage"><img src="\/fotos\//);
      expect(page.body).toContain(`href="${YOUTUBE}" target="_blank" rel="noopener noreferrer"`);
    });

    it("libera frame-src só para os serviços usados, e só na página do imóvel", async () => {
      const id = await withLinks({ videoUrl: YOUTUBE });
      const page = await app.inject({ url: `/imoveis/${id}` });
      const csp = String(page.headers["content-security-policy"]);
      expect(csp).toContain("frame-src https://www.youtube-nocookie.com");
      expect(csp).not.toContain("matterport");
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("default-src 'self'");

      const withTour = await withLinks({ videoUrl: YOUTUBE, tourUrl: MATTERPORT });
      const both = String(
        (await app.inject({ url: `/imoveis/${withTour}` })).headers["content-security-policy"],
      );
      expect(both).toContain(
        "frame-src https://www.youtube-nocookie.com https://my.matterport.com",
      );

      // Outras páginas mantêm a CSP estrita, inclusive as fotos do mesmo imóvel.
      for (const url of ["/", `/imoveis/${id}/fotos`, `/imoveis/${randomUUID()}`, "/entrar"]) {
        const other = await app.inject({ url });
        expect(String(other.headers["content-security-policy"])).not.toContain("frame-src");
      }
    });

    it("link fora da lista vira o botão que abre fora do site, sem liberar a CSP", async () => {
      const id = await withLinks({ videoUrl: OTHER, tourUrl: "https://tour.exemplo.com.br/casa" });
      const page = await app.inject({ url: `/imoveis/${id}` });
      const body = page.body.replace(/\s+/g, " ");
      expect(body).toContain(`href="${OTHER}" target="_blank" rel="noopener noreferrer"`);
      expect(body).toContain("Abrir vídeo");
      expect(body).toContain("Abrir tour 360°");
      expect(page.body).not.toContain("data-embed");
      expect(page.body).not.toContain("<iframe");
      expect(String(page.headers["content-security-policy"])).not.toContain("frame-src");
    });

    it("só o tour, sem fotos: a primeira aba é o tour e não há imagem de fundo", async () => {
      const id = await withLinks({ tourUrl: MATTERPORT });
      await db.delete(propertyPhotos).where(eq(propertyPhotos.propertyId, id));
      const body = (await app.inject({ url: `/imoveis/${id}` })).body;
      expect(body).not.toContain("Fotos (");
      expect(body).not.toContain('href="#midia-video"');
      expect(body).toContain('href="#midia-tour"');
      expect(body).not.toContain('media-stage"><img');
    });

    it("ignora um link gravado fora do formulário que não seja https", async () => {
      const id = await withLinks({
        videoUrl: "javascript:alert(1)",
        tourUrl: "http://x.example/t",
      });
      const page = await app.inject({ url: `/imoveis/${id}` });
      expect(page.body).not.toContain("javascript:alert");
      expect(page.body).not.toContain("media-tabs");
    });

    it("escapa o endereço do link no atributo", async () => {
      const id = await withLinks({
        videoUrl: 'https://exemplo.com.br/v?a="><script>alert(1)</script>',
      });
      const page = await app.inject({ url: `/imoveis/${id}` });
      expect(page.body).not.toContain("<script>alert(1)");
    });
  });
});

describe("imóveis parecidos na página (#613)", async () => {
  const { app, db } = await createTestApp();
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    await db
      .insert(appSettings)
      .values(identityRows({ name: "Imobiliária Exemplo", city: "Cidade", color: "#1f5f8b" }));
  });

  /** Anúncio publicado à venda; devolve o id do imóvel e o da oferta. */
  async function seed(
    title: string,
    changes: Partial<PropertyInput> = {},
    priceCents = 45_000_000,
  ) {
    const id = await createListing(
      db,
      { ...house, title, ...changes },
      { purpose: "sale", priceCents },
    );
    const [offer] = (await findProperty(db, id))?.offers ?? [];
    if (!offer) throw new Error("sem oferta");
    await publishOffer(db, id, offer.id);
    return { id, offerId: offer.id };
  }

  /** O bloco de parecidos da página, ou "" sem ele. */
  const block = (body: string) =>
    /<section class="wrap stack similar"[\s\S]*?<\/section>/.exec(body)?.[0] ?? "";
  const linked = (body: string) =>
    [...block(body).matchAll(/href="\/imoveis\/([0-9a-f-]{36})\?finalidade=sale"/g)]
      .map((match) => match[1])
      .sort();

  it("mostra até três no fim do anúncio, só publicados e disponíveis, sem o próprio", async () => {
    const own = await seed("Casa do anúncio");
    const near = await Promise.all(["Um", "Dois", "Três"].map((title) => seed(title)));
    const taken = await seed("Casa ocupada");
    await setOfferAvailability(db, taken.id, taken.offerId, false);
    const withdrawn = await seed("Casa retirada");
    await withdrawOffer(db, withdrawn.id, withdrawn.offerId);
    await createListing(db, house, { purpose: "sale", priceCents: 45_000_000 });
    await seed("Apartamento", { type: "apartment" });

    const page = await app.inject({ url: `/imoveis/${own.id}` });
    expect(page.statusCode).toBe(200);
    expect(block(page.body)).toContain("Imóveis parecidos");
    expect(linked(page.body)).toEqual(near.map((item) => item.id).sort());

    await seed("Quatro");
    expect(linked((await app.inject({ url: `/imoveis/${own.id}` })).body)).toHaveLength(3);
  });

  it("o cartão traz todas as ofertas do imóvel, como o da busca", async () => {
    const own = await seed("Casa do anúncio");
    const both = await seed("Casa à venda e para alugar");
    await addOffer(db, both.id, { purpose: "rent", priceCents: 300_000 });
    const rent = (await findProperty(db, both.id))?.offers.find((item) => item.purpose === "rent");
    if (!rent) throw new Error("sem aluguel");
    await publishOffer(db, both.id, rent.id);
    const check = async (status: number) => {
      const page = await app.inject({ url: `/imoveis/${own.id}` });
      expect(page.statusCode).toBe(status);
      expect(linked(page.body)).toEqual([both.id]);
      expect(block(page.body)).toContain("Para alugar");
      expect(block(page.body)).toContain("Também para alugar");
    };
    await check(200);
    await withdrawOffer(db, own.id, own.offerId);
    await check(410);
  });

  it("não mostra o bloco sem imóveis parecidos", async () => {
    const own = await seed("Casa única");
    await seed("Apartamento", { type: "apartment" });
    const page = await app.inject({ url: `/imoveis/${own.id}` });
    expect(page.body).not.toContain("Imóveis parecidos");
    expect(block(page.body)).toBe("");

    await withdrawOffer(db, own.id, own.offerId);
    const gone = await app.inject({ url: `/imoveis/${own.id}` });
    expect(gone.statusCode).toBe(410);
    expect(block(gone.body)).toBe("");
  });

  it("no imóvel indisponível, oferece a mesma finalidade e tipo sem mostrar o que saiu", async () => {
    const own = await seed("Casa que saiu", { reference: "Rua Sigilosa" }, 77_700_000);
    // Preço distante: o do imóvel retirado não entra na escolha.
    const other = await seed("Casa no ar", {}, 5_000_000);
    await seed("Apartamento", { type: "apartment" });
    await withdrawOffer(db, own.id, own.offerId);

    for (const url of [`/imoveis/${own.id}`, `/imoveis/${own.id}/fotos`]) {
      const page = await app.inject({ url });
      expect(page.statusCode).toBe(410);
      expect(linked(page.body)).toEqual([other.id]);
      expect(page.body).toContain("Outros imóveis que podem interessar");
      for (const secret of ["Casa que saiu", "Rua Sigilosa", "777.000", own.id]) {
        expect(page.body, url).not.toContain(secret);
      }
    }
  });

  it("segue a finalidade do endereço, se o imóvel que saiu a anunciava", async () => {
    const own = await seed("Casa que saiu");
    await addOffer(db, own.id, { purpose: "rent", priceCents: 300_000 });
    const rent = (await findProperty(db, own.id))?.offers.find((item) => item.purpose === "rent");
    if (!rent) throw new Error("sem aluguel");
    await publishOffer(db, own.id, rent.id);
    await withdrawOffer(db, own.id, own.offerId);
    await withdrawOffer(db, own.id, rent.id);
    await seed("Casa à venda");

    const sale = await app.inject({ url: `/imoveis/${own.id}?finalidade=sale` });
    expect(linked(sale.body)).toHaveLength(1);
    const renting = await app.inject({ url: `/imoveis/${own.id}?finalidade=rent` });
    expect(block(renting.body)).toBe("");
  });

  it("não sugere nada para um rascunho nunca publicado", async () => {
    await seed("Casa no ar");
    const draft = await createListing(db, house, { purpose: "sale", priceCents: 45_000_000 });
    const page = await app.inject({ url: `/imoveis/${draft}` });
    expect(page.statusCode).toBe(410);
    expect(block(page.body)).toBe("");
  });
});
