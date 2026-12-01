/**
 * Marcas de cada versão publicada (migrações, configuração e segurança), lidas
 * das seções das notas que o job `publicar` do release.yml escreve. Alimenta o
 * `release.json` do wizard (wizard.yml). Convenções em docs/guides/releasing.md.
 */

/** Linhas guardadas de cada seção, e o tamanho máximo de cada linha. */
export const SECTION_LINES = 30;
export const LINE_LENGTH = 500;

/** Uma versão publicada com as marcas lidas das notas. */
export interface ReleaseMarks {
  /** Tag da versão (vX.Y.Z). */
  tag: string;
  /** As notas têm a seção "Migrações". */
  migrations: boolean;
  /** As notas têm a seção "Configuração". */
  config: boolean;
  /** As notas têm a seção "Segurança". */
  security: boolean;
  /**
   * Texto das seções Migrações e Configuração, linha a linha (só as não
   * vazias, em Markdown). O roteiro guiado de atualização do wizard mostra
   * essas linhas e tira delas as variáveis novas, alteradas e removidas.
   */
  notes: { migrations: string[]; config: string[] };
}

/** Release como a API do GitHub devolve (só os campos usados). */
export interface RawRelease {
  tag_name: string;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
}

/**
 * Título de seção Markdown (qualquer nível, `#` fechado ou não) com o texto
 * exato, sem diferenciar maiúsculas: tolera notas editadas à mão no GitHub
 * (CRLF, espaços sobrando, `##` em vez de `###`). Um título que só começa com
 * a palavra (ex.: "Configurações extras") não conta.
 */
function sectionTitle(title: string): RegExp {
  return new RegExp(`^[ \\t]{0,3}#{1,6}[ \\t]+${title}[ \\t]*#*[ \\t]*$`, "iu");
}

/** Qualquer título Markdown: fecha a seção anterior. */
const ANY_TITLE = /^[ \t]{0,3}#{1,6}(?:[ \t]|$)/;

/** Comentário HTML de uma linha, como a marca das seções geradas. */
const COMMENT = /^<!--.*-->$/;

/**
 * Linhas da seção com o título exato, até o próximo título. Null quando a
 * seção não existe; lista vazia quando existe sem texto.
 */
function section(lines: string[], title: string): string[] | null {
  const start = lines.findIndex((line) => sectionTitle(title).test(line));
  if (start < 0) return null;
  const found: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (ANY_TITLE.test(line)) break;
    const text = line.trim();
    if (text === "" || COMMENT.test(text)) continue;
    if (found.length === SECTION_LINES) break;
    found.push(text.length > LINE_LENGTH ? `${text.slice(0, LINE_LENGTH - 1)}…` : text);
  }
  return found;
}

/** Marcas de uma release; notas ausentes ou sem seções saem com tudo falso. */
export function releaseMarks(release: RawRelease): ReleaseMarks {
  const lines = (release.body ?? "").replace(/\r\n?/g, "\n").split("\n");
  const migrations = section(lines, "Migrações");
  const config = section(lines, "Configuração");
  return {
    tag: release.tag_name,
    migrations: migrations !== null,
    config: config !== null,
    security: section(lines, "Segurança") !== null,
    notes: { migrations: migrations ?? [], config: config ?? [] },
  };
}

/** Versões publicadas (sem rascunhos nem pré-releases), na ordem recebida. */
export function publishedMarks(releases: RawRelease[]): ReleaseMarks[] {
  return releases.filter((r) => !r.draft && !r.prerelease).map(releaseMarks);
}
