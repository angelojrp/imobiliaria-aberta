import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";

// O pacote do navegador não exporta o bundle UMD; o caminho parte da entrada CommonJS
// (node_modules/@simplewebauthn/browser/script/index.js).
const browserPackageRoot = dirname(
  dirname(createRequire(import.meta.url).resolve("@simplewebauthn/browser")),
);

/** Scripts publicados, lidos uma vez na montagem. Sem scripts inline (CSP). */
const ASSETS = {
  "/assets/simplewebauthn-browser.js": join(browserPackageRoot, "dist/bundle/index.umd.min.js"),
  // Pasta assets/ na raiz do projeto, válida em src/ (tsx) e em dist/ (build).
  "/assets/passkey.js": fileURLToPath(new URL("../../assets/passkey.js", import.meta.url)),
  // Redução das fotos antes do envio, na página do imóvel.
  "/assets/photos.js": fileURLToPath(new URL("../../assets/photos.js", import.meta.url)),
} as const;

/** Scripts das telas que usam passkey (entrada e Segurança). */
export const PASSKEY_SCRIPTS = ["/assets/simplewebauthn-browser.js", "/assets/passkey.js"];

export async function assetRoutes(app: FastifyInstance): Promise<void> {
  for (const [url, file] of Object.entries(ASSETS)) {
    const content = readFileSync(file);
    app.get(url, async (_request, reply) =>
      reply
        .type("text/javascript; charset=utf-8")
        .header("cache-control", "public, max-age=3600")
        .send(content),
    );
  }
}
