import { readdirSync, readFileSync } from "node:fs";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import {
  AGENCY_CRECI_MAX,
  AGENCY_MAX_CITIES,
  AGENCY_NAME_MAX,
  AGENCY_PROFILE_PATH,
  DIRECTORY_DOCUMENTS,
  DIRECTORY_STATUSES,
  type DirectoryDocument,
  directoryJsonSchema,
  directorySchemaFile,
} from "../src/agency-directory/contract.js";
import { InstallStats } from "../src/install-stats/contract.js";
import { MARKETPLACE_DISCOVERY_PATH } from "../src/marketplace/protocol.js";
import { CRECI_MAX, MAX_CITIES, NAME_MAX } from "../src/site/settings.js";

/**
 * Contrato da lista pública de imobiliárias (ADR-025, #416,
 * docs/api/agency-directory/). Confere que os JSON Schema publicados estão em
 * dia com o código, que os exemplos seguem o schema e aparecem no guia, que a
 * lista de campos é fechada e que nada liga a lista às estatísticas anônimas.
 */

const DIR = new URL("../docs/api/agency-directory/", import.meta.url);
const EXAMPLES = new URL("examples/", DIR);
const readJson = (url: URL) => JSON.parse(readFileSync(url, "utf8"));
const example = (name: string) => readJson(new URL(`${name}.json`, EXAMPLES));
const DOCUMENTS = Object.keys(DIRECTORY_DOCUMENTS) as DirectoryDocument[];
const files = readdirSync(EXAMPLES).filter((file) => file.endsWith(".json"));

/** O documento de cada exemplo é o prefixo do nome do arquivo. */
function documentOf(file: string): DirectoryDocument {
  const name = DOCUMENTS.find((doc) => file === `${doc}.json` || file.startsWith(`${doc}-`));
  if (!name) throw new Error(`exemplo sem documento conhecido: ${file}`);
  return name;
}

const check = (name: DirectoryDocument, value: unknown) =>
  Value.Check(DIRECTORY_DOCUMENTS[name].schema, value);

describe("JSON Schema da lista de imobiliárias", () => {
  it.each(DOCUMENTS)("%s está em dia com o código (npm run agency-directory:schema)", (name) => {
    const published = readJson(new URL(directorySchemaFile(name), DIR));
    expect(published).toEqual(JSON.parse(JSON.stringify(directoryJsonSchema(name))));
  });
});

describe("exemplos do guia", () => {
  it("há ao menos um exemplo de cada documento, e um de cada situação", () => {
    expect(new Set(files.map(documentOf))).toEqual(new Set(DOCUMENTS));
    const statuses = files
      .filter((file) => documentOf(file) === "directory-status")
      .map((file) => readJson(new URL(file, EXAMPLES)).status);
    expect(new Set(statuses)).toEqual(new Set(DIRECTORY_STATUSES));
  });

  it.each(files)("%s segue o schema", (file) => {
    const value = readJson(new URL(file, EXAMPLES));
    expect([...Value.Errors(DIRECTORY_DOCUMENTS[documentOf(file)].schema, value)]).toEqual([]);
  });

  it("todo bloco JSON do guia é um dos exemplos, e cada documento aparece no guia", () => {
    const guide = readFileSync(new URL("README.md", DIR), "utf8");
    const blocks = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) =>
      JSON.parse(m[1] ?? ""),
    );
    const examples = files.map((file) => readJson(new URL(file, EXAMPLES)));
    for (const block of blocks) expect(examples).toContainEqual(block);
    for (const name of DOCUMENTS) expect(blocks.some((block) => check(name, block))).toBe(true);
  });
});

describe("lista fechada de campos", () => {
  it("o documento do site tem só os campos previstos", () => {
    const profile = DIRECTORY_DOCUMENTS["agency-profile"].schema;
    expect(Object.keys(profile.properties).sort()).toEqual([
      "cities",
      "creci",
      "name",
      "site",
      "version",
    ]);
    expect(Object.keys(profile.properties.cities.items.properties).sort()).toEqual([
      "ibgeCode",
      "name",
      "state",
    ]);
  });

  it("o aviso leva só a versão do contrato e o endereço do site", () => {
    const notice = DIRECTORY_DOCUMENTS["directory-notice"].schema;
    expect(Object.keys(notice.properties).sort()).toEqual(["site", "version"]);
  });

  it.each([
    ["whatsapp", "5500900000000"],
    ["phone", "550030000000"],
    ["email", "contato@exemplo.test"],
    ["appVersion", "1.4.0"],
    ["publishedOffers", "11-50"],
    ["installationId", "3f1c2a9e-7b4d-4e8a-9c0f-5a6b7c8d9e0f"],
  ])("recusa %s em todos os documentos", (field, value) => {
    for (const file of files) {
      const name = documentOf(file);
      const document = readJson(new URL(file, EXAMPLES));
      expect(check(name, { ...document, [field]: value })).toBe(false);
    }
  });

  it("recusa campo a mais dentro do município", () => {
    const profile = example("agency-profile");
    profile.cities[0].offers = 12;
    expect(check("agency-profile", profile)).toBe(false);
  });
});

describe("o que os esquemas recusam", () => {
  it.each([
    "http://www.imobiliaria.exemplo.test",
    "https://www.imobiliaria.exemplo.test/",
    "https://www.imobiliaria.exemplo.test/imoveis",
    "https://www.imobiliaria.exemplo.test?x=1",
    "https://www.imobiliaria.exemplo.test:8443",
    "https://usuario:senha@www.imobiliaria.exemplo.test",
    "https://WWW.imobiliaria.exemplo.test",
    "https://localhost",
    "https://127.0.0.1",
    "https://[::1]",
  ])("endereço %s", (site) => {
    for (const name of ["agency-profile", "directory-notice"] as const) {
      expect(check(name, { ...example(name), site })).toBe(false);
    }
  });

  it("nome, CRECI ou municípios ausentes, vazios, longos ou com quebra de linha", () => {
    const profile = example("agency-profile");
    for (const field of ["name", "creci", "cities"]) {
      const { [field]: _removed, ...rest } = profile;
      expect(check("agency-profile", rest)).toBe(false);
    }
    for (const name of ["", " ", "Duas\nlinhas", "x".repeat(AGENCY_NAME_MAX + 1)]) {
      expect(check("agency-profile", { ...profile, name })).toBe(false);
    }
    for (const creci of ["", "x".repeat(AGENCY_CRECI_MAX + 1)]) {
      expect(check("agency-profile", { ...profile, creci })).toBe(false);
    }
    expect(check("agency-profile", { ...profile, cities: [] })).toBe(false);
    const cities = Array.from({ length: AGENCY_MAX_CITIES + 1 }, (_, i) => ({
      ...profile.cities[0],
      ibgeCode: 2900000 + i,
    }));
    expect(check("agency-profile", { ...profile, cities })).toBe(false);
    expect(check("agency-profile", { ...profile, cities: cities.slice(1) })).toBe(true);
  });

  it("município por nome solto, UF inexistente, outra versão e situação desconhecida", () => {
    const profile = example("agency-profile");
    expect(check("agency-profile", { ...profile, cities: ["Porto Seguro"] })).toBe(false);
    const city = { ...profile.cities[0], state: "XX" };
    expect(check("agency-profile", { ...profile, cities: [city] })).toBe(false);
    expect(check("agency-profile", { ...profile, version: "2" })).toBe(false);
    const status = example("directory-status-listed");
    expect(check("directory-status", { ...status, status: "paused" })).toBe(false);
  });
});

describe("separação e limites", () => {
  it("os limites são os da identidade do site", () => {
    expect([AGENCY_NAME_MAX, AGENCY_CRECI_MAX, AGENCY_MAX_CITIES]).toEqual([
      NAME_MAX,
      CRECI_MAX,
      MAX_CITIES,
    ]);
  });

  it("o endereço não é o da descoberta do marketplace", () => {
    expect(AGENCY_PROFILE_PATH).not.toBe(MARKETPLACE_DISCOVERY_PATH);
  });

  it("a lista e as estatísticas não se importam nem têm campo em comum além da versão", () => {
    for (const [dir, other] of [
      ["agency-directory", "install-stats"],
      ["install-stats", "agency-directory"],
    ]) {
      const base = new URL(`../src/${dir}/`, import.meta.url);
      for (const file of readdirSync(base)) {
        const imports = readFileSync(new URL(file, base), "utf8").match(/from "[^"]+"/g) ?? [];
        expect(imports.filter((line) => line.includes(`/${other}/`))).toEqual([]);
      }
    }
    const stats = Object.keys(InstallStats.properties);
    const shared = new Set(
      DOCUMENTS.flatMap((name) => Object.keys(DIRECTORY_DOCUMENTS[name].schema.properties)).filter(
        (field) => stats.includes(field),
      ),
    );
    expect([...shared]).toEqual(["version"]);
  });
});
