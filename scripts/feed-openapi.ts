// Gera o OpenAPI do feed do marketplace em docs/api/ a partir dos schemas
// (src/marketplace/contract.ts). Rode depois de mudar o contrato:
//   npm run feed:openapi
import { writeFileSync } from "node:fs";
import { feedV2OpenApi } from "../src/marketplace/openapi.js";

export const FEED_V2_OPENAPI_FILE = "docs/api/marketplace-feed-v2.openapi.json";

writeFileSync(FEED_V2_OPENAPI_FILE, `${JSON.stringify(feedV2OpenApi(), null, 2)}\n`);
console.log(`gerado: ${FEED_V2_OPENAPI_FILE}`);
