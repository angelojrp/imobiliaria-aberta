import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { Value } from "typebox/value";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createAttribute,
  createListing,
  findProperty,
  publishOffer,
  setOfferAvailability,
  setResponsibleMember,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { noConditions } from "../src/catalog/model.js";
import {
  appSettings,
  marketplaceCredentials,
  propertyAttributeValues,
  propertyPhotos,
} from "../src/db/schema.js";
import {
  FEED_PATH,
  FEED_RATE_LIMIT_PER_MINUTE,
  FEED_VERSION,
  Feed,
  type FeedData,
} from "../src/marketplace/contract.js";
import { bearerToken, hashToken } from "../src/marketplace/credentials.js";
import { FEED_EXAMPLE, feedOpenApi } from "../src/marketplace/openapi.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { createMember } from "../src/site/team.js";
import {
  browse,
  type CookieJar,
  csrfFrom,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import {
  createTestApp,
  expectNoThirdPartyData,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  seedThirdPartyData,
  TEST_BASE_URL,
} from "./helpers.js";

const apartment: PropertyInput = {
  type: "apartment",
  title: "Apartamento de 3 quartos perto da praia",
  description: "Apartamento ventilado, com varanda e duas vagas, perto da praia.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 2,
  builtArea: 92.5,
  landArea: null,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  neighborhoodId: null,
  reference: "Rua Escondida, 123",
  latitude: "-16.443210",
  longitude: "-39.065430",
  locationPrecision: "neighborhood",
};

/** Lê a chave mostrada na página depois de conectar. */
function tokenFrom(html: string): string {
  const match = html.match(/value="(ore_feed_[A-Za-z0-9_-]{43})"/);
  if (!match?.[1]) throw new Error("Página sem a chave do feed.");
  return match[1];
}

describe("feed do marketplace", async () => {
  const logStream = new PassThrough();
  const log: string[] = [];
  logStream.on("data", (chunk) => log.push(String(chunk)));
  const { app, db, mailer } = await createTestApp({ LOG_LEVEL: "info" }, { logStream });
  let users: SeededUsers;
  let owner: CookieJar;
  afterAll(() => app.close());

  beforeEach(async () => {
    await db.delete(marketplaceCredentials);
    await resetCatalogData(db);
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Porto Seguro", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
        { key: SITE_KEYS.creci, value: "J-00000" },
      ]);
    owner = await loginWithLink(app, mailer, users.owner.email);
  });

  const feed = (token?: string, headers: Record<string, string> = {}) =>
    app.inject({
      method: "GET",
      url: FEED_PATH,
      headers: token ? { authorization: `Bearer ${token}`, ...headers } : headers,
    });

  async function connect(jar = owner): Promise<string> {
    const csrf = await csrfToken(app, jar, "/painel/marketplace");
    const response = await browse(app, jar, {
      method: "POST",
      url: "/painel/marketplace/conectar",
      form: { _csrf: csrf },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    return tokenFrom(response.body);
  }

  async function post(jar: CookieJar, url: string, form: Record<string, string> = {}) {
    const csrf = await csrfToken(app, jar, "/painel/seguranca");
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrf, ...form } });
  }

  /** Salva a escolha das ofertas: as mostradas na tela e, delas, as marcadas. */
  async function share(jar: CookieJar, shown: string[], marked: string[]) {
    const csrf = await csrfToken(app, jar, "/painel/seguranca");
    const form: [string, string][] = [
      ["_csrf", csrf],
      ...shown.map((id): [string, string] => ["oferta", id]),
      ...marked.map((id): [string, string] => ["enviar", id]),
    ];
    return browse(app, jar, { method: "POST", url: "/painel/marketplace/ofertas", form });
  }

  /** Ofertas de um grupo da tela (missing, ready, offline ou removed). */
  function groupOf(body: string, group: string): string[] {
    const block = body.split(`data-group="${group}"`)[1]?.split("</details>")[0] ?? "";
    return [...block.matchAll(/data-offer="([^"]+)"/g)].map((match) => match[1] ?? "").sort();
  }

  /** Imóvel com a venda publicada; devolve o id do imóvel e das ofertas por finalidade. */
  async function seedListing(property: Partial<PropertyInput> = {}) {
    const neighborhoodId = await seedNeighborhood(db, "Centro");
    const id = await createListing(
      db,
      { ...apartment, neighborhoodId, ...property },
      {
        purpose: "sale",
        priceCents: 68_000_000,
        terms: {
          condoFeeCents: 65_000,
          iptuCents: 180_000,
          iptuPeriod: "year",
          conditions: { ...noConditions(), acceptsFinancing: true, acceptsPets: true },
        },
      },
    );
    const sale = (await findProperty(db, id))?.offers[0];
    if (!sale) throw new Error("oferta não criada");
    await publishOffer(db, id, sale.id);
    return { id, saleId: sale.id };
  }

  async function readFeed(token: string): Promise<FeedData> {
    const response = await feed(token);
    expect(response.statusCode).toBe(200);
    const body = response.json() as FeedData;
    expect(Value.Check(Feed, body)).toBe(true);
    return body;
  }

  describe("conexão", () => {
    it("começa desligada: sem chave ativa, o feed recusa", async () => {
      await seedListing();
      const page = await browse(app, owner, { url: "/painel/marketplace" });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("Desconectado");
      expect(page.body).toContain("Conectar ao marketplace");
      // A escolha das ofertas fica recolhida até conectar (#274).
      expect(page.body).toMatch(/<details data-choose-before(="")?>/);

      const response = await feed();
      expect(response.statusCode).toBe(401);
      expect(response.headers["www-authenticate"]).toContain("Bearer");
      expect(response.json()).toEqual({ error: "invalid_token" });
      expect(await db.select().from(marketplaceCredentials)).toHaveLength(0);
    });

    it("a oferta tirada antes de conectar não vai na primeira leitura", async () => {
      const { saleId } = await seedListing();
      const { saleId: keptId } = await seedListing({ title: "Casa que continua" });
      const saved = await share(owner, [saleId, keptId], [keptId]);
      expect(saved.headers.location).toBe("/painel/marketplace?aviso=salva-antes");
      const { body } = await feed(await connect());
      expect(body).toContain(keptId);
      expect(body).not.toContain(saleId);
    });

    it("o dono conecta e recebe a chave uma vez; o banco guarda só o hash", async () => {
      const token = await connect();
      const [row] = await db.select().from(marketplaceCredentials);
      expect(row?.tokenHash).toBe(hashToken(token));
      expect(JSON.stringify(row)).not.toContain(token);
      expect(row?.createdByUserId).toBe(users.owner.id);

      const page = await browse(app, owner, { url: "/painel/marketplace" });
      expect(page.body).toContain("Conectado");
      expect(page.body).toContain(`chave terminada em ${token.slice(-4)}`);
      expect(page.body).not.toContain(token);
      // A chave não vai para o log.
      expect(log.join("")).not.toContain(token);
    });

    it("não leva dados de terceiros (teste-sentinela do ADR-011)", async () => {
      const { id, saleId } = await seedListing();
      await seedThirdPartyData(db, { propertyId: id, offerId: saleId }, "Sentinela27");
      const response = await feed(await connect());
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain(saleId);
      expectNoThirdPartyData(response.body, "Sentinela27");
    });

    it("entrega o feed com a chave e registra a consulta", async () => {
      await seedListing();
      const token = await connect();
      const body = await readFeed(token);
      expect(body.version).toBe(FEED_VERSION);
      expect(body.offers).toHaveLength(1);
      const [row] = await db.select().from(marketplaceCredentials);
      expect(row?.lastUsedAt).toBeInstanceOf(Date);
      expect(log.join("")).not.toContain(token);
    });

    it("recusa chave desconhecida, fora do formato e na URL", async () => {
      const token = await connect();
      const other = `ore_feed_${"A".repeat(43)}`;
      expect((await feed(other)).statusCode).toBe(401);
      expect((await feed("abc")).statusCode).toBe(401);
      expect((await feed(undefined, { authorization: `Basic ${token}` })).statusCode).toBe(401);
      const inUrl = await app.inject({ method: "GET", url: `${FEED_PATH}?token=${token}` });
      expect(inUrl.statusCode).toBe(401);
    });

    it("revogar invalida a chave na hora", async () => {
      await seedListing();
      const token = await connect();
      expect((await feed(token)).statusCode).toBe(200);

      const confirm = await browse(app, owner, { url: "/painel/marketplace/desligar" });
      expect(confirm.statusCode).toBe(200);
      expect(confirm.body).toContain("Desligar a conexão com o marketplace?");
      const response = await post(owner, "/painel/marketplace/desligar");
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe("/painel/marketplace?aviso=desligada");

      expect((await feed(token)).statusCode).toBe(401);
      const page = await browse(app, owner, { url: "/painel/marketplace?aviso=desligada" });
      expect(page.body).toContain("Desconectado");
      expect(page.body).toContain("Conexão desligada.");

      const again = await post(owner, "/painel/marketplace/desligar");
      expect(again.headers.location).toBe("/painel/marketplace?aviso=nao-conectada");
    });

    it("trocar a chave revoga a anterior", async () => {
      const first = await connect();
      const second = await connect();
      expect(second).not.toBe(first);
      expect((await feed(first)).statusCode).toBe(401);
      expect((await feed(second)).statusCode).toBe(200);
      const rows = await db.select().from(marketplaceCredentials);
      expect(rows.filter((row) => row.revokedAt === null)).toHaveLength(1);
    });

    it("a tela de Usuários mostra a conexão ao dono e revoga por ela", async () => {
      const token = await connect();
      const page = await browse(app, owner, { url: "/painel/seguranca/usuarios" });
      expect(page.body).toContain("Marketplace");
      expect(page.body).toContain("Revogar acesso");
      expect(page.body).toContain('data-confirm-action="/painel/marketplace/desligar"');

      const assistant = await loginWithLink(app, mailer, users.assistant.email);
      const other = await browse(app, assistant, { url: "/painel/seguranca/usuarios" });
      expect(other.statusCode).toBe(403);
      expect(other.body).not.toContain("Revogar acesso");

      const csrf = csrfFrom(page.body);
      const response = await browse(app, owner, {
        method: "POST",
        url: "/painel/marketplace/desligar",
        form: { _csrf: csrf },
      });
      expect(response.statusCode).toBe(303);
      expect((await feed(token)).statusCode).toBe(401);
    });

    it("limita as consultas por chave", async () => {
      const token = await connect();
      for (let i = 0; i < FEED_RATE_LIMIT_PER_MINUTE; i++) {
        expect((await feed(token)).statusCode).toBe(200);
      }
      expect((await feed(token)).statusCode).toBe(429);
    });
  });

  describe("acesso à tela", () => {
    it("exige sessão", async () => {
      const response = await app.inject({ method: "GET", url: "/painel/marketplace" });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toMatch(/^\/entrar(\?|$)/);
    });

    it("é só do dono: assistente e corretor recebem 403", async () => {
      const { id, saleId } = await seedListing();
      const assistant = await loginWithLink(app, mailer, users.assistant.email);
      const broker = await seedBroker(db);
      const brokerJar = await loginWithLink(app, mailer, broker.email);
      for (const jar of [assistant, brokerJar]) {
        expect((await browse(app, jar, { url: "/painel/marketplace" })).statusCode).toBe(403);
        expect((await post(jar, "/painel/marketplace/conectar")).statusCode).toBe(403);
        expect((await post(jar, "/painel/marketplace/desligar")).statusCode).toBe(403);
        expect((await share(jar, [saleId], [])).statusCode).toBe(403);
        const menu = await browse(app, jar, { url: "/painel" });
        expect(menu.body).not.toContain('href="/painel/marketplace"');
      }
      expect(await db.select().from(marketplaceCredentials)).toHaveLength(0);
      expect((await findProperty(db, id))?.offers[0]?.shareOnMarketplace).toBe(true);
    });

    it("recusa POST sem CSRF", async () => {
      const response = await browse(app, owner, {
        method: "POST",
        url: "/painel/marketplace/conectar",
        form: {},
      });
      expect(response.statusCode).toBe(403);
      expect(await db.select().from(marketplaceCredentials)).toHaveLength(0);
    });
  });

  describe("conteúdo", () => {
    it("só ofertas publicadas, disponíveis e divulgadas", async () => {
      const shown = await seedListing();
      expect(await addOffer(db, shown.id, { purpose: "rent", priceCents: 320_000 })).toBe("added");
      const rent = (await findProperty(db, shown.id))?.offers.find((o) => o.purpose === "rent");
      if (!rent) throw new Error("aluguel não criado");
      await publishOffer(db, shown.id, rent.id);
      const draft = await createListing(
        db,
        { ...apartment, title: "Rascunho" },
        { purpose: "sale", priceCents: 1_000_000 },
      );
      const withdrawn = await seedListing({ title: "Retirada" });
      await withdrawOffer(db, withdrawn.id, withdrawn.saleId);
      const unavailable = await seedListing({ title: "Indisponível" });
      await setOfferAvailability(db, unavailable.id, unavailable.saleId, false);
      const hidden = await seedListing({ title: "Não divulgada" });

      const token = await connect();
      const saved = await share(owner, [hidden.saleId, shown.saleId], [shown.saleId]);
      expect(saved.headers.location).toBe("/painel/marketplace?aviso=salva");

      const body = await readFeed(token);
      expect(body.offers.map((offer) => offer.id).sort()).toEqual([shown.saleId, rent.id].sort());
      expect(body.offers.every((offer) => offer.propertyId === shown.id)).toBe(true);
      expect(JSON.stringify(body)).not.toContain(draft);

      const page = await browse(app, owner, { url: "/painel/marketplace" });
      expect(groupOf(page.body, "ready")).toEqual([shown.saleId, rent.id].sort());
      expect(groupOf(page.body, "removed")).toEqual([hidden.saleId]);
      expect(groupOf(page.body, "offline")).toHaveLength(3);
      expect(page.body).toContain("Venda · Rascunho");

      // Voltar a divulgar devolve a oferta ao feed.
      await share(owner, [hidden.saleId], [hidden.saleId]);
      const again = await readFeed(token);
      expect(again.offers.map((offer) => offer.id)).toContain(hidden.saleId);
    });

    it("leva os campos do contrato sem dados internos", async () => {
      const { id, saleId } = await seedListing();
      const now = new Date();
      await db.insert(propertyPhotos).values({
        id: randomUUID(),
        propertyId: id,
        storageKey: "0f9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c.jpg",
        format: "jpeg",
        width: 2048,
        height: 1365,
        byteSize: 1000,
        position: 1,
        createdAt: now,
        updatedAt: now,
      });
      const publicField = await createAttribute(db, {
        propertyType: "apartment",
        valueType: "number",
        label: "Distância da praia",
        unit: "m",
        isPublic: true,
      });
      const internalField = await createAttribute(db, {
        propertyType: "apartment",
        valueType: "text",
        label: "Chave com o porteiro",
        unit: "",
        isPublic: false,
      });
      await db.insert(propertyAttributeValues).values([
        { propertyId: id, attributeId: publicField, numberValue: 400, updatedAt: now },
        {
          propertyId: id,
          attributeId: internalField,
          textValue: "Senha do portão 4321",
          updatedAt: now,
        },
      ]);
      const memberId = await createMember(db, {
        name: "Corretora Exemplo",
        role: "Corretora",
        creci: "F-00000",
        whatsapp: "5573988880000",
        instagram: null,
        isPublic: true,
      });
      if (!memberId) throw new Error("pessoa não criada");
      await setResponsibleMember(db, id, memberId);

      const token = await connect();
      const body = await readFeed(token);
      expect(body.advertiser).toEqual({
        name: "Imobiliária Exemplo",
        url: `${TEST_BASE_URL}/`,
        creci: "J-00000",
        whatsapp: "5573999990000",
        email: null,
      });
      const [offer] = body.offers;
      expect(offer).toMatchObject({
        id: saleId,
        propertyId: id,
        url: `${TEST_BASE_URL}/imoveis/${id}?finalidade=sale`,
        purpose: "sale",
        priceCents: 68_000_000,
        currency: "BRL",
        condoFeeCents: 65_000,
        iptu: { amountCents: 180_000, period: "year" },
        // Animais é condição de aluguel: não vai na venda.
        conditions: ["acceptsFinancing"],
        property: { type: "apartment", bedrooms: 3, builtArea: 92.5, landArea: null },
        location: {
          precision: "neighborhood",
          cityCode: 2925303,
          city: "Porto Seguro",
          state: "BA",
          neighborhood: "Centro",
          // Guardados, mas não autorizados pela precisão.
          reference: null,
          latitude: null,
          longitude: null,
        },
        photos: [
          {
            url: `${TEST_BASE_URL}/fotos/0f9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c.jpg`,
            position: 1,
            width: 2048,
            height: 1365,
          },
        ],
        attributes: [{ label: "Distância da praia", value: 400, unit: "m" }],
        responsible: { name: "Corretora Exemplo", creci: "F-00000", whatsapp: "5573988880000" },
      });
      expect(offer?.publishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(offer?.availabilityCheckedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      const raw = JSON.stringify(body);
      for (const secret of [
        "Rua Escondida",
        "-16.44321",
        "Senha do portão",
        "Chave com o porteiro",
        users.owner.id,
        users.owner.email,
        "seoTitle",
        "createdByUserId",
      ]) {
        expect(raw).not.toContain(secret);
      }
    });

    it("mostra referência e ponto só com a precisão que os autoriza", async () => {
      await seedListing({ locationPrecision: "point" });
      const token = await connect();
      const [offer] = (await readFeed(token)).offers;
      expect(offer?.location).toMatchObject({
        precision: "point",
        reference: "Rua Escondida, 123",
        latitude: -16.44321,
        longitude: -39.06543,
      });
    });

    it("responsável oculto no site não vai para o feed", async () => {
      const { id } = await seedListing();
      const memberId = await createMember(db, {
        name: "Pessoa Oculta",
        role: "Corretora",
        creci: null,
        whatsapp: "5573977770000",
        instagram: null,
        isPublic: false,
      });
      if (!memberId) throw new Error("pessoa não criada");
      await setResponsibleMember(db, id, memberId);
      const token = await connect();
      const [offer] = (await readFeed(token)).offers;
      expect(offer?.responsible).toBeNull();
      expect(JSON.stringify(offer)).not.toContain("Pessoa Oculta");
    });
  });

  describe("contrato", () => {
    it("o exemplo do OpenAPI segue o schema", () => {
      expect(Value.Check(Feed, FEED_EXAMPLE)).toBe(true);
    });

    it("o OpenAPI de docs/api está em dia com o código (npm run feed:openapi)", () => {
      const file = JSON.parse(
        readFileSync(new URL("../docs/api/marketplace-feed-v1.openapi.json", import.meta.url), {
          encoding: "utf8",
        }),
      );
      expect(file).toEqual(JSON.parse(JSON.stringify(feedOpenApi())));
    });

    it("lê a chave só do cabeçalho Bearer", () => {
      expect(bearerToken("Bearer abc")).toBe("abc");
      expect(bearerToken("bearer abc ")).toBe("abc");
      expect(bearerToken("Bearer")).toBeUndefined();
      expect(bearerToken("Basic abc")).toBeUndefined();
      expect(bearerToken("Bearer a b")).toBeUndefined();
      expect(bearerToken(undefined)).toBeUndefined();
    });
  });
});
