import { describe, expect, it } from "vitest";
import { cssRules, SITE_CSS } from "./css-helpers.js";

const declared = (selector: string, property: string): string | undefined =>
  cssRules(SITE_CSS)
    .filter((rule) => rule.selectors.includes(selector))
    .map((rule) => rule.declarations.get(property))
    .findLast((value) => value !== undefined);

describe("cartão do imóvel (#609)", () => {
  it("corta a foto na moldura 4:3, sem deixar a capa em pé esticá-la", () => {
    expect(declared(".card-media", "aspect-ratio")).toBe("4 / 3");
    expect(declared(".card-media", "overflow")).toBe("hidden");
    expect(declared(".card-media img", "object-fit")).toBe("cover");
  });

  it("ocupa a altura toda da linha da grade", () => {
    expect(declared(".card", "height")).toBe("100%");
  });
});
