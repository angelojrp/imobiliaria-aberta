import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import type { PhotoFocus } from "../src/catalog/model.js";
import { appSettings, propertyPhotos } from "../src/db/schema.js";
import { SITE_KEYS } from "../src/site/settings.js";
import { createTestApp, resetCatalogData } from "./helpers.js";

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

/** Topo da home (#611): de onde vem a foto e o que acontece sem ela. */
describe("foto do topo da home (#611)", async () => {
  const { app, db } = await createTestApp();

  type Shape = "deitada" | "em pé" | "sem foto";

  /** Publica um imóvel; o último publicado é o primeiro da lista. */
  async function seed(title: string, shape: Shape, focus?: PhotoFocus): Promise<void> {
    const id = await createListing(
      db,
      { ...base, title },
      { purpose: "sale", priceCents: 100_000 },
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("oferta não criada");
    await publishOffer(db, id, offer.id);
    // A ordem da lista é a da publicação: espera o relógio andar.
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (shape === "sem foto") return;
    await db.insert(propertyPhotos).values({
      id: randomUUID(),
      propertyId: id,
      storageKey: `${randomUUID()}.jpg`,
      format: "jpeg",
      width: shape === "deitada" ? 1200 : 800,
      height: shape === "deitada" ? 800 : 1200,
      byteSize: 1,
      position: 1,
      ...(focus ? { focus } : {}),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  const home = async () => (await app.inject({ method: "GET", url: "/" })).body;
  const heroTitle = (body: string) =>
    body.match(/<a class="hero-tag"[^>]*>\s*<b>([^<]*)<\/b>/)?.[1];

  beforeEach(() => resetCatalogData(db));
  beforeAll(() => db.delete(appSettings).where(eq(appSettings.key, SITE_KEYS.cover)));
  afterAll(async () => {
    await db.delete(appSettings).where(eq(appSettings.key, SITE_KEYS.cover));
    await resetCatalogData(db);
    await app.close();
  });

  it("vem de outro imóvel que não o primeiro da lista, de preferência com foto deitada", async () => {
    await seed("Casa Antiga Deitada", "deitada");
    await seed("Casa Em Pé", "em pé");
    await seed("Casa Recente", "deitada");
    const body = await home();
    expect(heroTitle(body)).toBe("Casa Antiga Deitada");
    expect(body).toContain('<div class="wrap hero-grid" data-photo="">');
  });

  it("aceita foto em pé de outro imóvel quando não há deitada", async () => {
    await seed("Casa Em Pé", "em pé");
    await seed("Casa Recente", "deitada");
    expect(heroTitle(await home())).toBe("Casa Em Pé");
  });

  it("segue o enquadramento da foto do imóvel, e sem escolha fica no centro (#615)", async () => {
    await seed("Casa em pé", "em pé", "top");
    await seed("Primeira da lista", "deitada");
    const body = await home();
    expect(heroTitle(body)).toBe("Casa em pé");
    expect(body).toMatch(/<div class="hero-media">\s*<img class="focus-top"/);
    // O cartão da mesma foto também; o da outra, sem classe.
    expect(body.match(/<div class="card-media">\s*<img class="focus-top"/g)).toHaveLength(1);
    expect(body.match(/<div class="card-media">\s*<img src=/g)).toHaveLength(1);
  });

  it("usa o próprio imóvel quando só ele tem foto", async () => {
    await seed("Casa Sem Foto", "sem foto");
    await seed("Casa Única", "deitada");
    expect(heroTitle(await home())).toBe("Casa Única");
  });

  it("sem foto nenhuma, o topo não reserva a coluna da foto", async () => {
    await seed("Casa Sem Foto", "sem foto");
    await seed("Outra Sem Foto", "sem foto");
    const body = await home();
    expect(body).toContain('<div class="wrap hero-grid">');
    expect(body).not.toContain('class="hero-media"');
  });

  it("não repete o nome do site acima do título", async () => {
    await seed("Casa Recente", "deitada");
    const body = await home();
    expect(body).toMatch(/<div class="hero-copy">\s*<h1>/);
  });

  it("a capa do corretor vale antes das fotos dos imóveis", async () => {
    await seed("Casa Antiga", "deitada");
    await seed("Casa Recente", "deitada");
    const key = `${randomUUID()}.jpg`;
    await db.insert(appSettings).values({
      key: SITE_KEYS.cover,
      value: JSON.stringify({ key, format: "jpeg", width: 1600, height: 900 }),
      updatedAt: new Date(),
    });
    const body = await home();
    expect(body).toContain(`/identidade/${key.slice(0, 36)}-800.jpg`);
    expect(body).not.toContain('class="hero-tag"');
  });
});
