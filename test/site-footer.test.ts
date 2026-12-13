/** Selo do projeto no rodapé do site público (ADR-015, #397). */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appSettings } from "../src/db/schema.js";
import { identityRows } from "../src/site/settings.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";

describe("selo do projeto no rodapé", async () => {
  const { app, db } = await createTestApp();
  // A identidade gravada não pode sobrar para os outros arquivos de teste.
  afterAll(async () => {
    await db.delete(appSettings);
    await app.close();
  });

  beforeAll(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
  });

  it.each(["/", "/privacidade"])("%s mostra o texto, o destino e o rel", async (url) => {
    const { body } = await app.inject({ url });
    const badge = /<a class="ftr-badge"[\s\S]*?<\/a>/.exec(body)?.[0] ?? "";

    expect(badge).toContain('href="https://angelojrp.github.io/imobiliaria-aberta/"');
    expect(badge).toContain('rel="nofollow noopener noreferrer"');
    expect(badge).toContain("Feito com Imobiliária Aberta · software livre");
    expect(badge).toMatch(/src="\/assets\/project-symbol\.svg\?v=[0-9a-f]{12}"/);
  });

  it("o símbolo é servido pela instalação e é o mesmo da marca", async () => {
    const response = await app.inject({ url: "/assets/project-symbol.svg" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("image/svg+xml");
    expect(response.body).toBe(readFileSync("site/brand/symbol-white.svg", "utf8"));
  });
});
