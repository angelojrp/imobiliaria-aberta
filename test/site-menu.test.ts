import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  createListing,
  findProperty,
  publishOffer,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import { appSettings } from "../src/db/schema.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { createMember } from "../src/site/team.js";
import { browse, loginWithLink, type SeededUsers, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";

/** Link "Área do corretor" (#90): no menu do desktop e no menu aberto pelo botão no celular. */
const STAFF = '<a class="nav-staff" href="/painel" rel="nofollow">Área do corretor</a>';

/** Os dois menus do cabeçalho: o do desktop e o do botão "Abrir menu". */
function headerMenus(body: string): string[] {
  const header = /<header class="site-top">[\s\S]*?<\/header>/.exec(body)?.[0] ?? "";
  return [
    /<nav class="hdr-nav" aria-label="Principal">([\s\S]*?)<\/nav>/.exec(header)?.[1] ?? "",
    /<nav class="menu-panel" aria-label="Principal">([\s\S]*?)<\/nav>/.exec(header)?.[1] ?? "",
  ];
}

describe("menu do site público", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    users = await seedUsers(db);
  });

  async function seedSite() {
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
        { key: SITE_KEYS.aboutText, value: "Começamos numa sala pequena." },
        { key: SITE_KEYS.email, value: "contato@exemplo.test" },
      ]);
    for (const name of ["Ana Exemplo", "Bruno Exemplo"]) {
      await createMember(db, {
        name,
        role: "Vendas",
        creci: null,
        whatsapp: "5573999990001",
        instagram: null,
        isPublic: true,
      });
    }
    const live = await createListing(
      db,
      {
        type: "house",
        title: "Casa Exemplo",
        description: "",
        bedrooms: null,
        bathrooms: null,
        parkingSpaces: null,
        builtArea: null,
        landArea: null,
        cityCode: 2925303, // Porto Seguro (BA)
        city: "",
        neighborhood: "Centro",
        reference: "",
        latitude: null,
        longitude: null,
        locationPrecision: "neighborhood",
      },
      { purpose: "sale", priceCents: 45_000_000 },
    );
    const [offer] = (await findProperty(db, live))?.offers ?? [];
    if (offer) await publishOffer(db, live, offer.id);
    return live;
  }

  it("todas as páginas públicas levam ao painel, no fim do menu e antes do WhatsApp", async () => {
    const live = await seedSite();
    const pages: [string, number][] = [
      ["/", 200],
      [`/imoveis/${live}`, 200],
      ["/sobre", 200],
      ["/equipe", 200],
      ["/contato", 200],
      [`/imoveis/${randomUUID()}`, 404],
    ];
    const [offer] = (await findProperty(db, live))?.offers ?? [];
    for (const [url, status] of pages) {
      const page = await app.inject({ url });
      expect(page.statusCode, url).toBe(status);
      for (const menu of headerMenus(page.body)) {
        expect(menu, url).toContain(STAFF);
        // No fim do menu, depois de Contato.
        expect(menu.trim().endsWith(STAFF), url).toBe(true);
        expect(menu.indexOf('href="/contato"'), url).toBeLessThan(menu.indexOf(STAFF));
      }
      // O WhatsApp continua sendo a ação principal, depois do menu.
      const body = page.body;
      expect(body.indexOf(STAFF), url).toBeLessThan(
        body.indexOf('class="btn btn-primary btn-sm hdr-cta"'),
      );
    }
    if (offer) await withdrawOffer(db, live, offer.id);
    const removed = await app.inject({ url: `/imoveis/${live}` });
    expect(removed.statusCode).toBe(410);
    for (const menu of headerMenus(removed.body)) expect(menu).toContain(STAFF);
  });

  it("o link é o mesmo com ou sem sessão, e o painel pede a entrada a quem não entrou", async () => {
    await seedSite();
    const anonymous = (await app.inject({ url: "/" })).body;
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const signedIn = (await browse(app, owner, { url: "/" })).body;
    expect(headerMenus(signedIn)).toEqual(headerMenus(anonymous));
    const panel = await app.inject({ url: "/painel" });
    expect(panel.statusCode).toBe(303);
    expect(panel.headers.location).toMatch(/^\/entrar/);
  });

  it("com uma página só, o menu mostra Imóveis e a Área do corretor", async () => {
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
    const page = await app.inject({ url: "/" });
    for (const menu of headerMenus(page.body)) {
      expect(menu).toContain('href="/"');
      expect(menu).toContain(STAFF);
    }
  });
});
