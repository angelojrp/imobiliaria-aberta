// Gera docs/api/site-export/site-export-v1.schema.json a partir dos schemas da
// exportação (src/portability/format.ts). Rode depois de mudar o formato:
//   npm run export:schema
import { writeFileSync } from "node:fs";
import { exportJsonSchema } from "../src/portability/format.js";

export const EXPORT_SCHEMA_FILE = "docs/api/site-export/site-export-v1.schema.json";

writeFileSync(EXPORT_SCHEMA_FILE, `${JSON.stringify(exportJsonSchema(), null, 2)}\n`);
console.log(`gerado: ${EXPORT_SCHEMA_FILE}`);
