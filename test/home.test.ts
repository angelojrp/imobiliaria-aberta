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
    // Nenhum <script> do nome vira elemento: no texto, < é escapado; nos atributos
    // (meta description), as aspas são, e o valor não fecha o atributo.
    expect(response.body).not.toMatch(/<script>alert\("x"\)/);
    expect(response.body).toContain(
      'content="Imóveis à venda e para alugar. Veja fotos, preços e fale direto com Imobiliária <script>alert(&#34;x&#34;)</script>."',
    );
  });

  it("informa quando não há ofertas publicadas", async () => {
    const response = await app.inject({ method: "GET", url: "/" });
    expect(response.body).toContain("Nenhum imóvel anunciado no momento.");
    // Descrição para buscadores e para a prévia ao compartilhar.
    expect(response.body).toMatch(/<meta name="description" content="[^"]+"/);
    expect(response.body).toMatch(/<meta property="og:description" content="[^"]+"/);
    // Sem ofertas, a busca fica escondida.
    expect(response.body).not.toContain('role="search"');
  });
});
