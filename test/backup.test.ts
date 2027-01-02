import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, getTableName, is } from "drizzle-orm";
import { MySqlTable } from "drizzle-orm/mysql-core";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createListing, findProperty } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import * as schema from "../src/db/schema.js";
import { appSettings, demands } from "../src/db/schema.js";
import { EXPORT_EXCLUDES, EXPORT_INCLUDES, UNLISTED_TABLES } from "../src/portability/contents.js";
import { DATA_ENTRY, ExportData } from "../src/portability/format.js";
import { LAST_EXPORT_KEY } from "../src/portability/last-export.js";
import * as zip from "../src/portability/zip.js";
import { identityRows } from "../src/site/settings.js";
import { addDays, localDay } from "../src/stats/model.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import {
  createTestApp,
  expectNoThirdPartyData,
  resetAuthData,
  resetCatalogData,
  seedThirdPartyData,
} from "./helpers.js";

/** O que vai na exportação e o lembrete da última cópia (#531). */

const SNOOZE_PATH = "/painel/dados/lembrete/adiar";

const property: PropertyInput = {
  type: "house",
  subtype: "sobrado",
  title: "Casa fictícia",
  description: "Casa fictícia para teste.",
  seoTitle: "",
  seoDescription: "",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120,
  landArea: 300,
  cityCode: 2925303,
  city: "",
  neighborhoodId: null,
  reference: "Rua Exemplo, 100",
  postalCode: "45810000",
  latitude: "-16.449800",
  longitude: "-39.064700",
  locationPrecision: "neighborhood",
};

const home = async (app: FastifyInstance, jar: CookieJar) =>
  (await browse(app, jar, { url: "/painel" })).body;

const listed = (html: string, name: string) => {
  const list = html.match(new RegExp(`data-export-list="${name}">([\\s\\S]*?)</ul>`))?.[1] ?? "";
  return [...list.matchAll(/data-item="([^"]+)"/g)].map((match) => match[1]);
};

/** Promessa resolvida de fora, para parar a resposta num ponto. */
function signal() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("cópia dos dados", async () => {
  const { app, db, mailer } = await createTestApp();
  let seeded: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    seeded = await seedUsers(db);
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Porto Seguro", color: "#1f5f8b" }),
      );
    mailer.messages.length = 0;
  });

  const login = (email = seeded.owner.email) => loginWithLink(app, mailer, email);

  const storedDay = async () => {
    const [row] = await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, LAST_EXPORT_KEY));
    return row?.value;
  };

  const setLastExport = (day: string) =>
    db
      .insert(appSettings)
      .values({ key: LAST_EXPORT_KEY, value: day })
      .onDuplicateKeyUpdate({ set: { value: day } });

  async function exportData(jar: CookieJar): Promise<Record<string, unknown>> {
    const response = await browse(app, jar, { url: "/painel/dados/exportar" });
    expect(response.statusCode).toBe(200);
    await app.backgroundTasks.settled();
    const path = join(mkdtempSync(join(tmpdir(), "imobiliaria-aberta-copia-")), "pacote.zip");
    writeFileSync(path, response.rawPayload);
    const archive = await zip.ZipReader.open(path);
    const data = JSON.parse(String(await archive.read(DATA_ENTRY, 10_000_000)));
    await archive.close();
    return data;
  }

  it("a tela mostra a lista do que vai e do que não vai", async () => {
    const jar = await login();
    const html = (await browse(app, jar, { url: "/painel/dados" })).body;
    expect(listed(html, "vai")).toEqual(EXPORT_INCLUDES.map((item) => item.id));
    expect(listed(html, "nao-vai")).toEqual(EXPORT_EXCLUDES.map((item) => item.id));
    for (const item of [...EXPORT_INCLUDES, ...EXPORT_EXCLUDES]) expect(html).toContain(item.label);
    for (const word of ["Proprietários", "autorização", "Fichas", "Histórico", "Tarefas"]) {
      expect(html).toContain(word);
    }
  });

  it("a lista cobre exatamente os campos que a exportação grava", async () => {
    const jar = await login();
    const written = Object.keys(await exportData(jar)).sort();
    const declared = EXPORT_INCLUDES.flatMap((item) => [...item.data]).sort();
    expect(written).toEqual(declared);
    expect(Object.keys(ExportData.properties).sort()).toEqual(declared);
  });

  it("toda tabela do banco está na lista do que vai ou do que não vai", () => {
    const tables = Object.values(schema)
      .filter((value) => is(value, MySqlTable))
      .map((value) => getTableName(value as MySqlTable));
    const declared = [...EXPORT_INCLUDES, ...EXPORT_EXCLUDES].flatMap((item) => [...item.tables]);
    expect([...declared, ...UNLISTED_TABLES].sort()).toEqual(tables.sort());
  });

  it("o que a lista diz que fica não vai no arquivo", async () => {
    const marker = "Sentinela531";
    const propertyId = await createListing(db, property, { purpose: "sale", priceCents: 100 });
    const offerId = (await findProperty(db, propertyId))?.offers[0]?.id ?? "";
    await seedThirdPartyData(db, { propertyId, offerId }, marker);
    // Demanda sem ficha: vão os critérios, e o cliente dela fica (#574).
    const now = new Date();
    await db.insert(demands).values({
      id: randomUUID(),
      purpose: "rent",
      cityCode: 2925303,
      clientName: "Cliente Sem Ficha",
      notes: "Anotação da demanda",
      visibility: "private",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const data = await exportData(await login());
    // O corretor parceiro do imóvel vai; o resto do sentinela, não.
    expect(data.demands).toHaveLength(3);
    for (const demand of data.demands as object[]) {
      expect(demand).toMatchObject({ clientName: "", clientContact: "", notes: "" });
    }
    expect(JSON.stringify(data.properties)).toContain(`Parceiro ${marker}`);
    for (const item of data.properties as { partner?: unknown }[]) delete item.partner;
    expectNoThirdPartyData(JSON.stringify(data), marker);
  });

  it("guarda só o dia da última exportação e o mostra na tela", async () => {
    const jar = await login();
    const page = async () => (await browse(app, jar, { url: "/painel/dados" })).body;
    expect(await page()).toContain("Você ainda não baixou nenhuma exportação.");
    await app.inject({
      method: "HEAD",
      url: "/painel/dados/exportar",
      headers: { cookie: jar.header() },
    });
    await app.backgroundTasks.settled();
    expect(await storedDay()).toBeUndefined();

    await exportData(jar);
    const today = localDay(new Date());
    expect(await storedDay()).toBe(today);
    const [year, month, day] = today.split("-");
    expect(await page()).toContain(`Última exportação: ${day}/${month}/${year}.`);
  });

  it("um download cortado, mesmo depois da última entrada, não conta como cópia", async () => {
    const jar = await login();
    // Conexão de verdade: o inject não simula o cliente que desliga no meio.
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    // Segura a resposta antes do diretório central do ZIP, que é o último pedaço.
    const end = signal();
    const release = signal();
    const spy = vi.spyOn(zip, "writeZip").mockImplementation(async function* (entries) {
      for await (const entry of entries) yield Buffer.from(entry.data);
      end.resolve();
      await release.promise;
      yield Buffer.from("fim");
    });
    const abort = new AbortController();
    const response = await fetch(`${address}/painel/dados/exportar`, {
      headers: { cookie: jar.header() },
      signal: abort.signal,
    });
    expect(response.status).toBe(200);
    await end.promise;
    abort.abort();
    await new Promise((resolve) => setTimeout(resolve, 100));
    release.resolve();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.backgroundTasks.settled();
    expect(await storedDay()).toBeUndefined();
    spy.mockRestore();
  });

  it("lembra o dono sem cópia ou com mais de 30 dias, e some com a cópia nova", async () => {
    const jar = await login();
    const today = localDay(new Date());
    expect(await home(app, jar)).toContain("Você ainda não guardou uma cópia dos seus dados.");

    await setLastExport(addDays(today, -30));
    expect(await home(app, jar)).not.toContain("data-backup-reminder");
    await setLastExport(addDays(today, -31));
    expect(await home(app, jar)).toContain("Sua última cópia dos dados é de");

    await exportData(jar);
    expect(await home(app, jar)).not.toContain("data-backup-reminder");
  });

  it("o assistente não vê o lembrete", async () => {
    const jar = await login(seeded.assistant.email);
    expect(await home(app, jar)).not.toContain("data-backup-reminder");
  });

  it("o dono dispensa o lembrete, com o token CSRF; o assistente não", async () => {
    const jar = await login();
    const post = (who: CookieJar, payload: string) =>
      app.inject({
        method: "POST",
        url: SNOOZE_PATH,
        headers: { cookie: who.header(), "content-type": "application/x-www-form-urlencoded" },
        payload,
      });
    expect((await post(jar, "")).statusCode).toBe(403);
    const other = await login(seeded.assistant.email);
    const otherCsrf = await csrfToken(app, other, "/painel");
    expect((await post(other, `_csrf=${encodeURIComponent(otherCsrf)}`)).statusCode).toBe(403);
    expect(await home(app, jar)).toContain("data-backup-reminder");

    const csrf = await csrfToken(app, jar, "/painel");
    const response = await post(jar, `_csrf=${encodeURIComponent(csrf)}`);
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/painel?aviso=copia-adiada");
    expect(await home(app, jar)).not.toContain("data-backup-reminder");
  });
});
