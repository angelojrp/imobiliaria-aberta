import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, resetCatalogData } from "./helpers.js";

describe("GET /", async () => {
  const { app, db } = await createTestApp({
    SITE_NAME: 'Imobiliária <script>alert("x")</script>',
  });
  beforeAll(() => resetCatalogData(db));
  afterAll(() => app.close());

  it("renderiza o nome do site com HTML escapado", async () => {
    const response = await app.inject({ method: "GET", url: "/" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.body).toContain('<span class="brand-name">Imobiliária &lt;script');
    expect(response.body).not.toContain("<script");
  });

  it("informa quando não há ofertas publicadas", async () => {
    const response = await app.inject({ method: "GET", url: "/" });
    expect(response.body).toContain("Nenhum imóvel anunciado no momento.");
    // Sem ofertas, a busca fica escondida.
    expect(response.body).not.toContain('role="search"');
  });
});
