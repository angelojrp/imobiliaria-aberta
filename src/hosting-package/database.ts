import { createHash } from "node:crypto";
import mysql from "mysql2/promise";
import { MEDIA_COLUMNS, MEDIA_SETTINGS } from "./format.js";

/**
 * Leituras do banco para o verificador (#459): estrutura, quantidades, registro
 * das migrações, mídias citadas e o retrato de cada tabela. Tudo é lido pelo
 * information_schema e por SELECT, sem depender do schema do Drizzle: o banco
 * conferido pode ser de outra versão que a do verificador.
 */

export type Connection = mysql.Connection;

/** Conexão própria: datas e números grandes como texto, para o retrato não depender do fuso. */
export function connect(databaseUrl: string): Promise<Connection> {
  return mysql.createConnection({
    uri: databaseUrl,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    decimalNumbers: false,
    timezone: "Z",
    multipleStatements: false,
  });
}

type Row = Record<string, unknown>;

async function rows(connection: Connection, query: string, values: unknown[] = []): Promise<Row[]> {
  const [result] = await connection.query(query, values);
  return result as Row[];
}

export async function serverVersion(connection: Connection): Promise<string> {
  const [row] = await rows(connection, "SELECT VERSION() AS version");
  return String(row?.version ?? "");
}

/** mysql ou mariadb, pela versão que o servidor informa. */
export function engineOf(version: string): "mysql" | "mariadb" {
  return /mariadb/i.test(version) ? "mariadb" : "mysql";
}

/** Tabelas comuns do banco atual (sem visões), em ordem alfabética. */
export async function listTables(connection: Connection): Promise<string[]> {
  const result = await rows(
    connection,
    `SELECT TABLE_NAME AS name FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME`,
  );
  return result.map((row) => String(row.name));
}

export interface ColumnShape {
  type: string;
  nullable: boolean;
  default: string | null;
  extra: string;
  /** Só quando a coluna fixa uma colação binária (diferencia maiúsculas). */
  binary: boolean;
}

export interface TableShape {
  columns: Record<string, ColumnShape>;
  /** Nome do índice → "UNIQUE|(a,b)" ou "INDEX|(a)". */
  indexes: Record<string, string>;
  /** Nome da chave estrangeira → "(a)->tabela(b) ON DELETE x ON UPDATE y". */
  foreignKeys: Record<string, string>;
}

export type SchemaShape = Record<string, TableShape>;

/**
 * Os dois bancos escrevem o mesmo valor padrão de jeitos diferentes, e o MariaDB
 * põe entre aspas o texto padrão. A comparação é sempre entre dois bancos da
 * mesma família; a normalização só tira o que muda entre versões menores.
 */
function normalizeDefault(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  let text = String(value);
  if (/^'.*'$/s.test(text)) text = text.slice(1, -1);
  if (/^current_timestamp(\(\d*\))?$/i.test(text)) return text.toLowerCase().replace("()", "");
  return text === "NULL" ? null : text;
}

function normalizeExtra(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/default_generated/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Tipo sem a largura de exibição dos inteiros, que o MySQL 8 deixou de mostrar. */
function normalizeType(value: unknown): string {
  const type = String(value ?? "").toLowerCase();
  // tinyint(1) é o booleano, e os dois bancos o mostram assim.
  if (type.startsWith("tinyint(1)")) return type;
  return type.replace(/^(tinyint|smallint|mediumint|int|bigint)\(\d+\)/, "$1");
}

export async function schemaShape(connection: Connection): Promise<SchemaShape> {
  const shape: SchemaShape = {};
  for (const table of await listTables(connection)) {
    shape[table] = { columns: {}, indexes: {}, foreignKeys: {} };
  }
  const columns = await rows(
    connection,
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, COLUMN_TYPE AS type, IS_NULLABLE AS nullable,
            COLUMN_DEFAULT AS def, EXTRA AS extra, COLLATION_NAME AS collation
       FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
      ORDER BY TABLE_NAME, ORDINAL_POSITION`,
  );
  for (const row of columns) {
    const table = shape[String(row.t)];
    if (!table) continue;
    table.columns[String(row.c)] = {
      type: normalizeType(row.type),
      nullable: row.nullable === "YES",
      default: normalizeDefault(row.def),
      extra: normalizeExtra(row.extra),
      binary: /_bin$/.test(String(row.collation ?? "")),
    };
  }
  const indexes = await rows(
    connection,
    `SELECT TABLE_NAME AS t, INDEX_NAME AS i, NON_UNIQUE AS nonUnique, COLUMN_NAME AS c
       FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()
      ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
  );
  const indexColumns = new Map<string, { unique: boolean; columns: string[] }>();
  for (const row of indexes) {
    const key = `${row.t}\u0000${row.i}`;
    const entry = indexColumns.get(key) ?? { unique: Number(row.nonUnique) === 0, columns: [] };
    entry.columns.push(String(row.c));
    indexColumns.set(key, entry);
  }
  for (const [key, entry] of indexColumns) {
    const [table, name] = key.split("\u0000") as [string, string];
    const target = shape[table];
    if (target) {
      target.indexes[name] = `${entry.unique ? "UNIQUE" : "INDEX"}|(${entry.columns.join(",")})`;
    }
  }
  const keys = await rows(
    connection,
    `SELECT k.TABLE_NAME AS t, k.CONSTRAINT_NAME AS name, k.COLUMN_NAME AS c,
            k.REFERENCED_TABLE_NAME AS rt, k.REFERENCED_COLUMN_NAME AS rc,
            r.UPDATE_RULE AS onUpdate, r.DELETE_RULE AS onDelete
       FROM information_schema.KEY_COLUMN_USAGE k
       JOIN information_schema.REFERENTIAL_CONSTRAINTS r
         ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
        AND r.TABLE_NAME = k.TABLE_NAME
      WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME IS NOT NULL
      ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION`,
  );
  const foreign = new Map<
    string,
    { from: string[]; to: string; toColumns: string[]; rules: string }
  >();
  for (const row of keys) {
    const key = `${row.t}\u0000${row.name}`;
    const entry = foreign.get(key) ?? {
      from: [],
      to: String(row.rt),
      toColumns: [],
      rules: `ON DELETE ${row.onDelete} ON UPDATE ${row.onUpdate}`,
    };
    entry.from.push(String(row.c));
    entry.toColumns.push(String(row.rc));
    foreign.set(key, entry);
  }
  for (const [key, entry] of foreign) {
    const [table, name] = key.split("\u0000") as [string, string];
    const target = shape[table];
    if (target) {
      target.foreignKeys[name] =
        `(${entry.from.join(",")})->${entry.to}(${entry.toColumns.join(",")}) ${entry.rules}`;
    }
  }
  return shape;
}

const describeColumn = (column: ColumnShape) =>
  [
    column.type,
    column.nullable ? "NULL" : "NOT NULL",
    column.default === null ? "" : `DEFAULT ${column.default}`,
    column.extra,
    column.binary ? "colação binária" : "",
  ]
    .filter(Boolean)
    .join(" ");

/** Diferenças da estrutura do pacote em relação à da versão oficial, uma frase por item. */
export function compareSchemas(expected: SchemaShape, actual: SchemaShape): string[] {
  const problems: string[] = [];
  for (const table of Object.keys(expected)) {
    if (!actual[table]) problems.push(`falta a tabela ${table}`);
  }
  for (const table of Object.keys(actual)) {
    if (!expected[table]) problems.push(`a tabela ${table} não existe na versão oficial`);
  }
  for (const [table, want] of Object.entries(expected)) {
    const have = actual[table];
    if (!have) continue;
    for (const [name, column] of Object.entries(want.columns)) {
      const other = have.columns[name];
      if (!other) problems.push(`falta a coluna ${table}.${name}`);
      else if (describeColumn(other) !== describeColumn(column)) {
        problems.push(
          `a coluna ${table}.${name} é ${describeColumn(other)}; a versão oficial tem ${describeColumn(column)}`,
        );
      }
    }
    for (const name of Object.keys(have.columns)) {
      if (!want.columns[name])
        problems.push(`a coluna ${table}.${name} não existe na versão oficial`);
    }
    for (const [kind, wantMap, haveMap] of [
      ["índice", want.indexes, have.indexes],
      ["chave estrangeira", want.foreignKeys, have.foreignKeys],
    ] as const) {
      for (const [name, definition] of Object.entries(wantMap)) {
        if (haveMap[name] === undefined) problems.push(`falta o ${kind} ${name} em ${table}`);
        else if (haveMap[name] !== definition) {
          problems.push(`o ${kind} ${name} em ${table} é diferente da versão oficial`);
        }
      }
      for (const name of Object.keys(haveMap)) {
        if (wantMap[name] === undefined) {
          problems.push(`o ${kind} ${name} em ${table} não existe na versão oficial`);
        }
      }
    }
  }
  return problems;
}

/** Gatilhos, rotinas, eventos e visões do banco: a estrutura oficial não tem nenhum. */
export async function extraObjects(connection: Connection): Promise<string[]> {
  const result = await rows(
    connection,
    `SELECT CONCAT('o gatilho ', TRIGGER_NAME) AS name FROM information_schema.TRIGGERS
      WHERE TRIGGER_SCHEMA = DATABASE()
     UNION ALL SELECT CONCAT('a rotina ', ROUTINE_NAME) FROM information_schema.ROUTINES
      WHERE ROUTINE_SCHEMA = DATABASE()
     UNION ALL SELECT CONCAT('o evento ', EVENT_NAME) FROM information_schema.EVENTS
      WHERE EVENT_SCHEMA = DATABASE()
     UNION ALL SELECT CONCAT('a visão ', TABLE_NAME) FROM information_schema.VIEWS
      WHERE TABLE_SCHEMA = DATABASE()`,
  );
  return result.map((row) => String(row.name));
}

const quote = (name: string) => `\`${name.replace(/`/g, "``")}\``;

/** Quantidade de registros de cada tabela. */
export async function tableCounts(connection: Connection): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of await listTables(connection)) {
    const [row] = await rows(connection, `SELECT COUNT(*) AS total FROM ${quote(table)}`);
    counts[table] = Number(row?.total ?? 0);
  }
  return counts;
}

export interface MigrationRow {
  hash: string;
  createdAt: string;
}

/** Registro das migrações do Drizzle, em ordem; vazio se a tabela não existe. */
export async function migrationRows(connection: Connection): Promise<MigrationRow[] | null> {
  const tables = await listTables(connection);
  if (!tables.includes("__drizzle_migrations")) return null;
  const result = await rows(
    connection,
    "SELECT hash, created_at AS createdAt FROM __drizzle_migrations ORDER BY created_at, id",
  );
  return result.map((row) => ({ hash: String(row.hash), createdAt: String(row.createdAt) }));
}

export interface MediaReference {
  /** tabela.coluna ou app_settings.<chave>. */
  source: string;
  key: string;
}

/** Mídias citadas no banco: fotos dos imóveis, da equipe e as imagens da identidade. */
export async function mediaReferences(connection: Connection): Promise<MediaReference[]> {
  const tables = new Set(await listTables(connection));
  const found: MediaReference[] = [];
  for (const { table, column } of MEDIA_COLUMNS) {
    if (!tables.has(table)) continue;
    const result = await rows(
      connection,
      `SELECT ${quote(column)} AS k FROM ${quote(table)} WHERE ${quote(column)} IS NOT NULL`,
    );
    for (const row of result) found.push({ source: `${table}.${column}`, key: String(row.k) });
  }
  if (tables.has("app_settings")) {
    const result = await rows(
      connection,
      "SELECT `key` AS name, `value` AS value FROM app_settings WHERE `key` IN (?)",
      [MEDIA_SETTINGS],
    );
    for (const row of result) {
      try {
        const key = (JSON.parse(String(row.value)) as { key?: unknown }).key;
        if (typeof key === "string") found.push({ source: `app_settings.${row.name}`, key });
      } catch {
        // Valor que não é JSON não cita mídia.
      }
    }
  }
  return found;
}

/** Retrato de uma tabela: quantidade, soma do conteúdo e a soma de cada registro pela chave. */
export interface TablePrint {
  rows: number;
  sha256: string;
  primaryKey: string[];
  /** Chave primária (como no relatório) → soma do registro. */
  records: Record<string, string>;
}

export interface Fingerprint {
  engine: "mysql" | "mariadb";
  tables: Record<string, TablePrint>;
}

/**
 * Valor canônico de uma célula: o mesmo dado lido de um MySQL ou de um MariaDB
 * dá o mesmo texto. Datas e números grandes já chegam como texto (connect).
 */
function canonical(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (Buffer.isBuffer(value)) return `base64:${value.toString("base64")}`;
  if (typeof value === "object") return JSON.stringify(value);
  return value;
}

/**
 * Chave primária como aparece no relatório. Identificadores (UUID, número,
 * chave de configuração, endereço amigável) aparecem como estão; qualquer outro
 * valor, que poderia ser um dado pessoal, aparece só como o começo da soma.
 */
export function recordLabel(values: unknown[]): string {
  return values
    .map((value) => {
      const text = String(canonical(value));
      return /^[A-Za-z0-9_.:-]{1,100}$/.test(text)
        ? text
        : `#${createHash("sha256").update(text).digest("hex").slice(0, 12)}`;
    })
    .join("/");
}

async function primaryKey(connection: Connection, table: string): Promise<string[]> {
  const result = await rows(
    connection,
    `SELECT COLUMN_NAME AS c FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY'
      ORDER BY ORDINAL_POSITION`,
    [table],
  );
  return result.map((row) => String(row.c));
}

/** Retrato do banco inteiro, para comparar dois bancos registro a registro. */
export async function fingerprint(connection: Connection): Promise<Fingerprint> {
  const engine = engineOf(await serverVersion(connection));
  const tables: Record<string, TablePrint> = {};
  for (const table of await listTables(connection)) {
    const key = await primaryKey(connection, table);
    const columns = (
      await rows(
        connection,
        `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY COLUMN_NAME`,
        [table],
      )
    ).map((row) => String(row.c));
    const order = (key.length > 0 ? key : columns).map(quote).join(", ");
    const [result] = await connection.query({
      sql: `SELECT ${columns.map(quote).join(", ")} FROM ${quote(table)} ORDER BY ${order}`,
      rowsAsArray: true,
    });
    const total = createHash("sha256");
    const records: Record<string, string> = {};
    const keyIndexes = key.map((name) => columns.indexOf(name));
    for (const row of result as unknown[][]) {
      const digest = createHash("sha256")
        .update(JSON.stringify(row.map(canonical)))
        .digest("hex");
      total.update(digest);
      const label = recordLabel(
        keyIndexes.length > 0 ? keyIndexes.map((index) => row[index]) : [digest],
      );
      records[label] = digest;
    }
    tables[table] = {
      rows: (result as unknown[]).length,
      sha256: total.digest("hex"),
      primaryKey: key,
      records,
    };
  }
  return { engine, tables };
}
