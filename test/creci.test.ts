import { describe, expect, it } from "vitest";
import { CRECI_PLACEHOLDER, formatCreci } from "../src/site/creci.js";

describe("formatCreci", () => {
  it("acrescenta o rótulo quando o valor traz só o número", () => {
    expect(formatCreci("23456-F")).toBe("CRECI 23456-F");
  });

  it("não repete o prefixo quando o valor já começa com CRECI", () => {
    expect(formatCreci("CRECI-BA 23456-F")).toBe("CRECI-BA 23456-F");
    expect(formatCreci("creci 23456-F")).toBe("creci 23456-F");
    expect(formatCreci("  CRECI/BA 23456-F ")).toBe("CRECI/BA 23456-F");
  });

  it("trata como número um valor que só começa com letras parecidas", () => {
    expect(formatCreci("CRECIX 1")).toBe("CRECI CRECIX 1");
  });

  it("orienta no campo o formato com prefixo e UF", () => {
    expect(CRECI_PLACEHOLDER).toBe("CRECI-BA 12345-F");
  });
});
