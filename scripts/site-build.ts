/**
 * Copia a landing page (site/) para a pasta de publicação e aplica o link de
 * afiliado (ADR-016). Uso (wizard.yml): npm run site:build -- <destino>
 * Lê o endereço de HOSTING_AFFILIATE_URL; sem ele, a página sai genérica.
 */
import { cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { affiliateUrl, applyAffiliate } from "./site/affiliate.js";

const target = process.argv[2];
if (!target) {
  console.error("Informe a pasta de destino: npm run site:build -- <destino>");
  process.exit(1);
}

const value = process.env.HOSTING_AFFILIATE_URL;
cpSync("site", target, { recursive: true });
for (const file of readdirSync(target).filter((name) => name.endsWith(".html"))) {
  const path = join(target, file);
  writeFileSync(path, applyAffiliate(readFileSync(path, "utf8"), value));
}

if (affiliateUrl(value)) console.log("Landing page montada com o link de afiliado.");
else if (value?.trim())
  console.log("::warning::HOSTING_AFFILIATE_URL não é https://: a página saiu sem o link.");
else console.log("Landing page montada sem o link de afiliado.");
