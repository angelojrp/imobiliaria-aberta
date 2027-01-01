import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { formatAdvertisedPrice } from "../src/catalog/model.js";
import { createTestApp, resetCatalogData, seedNeighborhood } from "./helpers.js";

const plain = (text: string) => text.replace(/\u00a0/g, " ");

const PORTO_SEGURO = 2925303;
const PRADO = 2925501;

describe("cartão do imóvel (#610)", async () => {
  const { app, db } = await createTestApp();

  beforeEach(() => resetCatalogData(db));
  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  async function publish(
    title: string,
    { priceCents = 33_000_000, ...property }: Partial<PropertyInput> & { priceCents?: number },
  ) {
    const id = await createListing(
      db,
      {
        type: "house",
        title,
        description: "",
        bedrooms: null,
        bathrooms: null,
        parkingSpaces: null,
        builtArea: null,
        landArea: null,
        cityCode: PORTO_SEGURO,
        city: "",
        neighborhoodId: await seedNeighborhood(db, "Centro", {
          cityCode: property.cityCode ?? PORTO_SEGURO,
        }),
        reference: "",
        latitude: null,
        longitude: null,
        locationPrecision: "neighborhood",
        ...property,
      },
      { purpose: "sale", priceCents },
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("oferta não criada");
    await publishOffer(db, id, offer.id);
  }

  /** O local de cada cartão, pelo título. */
  async function places(): Promise<Record<string, string>> {
    const { body } = await app.inject({ url: "/" });
    const cards = body.split('<article class="card">').slice(1);
    return Object.fromEntries(
      cards.map((card) => [
        /<a class="card-link"[^>]*>([^<]*)</.exec(card)?.[1] ?? "",
        /<span class="loc">.*?<span>([^<]*)<\/span>/s.exec(card)?.[1] ?? "",
      ]),
    );
  }

  it("tira os centavos só quando são zero", () => {
    expect(plain(formatAdvertisedPrice(33_000_000))).toBe("R$ 330.000");
    expect(plain(formatAdvertisedPrice(33_000_050))).toBe("R$ 330.000,50");
    expect(plain(formatAdvertisedPrice(199_999))).toBe("R$ 1.999,99");
  });

  it("com um município só, mostra o bairro; sem bairro autorizado, o município", async () => {
    await publish("Com bairro", {});
    await publish("Sem bairro", { locationPrecision: "city" });
    expect(await places()).toEqual({
      "Com bairro": "Centro",
      "Sem bairro": "Porto Seguro – BA",
    });
  });

  it("com dois municípios, mostra o bairro e o município", async () => {
    await publish("Em Porto Seguro", {});
    await publish("Em Prado", { cityCode: PRADO });
    expect(await places()).toEqual({
      "Em Porto Seguro": "Centro, Porto Seguro – BA",
      "Em Prado": "Centro, Prado – BA",
    });
  });
});
