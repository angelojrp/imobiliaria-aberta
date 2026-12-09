// Gera os JSON Schema de docs/api/marketplace/ a partir dos schemas do
// protocolo de conexão a marketplaces (src/marketplace/protocol.ts). Rode
// depois de mudar o protocolo:
//   npm run marketplace:schema
import { mkdirSync, writeFileSync } from "node:fs";
import {
  PROTOCOL_DOCUMENTS,
  type ProtocolDocument,
  protocolJsonSchema,
  protocolSchemaFile,
} from "../src/marketplace/protocol.js";

export const MARKETPLACE_SCHEMA_DIR = "docs/api/marketplace";

mkdirSync(MARKETPLACE_SCHEMA_DIR, { recursive: true });
for (const name of Object.keys(PROTOCOL_DOCUMENTS) as ProtocolDocument[]) {
  const file = `${MARKETPLACE_SCHEMA_DIR}/${protocolSchemaFile(name)}`;
  writeFileSync(file, `${JSON.stringify(protocolJsonSchema(name), null, 2)}\n`);
  console.log(`gerado: ${file}`);
}
