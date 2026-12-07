/**
 * Confere links relativos dos Markdown (inclusive âncoras), caminhos citados
 * nos blueprints YAML e os links da landing page (site/): arquivos, âncoras e
 * endereços do GitHub que apontam para arquivos deste repositório.
 * Uso: npm run docs:check [-- <raiz>]
 * Sai com código 1 se algum destino ou âncora não existir.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";

const SKIP_DIRS = new Set([".git", "node_modules", "dist", "uploads", "storage", "coverage"]);
const MD_LINK = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const YAML_PATH =
  /(?<![\w/])((?:\.\.\/)+[^\s"',\]]+|(?:blueprint|handbook)\/[^\s"',\]]+\.(?:md|yaml))/g;
const HTML_LINK = /\s(?:href|src)="([^"]+)"/g;
const REPOSITORY = "https://github.com/angelojrp/imobiliaria-aberta";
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

/** Link de uma página de site/. No ar, o wizard fica em wizard/, ao lado dela. */
function checkPageTarget(root: string, source: string, target: string): string | undefined {
  if (target.startsWith("{{")) return undefined;
  if (target.startsWith(`${REPOSITORY}/blob/main/`) || target.startsWith(`${REPOSITORY}#`)) {
    const path = target.slice(REPOSITORY.length).replace(/^\/blob\/main\//, "");
    return checkTarget(join(root, "README.md"), path.startsWith("#") ? `README.md${path}` : path);
  }
  if (target === "wizard/") return checkTarget(join(root, "README.md"), "wizard/index.html");
  const error = checkTarget(source, target);
  const [path = "", anchor] = target.split("#", 2);
  if (error || !anchor || /^[a-z][a-z0-9+.-]*:/i.test(target)) return error;
  const destination = path ? resolve(dirname(source), path) : source;
  return readFileSync(destination, "utf8").includes(`id="${anchor}"`)
    ? undefined
    : `âncora inexistente: ${target}`;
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

const site = join(root, "site");
if (existsSync(site)) {
  for (const file of walk(site, [".html"])) {
    checked++;
    for (const [, target] of readFileSync(file, "utf8").matchAll(HTML_LINK)) {
      const error = target && checkPageTarget(root, file, target);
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
