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
  /**
   * Nome do ZIP anexado à release, que o wizard baixa ou manda a hospedagem
   * montar: `imobiliaria-aberta-vX.Y.Z.zip` desde a #327 e
   * `open-real-estate-vX.Y.Z.zip` nas versões anteriores. Ausente quando a
   * release não tem o ZIP.
   */
  zip?: string;
}

/** Release como a API do GitHub devolve (só os campos usados). */
export interface RawRelease {
  tag_name: string;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  assets?: { name?: string }[] | null;
}

/** Prefixos do ZIP da release: o atual e o anterior à troca do nome (#327). */
const ZIP_PREFIXES = ["imobiliaria-aberta", "open-real-estate"];

/** O ZIP da versão entre os arquivos da release; o de nome novo, se houver os dois. */
function releaseZip(release: RawRelease): string | undefined {
  const names = new Set((release.assets ?? []).map((asset) => asset.name));
  return ZIP_PREFIXES.map((prefix) => `${prefix}-${release.tag_name}.zip`).find((name) =>
    names.has(name),
  );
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
    found.push(text.length > LINE_LENGTH ? `${text.slice(0, LINE_LENGTH - 1)}…` : text);
  }
  return limit(found);
}

/** Linha que declara uma variável nova, alterada ou removida (o roteiro guiado depende delas). */
const VARIABLE_LINE = /vari[aá]vel\s+(?:nova|alterada|removida)/iu;

/**
 * Guarda até SECTION_LINES linhas. Com texto demais, as linhas de variável
 * nova, alterada ou removida têm prioridade sobre o resto, que vem antes na seção gerada
 * (itens de commit `config`); a ordem original é mantida.
 */
function limit(lines: string[]): string[] {
  if (lines.length <= SECTION_LINES) return lines;
  const priority = lines.map((line) => VARIABLE_LINE.test(line));
  let room = SECTION_LINES;
  const chosen = new Set<number>();
  // Primeiro as linhas de variável, depois o resto, na ordem da seção.
  for (const wanted of [true, false]) {
    for (let i = 0; i < lines.length && room > 0; i++) {
      if (priority[i] === wanted) {
        chosen.add(i);
        room -= 1;
      }
    }
  }
  return lines.filter((_, i) => chosen.has(i));
}

/** Marcas de uma release; notas ausentes ou sem seções saem com tudo falso. */
export function releaseMarks(release: RawRelease): ReleaseMarks {
  const lines = (release.body ?? "").replace(/\r\n?/g, "\n").split("\n");
  const migrations = section(lines, "Migrações");
  const config = section(lines, "Configuração");
  const zip = releaseZip(release);
  return {
    tag: release.tag_name,
    migrations: migrations !== null,
    config: config !== null,
    security: section(lines, "Segurança") !== null,
    notes: { migrations: migrations ?? [], config: config ?? [] },
    ...(zip ? { zip } : {}),
  };
}

/** Versões publicadas (sem rascunhos nem pré-releases), na ordem recebida. */
export function publishedMarks(releases: RawRelease[]): ReleaseMarks[] {
  return releases.filter((r) => !r.draft && !r.prerelease).map(releaseMarks);
}
