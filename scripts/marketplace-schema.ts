// Gera os JSON Schema de docs/api/marketplace/ a partir dos schemas do
// protocolo de conexão a marketplaces (src/marketplace/protocol.ts) e os da
// busca para agentes de IA, em agent-search/ (src/marketplace/agent-search.ts).
// Rode depois de mudar um dos dois:
//   npm run marketplace:schema
import { mkdirSync, writeFileSync } from "node:fs";
import {
  AGENT_SEARCH_SCHEMAS,
  type AgentSearchSchemaFile,
  agentSearchJsonSchema,
  agentSearchToolDocument,
} from "../src/marketplace/agent-search.js";
import {
  PROTOCOL_DOCUMENTS,
  type ProtocolDocument,
  protocolJsonSchema,
  protocolSchemaFile,
} from "../src/marketplace/protocol.js";

export const MARKETPLACE_SCHEMA_DIR = "docs/api/marketplace";
const AGENT_SEARCH_DIR = `${MARKETPLACE_SCHEMA_DIR}/agent-search`;

function write(file: string, value: unknown): void {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  console.log(`gerado: ${file}`);
}

mkdirSync(AGENT_SEARCH_DIR, { recursive: true });
for (const name of Object.keys(PROTOCOL_DOCUMENTS) as ProtocolDocument[]) {
  write(`${MARKETPLACE_SCHEMA_DIR}/${protocolSchemaFile(name)}`, protocolJsonSchema(name));
}
for (const file of Object.keys(AGENT_SEARCH_SCHEMAS) as AgentSearchSchemaFile[]) {
  write(`${AGENT_SEARCH_DIR}/${file}`, agentSearchJsonSchema(file));
}
write(`${AGENT_SEARCH_DIR}/tool-v1.json`, agentSearchToolDocument());
