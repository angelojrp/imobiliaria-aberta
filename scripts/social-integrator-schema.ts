// Gera os JSON Schema de docs/api/social-integrator/ a partir do contrato dos
// integradores de redes sociais (src/social/integrators/compatible/contract.ts).
// Rode depois de mudar o contrato:
//   npm run social-integrator:schema
import { mkdirSync, writeFileSync } from "node:fs";
import {
  INTEGRATOR_DOCUMENTS,
  type IntegratorDocument,
  integratorJsonSchema,
  integratorSchemaFile,
} from "../src/social/integrators/compatible/contract.js";

export const SOCIAL_INTEGRATOR_SCHEMA_DIR = "docs/api/social-integrator";

mkdirSync(SOCIAL_INTEGRATOR_SCHEMA_DIR, { recursive: true });
for (const name of Object.keys(INTEGRATOR_DOCUMENTS) as IntegratorDocument[]) {
  const file = `${SOCIAL_INTEGRATOR_SCHEMA_DIR}/${integratorSchemaFile(name)}`;
  writeFileSync(file, `${JSON.stringify(integratorJsonSchema(name), null, 2)}\n`);
  console.log(`gerado: ${file}`);
}
