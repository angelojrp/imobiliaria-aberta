import { afterAll, describe, expect, it } from "vitest";
import { resolveMediaLink } from "../src/catalog/media-links.js";
import { createTestApp } from "./helpers.js";

/** Páginas, arquivo, API e endereço inexistente: os cabeçalhos vão em toda resposta. */
const URLS = ["/", "/entrar", "/saude", "/assets/passkey.js", "/nao-existe", "/api/auth/ok"];

describe("cabeçalhos de segurança com HTTPS (#580)", async () => {
  const { app } = await createTestApp();
  afterAll(() => app.close());

  it("pede só HTTPS por um dia, sem subdomínios e sem preload", async () => {
    for (const url of URLS) {
      const response = await app.inject({ url });
      expect(response.headers["strict-transport-security"], url).toBe("max-age=86400");
    }
  });

  it("desliga os recursos que o site não usa", async () => {
    for (const url of URLS) {
      const policy = String((await app.inject({ url })).headers["permissions-policy"]);
      expect(policy, url).toContain("camera=()");
      expect(policy, url).toContain("microphone=()");
      expect(policy, url).toContain("payment=()");
      // "Usar onde estou" na localização do imóvel.
      expect(policy, url).toContain("geolocation=(self)");
    }
  });

  it("não desliga o que a passkey e o vídeo incorporado usam", async () => {
    const policy = String((await app.inject({ url: "/" })).headers["permissions-policy"]);
    const embedded = [
      resolveMediaLink("video", "https://youtu.be/dQw4w9WgXcQ"),
      resolveMediaLink("video", "https://vimeo.com/76979871"),
      resolveMediaLink("tour", "https://my.matterport.com/show/?m=SxQL3iGyoDo"),
      resolveMediaLink("tour", "https://kuula.co/share/7abc1"),
    ].flatMap((link) => link?.embed?.allow.split("; ") ?? []);
    const used = [...embedded, "publickey-credentials-get", "publickey-credentials-create"];

    expect(embedded).toContain("gyroscope");
    for (const feature of used) expect(policy).not.toContain(`${feature}=`);
  });
});

describe("cabeçalhos de segurança sem HTTPS (#580)", async () => {
  const { app } = await createTestApp({ BASE_URL: "http://localhost:3000" });
  afterAll(() => app.close());

  it("não envia o HSTS", async () => {
    for (const url of URLS) {
      const response = await app.inject({ url });
      expect(response.headers["strict-transport-security"], url).toBeUndefined();
      expect(response.headers["permissions-policy"], url).toBeDefined();
    }
  });
});
