// Explicação obrigatória de toda variável de ambiente (#435): config/variables.json
// é a fonte das notas da versão, do roteiro de instalação e do assistente.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { noteLine, parseCatalog, wizardVariables } from "../scripts/variables/catalog.js";
import { checkVariables } from "../scripts/variables/check.js";
import { readSources } from "../scripts/variables/sources.js";
import { loadConfig } from "../src/config.js";
import { configChanges, parseReleases, parseVariables } from "../wizard/lib/releases.js";

const sources = readSources();
const { variables } = parseCatalog(sources.catalog);

type Entry = Record<string, unknown>;

/** O catálogo do repositório com uma variável alterada ou, sem `change`, apagada. */
function catalogWith(name: string, change?: (entry: Entry) => Entry): string {
  const data = JSON.parse(sources.catalog) as { variables: Entry[] };
  return JSON.stringify({
    variables: data.variables.flatMap((entry) =>
      entry.name === name ? (change ? [change(entry)] : []) : [entry],
    ),
  });
}

describe("conferência das variáveis (make variables-check)", () => {
  it("o repositório explica todas as variáveis, e o roteiro está em dia", () => {
    expect(checkVariables(sources)).toEqual([]);
  });

  it("falha com uma variável sem explicação, venha de onde vier", () => {
    expect(checkVariables({ ...sources, catalog: catalogWith("WEBMCP_EXPERIMENTAL") })).toContain(
      "WEBMCP_EXPERIMENTAL: sem explicação.",
    );
    // Também as internas, fora do .env.example.
    expect(checkVariables({ ...sources, catalog: catalogWith("DEMO_MODE") })).toContain(
      "DEMO_MODE: sem explicação.",
    );
    const extra = {
      envExample: `${sources.envExample}\n# NOVA_A=1\n`,
      dockerCompose: `${sources.dockerCompose}\n# \${NOVA_B:?defina}\n`,
      devCompose: `${sources.devCompose}\n# \${NOVA_C:-1}\n`,
    };
    const errors = checkVariables({ ...sources, ...extra });
    for (const name of ["NOVA_A", "NOVA_B", "NOVA_C"]) {
      expect(errors).toContain(`${name}: sem explicação.`);
    }
  });

  it.each(["required", "purpose", "default", "values", "example", "without"])(
    "falha sem o campo %s",
    (field) => {
      const catalog = catalogWith("STATS_URL", ({ [field]: _, ...rest }) => rest);
      expect(checkVariables({ ...sources, catalog })).toEqual([
        `STATS_URL: explicação incompleta ou fora do formato (${field}).`,
      ]);
    },
  );

  it("falha com texto vazio, longo demais, repetido ou com campo desconhecido", () => {
    const check = (change: (entry: Entry) => Entry) =>
      checkVariables({ ...sources, catalog: catalogWith("STATS_URL", change) }).join("\n");
    expect(check((entry) => ({ ...entry, purpose: " " }))).toContain("(purpose)");
    expect(check((entry) => ({ ...entry, without: `${"x".repeat(600)}.` }))).toContain(
      "longa demais",
    );
    expect(check((entry) => ({ ...entry, name: "NEWS_FEED_URL" }))).toContain("repetida");
    expect(check((entry) => ({ ...entry, extra: "x" }))).toContain("campo desconhecido");
    expect(checkVariables({ ...sources, catalog: "{" })).toHaveLength(1);
  });

  it("falha quando a explicação não bate com o ConfigSchema", () => {
    const check = (name: string, change: Entry) =>
      checkVariables({
        ...sources,
        catalog: catalogWith(name, (entry) => ({ ...entry, ...change })),
      });
    expect(check("PORT", { default: "8080" })).toContain(
      'PORT: o padrão no ConfigSchema é "3000".',
    );
    expect(check("AUTH_SECRET", { required: false })).toContain(
      "AUTH_SECRET: é obrigatória no ConfigSchema.",
    );
    expect(check("AUTH_SECRET", { example: "curto" }).join()).toContain("o exemplo não é aceito");
  });

  it("falha com variável interna exposta, ausente do blueprint ou lida fora do ConfigSchema", () => {
    const demo = catalogWith("DEMO_MODE", (entry) => ({ ...entry, audience: "site" }));
    expect(checkVariables({ ...sources, catalog: demo }).join()).toContain(
      'DEMO_MODE: audience deve ser "internal"',
    );
    const blueprint = sources.blueprint.replace("      WEBMCP_EXPERIMENTAL,\n", "");
    expect(checkVariables({ ...sources, blueprint })).toContain(
      "WEBMCP_EXPERIMENTAL: falta em configuration.variables do blueprint.",
    );
    const code = [["src/x.ts", "const x = process.env.ESCONDIDA;"]] as const;
    expect(checkVariables({ ...sources, code }).join()).toContain("ESCONDIDA: lida direto");
  });

  it("falha com uma explicação que sobrou e com o roteiro desatualizado", () => {
    const envExample = sources.envExample.replace("DB_NAME=", "");
    const devCompose = sources.devCompose.replaceAll("DB_NAME", "DB_USER");
    expect(checkVariables({ ...sources, envExample, devCompose }).join()).toContain(
      "DB_NAME: explicada, mas nenhum arquivo a usa",
    );
    const guide = sources.guide.replace("Porta do servidor de e-mail.", "Outro texto.");
    expect(checkVariables({ ...sources, guide }).join()).toContain("tabelas desatualizadas");
  });
});

describe("uso da fonte única", () => {
  it("o assistente recebe só as variáveis do corretor, sem as internas", () => {
    const names = wizardVariables(variables).map((item) => item.name);
    expect(names).toContain("AGENCY_DIRECTORY_URL");
    for (const name of ["DEMO_MODE", "DEMO_RESTORE_TOKEN", "HOST", "DOMAIN", "DB_IMAGE"]) {
      expect(names).not.toContain(name);
      expect(sources.guide).not.toContain(`| \`${name}\` |`);
    }
    // Nenhuma entrada se perde na leitura do assistente.
    expect([...parseVariables(wizardVariables(variables)).keys()]).toEqual(names);
  });

  it("o release.json usa o catálogo do repositório quando a versão não tem um", () => {
    const output = execFileSync(
      "node_modules/.bin/tsx",
      ["scripts/release-variables.ts", "/inexistente/variables.json"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    expect(JSON.parse(output)).toEqual(wizardVariables(variables));
  });

  it("a linha das notas declara só a própria variável, mesmo citando outra", () => {
    for (const item of variables) {
      const versions = parseReleases([
        { tag: "v0.2.0", config: true, notes: { migrations: [], config: [noteLine(item)] } },
      ]);
      expect(configChanges(versions)).toEqual({ added: [item.name], changed: [], removed: [] });
    }
  });
});

describe("variável booleana vazia", () => {
  const base = {
    NODE_ENV: "test",
    DATABASE_URL: "mysql://u:p@db.exemplo.test/site",
    BASE_URL: "https://site.exemplo.test",
    AUTH_SECRET: "segredo-ficticio-0123456789-0123456789",
  };

  it("vale o padrão, em vez de impedir o site de iniciar", () => {
    for (const empty of ["", "  "]) {
      const config = loadConfig({
        ...base,
        WEBMCP_EXPERIMENTAL: empty,
        MIGRATE_ON_START: empty,
        DEMO_MODE: empty,
      });
      expect(config).toMatchObject({
        WEBMCP_EXPERIMENTAL: false,
        MIGRATE_ON_START: true,
        DEMO_MODE: false,
      });
    }
  });

  it("um valor preenchido continua valendo, e um inválido continua recusado", () => {
    expect(loadConfig({ ...base, WEBMCP_EXPERIMENTAL: "true" }).WEBMCP_EXPERIMENTAL).toBe(true);
    expect(() => loadConfig({ ...base, WEBMCP_EXPERIMENTAL: "talvez" })).toThrow();
  });
});
