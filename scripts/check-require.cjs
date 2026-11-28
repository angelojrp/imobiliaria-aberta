// Carrega cada módulo de dist/ com require(), como faz o carregador do Node.js
// gerenciado da hospedagem. Falha se algum módulo usar top-level await.
// dist/server.js fica de fora porque inicia a aplicação; os módulos que ele
// importa são conferidos aqui, e ele próprio não pode ter top-level await.
const { readdirSync, readFileSync } = require("node:fs");
const { join, resolve } = require("node:path");

const dist = resolve(__dirname, "..", "dist");
const files = readdirSync(dist, { recursive: true })
  .map(String)
  .filter((file) => file.endsWith(".js"))
  .map((file) => join(dist, file));

let failures = 0;
for (const file of files) {
  if (file === join(dist, "server.js")) {
    if (/^await\s/m.test(readFileSync(file, "utf8"))) {
      console.error(`${file}: top-level await`);
      failures++;
    }
    continue;
  }
  try {
    require(file);
  } catch (error) {
    console.error(`${file}: ${error.message}`);
    failures++;
  }
}

if (failures > 0) process.exit(1);
console.log(`require(): ${files.length} módulos de dist/ carregados sem top-level await.`);
