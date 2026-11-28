import { afterAll, describe, expect, it } from "vitest";
import { createTestApp } from "./helpers.js";

describe("GET /healthz", async () => {
  const { app } = await createTestApp();
  afterAll(() => app.close());

  it("informa que a aplicação e o banco respondem", async () => {
    const response = await app.inject({ method: "GET", url: "/healthz" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", database: "ok" });
  });

  it("responde 503 quando o banco está indisponível", async () => {
    const broken = await createTestApp({ DATABASE_URL: "mysql://nobody:wrong@127.0.0.1:1/none" });
    try {
      const response = await broken.app.inject({ method: "GET", url: "/healthz" });

      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ status: "error", database: "unavailable" });
    } finally {
      await broken.app.close();
    }
  });
});
