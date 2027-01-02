import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Value } from "typebox/value";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { findProperty } from "../src/catalog/catalog.js";
import {
  AREA_MAX,
  ATTRIBUTE_LABEL_MAX,
  ATTRIBUTE_LABEL_MIN,
  ATTRIBUTE_NUMBER_MAX,
  ATTRIBUTE_TEXT_MAX,
  ATTRIBUTE_UNIT_MAX,
  COUNT_MAX,
  DESCRIPTION_MAX,
  REFERENCE_MAX,
  SEO_DESCRIPTION_MAX,
  SEO_TITLE_MAX,
  TITLE_MAX,
  TITLE_MIN,
} from "../src/catalog/forms.js";
import { MEDIA_URL_MAX } from "../src/catalog/media-links.js";
import {
  conditionsFor,
  MAX_ATTRIBUTES_PER_TYPE,
  MAX_GUESTS,
  MAX_MIN_NIGHTS,
  MAX_PRICE_CENTS,
  OFFER_PURPOSES,
  PROPERTY_SUBTYPE_DEFAULTS,
  PROPERTY_SUBTYPE_LABELS,
  PROPERTY_SUBTYPES,
  PROPERTY_TYPES,
  SEASONAL_RULES_MAX,
} from "../src/catalog/model.js";
import {
  NEIGHBORHOOD_DESCRIPTION_MAX,
  NEIGHBORHOOD_NAME_MAX,
} from "../src/catalog/neighborhoods.js";
import { listPhotos, MAX_PHOTO_BYTES, MAX_PHOTOS_PER_PROPERTY } from "../src/catalog/photos.js";
import { offers, properties } from "../src/db/schema.js";
import { MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE } from "../src/media/images.js";
import { createStorage } from "../src/media/storage.js";
import {
  DATA_ENTRY,
  ExportData,
  ExportManifest,
  type ExportOffer,
  type ExportProperty,
  MANIFEST_ENTRY,
} from "../src/portability/format.js";
import { importArchive } from "../src/portability/import.js";
import { writeZip, type ZipInput } from "../src/portability/zip.js";
import {
  MAX_TEAM_MEMBERS,
  MEMBER_CRECI_MAX,
  MEMBER_NAME_MAX,
  MEMBER_ROLE_MAX,
} from "../src/site/team.js";
import { createTestApp, resetCatalogData } from "./helpers.js";

/**
 * Contrato do ZIP para quem converte dados de outro sistema (#629): as tabelas
 * de docs/api/site-export/README.md seguem o código, e o exemplo publicado entra
 * num site vazio. Se uma tabela falhar, mude o guia junto com o código.
 */

const DOCS = new URL("../docs/api/site-export/", import.meta.url);
const EXAMPLE = new URL("examples/minimal/", DOCS);
const guide = readFileSync(new URL("README.md", DOCS), "utf8");

/** Linhas da primeira tabela depois do título, sem o cabeçalho. */
function table(heading: string): string[][] {
  const start = guide.indexOf(`\n${heading}\n`);
  if (start < 0) throw new Error(`Título ausente no guia: ${heading}`);
  const lines = guide.slice(start + heading.length + 2).split("\n");
  const first = lines.findIndex((line) => line.startsWith("|"));
  const length = lines.slice(first).findIndex((line) => !line.startsWith("|"));
  return lines.slice(first + 2, first + length).map((line) =>
    line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim()),
  );
}

const n = (value: number) => value.toLocaleString("pt-BR", { useGrouping: "always" });
const code = (value: string) => `\`${value}\``;

describe("guia para montar o pacote a partir de outro sistema", () => {
  it("lista os subtipos de cada tipo e o padrão, como no código", () => {
    expect(table("### Tipos e subtipos")).toEqual(
      PROPERTY_TYPES.map((type) => {
        const fallback = PROPERTY_SUBTYPE_DEFAULTS[type];
        return [
          code(type),
          PROPERTY_SUBTYPES[type]
            .map((subtype) => `${code(subtype)} (${PROPERTY_SUBTYPE_LABELS[subtype]})`)
            .join(", "),
          fallback ? code(fallback) : "nenhum",
        ];
      }),
    );
  });

  it("lista os limites que a importação confere", () => {
    const property = "properties[]";
    const offer = "properties[].offers[]";
    expect(table("### Limites").map(([field, limit]) => [field, limit])).toEqual([
      [code(`${property}.title`), `${TITLE_MIN} a ${n(TITLE_MAX)} caracteres`],
      [code(`${property}.description`), `até ${n(DESCRIPTION_MAX)} caracteres`],
      [code(`${property}.seoTitle`), `até ${n(SEO_TITLE_MAX)} caracteres`],
      [code(`${property}.seoDescription`), `até ${n(SEO_DESCRIPTION_MAX)} caracteres`],
      [
        `${code(`${property}.bedrooms`)}, \`bathrooms\`, \`parkingSpaces\``,
        `inteiro de 0 a ${n(COUNT_MAX)}`,
      ],
      [
        `${code(`${property}.builtArea`)}, \`landArea\``,
        `0 a ${n(AREA_MAX)} m², arredondada para uma casa decimal`,
      ],
      [
        `${code(`${property}.videoUrl`)}, \`tourUrl\``,
        `endereço \`https\` de até ${n(MEDIA_URL_MAX)} caracteres`,
      ],
      [code(`${property}.location.reference`), `até ${n(REFERENCE_MAX)} caracteres`],
      [code(`${property}.photos`), `até ${n(MAX_PHOTOS_PER_PROPERTY)} fotos`],
      [
        `${code(`${offer}.priceCents`)}, \`condoFeeCents\`, \`iptuCents\`, \`cleaningFeeCents\``,
        `inteiro de 0 a ${n(MAX_PRICE_CENTS)} centavos`,
      ],
      [code(`${offer}.maxGuests`), `inteiro de 1 a ${n(MAX_GUESTS)}`],
      [code(`${offer}.minNights`), `inteiro de 1 a ${n(MAX_MIN_NIGHTS)}`],
      [code(`${offer}.seasonalRules`), `até ${n(SEASONAL_RULES_MAX)} caracteres`],
      [
        `${code(`${property}.attributeValues[].value`)} (texto)`,
        `1 a ${n(ATTRIBUTE_TEXT_MAX)} caracteres`,
      ],
      [
        `${code(`${property}.attributeValues[].value`)} (número)`,
        `inteiro de 0 a ${n(ATTRIBUTE_NUMBER_MAX)}`,
      ],
      [code("attributes[]"), `até ${n(MAX_ATTRIBUTES_PER_TYPE)} por tipo de imóvel`],
      [code("attributes[].label"), `${ATTRIBUTE_LABEL_MIN} a ${n(ATTRIBUTE_LABEL_MAX)} caracteres`],
      [code("attributes[].unit"), `até ${n(ATTRIBUTE_UNIT_MAX)} caracteres`],
      [code("neighborhoods[].name"), `1 a ${n(NEIGHBORHOOD_NAME_MAX)} caracteres`],
      [code("neighborhoods[].description"), `até ${n(NEIGHBORHOOD_DESCRIPTION_MAX)} caracteres`],
      [code("team[]"), `até ${n(MAX_TEAM_MEMBERS)} pessoas`],
      [code("team[].name"), `1 a ${n(MEMBER_NAME_MAX)} caracteres`],
      [code("team[].role"), `até ${n(MEMBER_ROLE_MAX)} caracteres`],
      [code("team[].creci"), `até ${n(MEMBER_CRECI_MAX)} caracteres`],
      [
        code("media/*"),
        `até ${MAX_PHOTO_BYTES / (1024 * 1024)} MB, ${n(MAX_IMAGE_SIDE)} pixels por lado e ${n(MAX_IMAGE_PIXELS)} pixels no total`,
      ],
    ]);
  });

  it("lista as condições de cada finalidade", () => {
    expect(table("#### Condições por finalidade")).toEqual(
      OFFER_PURPOSES.map((purpose) => [code(purpose), conditionsFor(purpose).map(code).join(", ")]),
    );
  });
});

/** UUID versão 5 (RFC 9562): SHA-1 do espaço de nomes com o nome. */
function uuidV5(namespace: string, name: string): string {
  const hash = createHash("sha1")
    .update(Buffer.from(namespace.replaceAll("-", ""), "hex"))
    .update(name, "utf8")
    .digest()
    .subarray(0, 16);
  hash.writeUInt8((hash.readUInt8(6) & 0x0f) | 0x50, 6);
  hash.writeUInt8((hash.readUInt8(8) & 0x3f) | 0x80, 8);
  return hash.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

const readExample = (name: string) => readFileSync(new URL(name, EXAMPLE));
const exampleData = (): ExportData => JSON.parse(readExample(DATA_ENTRY).toString("utf8"));

/** O exemplo publicado, com o data.json trocado quando `data` vem. */
function exampleEntries(data?: ExportData): ZipInput[] {
  return [
    { name: MANIFEST_ENTRY, data: readExample(MANIFEST_ENTRY) },
    { name: DATA_ENTRY, data: data ? Buffer.from(JSON.stringify(data)) : readExample(DATA_ENTRY) },
    ...readdirSync(new URL("media/", EXAMPLE)).map((name) => ({
      name: `media/${name}`,
      data: readExample(`media/${name}`),
    })),
  ];
}

describe("exemplo publicado", async () => {
  const { app, config, db } = await createTestApp();
  const storage = createStorage(config);
  const folder = mkdtempSync(join(tmpdir(), "imobiliaria-aberta-teste-exemplo-"));
  afterAll(async () => {
    await app.close();
    rmSync(folder, { recursive: true, force: true });
  });
  beforeEach(() => resetCatalogData(db));

  async function importExample(data?: ExportData) {
    const parts: Buffer[] = [];
    for await (const part of writeZip(exampleEntries(data))) parts.push(part);
    const path = join(folder, "pacote.zip");
    writeFileSync(path, Buffer.concat(parts));
    return importArchive(db, storage, path, { replaceIdentity: false });
  }

  /** O exemplo com o imóvel e a oferta mudados. */
  function changed(property: Partial<ExportProperty>, offer: Partial<ExportOffer> = {}) {
    const data = exampleData();
    const [base] = data.properties;
    const [baseOffer] = base?.offers ?? [];
    if (!base || !baseOffer) throw new Error("exemplo sem imóvel ou sem oferta");
    data.properties = [{ ...base, offers: [{ ...baseOffer, ...offer }], ...property }];
    return data;
  }

  it("segue o schema, com as contagens certas e toda oferta em rascunho", () => {
    const manifest = JSON.parse(readExample(MANIFEST_ENTRY).toString("utf8"));
    const data = exampleData();
    expect([...Value.Errors(ExportManifest, manifest)]).toEqual([]);
    expect([...Value.Errors(ExportData, data)]).toEqual([]);
    expect(manifest.counts).toEqual({
      properties: 1,
      offers: 1,
      photos: 1,
      team: 0,
      neighborhoods: 1,
      attributes: 0,
    });
    expect(data.properties[0]?.offers.map((offer) => offer.status)).toEqual(["draft"]);
  });

  it("os identificadores do guia e do exemplo saem do código de origem", () => {
    const rows = table("### Identificadores sempre iguais").map((row) =>
      row.map((cell) => cell.replaceAll("`", "")),
    );
    const [origin, ...records] = rows;
    const namespace = uuidV5("6ba7b811-9dad-11d1-80b4-00c04fd430c8", origin?.[1] ?? "");
    expect(origin?.[2]).toBe(namespace);
    for (const [, name = "", id] of records) expect(id).toBe(uuidV5(namespace, name));
    const data = exampleData();
    const property = data.properties[0];
    expect(records.map(([, , id]) => id)).toEqual([
      property?.id,
      property?.offers[0]?.id,
      property?.photos[0]?.file.replace(/^media\/|\.png$/g, ""),
      data.neighborhoods[0]?.id,
    ]);
  });

  it("entra num site vazio em rascunho, e importar de novo não duplica", async () => {
    const report = await importExample();
    expect(report.skipped).toEqual([]);
    expect(report).toMatchObject({
      identity: "absent",
      properties: { added: 1, existing: 0 },
      neighborhoods: { added: 1, matched: 0 },
      offers: 1,
      photos: 1,
    });
    const id = exampleData().properties[0]?.id ?? "";
    const imported = await findProperty(db, id);
    expect(imported?.area?.name).toBe("Centro");
    expect(imported?.offers.map((offer) => offer.status)).toEqual(["draft"]);
    expect(await listPhotos(db, id)).toMatchObject([{ width: 1200, height: 900 }]);

    const again = await importExample();
    expect(again).toMatchObject({
      properties: { added: 0, existing: 1 },
      neighborhoods: { added: 0, matched: 1 },
      offers: 0,
      photos: 0,
    });
    expect(again.skipped.map((issue) => issue.reason)).toEqual([
      "já existe neste site; não foi alterado.",
    ]);
    expect(await db.select().from(properties)).toHaveLength(1);
    expect(await db.select().from(offers)).toHaveLength(1);
  });

  it("aceita os valores no limite documentado", async () => {
    const report = await importExample(
      changed(
        {
          title: "a".repeat(TITLE_MAX),
          description: "a".repeat(DESCRIPTION_MAX),
          seoTitle: "a".repeat(SEO_TITLE_MAX),
          seoDescription: "a".repeat(SEO_DESCRIPTION_MAX),
          bedrooms: COUNT_MAX,
          landArea: AREA_MAX,
        },
        { priceCents: MAX_PRICE_CENTS },
      ),
    );
    expect(report.skipped).toEqual([]);
    expect(report).toMatchObject({ properties: { added: 1 }, offers: 1 });
  });

  const location = (change: Partial<ExportProperty["location"]>) => {
    const base = exampleData().properties[0]?.location;
    if (!base) throw new Error("exemplo sem localização");
    return { location: { ...base, ...change } };
  };

  it.each<[string, Partial<ExportProperty>, string]>([
    ["título longo", { title: "a".repeat(TITLE_MAX + 1) }, "o título precisa ter"],
    ["subtipo de outro tipo", { subtype: "loft" }, "o subtipo não é do tipo do imóvel."],
    ["latitude sozinha", location({ latitude: "-16.449800" }), "a latitude e a longitude"],
    [
      "coordenada com mais de 6 casas",
      location({ latitude: "-16.4498001", longitude: "-39.064700" }),
      "a latitude e a longitude",
    ],
    ["CEP com hífen", location({ postalCode: "45810-000" }), "o CEP precisa ter 8 dígitos."],
    ["município fora da lista", location({ cityCode: 9999999 }), "o município não está na lista"],
  ])("pula o imóvel que foge das regras: %s", async (_name, property, reason) => {
    const report = await importExample(changed(property));
    expect(report.properties.added).toBe(0);
    expect(report.skipped).toEqual([
      { subject: expect.any(String), reason: expect.stringContaining(reason) },
    ]);
  });

  it("na segunda oferta da mesma finalidade, só a primeira entra", async () => {
    const data = exampleData();
    const [first] = data.properties[0]?.offers ?? [];
    if (!first) throw new Error("exemplo sem oferta");
    const second = { ...first, id: "11111111-1111-4111-8111-111111111111" };
    const report = await importExample(changed({ offers: [first, second] }));
    expect(report).toMatchObject({ properties: { added: 1 }, offers: 1 });
    expect(report.skipped.map((issue) => issue.reason)).toEqual([
      "o imóvel já tem uma oferta com essa finalidade.",
    ]);
  });
});
