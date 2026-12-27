/** Pacote de mudança de hospedagem (#459): formato, arquivos, banco, comparação e relatório. */
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { takeSnapshot, writeManifest } from "../src/hosting-package/cli.js";
import {
  type Connection,
  compareSchemas,
  connect,
  extraObjects,
  type Fingerprint,
  fingerprint,
  recordLabel,
  schemaShape,
} from "../src/hosting-package/database.js";
import { checkFiles, readManifest, scanSql } from "../src/hosting-package/files.js";
import {
  manifestErrors,
  manifestJsonSchema,
  PACKAGE_FORMAT,
  type PackageManifest,
} from "../src/hosting-package/format.js";
import { packageInstructions } from "../src/hosting-package/instructions.js";
import { buildReport, renderMarkdown } from "../src/hosting-package/report.js";
import {
  checkCounts,
  checkMedia,
  checkSite,
  compareFingerprints,
  loadResult,
  versionAtLeast,
} from "../src/hosting-package/verify.js";
import { testDatabaseUrl } from "./helpers.js";

const DOCS = "docs/api/hosting-package";
const PHOTO = "0b6f3c1e-8a2d-4f5b-9c7e-1d2a3b4c5d6e.jpg";

const messages = (result: { findings: { message: string }[] }) =>
  result.findings.map((finding) => finding.message).join("\n");

describe("formato", () => {
  it("o JSON Schema publicado está em dia com o código", async () => {
    const published = JSON.parse(await readFile(`${DOCS}/manifest-v1.schema.json`, "utf8"));
    expect(published).toEqual(JSON.parse(JSON.stringify(manifestJsonSchema())));
  });

  it("o exemplo fictício segue o schema", async () => {
    const example = JSON.parse(await readFile(`${DOCS}/examples/manifest.json`, "utf8"));
    expect(manifestErrors(example)).toEqual([]);
    expect(example.format).toBe(PACKAGE_FORMAT);
  });

  it("as instruções do exemplo são as que o exportador de referência escreve", async () => {
    const example = JSON.parse(await readFile(`${DOCS}/examples/manifest.json`, "utf8"));
    const readme = await readFile(`${DOCS}/examples/README.md`, "utf8");
    expect(readme).toBe(packageInstructions(example.application.version, "mysql"));
  });

  it("recusa caminho fora das partes do pacote", () => {
    const base = JSON.parse(JSON.stringify(validManifest()));
    for (const path of ["../database.sql", "media/../x.jpg", "media/foto.jpg", "outro.sql"]) {
      base.files = [{ path, size: 1, sha256: "0".repeat(64) }];
      expect(manifestErrors(base).join("\n"), path).toContain("/files/0/path");
    }
  });

  it("explica as instruções do banco MariaDB com o override do Compose", () => {
    expect(packageInstructions("1.2.3", "mariadb")).toContain("image: mariadb:11.4");
    expect(packageInstructions("1.2.3", "mysql")).not.toContain("mariadb:11.4");
  });
});

function validManifest(): PackageManifest {
  return {
    format: PACKAGE_FORMAT,
    formatVersion: "1.0",
    createdAt: "2026-12-21T12:00:00.000Z",
    application: { version: "0.16.0", modified: false },
    database: { engine: "mysql", version: "8.4.3" },
    counts: { tables: {}, media: 1 },
    files: [],
  };
}

describe("arquivos do pacote", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "pacote-"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  async function build(sql = "CREATE TABLE `t` (`id` int);\nINSERT INTO `t` VALUES (1);\n") {
    await rm(dir, { recursive: true, force: true });
    await mkdir(join(dir, "media"), { recursive: true });
    await writeFile(join(dir, "database.sql"), sql);
    await writeFile(join(dir, "media", PHOTO), "foto fictícia");
    return writeManifest(dir, {
      application: { version: "0.16.0" },
      database: { engine: "mysql", version: "8.4.3" },
      counts: { t: 1 },
      createdAt: "2026-12-21T12:00:00.000Z",
    });
  }

  it("o pacote montado pelo exportador de referência passa", async () => {
    const manifest = await build();
    const read = await readManifest(dir);
    expect(read.findings).toEqual([]);
    const result = await checkFiles(dir, manifest);
    expect(result.status).toBe("passed");
    expect(manifest.counts.media).toBe(1);
    expect(manifest.files.map((file) => file.path)).toEqual([
      "README.md",
      "database.sql",
      `media/${PHOTO}`,
    ]);
  });

  it("aponta arquivo que falta, arquivo a mais e soma diferente", async () => {
    const manifest = await build();
    await rm(join(dir, "media", PHOTO));
    await writeFile(join(dir, "media", "11111111-2222-4333-8444-555555555555.png"), "x");
    await writeFile(join(dir, "database.sql"), "outro conteúdo");
    const text = messages(await checkFiles(dir, manifest));
    expect(text).toContain(`Arquivos do manifesto que faltam no pacote: media/${PHOTO}`);
    expect(text).toContain("Arquivos do pacote fora do manifesto: media/11111111");
    expect(text).toContain("soma SHA-256 diferente do manifesto: database.sql");
  });

  it("recusa link simbólico", async () => {
    const manifest = await build();
    await symlink("/etc/passwd", join(dir, "media", "ligacao"));
    expect(messages(await checkFiles(dir, manifest))).toContain(
      "itens que não são arquivos comuns: media/ligacao",
    );
  });

  it("recusa manifesto ausente, de outro formato ou de um MAJOR mais novo", async () => {
    await build();
    await writeFile(join(dir, "manifest.json"), JSON.stringify({ format: "outro" }));
    expect(messages(await readManifest(dir))).toContain("não é de um pacote");
    await writeFile(
      join(dir, "manifest.json"),
      JSON.stringify({ ...validManifest(), formatVersion: "2.0" }),
    );
    expect(messages(await readManifest(dir))).toContain("mais novo que o deste verificador");
    await rm(join(dir, "manifest.json"));
    expect(messages(await readManifest(dir))).toContain("não tem o manifest.json");
  });

  it("aponta comandos de usuário, permissão e objetos fora da estrutura, sem olhar os dados", async () => {
    const file = join(dir, "scan.sql");
    await writeFile(
      file,
      [
        "-- GRANT nos comentários não conta",
        "INSERT INTO `contacts` VALUES ('GRANT ALL', 'DEFINER=x', 'CREATE USER y');",
        "CREATE USER 'x'@'%' IDENTIFIED BY 'senha';",
        "GRANT ALL ON *.* TO 'x'@'%';",
        "/*!50013 DEFINER=`root`@`localhost` SQL SECURITY DEFINER */",
        "CREATE DATABASE outro;",
        "USE `outro`;",
        "/*!50003 CREATE*/ /*!50017 DEFINER=`root`@`%`*/ /*!50003 TRIGGER t BEFORE INSERT ON x FOR EACH ROW SET @a = 1 */;;",
        "SET @@GLOBAL.GTID_PURGED=/*!80000 '+'*/ 'abc:1-2';",
      ].join("\n"),
    );
    const text = (await scanSql(file)).map((finding) => finding.message).join("\n");
    expect(text).toContain("cria usuário do servidor (CREATE USER), na linha 3");
    expect(text).toContain("dá permissão (GRANT), na linha 4");
    expect(text).toContain("fixa o dono de um objeto (DEFINER), na linha 5, 8");
    expect(text).toContain("cria um banco, na linha 6");
    expect(text).toContain("escolhe o banco pelo nome (USE), na linha 7");
    expect(text).toContain("gatilho, rotina, evento ou visão");
    expect(text).toContain("configuração global do servidor, na linha 9");
    expect(text).not.toContain("linha 1,");
    expect(text).not.toContain("linha 2");
  });
});

describe("banco", () => {
  let connection: Connection;
  let dir: string;
  beforeAll(async () => {
    connection = await connect(testDatabaseUrl());
    dir = await mkdtemp(join(tmpdir(), "pacote-banco-"));
  });
  afterAll(async () => {
    await connection.end();
    await rm(dir, { recursive: true, force: true });
  });

  it("a estrutura de um banco é igual a ela mesma, e as diferenças viram frases", async () => {
    const shape = await schemaShape(connection);
    expect(Object.keys(shape)).toContain("__drizzle_migrations");
    expect(compareSchemas(shape, shape)).toEqual([]);

    const changed = structuredClone(shape);
    delete changed.property_owners;
    const owners = changed.properties?.columns;
    if (owners) delete owners.title;
    const offers = changed.offers?.columns.status;
    if (offers) offers.nullable = !offers.nullable;
    changed.tabela_extra = { columns: {}, indexes: {}, foreignKeys: {} };
    const problems = compareSchemas(shape, changed).join("\n");
    expect(problems).toContain("falta a tabela property_owners");
    expect(problems).toContain("falta a coluna properties.title");
    expect(problems).toContain("a coluna offers.status é");
    expect(problems).toContain("a tabela tabela_extra não existe na versão oficial");
  });

  it("aponta visão, gatilho ou rotina, que a estrutura oficial não tem", async () => {
    expect(await extraObjects(connection)).toEqual([]);
    await connection.query("CREATE VIEW pacote_visao AS SELECT 1 AS um");
    try {
      expect(await extraObjects(connection)).toEqual(["a visão pacote_visao"]);
    } finally {
      await connection.query("DROP VIEW pacote_visao");
    }
  });

  it("confere as quantidades com o manifesto e diz quanto falta", async () => {
    const snapshot = await takeSnapshot(connection);
    const manifest = { ...validManifest(), counts: { tables: { ...snapshot.counts }, media: 0 } };
    expect((await checkCounts(connection, manifest)).status).toBe("passed");

    const expected = (manifest.counts.tables.app_settings ?? 0) + 1;
    manifest.counts.tables.app_settings = expected;
    delete manifest.counts.tables.properties;
    const text = messages(await checkCounts(connection, manifest));
    expect(text).toContain(`app_settings: o manifesto diz ${expected} registros`);
    expect(text).toContain("(faltam 1)");
    expect(text).toContain("não informa a quantidade de: properties");
  });

  it("confere a tabela dos termos: estrutura, quantidade e cada versão (#482)", async () => {
    const shape = await schemaShape(connection);
    const without = structuredClone(shape);
    delete without.terms;
    expect(compareSchemas(shape, without).join("\n")).toContain("falta a tabela terms");

    const origin = await fingerprint(connection);
    const snapshot = await takeSnapshot(connection);
    const manifest = { ...validManifest(), counts: { tables: { ...snapshot.counts }, media: 0 } };
    await connection.query("START TRANSACTION");
    try {
      await connection.query("DELETE FROM terms WHERE version = 'contact-v1'");
      await connection.query("UPDATE terms SET body = 'Outro {prazo}' WHERE version = 'alert-v1'");
      expect(messages(await checkCounts(connection, manifest))).toContain("terms: o manifesto diz");
      const text = messages(compareFingerprints(origin, await fingerprint(connection)));
      expect(text).toContain("terms: faltam 1 registros: contact/contact-v1.");
      expect(text).toContain("terms: 1 registros mudaram: alert/alert-v1.");
    } finally {
      await connection.query("ROLLBACK");
    }
  });

  it("confere a tabela das fichas de cliente: estrutura, ligações e quantidade (#487)", async () => {
    const shape = await schemaShape(connection);
    const without = structuredClone(shape);
    delete without.customers;
    delete without.contacts?.columns.customer_id;
    const problems = compareSchemas(shape, without).join("\n");
    expect(problems).toContain("falta a tabela customers");
    expect(problems).toContain("falta a coluna contacts.customer_id");

    await connection.query("START TRANSACTION");
    try {
      await connection.query(
        `INSERT INTO customers (id, name, phone, notes, consent_version, consent_on, retention_months, interacted_at, created_at, updated_at)
         VALUES ('00000000-0000-4000-8000-000000000487', 'Cliente Fictício', '5511900000000', '', 'customer-v1', '2026-12-27', 24, NOW(3), NOW(3), NOW(3))`,
      );
      const origin = await fingerprint(connection);
      const snapshot = await takeSnapshot(connection);
      const manifest = {
        ...validManifest(),
        counts: { tables: { ...snapshot.counts }, media: 0 },
      };
      expect(manifest.counts.tables.customers).toBeGreaterThan(0);
      await connection.query("DELETE FROM customers");
      expect(messages(await checkCounts(connection, manifest))).toContain(
        "customers: o manifesto diz",
      );
      expect(messages(compareFingerprints(origin, await fingerprint(connection)))).toContain(
        "customers: faltam",
      );
    } finally {
      await connection.query("ROLLBACK");
    }
  });

  it("aponta a foto citada que falta em media/", async () => {
    const key = "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b.webp";
    await connection.query(
      "INSERT INTO app_settings (`key`, `value`) VALUES ('site.cover', ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)",
      [JSON.stringify({ key, format: "webp", width: 10, height: 10 })],
    );
    try {
      await mkdir(join(dir, "media"), { recursive: true });
      const result = await checkMedia(connection, dir, validManifest());
      expect(messages(result)).toContain(`${key} (app_settings.site.cover)`);
      await writeFile(join(dir, "media", key), "x");
      expect(messages(await checkMedia(connection, dir, validManifest()))).not.toContain(key);
    } finally {
      await connection.query("DELETE FROM app_settings WHERE `key` = 'site.cover'");
    }
  });

  it("o retrato é estável e a comparação aponta o que faltou, mudou ou sobrou", async () => {
    const first = await fingerprint(connection);
    const second = await fingerprint(connection);
    expect(second).toEqual(first);
    expect(compareFingerprints(first, second).status).toBe("passed");

    const target: Fingerprint = structuredClone(first);
    const settings = target.tables.app_settings;
    if (!settings) throw new Error("app_settings ausente no retrato");
    settings.sha256 = "mudou";
    settings.records["registro.que.faltou"] = "x";
    settings.records["updates.check"] = "mudou";
    const origin: Fingerprint = structuredClone(first);
    const before = origin.tables.app_settings;
    if (!before) throw new Error("app_settings ausente no retrato");
    before.records["so.na.origem"] = "y";
    before.records["mudou.no.destino"] = "1";
    settings.records["mudou.no.destino"] = "2";
    delete target.tables.property_owners;

    const result = compareFingerprints(origin, target);
    const text = messages(result);
    expect(result.status).toBe("failed");
    expect(text).toContain("Falta a tabela property_owners.");
    expect(text).toContain("app_settings: faltam 1 registros: so.na.origem");
    expect(text).toContain("app_settings: 1 registros mudaram: mudou.no.destino");
    expect(text).toContain("app_settings: 1 registros a mais: registro.que.faltou");
    // O resultado da busca de versão nova muda sozinho: só uma nota.
    expect(text).toContain("sem reprovar: app_settings updates.check");
  });

  it("a chave que pode ser um dado pessoal aparece só como soma", () => {
    expect(recordLabel(["0b6f3c1e-8a2d-4f5b-9c7e-1d2a3b4c5d6e"])).toBe(
      "0b6f3c1e-8a2d-4f5b-9c7e-1d2a3b4c5d6e",
    );
    expect(recordLabel(["site.name", 3])).toBe("site.name/3");
    const label = recordLabel(["fulana@exemplo.com.br"]);
    expect(label).toMatch(/^#[0-9a-f]{12}$/);
    expect(label).not.toContain("fulana");
  });

  it("o site é conferido pelo /healthz, pelas migrações e pelos imóveis publicados", async () => {
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
    const seen: string[] = [];
    const fake = (async (url: URL | string) => {
      const path = new URL(String(url)).pathname;
      seen.push(path);
      if (path === "/healthz") return Response.json({ status: "ok" });
      if (path.startsWith("/fotos/")) {
        return new Response("x", { headers: { "content-type": "image/webp" } });
      }
      return new Response("<html></html>", { status: 200 });
    }) as typeof fetch;
    const result = await checkSite(connection, { url: "http://site:3000", journal, fetch: fake });
    expect(result.status).toBe("passed");
    expect(seen).toContain("/");

    const down = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    const failed = await checkSite(connection, {
      url: "http://site:3000",
      journal,
      fetch: down,
      timeoutMs: 1,
      sleep: async () => {},
    });
    expect(messages(failed)).toContain("O site não ficou saudável (/healthz: HTTP 503)");

    const older = { entries: journal.entries.slice(0, -1) };
    const behind = await checkSite(connection, {
      url: "http://site:3000",
      journal: older,
      fetch: fake,
    });
    expect(messages(behind)).toContain("a versão em execução tem");
  });
});

describe("relatório", () => {
  it("a carga que falha leva só o código e a linha, sem o texto do banco", () => {
    const result = loadResult(
      1,
      "mysql: [Warning] Using a password\nERROR 1062 (23000) at line 412: Duplicate entry 'fulana@exemplo.com.br' for key 'users.users_email_unique'\n",
    );
    const text = messages(result);
    expect(result.status).toBe("failed");
    expect(text).toContain("(erro 1062, SQLSTATE 23000), na linha 412");
    expect(text).not.toContain("fulana");
  });

  it("compara versões pelos números do começo", () => {
    expect(versionAtLeast("8.4.3", "8.4")).toBe(true);
    expect(versionAtLeast("11.4.14-MariaDB", "11.4")).toBe(true);
    expect(versionAtLeast("8.0.36", "8.4")).toBe(false);
    expect(versionAtLeast("10.11.6", "11.4")).toBe(false);
  });

  it("só aprova com todas as etapas aprovadas, e o Markdown mostra data e versões", () => {
    const passed = {
      id: "files",
      title: "Manifesto e arquivos",
      status: "passed" as const,
      findings: [],
    };
    const skipped = { id: "site", title: "Site no ar", status: "skipped" as const, findings: [] };
    const base = {
      verifier: { version: "0.16.0" },
      package: { applicationVersion: "0.16.0", engine: "mysql", engineVersion: "8.4.3" },
      target: { version: "0.16.0", databaseImage: "mysql:8.4" },
    };
    expect(buildReport({ ...base, checks: [passed] }).result).toBe("approved");
    const report = buildReport(
      { ...base, checks: [passed, skipped] },
      new Date("2026-12-21T12:00:00Z"),
    );
    expect(report.result).toBe("rejected");
    const markdown = renderMarkdown(report);
    expect(markdown).toContain("**Resultado: reprovado**");
    expect(markdown).toContain("| Data da verificação | 2026-12-21T12:00:00.000Z |");
    expect(markdown).toContain("| Banco de origem | `mysql 8.4.3` |");
    expect(markdown).toContain("| Site no ar | não conferido |");
  });
});
