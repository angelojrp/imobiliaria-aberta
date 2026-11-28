import { afterAll, describe, expect, it } from "vitest";
import { createTestApp } from "./helpers.js";

describe("GET /", async () => {
  const { app } = await createTestApp({ SITE_NAME: 'Imobiliária <script>alert("x")</script>' });
  afterAll(() => app.close());

  it("renderiza o nome do site com HTML escapado", async () => {
    const response = await app.inject({ method: "GET", url: "/" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.body).toContain("<h1>Imobiliária &lt;script");
    expect(response.body).not.toContain("<script");
  });
});
