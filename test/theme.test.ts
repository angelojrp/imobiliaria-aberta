import { afterAll, describe, expect, it } from "vitest";
import { assetUrl } from "../src/routes/assets.js";
import { createTestApp } from "./helpers.js";

describe("tema e arquivos do sistema visual", async () => {
  const { app } = await createTestApp();
  afterAll(() => app.close());

  it("serve /tema.css com ETag e revalidação", async () => {
    const first = await app.inject({ url: "/tema.css" });
    expect(first.statusCode).toBe(200);
    expect(first.headers["cache-control"]).toBe("no-cache");
    const etag = first.headers.etag;
    expect(etag).toMatch(/^"[0-9a-f]{16}"$/);

    const again = await app.inject({
      url: "/tema.css",
      headers: { "if-none-match": String(etag) },
    });
    expect(again.statusCode).toBe(304);
    expect(again.body).toBe("");

    const other = await app.inject({ url: "/tema.css", headers: { "if-none-match": '"outro"' } });
    expect(other.statusCode).toBe(200);
  });

  it("liga a fonte, o tema e o CSS base nas páginas, sem estilo inline", async () => {
    const page = await app.inject({ url: "/" });
    const css = assetUrl("/assets/site.css");
    expect(css).toMatch(/^\/assets\/site\.css\?v=[0-9a-f]{12}$/);
    expect(page.body).toContain('<link rel="stylesheet" href="/tema.css"');
    expect(page.body).toContain(`<link rel="stylesheet" href="${css}"`);
    expect(page.body).toContain(
      `<link rel="preload" href="${assetUrl("/assets/fonts/figtree.woff2")}" as="font" type="font/woff2" crossorigin="anonymous"`,
    );
    expect(page.body).not.toMatch(/\sstyle=|<style/);
    expect(page.headers["content-security-policy"]).toContain("style-src 'self'");
  });

  it.each([
    ["/assets/site.css", "text/css; charset=utf-8"],
    ["/assets/fonts/figtree.woff2", "font/woff2"],
    ["/assets/icones.svg", "image/svg+xml"],
  ])("serve %s com cache longo só na versão atual", async (path, type) => {
    const current = await app.inject({ url: assetUrl(path) });
    expect(current.statusCode).toBe(200);
    expect(current.headers["content-type"]).toBe(type);
    expect(current.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(current.headers["x-content-type-options"]).toBe("nosniff");

    const stale = await app.inject({ url: `${path}?v=000000000000` });
    expect(stale.statusCode).toBe(200);
    expect(stale.headers["cache-control"]).toBe("public, max-age=3600");
  });

  it("aponta a fonte do CSS base para a versão atual", async () => {
    const response = await app.inject({ url: assetUrl("/assets/site.css") });
    expect(response.body).toContain(`url(${assetUrl("/assets/fonts/figtree.woff2")})`);
    expect(response.body).toContain("font-display: swap");
  });

  it("traz um símbolo por ícone no sprite, sem script", async () => {
    const response = await app.inject({ url: "/assets/icones.svg" });
    expect(response.body).toContain('<symbol id="bed"');
    expect(response.body).toContain('<symbol id="chat"');
    expect(response.body).not.toMatch(/<script|on\w+=/i);
  });
});
