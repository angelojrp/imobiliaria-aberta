// Gera os JSON Schema de docs/api/agency-directory/ a partir do contrato da
// lista pública de imobiliárias (src/agency-directory/contract.ts). Rode
// depois de mudar o contrato:
//   npm run agency-directory:schema
import { mkdirSync, writeFileSync } from "node:fs";
import {
  DIRECTORY_DOCUMENTS,
  type DirectoryDocument,
  directoryJsonSchema,
  directorySchemaFile,
} from "../src/agency-directory/contract.js";

export const AGENCY_DIRECTORY_SCHEMA_DIR = "docs/api/agency-directory";

mkdirSync(AGENCY_DIRECTORY_SCHEMA_DIR, { recursive: true });
for (const name of Object.keys(DIRECTORY_DOCUMENTS) as DirectoryDocument[]) {
  const file = `${AGENCY_DIRECTORY_SCHEMA_DIR}/${directorySchemaFile(name)}`;
  writeFileSync(file, `${JSON.stringify(directoryJsonSchema(name), null, 2)}\n`);
  console.log(`gerado: ${file}`);
}
