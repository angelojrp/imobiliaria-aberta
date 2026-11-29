/**
 * Regras de versão do projeto: padrão das mensagens de commit, cálculo do
 * próximo número SemVer e rascunho das notas da versão.
 * Convenções em docs/guides/releasing.md.
 */

/** Tipos aceitos no início da mensagem de commit e do título do PR. */
export const COMMIT_TYPES = [
  "feat",
  "fix",
  "perf",
  "refactor",
  "docs",
  "test",
  "build",
  "ci",
  "style",
  "chore",
  "revert",
] as const;

export type CommitType = (typeof COMMIT_TYPES)[number];

/** Escopos que levam o item a uma seção própria das notas. */
export const NOTE_SCOPES = {
  security: "Segurança",
  db: "Migrações",
  config: "Configuração",
} as const;

/** Mensagem de commit (ou título de PR) já interpretada. */
export interface ConventionalCommit {
  type: CommitType;
  scope: string | undefined;
  /** Marcada com "!" ou com o rodapé BREAKING CHANGE. */
  breaking: boolean;
  description: string;
}

const HEADER =
  /^(?<type>[a-z]+)(?:\((?<scope>[a-z0-9][a-z0-9-]*)\))?(?<bang>!)?: (?<description>\S.*)$/;
const BREAKING_FOOTER = /^BREAKING[ -]CHANGE: \S/m;
/** Cabeçalho que o próprio git gera ao reverter um commit. */
const GIT_REVERT = /^Revert ".+"$/;
const MAX_HEADER = 100;

export type ParseResult = { ok: true; commit: ConventionalCommit } | { ok: false; error: string };

/** Interpreta uma mensagem completa (cabeçalho, corpo e rodapés). */
export function parseCommitMessage(message: string): ParseResult {
  const [rawHeader = "", ...rest] = message.replace(/\r\n/g, "\n").split("\n");
  const header = rawHeader.trim();
  const body = rest.join("\n");
  if (GIT_REVERT.test(header)) {
    return {
      ok: true,
      commit: { type: "revert", scope: undefined, breaking: false, description: header },
    };
  }
  const match = HEADER.exec(header);
  const groups = match?.groups;
  if (!groups) {
    return {
      ok: false,
      error: `fora do padrão "tipo(escopo opcional): descrição": ${JSON.stringify(header)}`,
    };
  }
  const type = groups.type as CommitType;
  if (!COMMIT_TYPES.includes(type)) {
    return {
      ok: false,
      error: `tipo "${groups.type}" desconhecido (use ${COMMIT_TYPES.join(", ")}): ${JSON.stringify(header)}`,
    };
  }
  if (header.length > MAX_HEADER) {
    return {
      ok: false,
      error: `primeira linha com ${header.length} caracteres (máximo ${MAX_HEADER}): ${JSON.stringify(header)}`,
    };
  }
  return {
    ok: true,
    commit: {
      type,
      scope: groups.scope,
      breaking: groups.bang === "!" || BREAKING_FOOTER.test(body),
      description: groups.description ?? "",
    },
  };
}

export type Version = readonly [number, number, number];
export type Bump = "major" | "minor" | "patch";

const VERSION = /^v?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

/** Versão X.Y.Z (com "v" opcional na frente), sem pré-versão; null se inválida. */
export function parseVersion(value: string): Version | null {
  const match = VERSION.exec(value.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export const formatVersion = (version: Version): string => version.join(".");

export function compareVersions(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** Maior aumento pedido pelos commits; null se nenhum muda a versão. */
export function bumpFor(commits: readonly ConventionalCommit[]): Bump | null {
  let bump: Bump | null = null;
  for (const commit of commits) {
    if (commit.breaking) return "major";
    if (commit.type === "feat") bump = "minor";
    else if ((commit.type === "fix" || commit.type === "perf") && bump === null) bump = "patch";
  }
  return bump;
}

/**
 * Próxima versão. Enquanto a versão for 0.x, uma mudança incompatível sobe o
 * número do meio; a 1.0.0 é escolhida à mão.
 */
export function nextVersion(current: Version, bump: Bump): Version {
  const [major, minor, patch] = current;
  if (bump === "major" && major === 0) return [0, minor + 1, 0];
  if (bump === "major") return [major + 1, 0, 0];
  if (bump === "minor") return [major, minor + 1, 0];
  return [major, minor, patch + 1];
}

/** Nomes das variáveis de um .env.example, inclusive as comentadas (# NOME=). */
export function envVariables(text: string): Set<string> {
  const names = new Set<string>();
  for (const line of text.split("\n")) {
    const match = /^#?\s*([A-Z][A-Z0-9_]*)=/.exec(line.trim());
    if (match?.[1]) names.add(match[1]);
  }
  return names;
}

/** Marca de trecho que o mantenedor precisa revisar antes de publicar. */
export const REVIEW_MARKER = "REVISAR";
const review = (text: string) => `<!-- ${REVIEW_MARKER}: ${text} -->`;

export interface NotesInput {
  version: string;
  /** Tag da versão anterior; undefined na primeira versão. */
  previousTag: string | undefined;
  commits: readonly ConventionalCommit[];
  /** Migrações novas (caminhos de drizzle/*.sql). */
  migrations: readonly string[];
  /** Variáveis que entraram e saíram do .env.example. */
  configAdded: readonly string[];
  configRemoved: readonly string[];
  /** .env.example ou src/config.ts mudaram desde a versão anterior. */
  configChanged: boolean;
}

/** Ordem das seções, a mesma de docs/guides/releasing.md. */
const SECTIONS = ["Segurança", "Migrações", "Configuração", "Novidades", "Correções"] as const;
type Section = (typeof SECTIONS)[number];

function sectionFor(commit: ConventionalCommit): Section | undefined {
  const scoped = commit.scope && NOTE_SCOPES[commit.scope as keyof typeof NOTE_SCOPES];
  if (scoped) return scoped;
  if (commit.type === "feat") return "Novidades";
  if (commit.type === "fix" || commit.type === "perf") return "Correções";
  // Mudança incompatível de outro tipo (refactor!, build!...) também precisa aparecer.
  if (commit.breaking) return "Novidades";
  return undefined;
}

const sentence = (text: string) => {
  const trimmed = text.trim().replace(/\.$/, "");
  return `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}.`;
};

/** Rascunho das notas da versão, em Markdown, com marcas REVISAR. */
export function renderNotes(input: NotesInput): string {
  const items = new Map<Section, string[]>(SECTIONS.map((section) => [section, []]));
  for (const commit of input.commits) {
    const section = sectionFor(commit);
    if (!section) continue;
    const prefix = commit.breaking ? "**Incompatível:** " : "";
    items.get(section)?.push(`- ${prefix}${sentence(commit.description)}`);
  }

  if (input.previousTag) {
    const migrations = items.get("Migrações") ?? [];
    for (const file of input.migrations) migrations.push(`- \`${file}\`.`);
    if (migrations.length > 0) {
      migrations.push(
        review(
          "diga o que muda no banco e se a volta para a versão anterior exige restaurar o backup do banco.",
        ),
      );
    }
    const config = items.get("Configuração") ?? [];
    for (const name of input.configAdded) config.push(`- Variável nova: \`${name}\`.`);
    for (const name of input.configRemoved) config.push(`- Variável removida: \`${name}\`.`);
    if (config.length > 0 || input.configChanged) {
      config.push(
        review(
          "a configuração mudou (.env.example ou src/config.ts). Diga o que o corretor precisa criar, mudar ou apagar no painel da hospedagem; se nada, apague esta seção.",
        ),
      );
    }
  }

  const lines = [`# Versão ${input.version}`, ""];
  lines.push(
    review(
      input.previousTag
        ? `rascunho gerado a partir dos commits desde ${input.previousTag}. Reescreva os itens para o corretor, confira as seções e apague todas as marcas ${REVIEW_MARKER}.`
        : `primeira versão publicada. Resuma o que o site já faz e apague todas as marcas ${REVIEW_MARKER}.`,
    ),
  );
  for (const section of SECTIONS) {
    const sectionItems = items.get(section) ?? [];
    if (sectionItems.length === 0) continue;
    lines.push("", `## ${section}`, "", ...sectionItems);
  }
  return `${lines.join("\n")}\n`;
}

/** Problemas que impedem publicar as notas; vazio se estão prontas. */
export function notesProblems(text: string): string[] {
  const problems: string[] = [];
  if (text.includes(REVIEW_MARKER)) {
    problems.push(`ainda há marcas ${REVIEW_MARKER} para revisar e apagar`);
  }
  if (!/^## \S/m.test(text)) problems.push("nenhuma seção (## Título)");
  return problems;
}

/** Corpo da release: as notas sem o título "# Versão X.Y.Z". */
export function releaseBody(text: string): string {
  return `${text.replace(/^# .*\n+/, "").trim()}\n`;
}

/** Troca o primeiro campo "version" de nível superior de um JSON do npm, sem reformatar. */
export function setTopLevelVersion(json: string, version: string): string {
  const pattern = /^( {2}"version": )"[^"]*"/m;
  if (!pattern.test(json)) throw new Error('campo "version" de nível superior não encontrado');
  return json.replace(pattern, `$1"${version}"`);
}

/** Atualiza a versão no package-lock.json: no topo e no pacote raiz (packages[""]). */
export function setLockVersion(json: string, version: string): string {
  const updated = setTopLevelVersion(json, version);
  const root = /^( {4}"": \{\n(?: {6}.*\n)*? {6}"version": )"[^"]*"/m;
  if (!root.test(updated)) throw new Error('versão de packages[""] não encontrada');
  return updated.replace(root, `$1"${version}"`);
}

/**
 * Dados do git, gerados no host por scripts/git-input.sh (o contêiner não tem
 * git): registros separados por \x1e, campos por \x1f.
 */
export interface GitInput {
  previousTag: string | undefined;
  commits: { hash: string; message: string }[];
  /** Arquivos alterados desde a tag anterior: [status A/M/D, caminho]. */
  files: [string, string][];
  /** .env.example na tag anterior. */
  previousEnv: string | undefined;
}

export function parseGitInput(raw: string): GitInput {
  const input: GitInput = {
    previousTag: undefined,
    commits: [],
    files: [],
    previousEnv: undefined,
  };
  for (const record of raw.split("\x1e")) {
    const [kind, ...fields] = record.replace(/^\n+/, "").split("\x1f");
    if (kind === "tag" && fields[0]) input.previousTag = fields[0].trim() || undefined;
    else if (kind === "env") input.previousEnv = fields[0] ?? "";
    else if (kind === "file" && fields[0] && fields[1]) input.files.push([fields[0], fields[1]]);
    else if (kind === "commit" && fields[0]) {
      input.commits.push({ hash: fields[0], message: (fields[1] ?? "").trim() });
    }
  }
  return input;
}
