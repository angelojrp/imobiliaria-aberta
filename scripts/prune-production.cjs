// Tira de node_modules/ tudo o que as dependências de produção não alcançam.
// Usado pelo Dockerfile, depois do build (ADR-020).
//
// O `npm prune --omit=dev` não basta: um pacote de desenvolvimento que alguma
// dependência de produção declara como peer opcional (o better-auth declara
// vitest e drizzle-kit, por exemplo) fica marcado como devOptional no
// package-lock.json e continua instalado, com os binários nativos dele.
//
// O script percorre o package-lock.json a partir das dependências do
// package.json, segue dependencies, optionalDependencies e os peers
// obrigatórios, e apaga as pastas que ficaram de fora.
//
//   node scripts/prune-production.cjs   (na raiz do projeto, depois do npm ci)
"use strict";

const { existsSync, readdirSync, readFileSync, rmSync, rmdirSync } = require("node:fs");
const { join } = require("node:path");

const root = process.cwd();
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const packages = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")).packages;

/** Caminho no package-lock.json do pacote `name` visto de `from`, como o require() do Node. */
function resolve(from, name) {
  let base = from;
  for (;;) {
    const candidate = `${base ? `${base}/` : ""}node_modules/${name}`;
    if (packages[candidate]) return candidate;
    if (!base) return null;
    const at = base.lastIndexOf("/node_modules/");
    base = at === -1 ? "" : base.slice(0, at);
  }
}

/** Dependências que precisam estar instaladas para `entry` funcionar. */
function needed(entry) {
  const optionalPeers = entry.peerDependenciesMeta ?? {};
  return [
    ...Object.keys(entry.dependencies ?? {}),
    ...Object.keys(entry.optionalDependencies ?? {}),
    ...Object.keys(entry.peerDependencies ?? {}).filter((name) => !optionalPeers[name]?.optional),
  ];
}

const keep = new Set();
const queue = Object.keys(pkg.dependencies ?? {}).map((name) => resolve("", name));
while (queue.length > 0) {
  const path = queue.pop();
  if (!path || keep.has(path)) continue;
  keep.add(path);
  for (const name of needed(packages[path])) queue.push(resolve(path, name));
}

let removed = 0;
// Do caminho mais longo para o mais curto: um pacote aninhado sai antes do pai.
const paths = Object.keys(packages)
  .filter((path) => path.startsWith("node_modules/") && !keep.has(path))
  .sort((a, b) => b.length - a.length);
for (const path of paths) {
  const dir = join(root, path);
  if (!existsSync(dir)) continue;
  rmSync(dir, { recursive: true, force: true });
  removed += 1;
}
// Pastas de escopo (@organizacao) que ficaram vazias.
for (const entry of readdirSync(join(root, "node_modules"))) {
  const dir = join(root, "node_modules", entry);
  if (entry.startsWith("@") && readdirSync(dir).length === 0) rmdirSync(dir);
}
console.log(`Produção: ${keep.size} pacotes mantidos, ${removed} removidos.`);
