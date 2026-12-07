import { describe, expect, it } from "vitest";
import { parseLocation, parseOffer, parseProperty } from "../src/catalog/forms.js";
import {
  formatOfferPrice,
  formatPriceInput,
  type LocationData,
  matchesLocality,
  normalizeSearchText,
  parseCoordinate,
  parsePriceCents,
  publicLocation,
} from "../src/catalog/model.js";
import type { Neighborhood } from "../src/catalog/neighborhoods.js";
import type { City } from "../src/catalog/places.js";
import { characteristicsText, locationText } from "../src/views/catalog.js";

/** Município da lista do IBGE, como findCity devolve (#163). */
const CABRALIA: City = { ibgeCode: 2927705, name: "Santa Cruz Cabrália", stateCode: "BA" };

describe("preço no formato brasileiro", () => {
  it.each([
    ["450000", 45_000_000],
    ["450.000", 45_000_000],
    ["450.000,00", 45_000_000],
    ["1.800,5", 180_050],
    ["2500,99", 250_099],
    ["R$ 1.250.000", 125_000_000],
    [" 900 ", 90_000],
  ])("%s vira %i centavos", (input, cents) => {
    expect(parsePriceCents(input)).toBe(cents);
  });

  it.each(["", "0", "0,00", "abc", "1.80", "1800.50", "1,234", "-100", "12.34.567", "1e6"])(
    "recusa %j",
    (input) => {
      expect(parsePriceCents(input)).toBeNull();
    },
  );

  it("recusa preço acima de R$ 10 bilhões", () => {
    expect(parsePriceCents("10.000.000.000")).toBe(1_000_000_000_000);
    expect(parsePriceCents("10.000.000.000,01")).toBeNull();
  });

  it("formata para exibição e para o formulário", () => {
    expect(formatOfferPrice("sale", 45_000_000).replace(/\s/g, " ")).toBe("R$ 450.000,00");
    expect(formatOfferPrice("rent", 250_000).replace(/\s/g, " ")).toBe("R$ 2.500,00/mês");
    expect(formatPriceInput(180_050)).toBe("1.800,50");
    expect(parsePriceCents(formatPriceInput(123_456_789))).toBe(123_456_789);
  });
});

describe("formulário do imóvel", () => {
  const valid = {
    type: "house",
    title: "  Casa   com quintal  ",
    description: "Perto da praia.\r\nRua calma.",
    bedrooms: "3",
    bathrooms: "",
    parkingSpaces: "0",
    builtArea: "1.200",
    landArea: "",
    state: "BA",
    cityCode: "2927705",
    neighborhoodId: "",
    reference: "",
    latitude: "",
    longitude: "",
    locationPrecision: "city",
  };

  it("normaliza os valores e trata campos vazios como ausentes", () => {
    const result = parseProperty(valid, CABRALIA);
    expect(result).toEqual({
      ok: true,
      value: {
        type: "house",
        subtype: null,
        title: "Casa com quintal",
        description: "Perto da praia.\nRua calma.",
        seoTitle: "",
        seoDescription: "",
        bedrooms: 3,
        bathrooms: null,
        parkingSpaces: 0,
        builtArea: 1200,
        landArea: null,
        cityCode: 2927705,
        city: "",
        neighborhoodId: null,
        reference: "",
        postalCode: null,
        latitude: null,
        longitude: null,
        locationPrecision: "city",
        videoUrl: null,
        tourUrl: null,
      },
    });
  });

  it("aceita área com uma casa decimal, com vírgula ou ponto", () => {
    const cases: [string, number | null][] = [
      ["120,5", 120.5],
      ["120.5", 120.5],
      ["1.200", 1200],
      ["1.200,5", 1200.5],
      ["0,5", 0.5],
      ["", null],
    ];
    for (const [input, expected] of cases) {
      const result = parseProperty({ ...valid, builtArea: input, landArea: input }, CABRALIA);
      expect(result, input).toMatchObject({
        ok: true,
        value: { builtArea: expected, landArea: expected },
      });
    }
  });

  it("recusa área com mais de uma casa decimal ou fora do limite", () => {
    for (const input of [
      "120,55",
      "120.55",
      "1.200.5",
      "0",
      "0,0",
      "abc",
      "1,2,3",
      "100.000.001",
    ]) {
      const result = parseProperty({ ...valid, builtArea: input }, CABRALIA);
      expect(result, input).toMatchObject({
        ok: false,
        errors: {
          builtArea:
            "Use a área em m², com até uma casa decimal (ex.: 120 ou 120,5), ou deixe em branco.",
        },
      });
    }
  });

  it("aponta cada campo inválido", () => {
    const result = parseProperty(
      {
        ...valid,
        type: "castelo",
        title: "ab",
        bedrooms: "-1",
        bathrooms: "2,5",
        builtArea: "0",
        cityCode: "",
      },
      undefined,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.errors).sort()).toEqual(
      ["bathrooms", "bedrooms", "builtArea", "cityCode", "title", "type"].sort(),
    );
  });

  it("exige finalidade conhecida e preço válido na oferta", () => {
    expect(parseOffer({ purpose: "rent", price: "2.500" })).toMatchObject({
      ok: true,
      value: { purpose: "rent", priceCents: 250_000 },
    });
    const result = parseOffer({ purpose: "permuta", price: "grátis" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(["price", "purpose"]);
  });

  it("resume as características preenchidas", () => {
    expect(
      characteristicsText({
        bedrooms: 1,
        bathrooms: 2,
        parkingSpaces: null,
        builtArea: 1500,
        landArea: null,
      }),
    ).toBe("1 quarto · 2 banheiros · 1.500 m² de área útil");
    expect(
      characteristicsText({
        bedrooms: null,
        bathrooms: null,
        parkingSpaces: null,
        builtArea: null,
        landArea: null,
      }),
    ).toBe("");
  });
});

describe("coordenadas", () => {
  it.each([
    ["-16.2861", 90, "-16.2861"],
    ["-16,2861", 90, "-16.2861"],
    [" -39,024712 ", 180, "-39.024712"],
    ["+12.5", 90, "12.5"],
    ["007", 180, "7"],
    ["-0", 90, "0"],
    ["90", 90, "90"],
    ["-180.000000", 180, "-180.000000"],
  ] as const)("%j vira %j", (input, limit, expected) => {
    expect(parseCoordinate(input, limit)).toBe(expected);
  });

  it.each([
    ["", 90],
    ["abc", 90],
    ["90.000001", 90],
    ["-180.5", 180],
    ["1.1234567", 90],
    ["1.234,5", 90],
    ["1e2", 180],
    ["16°17'S", 90],
  ] as const)("recusa %j", (input, limit) => {
    expect(parseCoordinate(input, limit)).toBeNull();
  });
});

describe("formulário da localização", () => {
  const COROA: Neighborhood = {
    id: "0b6f3c4e-1a2b-4c3d-8e9f-001122334455",
    cityCode: 2927705,
    name: "Coroa Vermelha",
    slug: "coroa-vermelha",
    description: "",
  };
  const base = {
    state: "BA",
    cityCode: "2927705",
    neighborhoodId: COROA.id,
    reference: "Rua Fictícia, 100",
    latitude: "",
    longitude: "",
    locationPrecision: "neighborhood",
  };

  it("aceita localização sem coordenadas e grava o código do município", () => {
    const { state: _state, cityCode: _code, ...rest } = base;
    expect(parseLocation(base, CABRALIA, COROA)).toEqual({
      ok: true,
      value: {
        ...rest,
        cityCode: 2927705,
        city: "",
        postalCode: null,
        latitude: null,
        longitude: null,
      },
    });
  });

  it("aceita o ponto com vírgula decimal", () => {
    const result = parseLocation(
      {
        ...base,
        latitude: "-16,2861",
        longitude: "-39,0247",
        locationPrecision: "point",
      },
      CABRALIA,
      COROA,
    );
    expect(result).toMatchObject({
      ok: true,
      value: { latitude: "-16.2861", longitude: "-39.0247", locationPrecision: "point" },
    });
  });

  it.each([
    [{ state: "" }, "state"],
    [{ state: "MG" }, "cityCode"],
    [{ locationPrecision: "" }, "locationPrecision"],
    [{ locationPrecision: "exact" }, "locationPrecision"],
    [{ neighborhoodId: "", locationPrecision: "neighborhood" }, "locationPrecision"],
    [{ reference: "", locationPrecision: "reference" }, "locationPrecision"],
    [{ locationPrecision: "point" }, "locationPrecision"],
    [{ latitude: "-16.2861" }, "longitude"],
    [{ latitude: "-95", longitude: "-39" }, "latitude"],
    [{ reference: "x".repeat(201) }, "reference"],
  ])("recusa %j no campo %s", (change, field) => {
    const result = parseLocation({ ...base, ...change }, CABRALIA, COROA);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors)).toContain(field);
  });

  it("aceita sem bairro e recusa bairro fora da lista ou de outro município (#176)", () => {
    const none = parseLocation(
      { ...base, neighborhoodId: "", locationPrecision: "city" },
      CABRALIA,
    );
    expect(none).toMatchObject({ ok: true, value: { neighborhoodId: null } });
    const missing = parseLocation(base, CABRALIA, undefined);
    expect(missing).toEqual({
      ok: false,
      errors: { neighborhoodId: "Escolha o bairro na lista." },
    });
    const elsewhere = parseLocation(base, CABRALIA, { ...COROA, cityCode: 2925303 });
    expect(elsewhere).toEqual({
      ok: false,
      errors: { neighborhoodId: "Escolha um bairro do município escolhido." },
    });
  });
});

describe("precisão exibida", () => {
  const full: LocationData = {
    city: "Santa Cruz Cabrália",
    state: "BA",
    neighborhood: "Coroa Vermelha",
    reference: "Rua Fictícia, 100",
    latitude: "-16.286100",
    longitude: "-39.024700",
    locationPrecision: "city",
  };

  it("corta a localização no nível autorizado", () => {
    expect(publicLocation(full)).toEqual({ city: "Santa Cruz Cabrália", state: "BA" });
    expect(publicLocation({ ...full, locationPrecision: "neighborhood" })).toEqual({
      city: "Santa Cruz Cabrália",
      state: "BA",
      neighborhood: "Coroa Vermelha",
    });
    expect(publicLocation({ ...full, locationPrecision: "reference" })).toEqual({
      city: "Santa Cruz Cabrália",
      state: "BA",
      neighborhood: "Coroa Vermelha",
      reference: "Rua Fictícia, 100",
    });
    expect(publicLocation({ ...full, locationPrecision: "point" })).toEqual({
      city: "Santa Cruz Cabrália",
      state: "BA",
      neighborhood: "Coroa Vermelha",
      reference: "Rua Fictícia, 100",
      point: { latitude: "-16.2861", longitude: "-39.0247" },
    });
  });

  it("omite dados vazios mesmo quando autorizados", () => {
    expect(
      publicLocation({
        ...full,
        neighborhood: "",
        latitude: null,
        longitude: null,
        locationPrecision: "point",
      }),
    ).toEqual({ city: "Santa Cruz Cabrália", state: "BA", reference: "Rua Fictícia, 100" });
  });

  it("não mostra UF no município antigo ainda por confirmar (#163)", () => {
    expect(publicLocation({ ...full, city: "P. Seguro", state: null })).toEqual({
      city: "P. Seguro",
    });
  });

  it("monta o texto do anúncio", () => {
    expect(locationText({ city: "Porto Seguro" })).toBe("Porto Seguro");
    expect(locationText({ city: "Porto Seguro", neighborhood: "Arraial" })).toBe(
      "Arraial, Porto Seguro",
    );
    expect(locationText({ city: "Porto Seguro", reference: "Praça central" })).toBe(
      "Porto Seguro · Referência: Praça central",
    );
    expect(locationText({ city: "" })).toBe("");
    expect(locationText({ city: "Porto Seguro", state: "BA", neighborhood: "Arraial" })).toBe(
      "Arraial, Porto Seguro – BA",
    );
  });
});

describe("busca por localidade", () => {
  it("normaliza acentos, maiúsculas e espaços", () => {
    expect(normalizeSearchText("  São   JOÃO ")).toBe("sao joao");
  });

  it("compara só o município e o bairro autorizados no nível do município", () => {
    const location = publicLocation({
      city: "Santa Cruz Cabrália",
      state: "BA",
      neighborhood: "Coroa Vermelha",
      reference: "Rua das Jangadas",
      latitude: null,
      longitude: null,
      locationPrecision: "city",
    });
    expect(matchesLocality(location, "cabralia")).toBe(true);
    expect(matchesLocality(location, "coroa")).toBe(false);
    expect(matchesLocality(location, "jangadas")).toBe(false);
    expect(matchesLocality({ ...location, neighborhood: "Coroa Vermelha" }, "coroa")).toBe(true);
    expect(matchesLocality(location, "   ")).toBe(true);
  });

  it("compara a referência só quando a precisão a mostra", () => {
    const full = {
      city: "Prado",
      state: "BA",
      neighborhood: "Novo Prado",
      reference: "Quadra 3, lote 12",
      latitude: "-17.340000",
      longitude: "-39.220000",
    };
    for (const locationPrecision of ["reference", "point"] as const) {
      const location = publicLocation({ ...full, locationPrecision });
      expect(matchesLocality(location, "QUADRA  3")).toBe(true);
    }
    for (const locationPrecision of ["city", "neighborhood"] as const) {
      const location = publicLocation({ ...full, locationPrecision });
      expect(matchesLocality(location, "quadra 3")).toBe(false);
    }
  });
});
