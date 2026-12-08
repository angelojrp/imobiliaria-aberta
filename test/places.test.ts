import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { count, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { migrationSql, readCities, readStates } from "../scripts/ibge-localidades.js";
import { publishOffer } from "../src/catalog/catalog.js";
import {
  type City,
  findCity,
  linkLegacyCities,
  listCities,
  listStates,
  matchLegacyCity,
} from "../src/catalog/places.js";
import { appSettings, cities, offers, properties, states } from "../src/db/schema.js";
import { SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";

/** A carga mais recente do IBGE: as migrações com "carga_ibge" no nome, a última. */
const DRIZZLE = new URL("../drizzle/", import.meta.url);
const latestLoad = readdirSync(DRIZZLE)
  .filter((file) => /^\d{4}_carga_ibge_.*\.sql$/.test(file))
  .sort()
  .at(-1);
const DATA_MIGRATION = new URL(String(latestLoad), DRIZZLE);
const csvStates = readStates();
const csvCities = readCities();

describe("UFs e municípios do IBGE (#163)", async () => {
  const { app, db, mailer } = await createTestApp();
  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  describe("carga", () => {
    it("tem as 27 UFs e todos os municípios da lista, com nome e UF", async () => {
      const [{ total: stateTotal } = { total: 0 }] = await db
        .select({ total: count() })
        .from(states);
      const [{ total: cityTotal } = { total: 0 }] = await db
        .select({ total: count() })
        .from(cities);
      expect(stateTotal).toBe(27);
      expect(csvCities.length).toBeGreaterThanOrEqual(5570);
      expect(cityTotal).toBe(csvCities.length);

      const stored = new Map((await db.select().from(cities)).map((city) => [city.ibgeCode, city]));
      for (const city of csvCities) {
        expect(stored.get(city.ibgeCode), String(city.ibgeCode)).toEqual({
          ibgeCode: city.ibgeCode,
          name: city.name,
          stateCode: city.state,
        });
      }
      expect((await listStates(db)).map((state) => state.code).sort()).toEqual(
        csvStates.map((state) => state.code).sort(),
      );
    });

    it("a última migração de carga é a gerada dos CSV versionados", () => {
      expect(latestLoad).toBeDefined();
      expect(readFileSync(DATA_MIGRATION, "utf8")).toBe(migrationSql(csvStates, csvCities));
    });

    it("rodar a carga de novo não duplica nem perde registros", async () => {
      const statements = readFileSync(DATA_MIGRATION, "utf8").split("--> statement-breakpoint");
      for (const statement of statements) await db.execute(sql.raw(statement));
      const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(cities);
      expect(total).toBe(csvCities.length);
      expect(await findCity(db, 2925303)).toEqual({
        ibgeCode: 2925303,
        name: "Porto Seguro",
        stateCode: "BA",
      });
    });

    it("lista os municípios de uma UF em ordem alfabética", async () => {
      const list = await listCities(db, "BA");
      expect(list).toHaveLength(csvCities.filter((city) => city.state === "BA").length);
      expect(list.map((city) => city.name)).toContain("Santa Cruz Cabrália");
      const names = list.map((city) => city.name);
      expect(names).toEqual([...names].sort(new Intl.Collator("pt-BR").compare));
      expect(await listCities(db, "XX")).toEqual([]);
      expect(await listCities(db, "ba")).toEqual([]);
    });
  });

  describe("casamento do texto antigo", () => {
    const index = new Map<string, City[]>();
    const add = (city: City) => {
      const key = city.name
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase();
      index.set(key, [...(index.get(key) ?? []), city]);
    };
    add({ ibgeCode: 2925303, name: "Porto Seguro", stateCode: "BA" });
    add({ ibgeCode: 2201903, name: "Bom Jesus", stateCode: "PI" });
    add({ ibgeCode: 4302303, name: "Bom Jesus", stateCode: "RS" });

    it.each([
      ["Porto Seguro", undefined, 2925303],
      ["  porto   SEGURO ", undefined, 2925303],
      ["Pôrto Seguro", undefined, 2925303],
      ["Porto Seguro - BA", undefined, 2925303],
      ["Bom Jesus", "PI", 2201903],
      ["Bom Jesus/RS", undefined, 4302303],
      ["Bom Jesus (rs)", "PI", 4302303],
      ["Bom Jesus", undefined, undefined],
      ["Bom Jesus", "BA", undefined],
      ["Porto Seguro - SP", undefined, undefined],
      ["P. Seguro", "BA", undefined],
    ] as const)("%j com a UF padrão %j → %j", (text, state, expected) => {
      expect(matchLegacyCity(text, index, state)?.ibgeCode).toBe(expected);
    });
  });

  describe("imóveis antigos e painel", () => {
    let users: SeededUsers;
    beforeEach(async () => {
      await resetCatalogData(db);
      await resetAuthData(db);
      mailer.messages.length = 0;
      users = await seedUsers(db);
    });

    const past = new Date("2026-01-10T12:00:00.000Z");

    /** Imóvel de antes da #163: só o texto do município, publicado. */
    async function legacy(city: string, title = `Casa ${city}`) {
      const id = randomUUID();
      await db.insert(properties).values({
        id,
        type: "house",
        title,
        description: "",
        city,
        locationPrecision: "city",
        createdAt: past,
        updatedAt: past,
      });
      const offerId = randomUUID();
      await db.insert(offers).values({
        id: offerId,
        propertyId: id,
        purpose: "sale",
        priceCents: 100_000,
        status: "draft",
        createdAt: past,
        updatedAt: past,
      });
      await publishOffer(db, id, offerId);
      await db.update(properties).set({ updatedAt: past }).where(eq(properties.id, id));
      return id;
    }

    async function stored(id: string) {
      const [row] = await db.select().from(properties).where(eq(properties.id, id));
      if (!row) throw new Error("imóvel não encontrado");
      return row;
    }

    it("liga o texto igual a um município e deixa o resto para o corretor", async () => {
      const exact = await legacy("porto seguro");
      const accent = await legacy("SANTA CRUZ CABRALIA");
      const ambiguous = await legacy("Bom Jesus");
      const unknown = await legacy("P. Seguro");

      expect(await linkLegacyCities(db, undefined)).toBe(2);
      expect(await stored(exact)).toMatchObject({ cityCode: 2925303, updatedAt: past });
      expect((await stored(accent)).cityCode).toBe(2927705);
      expect((await stored(ambiguous)).cityCode).toBeNull();
      expect((await stored(unknown)).cityCode).toBeNull();
      // Rodar de novo não muda nada.
      expect(await linkLegacyCities(db, undefined)).toBe(0);

      // O site mostra o nome oficial com a UF e, para o pendente, o texto antigo.
      const site = (await app.inject({ url: "/" })).body;
      expect(site).toContain("Porto Seguro – BA");
      expect(site).toContain("Santa Cruz Cabrália – BA");
      expect(site).toContain("P. Seguro");
      expect(site).toContain("Casa Bom Jesus");

      // A busca usa o nome oficial: "cabrália" com acento acha o imóvel ligado.
      const search = await app.inject({ url: "/?local=cabr%C3%A1lia" });
      expect(search.body).toContain("Casa SANTA CRUZ CABRALIA");
      expect(search.body).not.toContain("Casa porto seguro");

      // O painel pede para confirmar só os pendentes.
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const list = await browse(app, jar, { url: "/painel/imoveis" });
      expect(list.body.match(/Confirme o município/g)).toHaveLength(2);
      const pending = await browse(app, jar, { url: `/painel/imoveis/${unknown}` });
      expect(pending.body).toContain("Confirme o município");
      expect(pending.body).toContain("O município “P. Seguro” não foi encontrado");
      const linked = await browse(app, jar, { url: `/painel/imoveis/${exact}/localizacao` });
      expect(linked.body).not.toContain("Confirme o município");
      expect(linked.body).toMatch(/<option value="2925303" selected>Porto Seguro<\/option>/);
    });

    it("a UF padrão escolhida pelo dono resolve os nomes repetidos", async () => {
      const ambiguous = await legacy("Bom Jesus");
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const profile = {
        name: "Imobiliária Exemplo",
        cities: "Cidade Exemplo",
        color: "#1f5f8b",
        state: "PI",
      };

      const invalid = await saveSite(jar, { ...profile, state: "XX" });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.body).toContain("Escolha uma UF da lista.");
      expect((await stored(ambiguous)).cityCode).toBeNull();

      const saved = await saveSite(jar, profile);
      expect(saved.statusCode).toBe(303);
      const [setting] = await db
        .select()
        .from(appSettings)
        .where(eq(appSettings.key, SITE_KEYS.state));
      expect(setting?.value).toBe("PI");
      expect((await stored(ambiguous)).cityCode).toBe(2201903);

      const page = await browse(app, jar, { url: "/painel/site" });
      expect(page.body).toMatch(/<option value="PI" selected>Piauí \(PI\)<\/option>/);

      // O cadastro já começa na UF padrão, com os municípios dela.
      const form = await browse(app, jar, { url: "/painel/imoveis/novo" });
      expect(form.body).toMatch(/<option value="PI" selected>Piauí \(PI\)<\/option>/);
      expect(form.body).toContain('<option value="2201903" selected>Bom Jesus</option>');
      expect(form.body).not.toContain("Porto Seguro");

      // "Nenhuma" apaga a UF padrão.
      expect((await saveSite(jar, { ...profile, state: "" })).statusCode).toBe(303);
      const [cleared] = await db
        .select()
        .from(appSettings)
        .where(eq(appSettings.key, SITE_KEYS.state));
      expect(cleared).toBeUndefined();
    });

    async function saveSite(jar: CookieJar, form: Record<string, string>) {
      const csrf = await csrfToken(app, jar, "/painel/site");
      return browse(app, jar, {
        method: "POST",
        url: "/painel/site",
        form: { _csrf: csrf, ...form },
      });
    }

    const listing = {
      type: "house",
      title: "Casa com quintal",
      description: "",
      bedrooms: "",
      bathrooms: "",
      parkingSpaces: "",
      builtArea: "",
      landArea: "",
      state: "BA",
      cityCode: "",
      neighborhoodId: "",
      reference: "",
      latitude: "",
      longitude: "",
      locationPrecision: "city",
      purpose: "sale",
      price: "300.000",
    };

    it("sem JavaScript, Atualizar municípios troca a lista sem gravar", async () => {
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const empty = await browse(app, jar, { url: "/painel/imoveis/novo" });
      expect(empty.body).toContain("Escolha a UF primeiro");
      expect(empty.body).toContain('name="acao" value="municipios"');

      const csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
      const refreshed = await browse(app, jar, {
        method: "POST",
        url: "/painel/imoveis",
        form: { _csrf: csrf, ...listing, acao: "municipios" },
      });
      expect(refreshed.statusCode).toBe(200);
      expect(refreshed.body).toContain('<option value="2925303">Porto Seguro</option>');
      expect(refreshed.body).toContain('value="Casa com quintal"');
      expect(refreshed.body).not.toContain("Confira os campos destacados");
      expect(await db.select().from(properties)).toHaveLength(0);

      // Escolhido o município, o imóvel é salvo com o código e sem texto livre.
      const created = await browse(app, jar, {
        method: "POST",
        url: "/painel/imoveis",
        form: { _csrf: csrf, ...listing, cityCode: "2925303" },
      });
      expect(created.statusCode).toBe(303);
      const [row] = await db.select().from(properties);
      expect(row).toMatchObject({ cityCode: 2925303, city: "" });

      // Na edição, o mesmo botão também só remonta a tela.
      const edit = await browse(app, jar, {
        method: "POST",
        url: `/painel/imoveis/${row?.id}/localizacao`,
        form: { _csrf: csrf, ...listing, state: "PI", cityCode: "2925303", acao: "municipios" },
      });
      expect(edit.statusCode).toBe(200);
      expect(edit.body).toContain('<option value="2201903">Bom Jesus</option>');
      expect((await stored(String(row?.id))).cityCode).toBe(2925303);
    });

    it("um município fora da lista ou de outra UF não é salvo", async () => {
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
      for (const change of [
        { cityCode: "1234567" },
        { state: "PI", cityCode: "2925303" },
        { acao: "salvar", cityCode: "2925303" },
      ]) {
        const response = await browse(app, jar, {
          method: "POST",
          url: "/painel/imoveis",
          form: { _csrf: csrf, ...listing, ...change },
        });
        expect(response.statusCode, JSON.stringify(change)).toBe(400);
      }
      expect(await db.select().from(properties)).toHaveLength(0);
    });

    it("confirmar o município de um imóvel antigo apaga o texto livre", async () => {
      const id = await legacy("P. Seguro");
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const { purpose: _purpose, price: _price, ...form } = listing;
      const csrf = await csrfToken(app, jar, `/painel/imoveis/${id}`);
      const response = await browse(app, jar, {
        method: "POST",
        url: `/painel/imoveis/${id}/localizacao`,
        form: { _csrf: csrf, ...form, title: "Casa P. Seguro", cityCode: "2925303" },
      });
      expect(response.statusCode).toBe(303);
      expect(await stored(id)).toMatchObject({ cityCode: 2925303, city: "" });
      const page = await browse(app, jar, { url: `/painel/imoveis/${id}` });
      expect(page.body).not.toContain("Confirme o município");
      expect((await app.inject({ url: "/" })).body).toContain("Porto Seguro – BA");
    });

    it("entrega os municípios de uma UF ao script do formulário, só no painel", async () => {
      const anonymous = await app.inject({ url: "/painel/imoveis/municipios?uf=BA" });
      expect(anonymous.statusCode).not.toBe(200);

      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const response = await browse(app, jar, { url: "/painel/imoveis/municipios?uf=BA" });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toContain("application/json");
      const list = JSON.parse(response.body) as { code: number; name: string }[];
      expect(list).toContainEqual({ code: 2925303, name: "Porto Seguro" });
      expect(list.every((city) => String(city.code).startsWith("29"))).toBe(true);

      for (const uf of ["ba", "BAH", "", "B1"]) {
        const bad = await browse(app, jar, { url: `/painel/imoveis/municipios?uf=${uf}` });
        expect(bad.statusCode, uf).toBe(400);
      }
      const unknown = await browse(app, jar, { url: "/painel/imoveis/municipios?uf=XX" });
      expect(JSON.parse(unknown.body)).toEqual([]);
    });
  });
});
