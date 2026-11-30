/**
 * Confere links relativos dos Markdown (inclusive âncoras) e caminhos citados
 * nos blueprints YAML. Uso: npm run docs:check [-- <raiz>]
 * Sai com código 1 se algum destino ou âncora não existir.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";

const SKIP_DIRS = new Set([".git", "node_modules", "dist", "uploads", "storage", "coverage"]);
const MD_LINK = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const YAML_PATH =
  /(?<![\w/])((?:\.\.\/)+[^\s"',\]]+|(?:blueprint|handbook)\/[^\s"',\]]+\.(?:md|yaml))/g;
const HEADING = /^#{1,6}\s+(.*?)\s*#*\s*$/;

function* walk(dir: string, extensions: string[]): Generator<string> {
  for (const entry of readdirSync(dir).sort()) {
    if (SKIP_DIRS.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path, extensions);
    else if (extensions.includes(extname(path))) yield path;
  }
}

function stripCode(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
}

export function slugify(heading: string): string {
  return heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .trim()
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/ /g, "-");
}

function anchors(path: string): Set<string> {
  const text = readFileSync(path, "utf8").replace(/```[\s\S]*?```/g, "");
  const seen = new Map<string, number>();
  const result = new Set<string>();
  for (const line of text.split("\n")) {
    const match = HEADING.exec(line);
    if (!match?.[1]) continue;
    const slug = slugify(match[1]);
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    result.add(count === 0 ? slug : `${slug}-${count}`);
  }
  return result;
}

function checkTarget(source: string, target: string): string | undefined {
  if (target.includes("<") || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//")) {
    return undefined;
  }
  const [pathPart = "", anchor] = target.split("#", 2);
  const destination = pathPart ? resolve(dirname(source), pathPart) : source;
  if (!existsSync(destination)) return `destino inexistente: ${target}`;
  if (anchor && extname(destination) === ".md") {
    const wanted = decodeURIComponent(anchor).toLowerCase().normalize("NFC");
    if (!anchors(destination).has(wanted)) return `âncora inexistente: ${target}`;
  }
  return undefined;
}

const root = resolve(process.argv[2] ?? ".");
const errors: string[] = [];
let checked = 0;

for (const file of walk(root, [".md"])) {
  checked++;
  for (const [, target] of stripCode(readFileSync(file, "utf8")).matchAll(MD_LINK)) {
    const error = target && checkTarget(file, target);
    if (error) errors.push(`${relative(root, file)}: ${error}`);
  }
}

const architecture = join(root, "architecture");
if (existsSync(architecture)) {
  for (const file of walk(architecture, [".yaml", ".yml"])) {
    checked++;
    for (const [, target] of readFileSync(file, "utf8").matchAll(YAML_PATH)) {
      const error = target && checkTarget(file, target);
      if (error) errors.push(`${relative(root, file)}: ${error}`);
    }
  }
}

for (const error of errors) console.log(error);
if (errors.length > 0) {
  console.log(`Documentação: ${errors.length} problema(s) em ${checked} arquivos.`);
  process.exit(1);
}
console.log(`Documentação: ${checked} arquivos conferidos, nenhum link quebrado.`);
