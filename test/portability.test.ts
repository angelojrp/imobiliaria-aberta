import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { Value } from "typebox/value";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createAttribute,
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { noConditions } from "../src/catalog/model.js";
import { addOldSlugs, currentNeighborhoodSlug } from "../src/catalog/neighborhoods.js";
import { addPhotos, listPhotos, setPhotoFocus } from "../src/catalog/photos.js";
import { editContactList, listStoredContactLists } from "../src/contacts/funnels.js";
import {
  appSettings,
  contacts,
  demands,
  offerAvailabilityChecks,
  offers,
  partnerships,
  properties,
  propertyAttributeValues,
  teamMembers,
  terms,
} from "../src/db/schema.js";
import { createDemand, setDemandStatus } from "../src/demands/demands.js";
import type { DemandInput } from "../src/demands/forms.js";
import { purgeExpiredDemands } from "../src/demands/retention.js";
import { sanitizeImage } from "../src/media/images.js";
import { createStorage, type MediaStorage } from "../src/media/storage.js";
import { PHOTO_VARIANTS, variantKey } from "../src/media/variants.js";
import { importTemplate, listStoredTemplates } from "../src/messages/templates.js";
import type { PartnerData } from "../src/partners/model.js";
import { findPartner, savePartner } from "../src/partners/partners.js";
import { exportFileName } from "../src/portability/export.js";
import {
  DATA_ENTRY,
  EXPORT_FORMAT,
  ExportData,
  ExportManifest,
  type ExportTerm,
  exportJsonSchema,
  LEGACY_EXPORT_FORMAT,
  MANIFEST_ENTRY,
} from "../src/portability/format.js";
import { writeZip, ZipError, type ZipInput, ZipReader } from "../src/portability/zip.js";
import { syncRetention } from "../src/retention/settings.js";
import {
  identityRows,
  loadSiteIdentity,
  replaceSiteImage,
  SITE_KEYS,
  saveSiteProfile,
} from "../src/site/settings.js";
import { createMember, listTeam, setMemberPhoto } from "../src/site/team.js";
import { addOwnerTerm, publishTerm, putTermInForce, termInForce } from "../src/terms/terms.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { JPEG, PNG, patternPng, SVG } from "./fixtures/images.js";
import { multipart } from "./fixtures/multipart.js";
import { createTestApp, resetAuthData, resetCatalogData, seedNeighborhood } from "./helpers.js";

const demandInput: DemandInput = {
  purpose: "sale",
  propertyType: "house",
  cityCode: 2925303,
  neighborhoodId: null,
  minPriceCents: 30_000_000,
  maxPriceCents: 50_000_000,
  minBedrooms: null,
  minParkingSpaces: null,
  minArea: null,
  clientName: "Cliente Exemplo",
  clientContact: "(73) 99999-0002",
  notes: "Quer quintal.",
  visibility: "private",
};

const PARTNER: PartnerData = {
  name: "Paulo Parceiro",
  creci: "00002-F",
  phone: "5573999990003",
  shareBp: 3350,
  notes: "Ele acompanha as visitas.",
};

const scratch = () => mkdtempSync(join(tmpdir(), "imobiliaria-aberta-teste-zip-"));

async function zipBuffer(entries: ZipInput[]): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of writeZip(entries)) parts.push(part);
  return Buffer.concat(parts);
}

async function openZip(data: Buffer): Promise<ZipReader> {
  const path = join(scratch(), "pacote.zip");
  writeFileSync(path, data);
  return ZipReader.open(path);
}

async function image(data: Buffer) {
  const result = await sanitizeImage(data);
  if (!result.ok) throw new Error("imagem de teste recusada");
  return result;
}

describe("ZIP da exportação", () => {
  it("lê de volta o que escreveu, armazenado e comprimido", async () => {
    const text = Buffer.from("á".repeat(10_000));
    const zip = await openZip(
      await zipBuffer([
        { name: "media/foto.jpg", data: JPEG },
        { name: "data.json", data: text, compress: true },
      ]),
    );
    expect([...zip.entries.keys()]).toEqual(["media/foto.jpg", "data.json"]);
    expect(zip.entries.get("data.json")?.compressedSize).toBeLessThan(text.length);
    expect(await zip.read("media/foto.jpg", 1024 * 1024)).toEqual(JPEG);
    expect(await zip.read("data.json", 1024 * 1024)).toEqual(text);
    expect(await zip.read("outro.json", 1024)).toBeNull();
    await zip.close();
  });

  it("não descompacta além do limite (zip bomb)", async () => {
    const zip = await openZip(
      await zipBuffer([{ name: "data.json", data: Buffer.alloc(5_000_000), compress: true }]),
    );
    expect(zip.entries.get("data.json")?.compressedSize).toBeLessThan(10_000);
    await expect(zip.read("data.json", 1_000_000)).rejects.toThrow(ZipError);
    await zip.close();
  });

  it("recusa um tamanho declarado falso e um CRC errado", async () => {
    const good = await zipBuffer([{ name: "a.txt", data: Buffer.from("conteúdo") }]);
    // Tamanho declarado menor que o real no diretório central: a leitura confere.
    const lying = Buffer.from(good);
    const central = lying.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    lying.writeUInt32LE(3, central + 24);
    const zip = await openZip(lying);
    await expect(zip.read("a.txt", 1024)).rejects.toThrow(ZipError);
    await zip.close();
    const corrupt = Buffer.from(good);
    const at = 30 + "a.txt".length;
    corrupt.writeUInt8((corrupt.readUInt8(at) ^ 0xff) & 0xff, at);
    const other = await openZip(corrupt);
    await expect(other.read("a.txt", 1024)).rejects.toThrow(ZipError);
    await other.close();
  });

  it("recusa o que não é ZIP", async () => {
    await expect(openZip(Buffer.from("não sou um zip"))).rejects.toThrow(ZipError);
  });
});

describe("formato da exportação", () => {
  it("o nome do arquivo usa o dia de Brasília", () => {
    expect(exportFileName(new Date("2026-12-04T01:30:00Z"))).toBe("exportacao-2026-12-03.zip");
  });

  it("o JSON Schema de docs/api está em dia com o código (npm run export:schema)", () => {
    const published = readFileSync(
      new URL("../docs/api/site-export/site-export-v1.schema.json", import.meta.url),
      "utf8",
    );
    expect(JSON.parse(published)).toEqual(JSON.parse(JSON.stringify(exportJsonSchema())));
  });
});

const PORTO_SEGURO = 2925303;

const propertyInput = (overrides: Partial<PropertyInput> = {}): PropertyInput => ({
  type: "house",
  subtype: "sobrado",
  title: "Casa com quintal perto da praia",
  description: "Casa fictícia para teste, com três quartos e quintal.",
  seoTitle: "",
  seoDescription: "",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120.5,
  landArea: 300,
  cityCode: PORTO_SEGURO,
  city: "",
  neighborhoodId: null,
  reference: "Rua Exemplo, 100",
  postalCode: "45810000",
  latitude: "-16.449800",
  longitude: "-39.064700",
  locationPrecision: "neighborhood",
  ...overrides,
});

describe("exportação e importação dos dados do site", async () => {
  const source = await createTestApp();
  const target = await createTestApp();
  const { db } = source;
  const sourceStorage = createStorage(source.config);
  const targetStorage = createStorage(target.config);
  let users: SeededUsers;
  afterAll(async () => {
    // close() espera as tarefas em segundo plano (onClose).
    await source.app.close();
    await target.app.close();
  });

  async function install(name: string) {
    await resetCatalogData(db);
    await resetAuthData(db);
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values(identityRows({ name, city: "Porto Seguro", color: "#1f5f8b" }));
  }

  beforeEach(async () => {
    await target.app.backgroundTasks.settled();
    source.mailer.messages.length = 0;
    target.mailer.messages.length = 0;
    await install("Imobiliária Exemplo");
  });

  /** Site de origem com tudo o que a exportação leva. */
  async function seedSource(storage: MediaStorage) {
    await saveSiteProfile(db, {
      name: "Imobiliária Exemplo",
      cities: ["Porto Seguro", "Arraial d'Ajuda"],
      color: "#2a6f4e",
      whatsapp: "5573999990000",
      social: { instagram: "https://instagram.com/imobiliaria.exemplo" },
      tagline: "Casas e terrenos no litoral",
      email: "contato@imobiliaria-exemplo.test",
      phone: undefined,
      address: undefined,
      hours: undefined,
      appearance: "clara",
      theme: "tema-exemplo",
      defaultState: "BA",
      replyDeadline: undefined,
    });
    await replaceSiteImage(db, storage, "logo", await image(PNG));
    const memberId = await createMember(db, {
      name: "Ana Exemplo",
      role: "Vendas",
      creci: "00001-F",
      whatsapp: "5573999990001",
      instagram: null,
      isPublic: true,
    });
    if (!memberId) throw new Error("sem pessoa");
    await setMemberPhoto(db, storage, memberId, await image(JPEG));
    const centro = await seedNeighborhood(db, "Centro", { description: "Perto de tudo." });
    await addOldSlugs(db, centro, ["centro-antigo"]);
    const floors = await createAttribute(db, {
      propertyType: "house",
      label: "Andares",
      valueType: "number",
      unit: "",
      isPublic: true,
    });
    const view = await createAttribute(db, {
      propertyType: "house",
      label: "Vista",
      valueType: "text",
      unit: "",
      isPublic: false,
    });
    const propertyId = await createListing(
      db,
      propertyInput({
        neighborhoodId: centro,
        videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        tourUrl: "https://tour.exemplo.test/casa-com-quintal",
      }),
      {
        purpose: "sale",
        priceCents: 45_000_000,
        terms: {
          condoFeeCents: null,
          iptuCents: 120_000,
          iptuPeriod: "year",
          conditions: {
            acceptsFinancing: true,
            acceptsFgts: true,
            acceptsExchange: false,
            acceptsPets: false,
            furnished: false,
            suretyInsurance: false,
            securityDeposit: false,
            documentsOk: true,
          },
        },
      },
      { userId: users.owner.id },
    );
    await addOffer(db, propertyId, { purpose: "rent", priceCents: 350_000 });
    const listing = await findProperty(db, propertyId);
    const sale = listing?.offers.find((offer) => offer.purpose === "sale");
    if (!sale) throw new Error("sem oferta");
    await publishOffer(db, propertyId, sale.id);
    const updatedAt = new Date();
    await db.insert(propertyAttributeValues).values([
      { propertyId, attributeId: floors, numberValue: 2, updatedAt },
      { propertyId, attributeId: view, textValue: "Mar", updatedAt },
    ]);
    await addPhotos(db, storage, propertyId, [await image(JPEG), await image(PNG)]);
    await setResponsibleMember(db, propertyId, memberId);
    const draft = await createListing(
      db,
      propertyInput({ title: "Terreno em rascunho", type: "land", subtype: null }),
      { purpose: "sale", priceCents: 9_000_000 },
    );
    // Demandas (#28): uma com bairro, encerrada e marcada para o marketplace; outra privada.
    const actor = { userId: users.owner.id, role: "owner" as const, memberId: null };
    const demandWithArea = await createDemand(db, actor, {
      ...demandInput,
      neighborhoodId: centro,
      visibility: "marketplace",
      minBedrooms: 3,
      minParkingSpaces: 1,
      minArea: 90.5,
    });
    await setDemandStatus(db, actor, demandWithArea, "closed");
    const privateDemand = await createDemand(db, actor, {
      ...demandInput,
      purpose: "rent",
      propertyType: null,
      minPriceCents: null,
      maxPriceCents: 300_000,
    });
    return { propertyId, draft, memberId, saleId: sale.id, demandWithArea, privateDemand };
  }

  async function exportFrom(jar: CookieJar) {
    const response = await browse(source.app, jar, { url: "/painel/dados/exportar" });
    expect(response.statusCode).toBe(200);
    return response;
  }

  async function postImport(
    app: typeof target.app,
    jar: CookieJar,
    data: Buffer,
    fields: Record<string, string> = { identidade: "1" },
  ) {
    const csrf = await csrfToken(app, jar, "/painel/dados");
    const body = multipart({ _csrf: csrf, ...fields }, [
      { field: "pacote", filename: "exportacao.zip", data, type: "application/zip" },
    ]);
    const response = await app.inject({
      method: "POST",
      url: "/painel/dados/importar",
      headers: { cookie: jar.header(), "content-type": body.contentType },
      payload: body.payload,
    });
    jar.store(response);
    return response;
  }

  /** "Outra instalação": banco vazio, outro dono, outra pasta de fotos. */
  async function freshTarget() {
    await install("Site Novo Exemplo");
    return loginWithLink(target.app, target.mailer, users.owner.email);
  }

  const leftovers = () =>
    readdirSync(tmpdir()).filter((name) => name.startsWith("imobiliaria-aberta-envio-"));

  it("leva um conjunto fictício para outra instalação com os dados previstos", async () => {
    const seeded = await seedSource(sourceStorage);
    // Oferta que o dono ocultou dos agentes de IA (#30): a escolha vai no pacote.
    await db.update(offers).set({ shareWithAgents: false }).where(eq(offers.id, seeded.saleId));
    // Modelos de mensagem (#494): o do site e o de uma pessoa da Equipe.
    await importTemplate(db, null, "follow_up", "Oi, {nome}!");
    await importTemplate(db, seeded.memberId, "after_visit", "E aí, {nome}?");
    // Etapas de um funil e motivos de perda mudados pelo dono (#491).
    await editContactList(db, "rent", { action: "add", label: "Análise de crédito" });
    await editContactList(db, "lost_reason", { action: "disable", code: "sold" });
    const lists = await listStoredContactLists(db);
    // Corretor parceiro (#528): o do imóvel vai; o de um contato fica.
    await savePartner(db, { kind: "property", id: seeded.propertyId }, PARTNER);
    const contactId = randomUUID();
    const now = new Date();
    await db.insert(contacts).values({
      id: contactId,
      offerId: seeded.saleId,
      kind: "visit",
      name: "Pessoa Exemplo",
      phone: "5573999990004",
      status: "new",
      createdAt: now,
      updatedAt: now,
    });
    const other = { ...PARTNER, name: "Parceiro Do Contato" };
    expect(await savePartner(db, { kind: "contact", id: contactId }, other)).toBe(true);
    const sourceJar = await loginWithLink(source.app, source.mailer, users.owner.email);
    const response = await exportFrom(sourceJar);
    expect(response.headers["content-type"]).toBe("application/zip");
    expect(response.headers["content-disposition"]).toMatch(
      /^attachment; filename="exportacao-\d{4}-\d{2}-\d{2}\.zip"$/,
    );
    expect(response.headers["cache-control"]).toBe("no-store");
    const archive = response.rawPayload;

    // O pacote segue o formato publicado e não leva acessos nem segredos.
    const zip = await openZip(archive);
    const manifest = JSON.parse(String(await zip.read(MANIFEST_ENTRY, 65_536)));
    const data = JSON.parse(String(await zip.read(DATA_ENTRY, 10_000_000)));
    expect(Value.Check(ExportManifest, manifest)).toBe(true);
    expect(Value.Check(ExportData, data)).toBe(true);
    expect(manifest).toMatchObject({
      format: EXPORT_FORMAT,
      version: "1.15",
      siteName: "Imobiliária Exemplo",
      counts: {
        properties: 2,
        offers: 3,
        photos: 2,
        team: 1,
        neighborhoods: 1,
        attributes: 2,
        demands: 2,
        terms: 13,
        messageTemplates: 2,
        contactLists: 2,
      },
    });
    expect([...zip.entries.keys()].filter((name) => name.startsWith("media/"))).toHaveLength(4);
    await zip.close();
    const text = archive.toString("latin1");
    expect(text).not.toContain(users.owner.email);
    expect(text).not.toContain(users.assistant.email);
    expect(JSON.stringify(data)).not.toContain("Parceiro Do Contato");

    // Outra instalação: outro dono, banco vazio e outra pasta de fotos.
    const jar = await freshTarget();
    // O prazo de retorno (#167) não vai no pacote: o do site de destino fica.
    await db
      .insert(appSettings)
      .values({ key: SITE_KEYS.replyDeadline, value: "em até duas horas" });
    const before = leftovers();
    const imported = await postImport(target.app, jar, archive);
    expect(imported.statusCode).toBe(200);
    expect(imported.body).toContain("Importação concluída sem nenhum registro ignorado.");
    expect(imported.body).toContain("2 imóveis importados, com 3 ofertas e 2 fotos.");
    expect(imported.body).toContain("Identidade do site substituída pela do arquivo.");
    // O tema não está instalado aqui (ADR-030): a escolha fica guardada, com o aviso.
    expect(imported.body).toContain("data-import-theme");
    expect(imported.body).toContain("O site do arquivo usa o tema <b>tema-exemplo</b>");
    expect(leftovers()).toEqual(before);

    const identity = await loadSiteIdentity(db, "");
    expect(identity).toMatchObject({
      name: "Imobiliária Exemplo",
      cities: ["Porto Seguro", "Arraial d'Ajuda"],
      color: "#2a6f4e",
      whatsapp: "5573999990000",
      social: { instagram: "https://instagram.com/imobiliaria.exemplo" },
      tagline: "Casas e terrenos no litoral",
      appearance: "clara",
      themeId: "tema-exemplo",
      defaultState: "BA",
      replyDeadline: "em até duas horas",
    });
    expect(identity.logo && (await targetStorage.get(identity.logo.key))).toBeTruthy();

    const [member] = await listTeam(db);
    expect(member).toMatchObject({ id: seeded.memberId, name: "Ana Exemplo", userId: null });
    expect(await listStoredTemplates(db)).toEqual([
      { situation: "follow_up", memberId: null, text: "Oi, {nome}!" },
      { situation: "after_visit", memberId: seeded.memberId, text: "E aí, {nome}?" },
    ]);
    expect(lists.map((item) => item.list)).toEqual(["rent", "lost_reason"]);
    expect(await listStoredContactLists(db)).toEqual(lists);
    expect(member?.photoKey && (await targetStorage.get(member.photoKey))).toBeTruthy();

    const property = await findProperty(db, seeded.propertyId);
    expect(property).toMatchObject({
      title: "Casa com quintal perto da praia",
      subtype: "sobrado",
      builtArea: 120.5,
      reference: "Rua Exemplo, 100",
      postalCode: "45810000",
      latitude: "-16.449800",
      locationPrecision: "neighborhood",
      responsibleMemberId: seeded.memberId,
      createdByUserId: null,
      // Vídeo e tour (#173) vêm desde a versão 1.2 do formato.
      videoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      tourUrl: "https://tour.exemplo.test/casa-com-quintal",
    });
    expect(property?.area?.name).toBe("Centro");
    // Só a parceria do imóvel vai no pacote (#528); a do contato e a da ficha, não.
    expect(await findPartner(db, { kind: "property", id: seeded.propertyId })).toEqual(PARTNER);
    expect(await db.select().from(partnerships)).toHaveLength(1);
    const sale = property?.offers.find((offer) => offer.id === seeded.saleId);
    expect(sale).toMatchObject({
      status: "published",
      priceCents: 45_000_000,
      iptuCents: 120_000,
      iptuPeriod: "year",
      acceptsFinancing: true,
      documentsOk: true,
      shareWithAgents: false,
    });
    expect(property?.offers.find((offer) => offer.purpose === "rent")?.status).toBe("draft");
    // A confirmação de disponibilidade entra no histórico do relatório ao
    // proprietário (#177), como a migração 0029 faz com as ofertas existentes.
    const checks = await db
      .select()
      .from(offerAvailabilityChecks)
      .where(eq(offerAvailabilityChecks.offerId, seeded.saleId));
    expect(checks).toHaveLength(1);
    const values = await db
      .select()
      .from(propertyAttributeValues)
      .where(eq(propertyAttributeValues.propertyId, seeded.propertyId));
    expect(values.map((row) => row.numberValue ?? row.textValue).sort()).toEqual([2, "Mar"]);
    const photos = await listPhotos(db, seeded.propertyId);
    expect(photos.map((photo) => photo.format)).toEqual(["jpeg", "png"]);
    for (const photo of photos) expect(await targetStorage.get(photo.storageKey)).toBeTruthy();
    // As versões reduzidas são geradas em segundo plano depois da importação (#388).
    await target.app.backgroundTasks.settled();
    for (const photo of photos) {
      for (const [name, spec] of Object.entries(PHOTO_VARIANTS)) {
        const key = variantKey(photo.storageKey, name, spec, photo.format);
        expect(await targetStorage.get(key), key).toBeTruthy();
      }
    }
    expect((await findProperty(db, seeded.draft))?.offers[0]?.status).toBe("draft");

    // O endereço antigo do bairro continua a levar ao atual (#274).
    expect(await currentNeighborhoodSlug(db, "centro-antigo")).toBe("centro");

    // As demandas entram com o bairro casado, o estado e a visibilidade, sem quem cadastrou.
    expect(imported.body).toContain("2 procuras importadas.");
    const [closed] = await db.select().from(demands).where(eq(demands.id, seeded.demandWithArea));
    expect(closed).toMatchObject({
      purpose: "sale",
      propertyType: "house",
      cityCode: 2925303,
      neighborhoodId: property?.neighborhoodId,
      minPriceCents: 30_000_000,
      maxPriceCents: 50_000_000,
      // Os dados do cliente ficam no site de origem (#574).
      clientName: "",
      clientContact: "",
      notes: "",
      graceUntil: null,
      visibility: "marketplace",
      status: "closed",
      createdByUserId: null,
      minBedrooms: 3,
      minParkingSpaces: 1,
      minArea: 90.5,
    });
    expect(closed?.closedAt).toBeInstanceOf(Date);
    const [open] = await db.select().from(demands).where(eq(demands.id, seeded.privateDemand));
    expect(open).toMatchObject({
      purpose: "rent",
      propertyType: null,
      neighborhoodId: null,
      minPriceCents: null,
      maxPriceCents: 300_000,
      visibility: "private",
      status: "active",
      closedAt: null,
      minBedrooms: null,
      minParkingSpaces: null,
      minArea: null,
    });

    // O anúncio continua no mesmo endereço.
    const page = await target.app.inject({ url: `/imoveis/${seeded.propertyId}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Casa com quintal perto da praia");
  });

  it("um pacote antigo, com os dados do cliente da procura, entra com o prazo e a carência (#574)", async () => {
    const seeded = await seedSource(sourceStorage);
    const sourceJar = await loginWithLink(source.app, source.mailer, users.owner.email);
    const zip = await openZip((await exportFrom(sourceJar)).rawPayload);
    const manifest = JSON.parse(String(await zip.read(MANIFEST_ENTRY, 65_536)));
    const data = JSON.parse(String(await zip.read(DATA_ENTRY, 10_000_000)));
    await zip.close();
    for (const demand of data.demands) {
      expect(demand).toMatchObject({ clientName: "", clientContact: "", notes: "" });
    }

    // Pacote da 1.13, com uma procura parada há dois anos e outra com a data no futuro.
    const now = new Date();
    const [old, future] = [seeded.privateDemand, seeded.demandWithArea];
    for (const demand of data.demands) {
      Object.assign(demand, {
        clientName: "Cliente Exemplo",
        clientContact: "(73) 99999-0002",
        notes: "Quer quintal",
        status: "active",
        closedAt: null,
        updatedAt: demand.id === old ? "2024-12-01T12:00:00.000Z" : "2099-01-01T12:00:00.000Z",
      });
    }
    const archive = await zipBuffer([
      { name: DATA_ENTRY, data: Buffer.from(JSON.stringify(data)) },
      { name: MANIFEST_ENTRY, data: Buffer.from(JSON.stringify({ ...manifest, version: "1.13" })) },
    ]);
    const jar = await freshTarget();
    await syncRetention(db, "contact", 12, now);
    expect((await postImport(target.app, jar, archive)).statusCode).toBe(200);

    const row = async (id: string) =>
      (await db.select().from(demands).where(eq(demands.id, id)))[0];
    expect(await row(old)).toMatchObject({
      clientName: "Cliente Exemplo",
      notes: "Quer quintal",
      retentionMonths: 12,
      updatedAt: new Date("2024-12-01T12:00:00.000Z"),
    });
    expect((await row(future))?.updatedAt.getTime()).toBeLessThanOrEqual(Date.now());
    const home = await browse(target.app, jar, { url: "/painel" });
    expect(home.body).toContain("1 procura antiga");

    const day = 24 * 60 * 60 * 1000;
    expect(await purgeExpiredDemands(db, new Date(now.getTime() + 29 * day))).toBe(0);
    expect(await purgeExpiredDemands(db, new Date(now.getTime() + 31 * day))).toBe(1);
    expect(await row(old)).toMatchObject({ clientName: "", notes: "", status: "closed" });
  });

  it("leva a temporada com a hospedagem e pula a publicada sem hóspedes (#241)", async () => {
    const id = await createListing(db, propertyInput({ title: "Casa de temporada" }), {
      purpose: "seasonal",
      priceCents: 50_000,
      terms: {
        condoFeeCents: null,
        iptuCents: null,
        iptuPeriod: "month",
        conditions: { ...noConditions(), acceptsPets: true },
        seasonal: {
          maxGuests: 8,
          minNights: 3,
          cleaningFeeCents: 20_000,
          rules: "Feriados: 4 noites.",
        },
      },
    });
    const offerId = (await findProperty(db, id))?.offers[0]?.id;
    if (!offerId) throw new Error("sem oferta");
    expect(await publishOffer(db, id, offerId)).toBe("changed");
    // Publicada sem hóspedes por fora do painel (pacote editado à mão, por exemplo).
    const bare = await createListing(db, propertyInput({ title: "Casa sem hóspedes" }), {
      purpose: "seasonal",
      priceCents: 40_000,
    });
    await db
      .update(offers)
      .set({ status: "published", publishedAt: new Date() })
      .where(eq(offers.propertyId, bare));

    const sourceJar = await loginWithLink(source.app, source.mailer, users.owner.email);
    const archive = (await exportFrom(sourceJar)).rawPayload;
    const zip = await openZip(archive);
    const data = JSON.parse(String(await zip.read(DATA_ENTRY, 10_000_000)));
    await zip.close();
    expect(Value.Check(ExportData, data)).toBe(true);
    const exported = data.properties.find((item: { id: string }) => item.id === id).offers[0];
    expect(exported).toMatchObject({
      purpose: "seasonal",
      priceCents: 50_000,
      maxGuests: 8,
      minNights: 3,
      cleaningFeeCents: 20_000,
      seasonalRules: "Feriados: 4 noites.",
    });

    const jar = await freshTarget();
    const imported = await postImport(target.app, jar, archive);
    expect(imported.statusCode).toBe(200);
    expect(imported.body).toContain(
      "a oferta de temporada publicada não tem o máximo de hóspedes.",
    );
    expect((await findProperty(db, id))?.offers[0]).toMatchObject({
      purpose: "seasonal",
      status: "published",
      maxGuests: 8,
      minNights: 3,
      cleaningFeeCents: 20_000,
      seasonalRules: "Feriados: 4 noites.",
      acceptsPets: true,
      condoFeeCents: null,
    });
    // O imóvel entra; a oferta recusada fica de fora.
    expect((await findProperty(db, bare))?.offers).toEqual([]);
    const page = await target.app.inject({ url: `/imoveis/${id}` });
    expect(page.body.replace(/\u00a0/g, " ")).toContain("R$ 500,00");
  });

  it("aceita um pacote sem a parceria e pula só a parceria inválida (#528)", async () => {
    const { propertyId } = await seedSource(sourceStorage);
    await savePartner(db, { kind: "property", id: propertyId }, PARTNER);
    const sourceJar = await loginWithLink(source.app, source.mailer, users.owner.email);
    const zip = await openZip((await exportFrom(sourceJar)).rawPayload);
    const manifest = JSON.parse(String(await zip.read(MANIFEST_ENTRY, 65_536)));
    const data = JSON.parse(String(await zip.read(DATA_ENTRY, 10_000_000)));
    await zip.close();
    const pack = (version: string, edit: (property: Record<string, unknown>) => unknown) =>
      zipBuffer([
        {
          name: DATA_ENTRY,
          data: Buffer.from(JSON.stringify({ ...data, properties: data.properties.map(edit) })),
        },
        { name: MANIFEST_ENTRY, data: Buffer.from(JSON.stringify({ ...manifest, version })) },
      ]);

    const old = await pack("1.9", ({ partner: _partner, ...property }) => property);
    const oldImport = await postImport(target.app, await freshTarget(), old);
    expect(oldImport.statusCode).toBe(200);
    expect(oldImport.body).toContain("2 imóveis importados");
    expect(oldImport.body).not.toContain("parceria");
    expect(await db.select().from(partnerships)).toHaveLength(0);

    // Recusada pela regra do painel (telefone) ou já pelo formato (percentual, tipo).
    for (const partner of [
      { ...PARTNER, phone: "123" },
      { ...PARTNER, shareBp: 10_001 },
      "Paulo Parceiro",
    ]) {
      const broken = await pack("1.10", (property) =>
        property.partner ? { ...property, partner } : property,
      );
      const brokenImport = await postImport(target.app, await freshTarget(), broken);
      expect(brokenImport.body).toContain("2 imóveis importados");
      expect(brokenImport.body).toContain("dados do corretor parceiro inválidos.");
      expect(await db.select().from(partnerships)).toHaveLength(0);
    }
  });

  it("leva e traz a escolha de não mostrar o preço, e um pacote sem ela mostra (#526)", async () => {
    const { propertyId, saleId } = await seedSource(sourceStorage);
    await db.update(offers).set({ hidePrice: true }).where(eq(offers.id, saleId));
    const saleOf = async () =>
      (await findProperty(db, propertyId))?.offers.find((offer) => offer.purpose === "sale");
    const priceCents = (await saleOf())?.priceCents;
    const sourceJar = await loginWithLink(source.app, source.mailer, users.owner.email);
    const archive = (await exportFrom(sourceJar)).rawPayload;
    const zip = await openZip(archive);
    const manifest = JSON.parse(String(await zip.read(MANIFEST_ENTRY, 65_536)));
    const data = JSON.parse(String(await zip.read(DATA_ENTRY, 10_000_000)));
    await zip.close();
    expect(Value.Check(ExportData, data)).toBe(true);

    expect((await postImport(target.app, await freshTarget(), archive)).statusCode).toBe(200);
    expect(await saleOf()).toMatchObject({ hidePrice: true, priceCents });

    // Pacote da 1.10, de antes do campo.
    for (const property of data.properties) {
      for (const offer of property.offers) delete offer.hidePrice;
    }
    const old = await zipBuffer([
      { name: DATA_ENTRY, data: Buffer.from(JSON.stringify(data)) },
      { name: MANIFEST_ENTRY, data: Buffer.from(JSON.stringify({ ...manifest, version: "1.10" })) },
    ]);
    expect((await postImport(target.app, await freshTarget(), old)).statusCode).toBe(200);
    expect(await saleOf()).toMatchObject({ hidePrice: false, priceCents });
  });

  it("leva e traz a marca de autorização, e um pacote sem ela deixa o imóvel sem marca (#577)", async () => {
    const { propertyId } = await seedSource(sourceStorage);
    await db
      .update(properties)
      .set({ authorizationWaiver: "external" })
      .where(eq(properties.id, propertyId));
    const waiver = async () => (await findProperty(db, propertyId))?.authorizationWaiver;
    const sourceJar = await loginWithLink(source.app, source.mailer, users.owner.email);
    const archive = (await exportFrom(sourceJar)).rawPayload;
    const zip = await openZip(archive);
    const manifest = JSON.parse(String(await zip.read(MANIFEST_ENTRY, 65_536)));
    const data = JSON.parse(String(await zip.read(DATA_ENTRY, 10_000_000)));
    await zip.close();
    expect(Value.Check(ExportData, data)).toBe(true);

    expect((await postImport(target.app, await freshTarget(), archive)).statusCode).toBe(200);
    expect(await waiver()).toBe("external");

    for (const property of data.properties) delete property.authorizationWaiver;
    const old = await zipBuffer([
      { name: DATA_ENTRY, data: Buffer.from(JSON.stringify(data)) },
      { name: MANIFEST_ENTRY, data: Buffer.from(JSON.stringify({ ...manifest, version: "1.14" })) },
    ]);
    expect((await postImport(target.app, await freshTarget(), old)).statusCode).toBe(200);
    expect(await waiver()).toBeNull();
  });

  it("leva o enquadramento da foto, e um pacote sem ele fica no centro (#615)", async () => {
    const { propertyId } = await seedSource(sourceStorage);
    const focuses = async () => (await listPhotos(db, propertyId)).map((photo) => photo.focus);
    const [cover] = await listPhotos(db, propertyId);
    if (!cover) throw new Error("sem foto");
    expect(await setPhotoFocus(db, propertyId, cover.id, "bottom")).toBe(true);
    const sourceJar = await loginWithLink(source.app, source.mailer, users.owner.email);
    const archive = (await exportFrom(sourceJar)).rawPayload;
    const zip = await openZip(archive);
    const manifest = JSON.parse(String(await zip.read(MANIFEST_ENTRY, 65_536)));
    const data = JSON.parse(String(await zip.read(DATA_ENTRY, 10_000_000)));
    const media = await Promise.all(
      data.properties
        .flatMap((property: { photos: { file: string }[] }) => property.photos)
        .map(async ({ file }: { file: string }) => ({
          name: file,
          data: (await zip.read(file, 10_000_000)) as Buffer,
        })),
    );
    await zip.close();
    expect(Value.Check(ExportData, data)).toBe(true);

    expect((await postImport(target.app, await freshTarget(), archive)).statusCode).toBe(200);
    expect(await focuses()).toEqual(["bottom", "center"]);

    // Pacote da 1.12, de antes do campo.
    for (const property of data.properties) {
      for (const photo of property.photos) delete photo.focus;
    }
    const old = await zipBuffer([
      ...media,
      { name: DATA_ENTRY, data: Buffer.from(JSON.stringify(data)) },
      { name: MANIFEST_ENTRY, data: Buffer.from(JSON.stringify({ ...manifest, version: "1.12" })) },
    ]);
    expect((await postImport(target.app, await freshTarget(), old)).statusCode).toBe(200);
    expect(await focuses()).toEqual(["center", "center"]);
  });

  it("um pacote anterior à 1.12 mantém o tema do site, e o Reto do pacote o tira", async () => {
    await seedSource(sourceStorage);
    const sourceJar = await loginWithLink(source.app, source.mailer, users.owner.email);
    const zip = await openZip((await exportFrom(sourceJar)).rawPayload);
    const manifest = JSON.parse(String(await zip.read(MANIFEST_ENTRY, 65_536)));
    const { site, ...data } = JSON.parse(String(await zip.read(DATA_ENTRY, 10_000_000)));
    await zip.close();
    expect(site.theme).toBe("tema-exemplo");
    for (const [theme, expected] of [
      [undefined, "tema-daqui"],
      [null, undefined],
      // Fora do formato de um id: vale como sem tema, e a identidade entra.
      ["../tema", undefined],
    ] as const) {
      const jar = await freshTarget();
      await db.insert(appSettings).values({ key: SITE_KEYS.theme, value: "tema-daqui" });
      const archive = await zipBuffer([
        {
          name: DATA_ENTRY,
          data: Buffer.from(JSON.stringify({ ...data, site: { ...site, theme } })),
        },
        { name: MANIFEST_ENTRY, data: Buffer.from(JSON.stringify(manifest)) },
      ]);
      const imported = await postImport(target.app, jar, archive);
      expect(imported.body).toContain("Identidade do site substituída pela do arquivo.");
      expect(imported.body).not.toContain("data-import-theme");
      expect((await loadSiteIdentity(db, "")).themeId, String(theme)).toBe(expected);
    }
  });

  it("importar de novo pula o que já existe e lista os registros ignorados", async () => {
    await seedSource(sourceStorage);
    const sourceJar = await loginWithLink(source.app, source.mailer, users.owner.email);
    const archive = (await exportFrom(sourceJar)).rawPayload;
    const jar = await freshTarget();
    expect((await postImport(target.app, jar, archive)).statusCode).toBe(200);

    const again = await postImport(target.app, jar, archive, {});
    expect(again.statusCode).toBe(200);
    expect(again.body).toContain("Importação concluída com 5 registros ignorados.");
    expect(again.body).toContain("0 procuras importadas.");
    expect(again.body).toContain("0 imóveis importados");
    expect(again.body).toContain("Identidade do site mantida, como pedido.");
    expect(again.body).toContain("0 bairros criados e 1 aproveitado.");
    expect(again.body).toContain("Imóvel &#34;Casa com quintal perto da praia&#34;");
    expect(again.body).toContain("já existe neste site; não foi alterado.");
    expect(again.body).toContain("Pessoa da equipe &#34;Ana Exemplo&#34;");
    expect(await db.select().from(properties)).toHaveLength(2);
    expect(await db.select().from(teamMembers)).toHaveLength(1);
    expect(await db.select().from(demands)).toHaveLength(2);
  });

  describe("termos (#482)", () => {
    const ownerTerms = () =>
      db
        .select({ version: terms.version, text: terms.body, by: terms.publishedByUserId })
        .from(terms)
        .where(eq(terms.origin, "owner"))
        .orderBy(terms.version);
    const dropOwnerTerms = () => db.delete(terms).where(eq(terms.origin, "owner"));
    afterEach(dropOwnerTerms);

    const publish = (text: string) =>
      db.transaction(async (tx) => {
        const { version } = await addOwnerTerm(tx, "contact", {
          text,
          baseVersion: "contact-v2",
          publishedAt: new Date("2026-12-20T12:00:00.000Z"),
          publishedByUserId: users.owner.id,
        });
        await putTermInForce(tx, "contact", version);
      });

    /** Pacote só com os termos; sem `records`, o de uma versão anterior à 1.6. */
    const packageWith = (records?: unknown[], version = "1.6") =>
      zipBuffer([
        {
          name: DATA_ENTRY,
          data: Buffer.from(
            JSON.stringify({
              site: null,
              team: [],
              neighborhoods: [],
              attributes: [],
              properties: [],
              ...(records ? { terms: records } : {}),
            }),
          ),
        },
        {
          name: MANIFEST_ENTRY,
          data: Buffer.from(JSON.stringify({ format: EXPORT_FORMAT, version })),
        },
      ]);

    const term = (overrides: Record<string, unknown> = {}) => ({
      kind: "contact",
      version: "contact-local-1",
      origin: "owner",
      text: "Texto do pacote. {prazo}",
      baseVersion: "contact-v2",
      publishedAt: "2026-12-20T12:00:00.000Z",
      inForce: true,
      ...overrides,
    });

    it("leva as versões do dono, que só valem com a identidade substituída", async () => {
      await publish("Texto do dono. {prazo}");
      const sourceJar = await loginWithLink(source.app, source.mailer, users.owner.email);
      const archive = (await exportFrom(sourceJar)).rawPayload;
      expect(archive.toString("latin1")).not.toContain(users.owner.id);
      const zip = await openZip(archive);
      const data = JSON.parse(String(await zip.read(DATA_ENTRY, 10_000_000)));
      await zip.close();
      expect(Value.Check(ExportData, data)).toBe(true);
      const contactTerms = (data.terms as ExportTerm[]).filter((item) => item.kind === "contact");
      expect(contactTerms.map((item) => [item.version, item.inForce])).toEqual([
        ["contact-v1", false],
        ["contact-v2", false],
        ["contact-local-1", true],
      ]);

      await dropOwnerTerms();
      const jar = await freshTarget();
      const kept = await postImport(target.app, jar, archive, {});
      expect(kept.body).toContain("1 versão de termo importada.");
      expect(kept.body).toContain("privacidade deste site não mudaram.");
      expect((await termInForce(db, "contact")).version).toBe("contact-v2");

      const replaced = await postImport(target.app, jar, archive);
      expect(replaced.body).toContain("0 versões de termos importadas.");
      expect(replaced.body).toContain("passaram a valer neste site.");
      expect((await termInForce(db, "contact")).text).toBe("Texto do dono. {prazo}");
      expect(await ownerTerms()).toEqual([
        { version: "contact-local-1", text: "Texto do dono. {prazo}", by: null },
      ]);
    });

    it("a seção que o dono tirou não volta à página depois de exportar e importar", async () => {
      const mine = "## Só isto {#quem}\n\nGuardo por {prazo}.";
      const send = (text: string, base: string) =>
        publishTerm(db, "privacy", { text, base, userId: users.owner.id, now: new Date() });
      const { version: old, text: initial } = await termInForce(db, "privacy");
      try {
        await send(mine, old);
        await db.insert(terms).values({
          kind: "privacy",
          version: "privacy-v9",
          origin: "project",
          body: `${initial}\n\n## Dado novo {#dado-novo}\n\nGuardamos por {prazo}.`,
          publishedAt: new Date(),
        });
        expect((await termInForce(db, "privacy")).text).toContain("Dado novo");
        // Republica o texto antigo com o novo à vista: a versão é a mesma, a base não.
        await send(`${mine}\n\nMais.`, "privacy-v9");
        await send(mine, "privacy-v9");
        expect(await termInForce(db, "privacy")).toMatchObject({
          version: "privacy-local-1",
          text: mine,
        });
        const sourceJar = await loginWithLink(source.app, source.mailer, users.owner.email);
        const archive = (await exportFrom(sourceJar)).rawPayload;

        // No mesmo banco, a versão já existe com a base antiga; num site novo, não existe.
        for (const reset of [
          () => putTermInForce(db, "privacy", "privacy-local-1", old),
          dropOwnerTerms,
        ]) {
          await reset();
          expect((await termInForce(db, "privacy")).text).toContain("Dado novo");
          const jar = await loginWithLink(target.app, target.mailer, users.owner.email);
          expect((await postImport(target.app, jar, archive)).statusCode).toBe(200);
          expect((await termInForce(db, "privacy")).text).toBe(mine);
        }
      } finally {
        await db.delete(terms).where(eq(terms.version, "privacy-v9"));
      }
    });

    it("com o identificador ocupado por outro texto, a versão importada recebe um número novo", async () => {
      await publish("Texto daqui. {prazo}");
      const archive = await packageWith([term()]);
      const jar = await loginWithLink(target.app, target.mailer, users.owner.email);
      for (let times = 0; times < 2; times++) {
        expect((await postImport(target.app, jar, archive, {})).statusCode).toBe(200);
      }
      expect((await ownerTerms()).map((row) => [row.version, row.text])).toEqual([
        ["contact-local-1", "Texto daqui. {prazo}"],
        ["contact-local-2", "Texto do pacote. {prazo}"],
      ]);
      expect((await termInForce(db, "contact")).version).toBe("contact-local-1");
    });

    it("um identificador que não cabe na coluna recebe outro número, sem parar a importação", async () => {
      const jar = await loginWithLink(target.app, target.mailer, users.owner.email);
      const long = { kind: "owner-lead", version: "owner-lead-local-1000", baseVersion: null };
      const response = await postImport(target.app, jar, await packageWith([term(long)]));
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain("Importação concluída sem nenhum registro ignorado.");
      expect((await ownerTerms()).map((row) => row.version)).toEqual(["owner-lead-local-1"]);
      expect((await termInForce(db, "owner-lead")).version).toBe("owner-lead-local-1");
    });

    it("um pacote antigo, sem termos, entra e não muda os textos daqui", async () => {
      await publish("Texto daqui. {prazo}");
      const jar = await loginWithLink(target.app, target.mailer, users.owner.email);
      const response = await postImport(target.app, jar, await packageWith(undefined, "1.5"));
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain("Importação concluída sem nenhum registro ignorado.");
      expect(response.body).not.toContain("termo importad");
      expect((await termInForce(db, "contact")).version).toBe("contact-local-1");
    });

    it("não grava versão do projeto vinda do pacote nem texto que o painel recusaria", async () => {
      const jar = await loginWithLink(target.app, target.mailer, users.owner.email);
      const before = await db.$count(terms);
      const archive = await packageWith([
        term({ version: "contact-v99", origin: "project" }),
        term({ text: "Sem o prazo." }),
        term({ kind: "novo-caso", version: "novo-caso-local-1" }),
        term({ kind: "privacy", version: "privacy-local-1", text: "{prazo} [x](javascript:1)" }),
        { kind: "contact" },
      ]);
      const response = await postImport(target.app, jar, archive);
      expect(response.body).toContain("Importação concluída com 4 registros ignorados.");
      expect(response.body).toContain("falta o campo {prazo} no texto.");
      expect(response.body).toContain("não conhece este termo.");
      expect(response.body).toContain("um link do texto não é https");
      expect(await db.$count(terms)).toBe(before);
      expect((await termInForce(db, "contact")).version).toBe("contact-v2");
    });
  });

  it("pula registros e imagens inválidos e importa o resto", async () => {
    const valid = "11111111-1111-4111-8111-111111111111";
    const offer = (id: string, purpose: "sale" | "rent") => ({
      id,
      purpose,
      priceCents: 10_000_000,
      condoFeeCents: null,
      iptuCents: null,
      iptuPeriod: "month",
      conditions: {
        acceptsFinancing: true,
        acceptsFgts: false,
        acceptsExchange: false,
        acceptsPets: true,
        furnished: false,
        suretyInsurance: false,
        securityDeposit: false,
        documentsOk: false,
      },
      status: "published",
      publishedAt: "2026-11-01T12:00:00.000Z",
      available: true,
      availabilityCheckedAt: null,
      shareOnMarketplace: true,
      shareOnPortals: false,
      createdAt: "2026-11-01T12:00:00.000Z",
      updatedAt: "2026-11-01T12:00:00.000Z",
      // Campo de um MINOR mais novo: fica de fora.
      futureField: "ignorado",
    });
    const property = (id: string, title: string, photos: unknown[]) => ({
      id,
      type: "apartment",
      subtype: null,
      title,
      description: "Apartamento fictício.",
      bedrooms: 2,
      bathrooms: 1,
      parkingSpaces: null,
      builtArea: 70,
      landArea: null,
      location: {
        cityCode: PORTO_SEGURO,
        cityText: "",
        neighborhoodId: "22222222-2222-4222-8222-222222222222",
        neighborhoodText: "",
        reference: "",
        latitude: null,
        longitude: null,
        postalCode: null,
        precision: "city",
      },
      seoTitle: "",
      seoDescription: "",
      responsibleMemberId: "33333333-3333-4333-8333-333333333333",
      createdAt: "2026-11-01T12:00:00.000Z",
      updatedAt: "2026-11-01T12:00:00.000Z",
      offers: [offer("44444444-4444-4444-8444-444444444444", "sale")],
      attributeValues: [],
      photos,
    });
    const data = {
      site: null,
      team: [{ id: "bad" }],
      neighborhoods: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          cityCode: 9999999,
          name: "Bairro Inexistente",
          slug: "bairro-inexistente",
          description: "",
        },
      ],
      attributes: [],
      properties: [
        property(valid, "Apartamento válido", [
          {
            file: "media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg",
            format: "jpeg",
            width: 1,
            height: 1,
          },
          {
            file: "media/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png",
            format: "png",
            width: 1,
            height: 1,
          },
          {
            file: "media/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg",
            format: "jpeg",
            width: 1,
            height: 1,
          },
          {
            file: "media/dddddddd-dddd-4ddd-8ddd-dddddddddddd.png",
            format: "png",
            width: 40,
            height: 30,
          },
          {
            file: "media/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.png",
            format: "png",
            width: 40,
            height: 30,
          },
        ]),
        property("55555555-5555-4555-8555-555555555555", "AB", []),
        { id: "não é um imóvel" },
      ],
    };
    const interlaced = {
      width: 40,
      height: 30,
      colorType: 6,
      depth: 8,
      interlaced: true,
    } as const;
    const archive = await zipBuffer([
      { name: "media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg", data: JPEG },
      { name: "media/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png", data: SVG },
      // Entrelaçados: o primeiro tem mais dados do que declara; o segundo é válido.
      {
        name: "media/dddddddd-dddd-4ddd-8ddd-dddddddddddd.png",
        data: patternPng(interlaced, 1),
      },
      { name: "media/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.png", data: patternPng(interlaced) },
      { name: DATA_ENTRY, data: Buffer.from(JSON.stringify(data)), compress: true },
      {
        name: MANIFEST_ENTRY,
        // Pacote com o formato anterior à troca do nome (#327): continua aceito.
        data: Buffer.from(JSON.stringify({ format: LEGACY_EXPORT_FORMAT, version: "1.7" })),
      },
    ]);
    const jar = await freshTarget();
    const response = await postImport(target.app, jar, archive);
    expect(response.statusCode).toBe(200);
    const skipped = response.body.slice(response.body.indexOf("data-import-skipped"));
    for (const expected of [
      "Pessoa nº 1 da equipe",
      "Bairro &#34;Bairro Inexistente&#34;</b>: <span>o município não está na lista do IBGE deste site.",
      "Imóvel &#34;Apartamento válido&#34;: foto 2</b>: <span>a imagem não é JPEG, PNG nem WebP.",
      "Imóvel &#34;Apartamento válido&#34;: foto 3</b>: <span>o arquivo da imagem não está no pacote.",
      "Imóvel &#34;Apartamento válido&#34;: foto 4</b>: <span>a imagem está corrompida ou incompleta.",
      "Imóvel &#34;AB&#34;</b>: <span>o título precisa ter de 3 a 120 caracteres.",
      "Imóvel nº 3</b>: <span>dados fora do formato.",
    ]) {
      expect(skipped).toContain(expected);
    }
    expect(response.body).toContain("Importação concluída com 7 registros ignorados.");
    const imported = await findProperty(db, valid);
    // O bairro do município desconhecido vira texto, e a lista o cria no município do imóvel.
    expect(imported?.area?.name).toBe("Bairro Inexistente");
    expect(imported?.responsibleMemberId).toBeNull();
    expect(imported?.offers[0]).toMatchObject({
      status: "published",
      acceptsFinancing: true,
      // Condição de aluguel numa oferta de venda não vale.
      acceptsPets: false,
      shareOnPortals: false,
      // Pacote sem a escolha (anterior à 1.4): o padrão da oferta nova.
      shareWithAgents: true,
    });
    expect(await listPhotos(db, valid)).toHaveLength(2);
    expect(await db.select().from(properties)).toHaveLength(1);
  });

  it.each([
    ["não é ZIP", Buffer.from("isto não é um zip"), "O arquivo não é um ZIP válido."],
    [
      "sem manifest",
      [{ name: DATA_ENTRY, data: Buffer.from("{}") }],
      "O ZIP não é uma exportação da Imobiliária Aberta",
    ],
    [
      "formato desconhecido",
      [
        {
          name: MANIFEST_ENTRY,
          data: Buffer.from('{"format":"outro/site-export","version":"1.0"}'),
        },
      ],
      "O ZIP não é uma exportação da Imobiliária Aberta",
    ],
    [
      "versão mais nova",
      [
        {
          name: MANIFEST_ENTRY,
          data: Buffer.from(`{"format":"${EXPORT_FORMAT}","version":"2.0"}`),
        },
      ],
      "A exportação foi feita por uma versão mais nova da Imobiliária Aberta.",
    ],
    [
      "data.json quebrado",
      [
        {
          name: MANIFEST_ENTRY,
          data: Buffer.from(`{"format":"${EXPORT_FORMAT}","version":"1.0"}`),
        },
        { name: DATA_ENTRY, data: Buffer.from('{"properties": "x"}') },
      ],
      "O data.json da exportação está corrompido ou fora do formato.",
    ],
  ])("recusa o pacote inteiro: %s", async (_name, content, message) => {
    const archive = Buffer.isBuffer(content) ? content : await zipBuffer(content as ZipInput[]);
    const jar = await freshTarget();
    const before = leftovers();
    const response = await postImport(target.app, jar, archive);
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain(message);
    expect(response.body).toContain('class="alert alert-err"');
    expect(await db.select().from(properties)).toHaveLength(0);
    expect(leftovers()).toEqual(before);
  });

  it("um data.json comprimido além do limite é recusado sem estourar a memória", async () => {
    const archive = await zipBuffer([
      { name: MANIFEST_ENTRY, data: Buffer.from(`{"format":"${EXPORT_FORMAT}","version":"1.0"}`) },
      { name: DATA_ENTRY, data: Buffer.alloc(70 * 1024 * 1024, 32), compress: true },
    ]);
    expect(archive.length).toBeLessThan(200_000);
    const jar = await freshTarget();
    const response = await postImport(target.app, jar, archive);
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("O data.json da exportação está corrompido");
  });

  it("só sugere trocar a identidade num site recém-instalado (#274)", async () => {
    const box = /name="identidade" value="1"( checked)?/;
    const jar = await freshTarget();
    const fresh = await browse(target.app, jar, { url: "/painel/dados" });
    expect(fresh.body.match(box)?.[1]).toBe(" checked");
    await db.insert(appSettings).values({ key: "site.whatsapp", value: "5511900000000" });
    const used = await browse(target.app, jar, { url: "/painel/dados" });
    expect(used.body).toMatch(box);
    expect(used.body.match(box)?.[1]).toBeUndefined();
  });

  it("pede o arquivo quando o formulário vem sem ele", async () => {
    const jar = await freshTarget();
    const csrf = await csrfToken(target.app, jar, "/painel/dados");
    const body = multipart({ _csrf: csrf, identidade: "1" }, []);
    const response = await target.app.inject({
      method: "POST",
      url: "/painel/dados/importar",
      headers: { cookie: jar.header(), "content-type": body.contentType },
      payload: body.payload,
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Escolha o arquivo .zip da exportação.");

    // Sem arquivo escolhido, o navegador manda a parte do arquivo vazia e sem nome.
    const empty = multipart({ _csrf: csrf, identidade: "1" }, [
      { field: "pacote", filename: "", data: Buffer.alloc(0), type: "application/octet-stream" },
    ]);
    const blank = await target.app.inject({
      method: "POST",
      url: "/painel/dados/importar",
      headers: { cookie: jar.header(), "content-type": empty.contentType },
      payload: empty.payload,
    });
    expect(blank.statusCode).toBe(400);
    expect(blank.body).toContain("Escolha o arquivo .zip da exportação.");
  });

  it("uma imagem sumida do armazenamento fica de fora da exportação", async () => {
    const seeded = await seedSource(sourceStorage);
    const [photo] = await listPhotos(db, seeded.propertyId);
    if (!photo) throw new Error("sem foto");
    await sourceStorage.delete(photo.storageKey);
    const jar = await loginWithLink(source.app, source.mailer, users.owner.email);
    const zip = await openZip((await exportFrom(jar)).rawPayload);
    const data = JSON.parse(String(await zip.read(DATA_ENTRY, 10_000_000)));
    const exported = data.properties.find((item: { id: string }) => item.id === seeded.propertyId);
    expect(exported.photos).toHaveLength(1);
    expect(zip.entries.has(`media/${photo.storageKey}`)).toBe(false);
    await zip.close();
  });

  describe("acesso", () => {
    it("só o dono vê a tela", async () => {
      const owner = await loginWithLink(source.app, source.mailer, users.owner.email);
      const page = await browse(source.app, owner, { url: "/painel/dados" });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("Baixar a exportação");
      expect(page.body).toContain('enctype="multipart/form-data"');
      const settings = await browse(source.app, owner, { url: "/painel/configuracoes" });
      expect(settings.body).toContain('href="/painel/dados"');

      const assistant = await loginWithLink(source.app, source.mailer, users.assistant.email);
      const home = await browse(source.app, assistant, { url: "/painel" });
      expect(home.body).not.toContain('href="/painel/dados"');
      for (const url of ["/painel/dados", "/painel/dados/exportar"]) {
        expect((await browse(source.app, assistant, { url })).statusCode).toBe(403);
      }
      const broker = await seedBroker(db);
      const brokerJar = await loginWithLink(source.app, source.mailer, broker.email);
      expect(
        (await browse(source.app, brokerJar, { url: "/painel/dados/exportar" })).statusCode,
      ).toBe(403);
    });

    it("assistente não importa, e o envio sem sessão ou sem CSRF é recusado", async () => {
      const archive = await zipBuffer([{ name: "x.txt", data: Buffer.from("x") }]);
      const assistant = await loginWithLink(target.app, target.mailer, users.assistant.email);
      const csrf = await csrfToken(target.app, assistant, "/painel/seguranca");
      const body = multipart({ _csrf: csrf }, [
        { field: "pacote", filename: "a.zip", data: archive, type: "application/zip" },
      ]);
      const denied = await target.app.inject({
        method: "POST",
        url: "/painel/dados/importar",
        headers: { cookie: assistant.header(), "content-type": body.contentType },
        payload: body.payload,
      });
      expect(denied.statusCode).toBe(403);

      const anonymous = await target.app.inject({
        method: "POST",
        url: "/painel/dados/importar",
        headers: { "content-type": body.contentType },
        payload: body.payload,
      });
      expect(anonymous.statusCode).toBe(401);
      expect((await target.app.inject({ url: "/painel/dados/exportar" })).statusCode).toBe(303);

      const before = leftovers();
      const owner = await loginWithLink(target.app, target.mailer, users.owner.email);
      const noCsrf = multipart({}, [
        { field: "pacote", filename: "a.zip", data: archive, type: "application/zip" },
      ]);
      const forged = await target.app.inject({
        method: "POST",
        url: "/painel/dados/importar",
        headers: { cookie: owner.header(), "content-type": noCsrf.contentType },
        payload: noCsrf.payload,
      });
      expect(forged.statusCode).toBe(403);
      // O arquivo lido antes da conferência do CSRF não fica no disco.
      expect(leftovers()).toEqual(before);
    });
  });
});
