// Gera docs/api/agents/mcp-tools.json a partir do contrato das consultas dos
// agentes de IA (src/agents/contract.ts). Rode depois de mudar o contrato:
//   npm run agents:schema
import { writeFileSync } from "node:fs";
import { AGENT_CONTRACT_VERSION, AGENT_TOOLS } from "../src/agents/contract.js";

const FILE = "docs/api/agents/mcp-tools.json";

writeFileSync(
  FILE,
  `${JSON.stringify({ version: AGENT_CONTRACT_VERSION, tools: AGENT_TOOLS }, null, 2)}\n`,
);
console.log(`gerado: ${FILE}`);
