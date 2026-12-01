/**
 * Marcas de cada versão publicada (migrações, configuração e segurança), lidas
 * das seções das notas que o job `publicar` do release.yml escreve. Alimenta o
 * `release.json` do wizard (wizard.yml). Convenções em docs/guides/releasing.md.
 */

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
function hasSection(body: string, title: string): boolean {
  const re = new RegExp(`^[ \\t]{0,3}#{1,6}[ \\t]+${title}[ \\t]*#*[ \\t]*$`, "imu");
  return re.test(body.replace(/\r\n?/g, "\n"));
}

/** Marcas de uma release; notas ausentes ou sem seções saem com tudo falso. */
export function releaseMarks(release: RawRelease): ReleaseMarks {
  const body = release.body ?? "";
  return {
    tag: release.tag_name,
    migrations: hasSection(body, "Migrações"),
    config: hasSection(body, "Configuração"),
    security: hasSection(body, "Segurança"),
  };
}

/** Versões publicadas (sem rascunhos nem pré-releases), na ordem recebida. */
export function publishedMarks(releases: RawRelease[]): ReleaseMarks[] {
  return releases.filter((r) => !r.draft && !r.prerelease).map(releaseMarks);
}
