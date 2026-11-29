import { describe, expect, it } from "vitest";
import { parseOffer, parseProperty } from "../src/catalog/forms.js";
import { formatOfferPrice, formatPriceInput, parsePriceCents } from "../src/catalog/model.js";
import { characteristicsText } from "../src/views/catalog.js";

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
  };

  it("normaliza os valores e trata campos vazios como ausentes", () => {
    const result = parseProperty(valid);
    expect(result).toEqual({
      ok: true,
      value: {
        type: "house",
        title: "Casa com quintal",
        description: "Perto da praia.\nRua calma.",
        bedrooms: 3,
        bathrooms: null,
        parkingSpaces: 0,
        builtArea: 1200,
        landArea: null,
      },
    });
  });

  it("aponta cada campo inválido", () => {
    const result = parseProperty({
      ...valid,
      type: "castelo",
      title: "ab",
      bedrooms: "-1",
      bathrooms: "2,5",
      builtArea: "0",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.errors).sort()).toEqual(
      ["bathrooms", "bedrooms", "builtArea", "title", "type"].sort(),
    );
  });

  it("exige finalidade conhecida e preço válido na oferta", () => {
    expect(parseOffer({ purpose: "rent", price: "2.500" })).toEqual({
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
