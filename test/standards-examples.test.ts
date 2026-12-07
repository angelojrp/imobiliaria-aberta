import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  conditionsFor,
  isIptuPeriod,
  isLocationPrecision,
  isOfferPurpose,
  isPropertyType,
  type LocationData,
  MAX_PRICE_CENTS,
  OFFER_STATUSES,
  type OfferCondition,
  publicLocation,
} from "../src/catalog/model.js";

/**
 * Exemplos do estudo de mapeamento VRSync e RESO (#26,
 * docs/research/vrsync-reso-mapping.md). Os três arquivos descrevem as mesmas
 * ofertas; o teste confere que seguem o vocabulário do catálogo e que as
 * conversões respeitam as regras do estudo: só ofertas publicadas e
 * disponíveis, preço em reais, só condições marcadas e localização cortada na
 * precisão autorizada.
 */

const DIR = new URL("../docs/research/examples/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, DIR), "utf8");

interface ExampleOffer {
  id: string;
  purpose: string;
  priceCents: number;
  condoFeeCents: number | null;
  iptuCents: number | null;
  iptuPeriod: string;
  conditions: string[];
  status: string;
  available: boolean;
}

interface ExampleProperty {
  id: string;
  type: string;
  title: string;
  description: string;
  location: LocationData & { cityCode: number | null };
  attributes: { value: string | number; isPublic: boolean }[];
  offers: ExampleOffer[];
}

interface ResoRecord {
  ListingKey: string;
  PropertyType: string;
  ListPrice: number;
  AssociationFee?: number;
  TaxAnnualAmount?: number;
  SubdivisionName?: string;
  Latitude?: number;
  Longitude?: number;
  PetsAllowed?: string[];
  Furnished?: string;
  ListingTerms?: string[];
  Media: { Order: number; PreferredPhotoYN?: boolean }[];
}

const catalogText = read("catalog-examples.json");
const vrsyncText = read("vrsync-examples.xml");
const resoText = read("reso-examples.json");
const catalog = JSON.parse(catalogText) as { properties: ExampleProperty[] };
const reso = (JSON.parse(resoText) as { value: ResoRecord[] }).value;

/** Conteúdo de um elemento XML (sem CDATA), ou undefined se ausente. */
function tag(xml: string, name: string): string | undefined {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return match?.[1]?.replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1").trim();
}

function tags(xml: string, name: string): string[] {
  const pattern = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "g");
  return [...xml.matchAll(pattern)].map((match) => (match[1] ?? "").trim());
}

const vrsyncListings = new Map(
  [...vrsyncText.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<Listing>([\s\S]*?)<\/Listing>/g)].map(
    (match) => {
      const xml = match[1] ?? "";
      return [tag(xml, "ListingID") ?? "", xml] as const;
    },
  ),
);

const inFeed = (offer: ExampleOffer) => offer.status === "published" && offer.available;
const feedOffers = catalog.properties.flatMap((property) =>
  property.offers.filter(inFeed).map((offer) => ({ property, offer })),
);
const reais = (cents: number) => cents / 100;

/** Municípios do IBGE versionados no repositório (#163). */
const cities = new Map(
  readFileSync(new URL("../data/ibge/municipios.csv", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map((line) => line.split(","))
    .map(([code, name, state]) => [Number(code), { name, state }] as const),
);

describe("exemplos do mapeamento: forma do projeto", () => {
  it.each(catalog.properties.map((property) => [property.id, property] as const))(
    "o imóvel %s usa o vocabulário do catálogo",
    (_id, property) => {
      expect(isPropertyType(property.type)).toBe(true);
      expect(isLocationPrecision(property.location.locationPrecision)).toBe(true);
      expect(property.title.length).toBeGreaterThanOrEqual(3);
      expect(property.title.length).toBeLessThanOrEqual(120);
      const city = cities.get(property.location.cityCode ?? 0);
      expect(city).toEqual({ name: property.location.city, state: property.location.state });
      for (const offer of property.offers) {
        expect(isOfferPurpose(offer.purpose)).toBe(true);
        expect(OFFER_STATUSES).toContain(offer.status);
        expect(isIptuPeriod(offer.iptuPeriod)).toBe(true);
        expect(Number.isSafeInteger(offer.priceCents)).toBe(true);
        expect(offer.priceCents).toBeGreaterThan(0);
        expect(offer.priceCents).toBeLessThanOrEqual(MAX_PRICE_CENTS);
        if (!isOfferPurpose(offer.purpose)) continue;
        const allowed: readonly string[] = conditionsFor(offer.purpose);
        for (const condition of offer.conditions) expect(allowed).toContain(condition);
      }
    },
  );

  it("cobre venda, aluguel, oferta retirada e as precisões de localização", () => {
    const offers = catalog.properties.flatMap((property) => property.offers);
    expect(new Set(offers.map((offer) => offer.purpose))).toEqual(new Set(["sale", "rent"]));
    expect(offers.some((offer) => offer.status === "withdrawn")).toBe(true);
    const precisions = catalog.properties.map((property) => property.location.locationPrecision);
    expect(precisions).toEqual(expect.arrayContaining(["city", "neighborhood", "point"]));
  });
});

describe("exemplos do mapeamento: RESO", () => {
  it("tem um registro por oferta publicada e disponível", () => {
    expect(reso.map((record) => record.ListingKey).sort()).toEqual(
      feedOffers.map(({ offer }) => offer.id).sort(),
    );
  });

  it.each(feedOffers.map((entry) => [entry.offer.id, entry] as const))(
    "a oferta %s converte preço, custos, condições e localização",
    (id, { property, offer }) => {
      const record = reso.find((item) => item.ListingKey === id);
      if (!record) throw new Error(`sem registro RESO para ${id}`);
      expect(record.ListPrice).toBe(reais(offer.priceCents));
      expect(record.PropertyType.endsWith("Lease")).toBe(offer.purpose === "rent");
      expect(record.AssociationFee).toBe(
        offer.condoFeeCents === null ? undefined : reais(offer.condoFeeCents),
      );
      const annualIptu =
        offer.iptuCents === null
          ? undefined
          : reais(offer.iptuPeriod === "year" ? offer.iptuCents : offer.iptuCents * 12);
      expect(record.TaxAnnualAmount).toBe(annualIptu);

      const has = (condition: OfferCondition) => offer.conditions.includes(condition);
      expect(record.PetsAllowed).toEqual(has("acceptsPets") ? ["Yes"] : undefined);
      expect(record.Furnished).toBe(has("furnished") ? "Furnished" : undefined);
      expect(record.ListingTerms).toEqual(has("acceptsExchange") ? ["Trade"] : undefined);

      const location = publicLocation(property.location);
      expect(record.SubdivisionName).toBe(location.neighborhood);
      expect(record.Latitude).toBe(location.point ? Number(location.point.latitude) : undefined);
      expect(record.Longitude).toBe(location.point ? Number(location.point.longitude) : undefined);

      expect(record.Media.map((media) => media.Order)).toEqual(record.Media.map((_, i) => i));
      expect(record.Media.filter((media) => media.PreferredPhotoYN)).toHaveLength(1);
    },
  );
});

describe("exemplos do mapeamento: VRSync", () => {
  it("tem um Listing por imóvel, só os que cumprem as exigências do VRSync", () => {
    // O terreno fica de fora: precisão "só o município" e menos de 5 fotos.
    expect([...vrsyncListings.keys()].sort()).toEqual([
      "a1000000-0000-4000-8000-000000000001",
      "b2000000-0000-4000-8000-000000000002",
    ]);
  });

  it.each([...vrsyncListings.entries()])(
    "o Listing %s converte as ofertas do imóvel",
    (id, xml) => {
      const property = catalog.properties.find((item) => item.id === id);
      if (!property) throw new Error(`imóvel ${id} não está nos exemplos`);
      const offers = property.offers.filter(inFeed);
      const sale = offers.find((offer) => offer.purpose === "sale");
      const rent = offers.find((offer) => offer.purpose === "rent");
      const transaction = sale && rent ? "Sale/Rent" : sale ? "For Sale" : "For Rent";
      expect(tag(xml, "TransactionType")).toBe(transaction);
      // Reais inteiros, arredondados.
      expect(tag(xml, "ListPrice")).toBe(
        sale ? String(Math.round(sale.priceCents / 100)) : undefined,
      );
      expect(tag(xml, "RentalPrice")).toBe(
        rent ? String(Math.round(rent.priceCents / 100)) : undefined,
      );

      const title = tag(xml, "Title") ?? "";
      expect(title).toBe(property.title);
      expect(title.length).toBeGreaterThanOrEqual(10);
      expect(title.length).toBeLessThanOrEqual(100);
      const description = tag(xml, "Description") ?? "";
      expect(description).toBe(property.description);
      expect(description.length).toBeGreaterThanOrEqual(50);
      expect(description.length).toBeLessThanOrEqual(3000);
      expect(tags(xml, "Item").length).toBeGreaterThanOrEqual(5);

      const marked = new Set(offers.flatMap((offer) => offer.conditions));
      const features = tags(xml, "Feature");
      expect(features.includes("Pets Allowed")).toBe(marked.has("acceptsPets"));
      expect(features.includes("Furnished")).toBe(marked.has("furnished"));
      const warranties = tags(xml, "Warranty");
      expect(warranties.includes("SECURITY_DEPOSIT")).toBe(marked.has("securityDeposit"));
      expect(warranties.includes("INSURANCE_GUARANTEE")).toBe(marked.has("suretyInsurance"));

      const location = publicLocation(property.location);
      expect(location.neighborhood).toBeDefined();
      expect(tag(xml, "Neighborhood")).toBe(location.neighborhood);
      expect(tag(xml, "City")).toBe(location.city);
      expect(tag(xml, "Latitude")).toBe(
        location.point ? String(Number(location.point.latitude)) : undefined,
      );
    },
  );
});

describe("exemplos do mapeamento: o que nunca sai", () => {
  const exported = `${vrsyncText}\n${resoText}`;

  it("não leva campos adicionais internos nem referência não autorizada", () => {
    for (const property of catalog.properties) {
      for (const attribute of property.attributes.filter((item) => !item.isPublic)) {
        expect(exported).not.toContain(String(attribute.value));
      }
      const { reference } = property.location;
      if (reference && !publicLocation(property.location).reference) {
        expect(exported).not.toContain(reference);
      }
    }
  });

  it("não converte condição desmarcada em valor negativo", () => {
    expect(resoText).not.toMatch(/"(No|Unfurnished)"/);
  });
});
