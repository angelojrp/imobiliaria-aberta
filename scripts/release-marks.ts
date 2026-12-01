/**
 * Lista das versões publicadas com as marcas migrations, config e security.
 * Uso (wizard.yml): gh api --paginate --slurp repos/<repo>/releases | npm run release:marks
 * Lê da entrada padrão o JSON da API (lista ou lista de páginas) e escreve a
 * lista de marcas na saída padrão.
 */
import { readFileSync } from "node:fs";
import { publishedMarks, type RawRelease } from "./release/marks.js";

const parsed: unknown = JSON.parse(readFileSync(0, "utf8"));
const releases = (Array.isArray(parsed) ? parsed.flat() : []) as RawRelease[];
process.stdout.write(`${JSON.stringify(publishedMarks(releases))}\n`);
