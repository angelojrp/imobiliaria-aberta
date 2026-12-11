// Gera os OpenAPI do feed do marketplace em docs/api/ a partir dos schemas
// (src/marketplace/contract.ts). Rode depois de mudar o contrato:
//   npm run feed:openapi
// O v1 sai na #373 (ADR-023); até lá, os dois arquivos são gerados.
import { writeFileSync } from "node:fs";
import { feedOpenApi, feedV2OpenApi } from "../src/marketplace/openapi.js";

export const FEED_OPENAPI_FILE = "docs/api/marketplace-feed-v1.openapi.json";
export const FEED_V2_OPENAPI_FILE = "docs/api/marketplace-feed-v2.openapi.json";

for (const [file, document] of [
  [FEED_OPENAPI_FILE, feedOpenApi()],
  [FEED_V2_OPENAPI_FILE, feedV2OpenApi()],
] as const) {
  writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`);
  console.log(`gerado: ${file}`);
}
