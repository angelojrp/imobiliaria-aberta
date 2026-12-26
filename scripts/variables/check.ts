/** Confere o catálogo contra os lugares que declaram ou leem variáveis. */
import { ConfigSchema, loadConfig } from "../../src/config.js";
import { envVariables } from "../release/conventional.js";
import { parseCatalog, renderGuide, type Variable } from "./catalog.js";

export interface VariableSources {
  /** config/variables.json. */
  catalog: string;
  /** .env.example. */
  envExample: string;
  /** docker-compose.yml, a instalação por Docker. */
  dockerCompose: string;
  /** compose.dev.yaml, o ambiente local. */
  devCompose: string;
  /** Blueprint de backend, com a lista configuration.variables. */
  blueprint: string;
  /** Roteiro de instalação, com as tabelas geradas. */
  guide: string;
  /** Código da aplicação (src/): caminho e texto. */
  code: readonly (readonly [string, string])[];
  /** Propriedades do ConfigSchema; os testes passam outras. */
  schema?: Record<string, object>;
  schemaRequired?: readonly string[];
}

/** Variáveis interpoladas num arquivo do Compose: ${NOME}, ${NOME:-x}, ${NOME:?x}. */
function composeVariables(text: string): Set<string> {
  return new Set([...text.matchAll(/(?<!\$)\$\{([A-Z][A-Z0-9_]*)/g)].map((m) => m[1] as string));
}

/** Nomes de configuration.variables no blueprint (lista YAML entre colchetes). */
function blueprintVariables(text: string): Set<string> {
  const list = /^ {2}variables:\s*\[([^\]]*)\]/m.exec(text)?.[1] ?? "";
  return new Set(list.match(/[A-Z][A-Z0-9_]*/g) ?? []);
}

/**
 * Arquivos de src/ que rodam fora da aplicação, sem as variáveis do site, e por isso
 * não passam pelo ConfigSchema: só estas variáveis, lidas só nestes arquivos.
 */
const STANDALONE: Readonly<Record<string, readonly string[]>> = {
  // Agendador da instalação por Docker (#502).
  "src/tasks/caller.ts": ["TASKS_KEY"],
};

/** Uma configuração de produção válida, para testar o exemplo de cada variável. */
const VALID = {
  NODE_ENV: "production",
  DATABASE_URL: "mysql://usuario:senha@db.exemplo.test/site",
  BASE_URL: "https://site.exemplo.test",
  AUTH_SECRET: "segredo-ficticio-0123456789-0123456789",
  MEDIA_DIR: "/srv/exemplo/fotos",
};

/**
 * Variáveis cujo exemplo só vale com outras: MEDIA_STORAGE=s3 exige as S3_*
 * (#448), e o exemplo é testado com os exemplos delas.
 */
function together(name: string, variables: readonly Variable[]): Record<string, string> {
  if (name !== "MEDIA_STORAGE") return {};
  return Object.fromEntries(
    variables
      .filter((item) => item.name.startsWith("S3_"))
      .map((item) => [item.name, item.example]),
  );
}

/** Problemas encontrados, um por linha; vazio quando está tudo explicado. */
export function checkVariables(sources: VariableSources): string[] {
  const schema: Record<string, object> = sources.schema ?? ConfigSchema.properties;
  const schemaRequired = new Set<string>(sources.schemaRequired ?? ConfigSchema.required);
  const { variables, errors } = parseCatalog(sources.catalog);
  if (errors.length > 0) return errors;

  const found = new Map<string, Variable>(variables.map((item) => [item.name, item]));
  const env = envVariables(sources.envExample);
  const docker = composeVariables(sources.dockerCompose);
  const dev = composeVariables(sources.devCompose);
  const blueprint = blueprintVariables(sources.blueprint);
  const known = new Set([...Object.keys(schema), ...env, ...docker, ...dev]);

  for (const [path, text] of sources.code) {
    for (const match of text.matchAll(/process\.env(?:\.|\[["'])([A-Z][A-Z0-9_]*)/g)) {
      if (STANDALONE[path]?.includes(match[1] as string)) continue;
      errors.push(`${match[1]}: lida direto do ambiente em ${path}; use o ConfigSchema.`);
    }
  }
  for (const name of known) {
    if (!found.has(name)) errors.push(`${name}: sem explicação.`);
  }
  for (const name of Object.keys(schema)) {
    if (!blueprint.has(name))
      errors.push(`${name}: falta em configuration.variables do blueprint.`);
  }
  for (const name of blueprint) {
    if (!(name in schema)) errors.push(`${name}: está no blueprint, mas não no ConfigSchema.`);
  }

  for (const item of variables) {
    const { name, audience } = item;
    if (!known.has(name)) {
      errors.push(`${name}: explicada, mas nenhum arquivo a usa. Apague a explicação.`);
      continue;
    }
    const property = schema[name];
    if (!property) {
      const expected = docker.has(name) ? "docker" : "development";
      if (audience !== expected) errors.push(`${name}: audience deve ser "${expected}".`);
      continue;
    }
    // O .env.example é o que separa as variáveis do corretor das internas.
    const expected = env.has(name) ? "site" : "internal";
    if (audience !== expected) {
      errors.push(
        `${name}: audience deve ser "${expected}", porque ${env.has(name) ? "está" : "não está"} no .env.example.`,
      );
    }
    const value = "default" in property ? String(property.default) : null;
    if (item.default !== value) {
      errors.push(`${name}: o padrão no ConfigSchema é ${JSON.stringify(value)}.`);
    }
    if (schemaRequired.has(name) && value === null && !item.required) {
      errors.push(`${name}: é obrigatória no ConfigSchema.`);
    }
    if (!sources.schema) {
      try {
        const { invalidRetention } = loadConfig({
          ...VALID,
          ...together(name, variables),
          [name]: item.example,
        });
        // Um prazo de guarda inválido não derruba o site: vale o padrão (#483).
        if (invalidRetention.length > 0) throw new Error("prazo de guarda fora dos limites");
      } catch (error) {
        errors.push(`${name}: o exemplo não é aceito (${(error as Error).message}).`);
      }
    }
  }

  if (errors.length === 0) {
    try {
      if (renderGuide(sources.guide, variables) !== sources.guide) {
        errors.push(
          "docs/guides/installation.md: tabelas desatualizadas. Rode npm run variables:guide.",
        );
      }
    } catch (error) {
      errors.push(`docs/guides/installation.md: ${(error as Error).message}`);
    }
  }
  return errors;
}
