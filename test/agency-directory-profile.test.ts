import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { Value } from "typebox/value";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DIRECTORY_CONSENT_KEY,
  DIRECTORY_CONSENT_VERSION,
  removeDirectoryConsent,
  saveDirectoryConsent,
} from "../src/agency-directory/consent.js";
import { AGENCY_PROFILE_PATH, AgencyProfile } from "../src/agency-directory/contract.js";
import { appSettings, cities, states, teamMembers } from "../src/db/schema.js";
import { DEMO_CITY, DEMO_STATE } from "../src/demo/restore.js";
import { saveConsent as saveStatsConsent } from "../src/install-stats/consent.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { type SeededUsers, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, TEST_BASE_URL } from "./helpers.js";

/**
 * Endereço público da lista de imobiliárias (ADR-025, #417): só responde com o
 * aceite do dono, e só com a lista fechada de campos. Os dados são fictícios.
 */

const SERVICE_URL = "https://lista.exemplo.test/v1/agencias";
const ORIGINS = { site: TEST_BASE_URL, service: "https://lista.exemplo.test" };
const NOW = new Date("2026-12-12T12:00:00Z");

const EXPECTED = {
  version: "1",
  site: TEST_BASE_URL,
  name: "Imobiliária Exemplo",
  creci: "J-00000/BA",
  cities: [
    { ibgeCode: 2925303, name: "Porto Seguro", state: "BA" },
    { ibgeCode: 2927705, name: "Santa Cruz Cabrália", state: "BA" },
  ],
};

/** Dados da identidade, e de fora dela, que nunca podem aparecer. */
const HIDDEN = {
  [SITE_KEYS.whatsapp]: "5573988887777",
  [SITE_KEYS.email]: "contato-sentinela@exemplo.test",
  [SITE_KEYS.phone]: "557332221111",
  [SITE_KEYS.address]: "Rua Sentinela, 123",
  [SITE_KEYS.hours]: "Horário Sentinela",
  [SITE_KEYS.instagram]: "https://instagram.com/sentinela",
  [SITE_KEYS.tagline]: "Chamada Sentinela",
  [SITE_KEYS.aboutText]: "História Sentinela",
  [SITE_KEYS.activeSince]: "2001",
};

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

async function setSetting(db: TestApp["db"], key: string, value: string) {
  await db.insert(appSettings).values({ key, value }).onDuplicateKeyUpdate({ set: { value } });
}

const get = (app: TestApp["app"]) => app.inject({ method: "GET", url: AGENCY_PROFILE_PATH });

/** A mesma resposta de um endereço que não existe. */
async function expectAbsent(app: TestApp["app"]) {
  const response = await get(app);
  const unknown = await app.inject({ method: "GET", url: "/.well-known/nao-existe" });
  expect(response.statusCode).toBe(404);
  expect(response.headers["content-type"]).toBe(unknown.headers["content-type"]);
  expect(response.headers["x-robots-tag"]).toBe(unknown.headers["x-robots-tag"]);
  expect(response.body).toBe(unknown.body);
}

describe("endereço público da lista de imobiliárias", async () => {
  const { app, db } = await createTestApp({ AGENCY_DIRECTORY_URL: SERVICE_URL });
  let users: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetAuthData(db);
    await resetCatalogData(db);
    users = await seedUsers(db);
    await db.insert(appSettings).values(
      identityRows({
        name: "Imobiliária Exemplo",
        city: "Porto Seguro\nSanta Cruz Cabralia - BA",
        color: "#1f5f8b",
      }),
    );
    await setSetting(db, SITE_KEYS.creci, "J-00000/BA");
    await setSetting(db, SITE_KEYS.state, "BA");
  });

  const accept = (origins = ORIGINS) => saveDirectoryConsent(db, origins, users.owner.id, NOW);

  it("sem o aceite, responde 404", async () => {
    await expectAbsent(app);
  });

  it("com o aceite, publica o documento do contrato, sem cache e sem indexação", async () => {
    await accept();
    const response = await get(app);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-robots-tag"]).toBe("noindex");
    expect(response.json()).toEqual(EXPECTED);
    expect(Value.Check(AgencyProfile, response.json())).toBe(true);
  });

  it("traz só os campos previstos, mesmo com o resto da identidade preenchido", async () => {
    for (const [key, value] of Object.entries(HIDDEN)) await setSetting(db, key, value);
    await db.insert(teamMembers).values({
      id: randomUUID(),
      name: "Pessoa Sentinela",
      whatsapp: "5573977776666",
      creci: "99999-SENTINELA",
      role: "Corretora Sentinela",
      position: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const stats = await saveStatsConsent(db, { share: true, uf: "BA" }, NOW);
    await accept();

    const response = await get(app);
    const body = response.json();
    expect(Object.keys(body).sort()).toEqual(["cities", "creci", "name", "site", "version"]);
    for (const city of body.cities) {
      expect(Object.keys(city).sort()).toEqual(["ibgeCode", "name", "state"]);
    }
    const forbidden = [
      "sentinela",
      "88887777",
      "32221111",
      "99999-",
      "2001",
      users.owner.email,
      stats.choice === "share" ? stats.installationId : "sem id",
    ];
    for (const text of forbidden) {
      expect(response.body.toLowerCase()).not.toContain(text.toLowerCase());
    }
  });

  it("depois de desligar, volta a responder 404", async () => {
    await accept();
    expect((await get(app)).statusCode).toBe(200);
    await removeDirectoryConsent(db);
    await expectAbsent(app);
  });

  it("mostra o dado alterado na consulta seguinte", async () => {
    await accept();
    expect((await get(app)).json().name).toBe("Imobiliária Exemplo");
    await setSetting(db, SITE_KEYS.name, "Imobiliária Exemplo Nova");
    await setSetting(db, SITE_KEYS.creci, "J-11111/BA");
    await setSetting(db, SITE_KEYS.city, "Eunápolis");
    expect((await get(app)).json()).toMatchObject({
      name: "Imobiliária Exemplo Nova",
      creci: "J-11111/BA",
      cities: [{ name: "Eunápolis", state: "BA" }],
    });
  });

  it("deixa de fora a cidade sem município no IBGE e não repete município", async () => {
    await setSetting(db, SITE_KEYS.city, "Arraial Inventado\nPorto Seguro\nPorto Seguro/BA");
    await accept();
    expect((await get(app)).json().cities).toEqual([EXPECTED.cities[0]]);
  });

  it.each([
    ["o CRECI", SITE_KEYS.creci, ""],
    ["a cidade", SITE_KEYS.city, "Arraial Inventado"],
  ])("faltando %s, responde 404", async (_label, key, value) => {
    await accept();
    await setSetting(db, key, value);
    await expectAbsent(app);
  });

  it("sem o nome comercial gravado, não publica o SITE_NAME", async () => {
    await accept();
    await db.delete(appSettings);
    await setSetting(db, SITE_KEYS.creci, "J-00000/BA");
    await setSetting(db, SITE_KEYS.city, "Porto Seguro");
    await accept();
    await expectAbsent(app);
  });

  it.each([
    ["do site", { ...ORIGINS, site: "https://outro-dominio.exemplo.test" }],
    ["do serviço", { ...ORIGINS, service: "https://outro-servico.exemplo.test" }],
  ])("o aceite dado para outra origem %s não vale", async (_label, origins) => {
    await accept(origins);
    await expectAbsent(app);
  });

  it.each([
    [
      "de outra versão do texto",
      JSON.stringify({
        ...ORIGINS,
        version: `${DIRECTORY_CONSENT_VERSION}-antiga`,
        acceptedAt: NOW.toISOString(),
        acceptedBy: "dona",
      }),
    ],
    ["corrompido", "{"],
    ["incompleto", JSON.stringify(ORIGINS)],
  ])("o aceite %s não vale", async (_label, value) => {
    await setSetting(db, DIRECTORY_CONSENT_KEY, value);
    await expectAbsent(app);
  });
});

describe("lista de imobiliárias desligada na instalação", () => {
  let ctx: TestApp | undefined;

  beforeEach(async () => {
    ctx = undefined;
  });
  afterEach(async () => {
    if (!ctx) return;
    await ctx.app.demo?.idle();
    await resetAuthData(ctx.db);
    await resetCatalogData(ctx.db);
    await ctx.app.close();
  });

  // A demonstração cria uma UF e uma cidade fictícias; as outras suítes contam só as do IBGE.
  afterAll(async () => {
    const { app, db } = await createTestApp();
    await db.delete(cities).where(eq(cities.ibgeCode, DEMO_CITY.ibgeCode));
    await db.delete(states).where(eq(states.code, DEMO_STATE.code));
    await app.close();
  });

  it("com AGENCY_DIRECTORY_URL vazia, responde 404 mesmo com o aceite gravado", async () => {
    ctx = await createTestApp();
    await resetAuthData(ctx.db);
    const users = await seedUsers(ctx.db);
    await ctx.db
      .insert(appSettings)
      .values(identityRows({ name: "Exemplo", city: "Porto Seguro", color: "#1f5f8b" }));
    await setSetting(ctx.db, SITE_KEYS.creci, "J-00000/BA");
    await saveDirectoryConsent(ctx.db, ORIGINS, users.owner.id, NOW);
    await expectAbsent(ctx.app);
  });

  it("o site de demonstração nunca participa", async () => {
    ctx = await createTestApp({ DEMO_MODE: "true", AGENCY_DIRECTORY_URL: SERVICE_URL });
    await resetAuthData(ctx.db);
    await resetCatalogData(ctx.db);
    // O primeiro acesso carrega os dados fictícios; o aceite entra depois.
    expect((await ctx.app.inject({ method: "GET", url: "/" })).statusCode).toBe(200);
    await setSetting(ctx.db, SITE_KEYS.creci, "J-00000/BA");
    await saveDirectoryConsent(ctx.db, ORIGINS, "dono", NOW);
    expect((await get(ctx.app)).statusCode).toBe(404);
  });
});
