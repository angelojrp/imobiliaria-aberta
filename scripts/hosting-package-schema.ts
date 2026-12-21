// Gera docs/api/hosting-package/manifest-v1.schema.json a partir do schema do
// manifesto do pacote de mudança (src/hosting-package/format.ts) e o README.md
// do exemplo, com as instruções do exportador de referência
// (src/hosting-package/instructions.ts). Rode depois de mudar um dos dois:
//   npm run hosting-package:schema
import { readFileSync, writeFileSync } from "node:fs";
import { manifestJsonSchema } from "../src/hosting-package/format.js";
import { packageInstructions } from "../src/hosting-package/instructions.js";

export const MANIFEST_SCHEMA_FILE = "docs/api/hosting-package/manifest-v1.schema.json";
const EXAMPLE_MANIFEST = "docs/api/hosting-package/examples/manifest.json";
const EXAMPLE_README = "docs/api/hosting-package/examples/README.md";

writeFileSync(MANIFEST_SCHEMA_FILE, `${JSON.stringify(manifestJsonSchema(), null, 2)}\n`);
console.log(`gerado: ${MANIFEST_SCHEMA_FILE}`);

const example = JSON.parse(readFileSync(EXAMPLE_MANIFEST, "utf8"));
writeFileSync(
  EXAMPLE_README,
  packageInstructions(example.application.version, example.database.engine),
);
console.log(`gerado: ${EXAMPLE_README}`);
