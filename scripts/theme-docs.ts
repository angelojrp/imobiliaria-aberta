// Gera a referência do contrato dos temas (docs/guides/contrato-do-tema.md, a partir
// de config/theme-contract.json) e o JSON Schema da ficha (docs/api/themes/, a partir
// de src/themes/model.ts). Rode depois de mudar um dos dois:
//   npm run theme:docs
import { writeFileSync } from "node:fs";
import {
  CONTRACT_GUIDE,
  contractGuide,
  readContract,
  THEME_SCHEMA_FILE,
  themeSchemaFile,
} from "./themes/docs.js";

writeFileSync(CONTRACT_GUIDE, contractGuide(readContract()));
console.log(`gerado: ${CONTRACT_GUIDE}`);
writeFileSync(THEME_SCHEMA_FILE, themeSchemaFile());
console.log(`gerado: ${THEME_SCHEMA_FILE}`);
