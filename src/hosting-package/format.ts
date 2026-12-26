import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import { STORAGE_KEY_PATTERN } from "../media/keys.js";
import { TASK_STATE_KEYS, TASKS_LAST_CALL_SETTING } from "../tasks/model.js";

/**
 * Pacote de mudança de hospedagem (#459, ADR-027). Quem entrega o pacote é a
 * hospedagem, a partir do banco e das mídias que ela já guarda; o projeto só
 * descreve o formato e confere o pacote com o verificador (cli.ts). Estes
 * schemas são a fonte única: o verificador confere o manifesto com eles, e o
 * JSON Schema de docs/api/hosting-package/ sai daqui (npm run hosting-package:schema).
 *
 * O pacote é um arquivo .tar.gz (ou a pasta já extraída) com:
 * - manifest.json: versão oficial de referência, banco, data, quantidades e
 *   a soma SHA-256 de cada arquivo;
 * - database.sql: cópia completa do banco, com o registro das migrações;
 * - media/<chave>: o arquivo original de cada mídia citada no banco;
 * - README.md: como subir o pacote numa instalação comum.
 *
 * Versionamento: MAJOR.MINOR, como a exportação do painel (ADR-012). Um campo
 * novo e opcional sobe o MINOR; o verificador aceita qualquer MINOR do seu MAJOR.
 */
export const PACKAGE_FORMAT = "imobiliaria-aberta/hosting-package";
export const PACKAGE_VERSION = "1.0";
export const PACKAGE_MAJOR = 1;

/** Nomes fixos dentro do pacote. */
export const MANIFEST_FILE = "manifest.json";
export const DATABASE_FILE = "database.sql";
export const INSTRUCTIONS_FILE = "README.md";
export const MEDIA_DIR = "media";

/** Bancos aceitos pelo projeto (ADR-002): o pacote sobe num banco da mesma família. */
export const DATABASE_ENGINES = ["mysql", "mariadb"] as const;
export type DatabaseEngine = (typeof DATABASE_ENGINES)[number];

/** Versão mínima de cada família, a mesma dos requisitos de hospedagem. */
export const MINIMUM_ENGINE_VERSION: Record<DatabaseEngine, string> = {
  mysql: "8.4",
  mariadb: "11.4",
};

const SEMVER = "^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)$";
const SHA256 = "^[0-9a-f]{64}$";
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Caminhos aceitos: os dois arquivos fixos e media/<chave original>, sem `.` nem `..`. */
const FILE_PATH = `^(${literal(DATABASE_FILE)}|${literal(INSTRUCTIONS_FILE)}|${MEDIA_DIR}/${STORAGE_KEY_PATTERN.slice(1, -1)})$`;
/** Nome de tabela como o MySQL e o MariaDB aceitam sem aspas. */
const TABLE_NAME = "^[A-Za-z0-9_]{1,64}$";
const DATE_TIME = "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,3})?(Z|[+-]\\d{2}:\\d{2})$";

export const PackageFile = Type.Object(
  {
    path: Type.String({
      pattern: FILE_PATH,
      description: `Caminho dentro do pacote: ${DATABASE_FILE}, ${INSTRUCTIONS_FILE} ou ${MEDIA_DIR}/<chave>.`,
    }),
    size: Type.Integer({ minimum: 0, description: "Tamanho em bytes." }),
    sha256: Type.String({ pattern: SHA256, description: "SHA-256 do arquivo, em hexadecimal." }),
  },
  { additionalProperties: false },
);

export const PackageManifest = Type.Object(
  {
    format: Type.Literal(PACKAGE_FORMAT, { description: "Identifica o pacote de mudança." }),
    formatVersion: Type.String({
      pattern: "^\\d+\\.\\d+$",
      description: "Versão do formato (MAJOR.MINOR).",
    }),
    createdAt: Type.String({
      pattern: DATE_TIME,
      description: "Momento da cópia do banco (ISO 8601, com fuso).",
    }),
    application: Type.Object(
      {
        version: Type.String({
          pattern: SEMVER,
          description:
            "Versão oficial publicada cuja estrutura do banco o pacote segue (X.Y.Z, sem o v).",
        }),
        modified: Type.Boolean({
          description: "A hospedagem roda uma versão modificada do projeto.",
        }),
        changes: Type.Optional(
          Type.String({
            maxLength: 2000,
            description:
              "Com modified: o que a versão modificada muda, em termos simples. O pacote segue a estrutura oficial mesmo assim.",
          }),
        ),
      },
      { additionalProperties: false },
    ),
    database: Type.Object(
      {
        engine: Type.Union([Type.Literal("mysql"), Type.Literal("mariadb")], {
          description: "Família do banco de origem: o pacote sobe num banco da mesma família.",
        }),
        version: Type.String({
          pattern: "^\\d+\\.\\d+(\\.\\d+)?",
          description: "Versão do servidor de origem, como SELECT VERSION() responde.",
        }),
      },
      { additionalProperties: false },
    ),
    counts: Type.Object(
      {
        tables: Type.Record(Type.String({ pattern: TABLE_NAME }), Type.Integer({ minimum: 0 }), {
          description: "Quantidade de registros de cada tabela do banco, no momento da cópia.",
        }),
        media: Type.Integer({ minimum: 0, description: "Quantidade de arquivos em media/." }),
      },
      { additionalProperties: false },
    ),
    files: Type.Array(PackageFile, {
      description: "Todos os arquivos do pacote, menos o próprio manifest.json.",
    }),
  },
  { additionalProperties: true },
);

export type PackageManifest = Static<typeof PackageManifest>;
export type PackageFile = Static<typeof PackageFile>;

/** Confere o manifesto: devolve as mensagens do que não segue o schema (vazio = ok). */
export function manifestErrors(value: unknown): string[] {
  if (Value.Check(PackageManifest, value)) return [];
  return [...Value.Errors(PackageManifest, value)]
    .slice(0, 20)
    .map((error) => `${error.instancePath || "/"}: ${error.message}`);
}

/**
 * Colunas que citam um arquivo de media/: a mídia citada precisa estar no
 * pacote. As chaves de app_settings guardam um JSON com `key` (site/settings.ts).
 */
export const MEDIA_COLUMNS = [
  { table: "property_photos", column: "storage_key" },
  { table: "team_members", column: "photo_key" },
] as const;
export const MEDIA_SETTINGS = ["site.logo", "site.portrait", "site.cover", "site.about_photo"];

/**
 * Dados de funcionamento da instalação, que mudam sozinhos depois que o site
 * inicia (sessões, códigos de acesso, resultado da busca de versão nova). A
 * comparação entre dois retratos os lista à parte e não reprova por eles.
 */
export const VOLATILE_TABLES = ["sessions", "verifications"];
export const VOLATILE_SETTINGS = [
  "updates.check",
  "news.feed",
  "install_stats.last",
  "install_stats.send",
  "agency_directory.sent_at",
  "agency_directory.status",
  "outbound.last_at",
  TASKS_LAST_CALL_SETTING,
  ...Object.values(TASK_STATE_KEYS),
];

export function manifestJsonSchema() {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: `Manifesto do pacote de mudança da Imobiliária Aberta ${PACKAGE_VERSION}`,
    description:
      "manifest.json do pacote de mudança de hospedagem. Gerado por npm run hosting-package:schema a partir de src/hosting-package/format.ts.",
    ...PackageManifest,
  };
}
