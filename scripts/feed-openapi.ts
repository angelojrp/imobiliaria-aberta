// Gera docs/api/marketplace-feed-v1.openapi.json a partir dos schemas do feed
// (src/marketplace/contract.ts). Rode depois de mudar o contrato:
//   npm run feed:openapi
import { writeFileSync } from "node:fs";
import { feedOpenApi } from "../src/marketplace/openapi.js";

export const FEED_OPENAPI_FILE = "docs/api/marketplace-feed-v1.openapi.json";

writeFileSync(FEED_OPENAPI_FILE, `${JSON.stringify(feedOpenApi(), null, 2)}\n`);
console.log(`gerado: ${FEED_OPENAPI_FILE}`);
