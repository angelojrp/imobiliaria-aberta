/** Lê do repositório os arquivos que a conferência das variáveis compara. */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CATALOG_FILE } from "./catalog.js";
import type { VariableSources } from "./check.js";

export const ROOT = resolve(import.meta.dirname, "../..");
export const GUIDE_FILE = "docs/guides/installation.md";

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

export function readSources(): VariableSources {
  const code = readdirSync(join(ROOT, "src"), { recursive: true, encoding: "utf8" })
    .filter((path) => /\.tsx?$/.test(path))
    .map((path) => [`src/${path}`, read(`src/${path}`)] as const);
  return {
    catalog: read(CATALOG_FILE),
    envExample: read(".env.example"),
    dockerCompose: read("docker-compose.yml"),
    devCompose: read("compose.dev.yaml"),
    blueprint: read("architecture/blueprint/blueprint-backend.yaml"),
    guide: read(GUIDE_FILE),
    code,
  };
}
