/**
 * Regras de versão do projeto: padrão das mensagens de commit (que o
 * release-please usa para calcular a versão) e as seções que o job de
 * publicação acrescenta às notas da release. Convenções em docs/guides/releasing.md.
 */

import { noteLine, type Variable } from "../variables/catalog.js";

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

const VERSION = /^v?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

/** Versão X.Y.Z (com "v" opcional na frente), sem pré-versão; null se inválida. */
export function parseVersion(value: string): Version | null {
  const match = VERSION.exec(value.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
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

/** Marca das seções acrescentadas; evita repeti-las quando o job roda de novo. */
export const NOTES_MARKER = "<!-- imobiliaria-aberta:notas -->";
/** Marca das releases publicadas antes da troca do nome (#327): também conta. */
export const LEGACY_NOTES_MARKER = "<!-- open-real-estate:notas -->";

export interface SectionsInput {
  /** Tag da versão anterior; undefined na primeira versão. */
  previousTag: string | undefined;
  commits: readonly ConventionalCommit[];
  /** Migrações novas (caminhos de drizzle/*.sql). */
  migrations: readonly string[];
  /** Variáveis do corretor que entraram no .env.example, com a explicação. */
  configAdded: readonly Variable[];
  /** Variáveis que saíram do .env.example. */
  configRemoved: readonly string[];
  /** config/theme-contract.json na versão anterior e nesta. */
  previousContract?: string | undefined;
  contract?: string | undefined;
}

const sentence = (text: string) => {
  const trimmed = text.trim().replace(/\.$/, "");
  return `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}.`;
};

const scoped = (commits: readonly ConventionalCommit[], scope: keyof typeof NOTE_SCOPES) =>
  commits
    .filter((commit) => commit.scope === scope)
    .map(
      (commit) => `- ${commit.breaking ? "**Incompatível:** " : ""}${sentence(commit.description)}`,
    );

/**
 * Seções Segurança, Migrações e Configuração, que o release-please não separa
 * (ele agrupa só pelo tipo do commit). O título "Segurança" faz o painel dos
 * sites instalados mostrar o aviso como atualização de segurança. Vazio se a
 * versão não tem nada disso.
 */
export function releaseSections(input: SectionsInput): string {
  const sections: string[] = [];

  const security = scoped(input.commits, "security");
  if (security.length > 0) {
    sections.push(
      [
        "### Segurança",
        "",
        "Esta versão corrige falhas de segurança. Atualize o quanto antes.",
        "",
        ...security,
      ].join("\n"),
    );
  }

  // Na primeira versão, tudo é novo: migrações e variáveis estão no roteiro de instalação.
  const first = input.previousTag === undefined;
  const migrations = [
    ...scoped(input.commits, "db"),
    ...(first ? [] : input.migrations.map((file) => `- \`${file}\`.`)),
  ];
  if (migrations.length > 0) {
    sections.push(
      [
        "### Migrações",
        "",
        "Esta versão altera o banco. As migrações rodam sozinhas na primeira inicialização. Faça o backup do banco antes de atualizar: para voltar à versão anterior, é preciso restaurá-lo.",
        "",
        ...migrations,
      ].join("\n"),
    );
  }

  const config = [
    ...scoped(input.commits, "config"),
    ...(first ? [] : input.configAdded.map(noteLine)),
    ...(first ? [] : input.configRemoved.map((name) => `- Variável removida: \`${name}\`.`)),
  ];
  if (config.length > 0) {
    sections.push(
      [
        "### Configuração",
        "",
        "O roteiro de instalação explica todas as variáveis. Crie no painel da hospedagem, antes de publicar, só as obrigatórias.",
        "",
        ...config,
      ].join("\n"),
    );
  }

  const contract = contractNotes(input.previousContract, input.contract);
  if (contract.length > 0) {
    sections.push(["### Contrato do tema", "", ...contract].join("\n"));
  }

  return sections.length === 0 ? "" : `${NOTES_MARKER}\n${sections.join("\n\n")}\n`;
}

/**
 * Junta as seções às notas geradas pelo release-please, logo depois do título
 * da versão ("## [X.Y.Z](...)"). Notas que já têm as seções ficam como estão.
 */
export function mergeNotes(body: string, sections: string): string {
  const text = body.trim();
  if (sections === "" || text.includes(NOTES_MARKER) || text.includes(LEGACY_NOTES_MARKER)) {
    return `${text}\n`;
  }
  const [first = "", ...rest] = text.split("\n");
  if (!first.startsWith("## ")) return `${sections}\n${text}\n`;
  return `${first}\n\n${sections}\n${rest.join("\n").replace(/^\n+/, "\n")}\n`;
}

/**
 * Dados do git, gerados no host por scripts/git-input.sh (o contêiner não tem
 * git): registros separados por \x1e, campos por \x1f.
 */
interface ContractList {
  version: number;
  variables: { name: string }[];
  classes: { name: string }[];
}

/**
 * Mudanças do contrato dos temas (config/theme-contract.json, ADR-030 §5) desde a versão
 * anterior, para os autores. Sem o arquivo de um dos lados, não há o que comparar.
 */
export function contractNotes(previous: string | undefined, current: string | undefined): string[] {
  if (!previous?.trim() || !current?.trim()) return [];
  const before = JSON.parse(previous) as ContractList;
  const after = JSON.parse(current) as ContractList;
  if (before.version !== after.version) {
    return [
      `- O contrato dos temas passou da versão ${before.version} para a ${after.version}. Um tema feito para a ${before.version} deixa de ser aceito: até o autor publicar uma versão nova, o site que o usa mostra o Reto e guarda a escolha.`,
    ];
  }
  const names = ({ variables, classes }: ContractList) => [
    ...variables.map((item) => item.name),
    ...classes.map((item) => `.${item.name}`),
  ];
  const known = new Set(names(before));
  const added = names(after).filter((name) => !known.has(name));
  if (added.length === 0) return [];
  const list = added.map((name) => `\`${name}\``).join(", ");
  return [
    `- Itens novos no contrato ${after.version}: ${list}. Os temas atuais continuam valendo.`,
  ];
}

export interface GitInput {
  previousTag: string | undefined;
  commits: { hash: string; message: string }[];
  /** Arquivos alterados desde a tag anterior: [status A/M/D, caminho]. */
  files: [string, string][];
  /** .env.example na tag anterior. */
  previousEnv: string | undefined;
  /** config/theme-contract.json na tag anterior. */
  previousContract: string | undefined;
}

export function parseGitInput(raw: string): GitInput {
  const input: GitInput = {
    previousTag: undefined,
    commits: [],
    files: [],
    previousEnv: undefined,
    previousContract: undefined,
  };
  for (const record of raw.split("\x1e")) {
    const [kind, ...fields] = record.replace(/^\n+/, "").split("\x1f");
    if (kind === "tag" && fields[0]) input.previousTag = fields[0].trim() || undefined;
    else if (kind === "env") input.previousEnv = fields[0] ?? "";
    else if (kind === "contract") input.previousContract = fields[0] ?? "";
    else if (kind === "file" && fields[0] && fields[1]) input.files.push([fields[0], fields[1]]);
    else if (kind === "commit" && fields[0]) {
      input.commits.push({ hash: fields[0], message: (fields[1] ?? "").trim() });
    }
  }
  return input;
}
