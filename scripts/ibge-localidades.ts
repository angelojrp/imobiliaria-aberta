/**
 * UFs e municípios do IBGE (#163). Dois passos, rodados por quem mantém o
 * projeto quando o IBGE publicar uma mudança (município novo ou renomeado):
 *
 *   npm run ibge -- baixar            baixa a lista oficial e reescreve data/ibge/*.csv
 *   npm run ibge -- sql <migração>    escreve na migração (criada antes com
 *                                     `npm run db:generate -- --custom --name ...`)
 *                                     a carga dos CSV, sem duplicar o que já existe
 *
 * O site no ar nunca consulta o IBGE: os CSV ficam versionados e a carga roda
 * nas migrações. Veja data/ibge/README.md.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DATA_DIR = fileURLToPath(new URL("../data/ibge/", import.meta.url));
const STATES_FILE = `${DATA_DIR}ufs.csv`;
const CITIES_FILE = `${DATA_DIR}municipios.csv`;

const API = "https://servicodados.ibge.gov.br/api/v1/localidades";

export interface StateRow {
  ibgeCode: number;
  code: string;
  name: string;
}

export interface CityRow {
  ibgeCode: number;
  name: string;
  state: string;
}

/** Nome aceito: letras, espaço, apóstrofo e hífen (o que a lista do IBGE usa). */
const NAME_PATTERN = /^[\p{L}][\p{L} '-]*$/u;

function checkName(name: string, where: string): string {
  if (!NAME_PATTERN.test(name) || name.length > 60) {
    throw new Error(`${where}: nome fora do formato esperado: ${JSON.stringify(name)}`);
  }
  return name;
}

/** Confere as listas: 27 UFs, códigos no formato do IBGE e município de UF conhecida. */
export function validate(states: StateRow[], cities: CityRow[]): void {
  if (states.length !== 27) throw new Error(`Esperadas 27 UFs, vieram ${states.length}.`);
  const byCode = new Map<string, StateRow>();
  for (const state of states) {
    if (!/^[A-Z]{2}$/.test(state.code)) throw new Error(`Sigla inválida: ${state.code}`);
    if (!Number.isInteger(state.ibgeCode) || state.ibgeCode < 11 || state.ibgeCode > 53) {
      throw new Error(`Código IBGE de UF inválido: ${state.ibgeCode}`);
    }
    checkName(state.name, state.code);
    byCode.set(state.code, state);
  }
  const seen = new Set<number>();
  for (const city of cities) {
    const state = byCode.get(city.state);
    if (!state) throw new Error(`${city.ibgeCode}: UF desconhecida ${city.state}`);
    if (
      !/^\d{7}$/.test(String(city.ibgeCode)) ||
      Math.floor(city.ibgeCode / 1e5) !== state.ibgeCode
    ) {
      throw new Error(`${city.ibgeCode}: código não pertence à UF ${city.state}`);
    }
    if (seen.has(city.ibgeCode)) throw new Error(`${city.ibgeCode}: código repetido`);
    seen.add(city.ibgeCode);
    checkName(city.name, String(city.ibgeCode));
  }
  if (cities.length < 5500) throw new Error(`Lista curta demais: ${cities.length} municípios.`);
}

// ── CSV ──────────────────────────────────────────────────────────────────────

const csvField = (value: string | number) => {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

function writeCsv(file: string, header: string[], rows: (string | number)[][]): void {
  const lines = [header, ...rows].map((row) => row.map(csvField).join(","));
  writeFileSync(file, `${lines.join("\n")}\n`);
}

/** Lê um CSV simples (RFC 4180, sem quebra de linha dentro de campo). */
export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((line) => line !== "");
  const split = (line: string) => {
    const fields: string[] = [];
    let current = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (quoted) {
        if (char === '"' && line[i + 1] === '"') {
          current += '"';
          i++;
        } else if (char === '"') quoted = false;
        else current += char;
      } else if (char === '"') quoted = true;
      else if (char === ",") {
        fields.push(current);
        current = "";
      } else current += char;
    }
    fields.push(current);
    return fields;
  };
  const [header, ...rows] = lines.map(split);
  if (!header) return [];
  return rows.map((row) => Object.fromEntries(header.map((name, i) => [name, row[i] ?? ""])));
}

export function readStates(text = readFileSync(STATES_FILE, "utf8")): StateRow[] {
  return parseCsv(text).map((row) => ({
    ibgeCode: Number(row.codigo_ibge),
    code: row.sigla ?? "",
    name: row.nome ?? "",
  }));
}

export function readCities(text = readFileSync(CITIES_FILE, "utf8")): CityRow[] {
  return parseCsv(text).map((row) => ({
    ibgeCode: Number(row.codigo_ibge),
    name: row.nome ?? "",
    state: row.uf ?? "",
  }));
}

// ── Baixar ───────────────────────────────────────────────────────────────────

async function getJson(path: string): Promise<unknown> {
  const response = await fetch(`${API}${path}`, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`IBGE respondeu ${response.status} em ${path}`);
  return response.json();
}

async function download(): Promise<void> {
  const rawStates = (await getJson("/estados")) as { id: number; sigla: string; nome: string }[];
  const rawCities = (await getJson("/municipios?view=nivelado")) as Record<string, unknown>[];
  const states = rawStates
    .map((state) => ({ ibgeCode: state.id, code: state.sigla, name: state.nome }))
    .sort((a, b) => a.ibgeCode - b.ibgeCode);
  const cities = rawCities
    .map((city) => ({
      ibgeCode: Number(city["municipio-id"]),
      name: String(city["municipio-nome"]),
      state: String(city["UF-sigla"]),
    }))
    .sort((a, b) => a.ibgeCode - b.ibgeCode);
  validate(states, cities);
  writeCsv(
    STATES_FILE,
    ["codigo_ibge", "sigla", "nome"],
    states.map((state) => [state.ibgeCode, state.code, state.name]),
  );
  writeCsv(
    CITIES_FILE,
    ["codigo_ibge", "nome", "uf"],
    cities.map((city) => [city.ibgeCode, city.name, city.state]),
  );
  console.log(`${states.length} UFs e ${cities.length} municípios gravados em data/ibge/.`);
  console.log("Atualize a data de referência em data/ibge/README.md e gere a migração (sql).");
}

// ── Migração ─────────────────────────────────────────────────────────────────

/** Texto SQL entre aspas simples; os nomes já passaram por checkName (sem barra invertida). */
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

const BREAK = "--> statement-breakpoint";

/**
 * SQL que carrega as listas sem duplicar: a chave é o código do IBGE, e uma
 * linha que já existe só tem o nome (e a UF) atualizados. Um INSERT por UF,
 * para cada comando ficar pequeno mesmo com um max_allowed_packet baixo.
 */
export function migrationSql(states: StateRow[], cities: CityRow[]): string {
  validate(states, cities);
  const parts = [
    "-- UFs e municípios do IBGE (#163). Gerado por scripts/ibge-localidades.ts a partir de\n" +
      "-- data/ibge/ufs.csv e data/ibge/municipios.csv; não edite à mão. Rodar de novo não\n" +
      "-- duplica: a chave é o código do IBGE e a linha existente só recebe o nome atual.\n" +
      `INSERT INTO \`states\` (\`code\`, \`ibge_code\`, \`name\`) VALUES\n${states
        .map((state) => `(${quote(state.code)}, ${state.ibgeCode}, ${quote(state.name)})`)
        .join(
          ",\n",
        )}\nON DUPLICATE KEY UPDATE \`ibge_code\` = VALUES(\`ibge_code\`), \`name\` = VALUES(\`name\`);`,
  ];
  for (const state of states) {
    const list = cities.filter((city) => city.state === state.code);
    parts.push(
      `INSERT INTO \`cities\` (\`ibge_code\`, \`name\`, \`state_code\`) VALUES\n${list
        .map((city) => `(${city.ibgeCode}, ${quote(city.name)}, ${quote(city.state)})`)
        .join(
          ",\n",
        )}\nON DUPLICATE KEY UPDATE \`name\` = VALUES(\`name\`), \`state_code\` = VALUES(\`state_code\`);`,
    );
  }
  return `${parts.join(`${BREAK}\n`)}\n`;
}

function writeMigration(file: string | undefined): void {
  if (!file?.endsWith(".sql")) throw new Error("Informe o arquivo .sql da migração.");
  const sql = migrationSql(readStates(), readCities());
  writeFileSync(file, sql);
  console.log(`Migração escrita em ${file}.`);
}

// Execução direta: npm run ibge -- <baixar|sql>.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [command, file] = process.argv.slice(2);
  const run =
    command === "baixar"
      ? download()
      : command === "sql"
        ? Promise.resolve(writeMigration(file))
        : Promise.reject(new Error("Use: npm run ibge -- baixar | sql <migração.sql>"));
  run.catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
