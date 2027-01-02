/**
 * Regras dos workflows e das imagens-base (#579), conferidas por
 * scripts/check-workflows.ts. O que a publicação gera chega a todo site instalado:
 *
 * - action de terceiros só pelo SHA do commit, com a versão num comentário;
 * - job com permissão de escrita não instala dependências nem monta nada;
 * - o checkout não guarda a credencial no clone;
 * - imagem-base só com o digest.
 *
 * Explicação em architecture/handbook/handbook-infra.md, seção 3.
 */
import { isScalar, LineCounter, parse, parseDocument, visit } from "yaml";

const PINNED_ACTION = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;
const PINNED_IMAGE = /@sha256:[0-9a-f]{64}$/;
const VERSION_COMMENT = /^\s*v\d+\.\d+\.\d+\b/;

/** Comandos que instalam dependências ou montam algo com elas. */
const INSTALLS: [RegExp, string][] = [
  [/\b(?:npm|npx|yarn|pnpm|corepack)\b/, "usa o gerenciador de pacotes"],
  [/\bmake\b/, "usa o make, que roda no contêiner com as dependências"],
  [/\b(?:docker|podman)\s+(?:build|buildx|compose|run)\b/, "monta ou roda um contêiner"],
];

/** Script do repositório chamado num comando: sh scripts/x.sh ou ./scripts/x.sh. */
const SCRIPT_CALL = /(?:\b(?:sh|bash|source)\s+|(?:^|[\s(])\.\s+|\.\/)["']?(scripts\/[\w./-]+)/gm;

type Mapping = Record<string, unknown>;

const isMapping = (value: unknown): value is Mapping =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mapping = (value: unknown): Mapping => (isMapping(value) ? value : {});

/** "write-all" ou alguma permissão "write". */
function writes(permissions: unknown): boolean {
  if (permissions === "write-all") return true;
  return Object.values(mapping(permissions)).includes("write");
}

/** Motivos por que um comando instala dependências, inclusive nos scripts que ele chama. */
function installs(
  command: string,
  readScript: (path: string) => string | undefined,
  seen = new Set<string>(),
): string[] {
  const code = command
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");
  const found = INSTALLS.filter(([pattern]) => pattern.test(code)).map(([, reason]) => reason);
  for (const [, path = ""] of code.matchAll(SCRIPT_CALL)) {
    if (seen.has(path)) continue;
    seen.add(path);
    const script = readScript(path);
    if (script === undefined) found.push(`chama ${path}, que não existe`);
    else found.push(...installs(script, readScript, seen).map((why) => `${path} ${why}`));
  }
  return found;
}

/** Erros de um workflow. `readScript` lê um script do repositório pelo caminho. */
export function workflowErrors(
  file: string,
  text: string,
  readScript: (path: string) => string | undefined,
): string[] {
  const lines = new LineCounter();
  const document = parseDocument(text, { lineCounter: lines });
  if (document.errors.length > 0) {
    return document.errors.map((error) => `${file}: YAML inválido: ${error.message}`);
  }
  const errors: string[] = [];

  visit(document, {
    Pair(_, pair) {
      if (!isScalar(pair.key) || pair.key.value !== "uses" || !isScalar(pair.value)) return;
      const action = String(pair.value.value);
      const line = lines.linePos(pair.value.range?.[0] ?? 0).line;
      if (action.startsWith("./")) return;
      if (action.startsWith("docker://")) {
        if (!PINNED_IMAGE.test(action)) errors.push(`${file}:${line}: ${action} sem o digest.`);
        return;
      }
      if (!PINNED_ACTION.test(action)) {
        errors.push(`${file}:${line}: ${action} sem o SHA do commit (40 caracteres).`);
      } else if (!VERSION_COMMENT.test(pair.value.comment ?? "")) {
        errors.push(`${file}:${line}: ${action} sem a versão no comentário (# vX.Y.Z).`);
      }
    },
  });

  const workflow = mapping(document.toJS());
  if (!("permissions" in workflow)) {
    errors.push(`${file}: falta permissions no topo; sem ele, vale o padrão do repositório.`);
  } else if (writes(workflow.permissions)) {
    errors.push(`${file}: permissão de escrita no topo; declare-a só no job que precisa.`);
  }

  for (const [name, value] of Object.entries(mapping(workflow.jobs))) {
    const job = mapping(value);
    const steps = (Array.isArray(job.steps) ? job.steps : []).map(mapping);
    for (const step of steps) {
      const checkout = typeof step.uses === "string" && step.uses.startsWith("actions/checkout@");
      if (checkout && mapping(step.with)["persist-credentials"] !== false) {
        errors.push(`${file}: job ${name}: checkout sem persist-credentials: false.`);
      }
      if (!writes(job.permissions) || typeof step.run !== "string") continue;
      for (const reason of installs(step.run, readScript)) {
        errors.push(`${file}: job ${name} tem permissão de escrita e ${reason}.`);
      }
    }
  }
  return errors;
}

/** Erros do Dockerfile: toda imagem-base precisa do digest. */
export function dockerfileErrors(file: string, text: string): string[] {
  const stages = new Set<string>(["scratch"]);
  const errors: string[] = [];
  for (const [index, line] of text.split("\n").entries()) {
    const match = /^\s*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i.exec(line);
    if (!match?.[1]) continue;
    if (!stages.has(match[1]) && !PINNED_IMAGE.test(match[1])) {
      errors.push(`${file}:${index + 1}: ${match[1]} sem o digest (@sha256:...).`);
    }
    if (match[2]) stages.add(match[2]);
  }
  return errors;
}

/** Erros do compose.dev.yaml: imagem fixa precisa do digest; a que vem de variável, não. */
export function composeErrors(file: string, text: string): string[] {
  const services = mapping(mapping(parse(text)).services);
  return Object.entries(services).flatMap(([name, service]) => {
    const image = mapping(service).image;
    if (typeof image !== "string" || image.startsWith("${") || PINNED_IMAGE.test(image)) return [];
    return [`${file}: serviço ${name}: ${image} sem o digest (@sha256:...).`];
  });
}
