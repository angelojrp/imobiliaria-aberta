// Carrega cada módulo de dist/ com require(), como faz o carregador do Node.js
// gerenciado da hospedagem. Falha se algum módulo usar top-level await.
//
// dist/server.js inicia a aplicação ao ser carregado, então roda num processo
// filho, sem variáveis de ambiente da aplicação, que sai assim que o require()
// retorna. O erro de top-level await acontece durante o require(), de forma
// síncrona; a inicialização (async) não chega a rodar.
const { spawnSync } = require("node:child_process");
const { readdirSync } = require("node:fs");
const { join, resolve } = require("node:path");

const dist = resolve(__dirname, "..", "dist");
const entry = join(dist, "server.js");
const files = readdirSync(dist, { recursive: true })
  .map(String)
  .filter((file) => file.endsWith(".js"))
  .map((file) => join(dist, file));

let failures = 0;
for (const file of files) {
  if (file === entry) {
    const child = spawnSync(
      process.execPath,
      ["-e", `require(${JSON.stringify(file)}); process.exit(0);`],
      { env: { PATH: process.env.PATH }, encoding: "utf8" },
    );
    if (child.status !== 0) {
      const reason = child.stderr.split("\n").find((line) => line.startsWith("Error")) ?? "";
      console.error(`${file}: ${reason || child.stderr.trim()}`);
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
