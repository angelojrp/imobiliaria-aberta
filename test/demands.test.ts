import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { deleteNeighborhood } from "../src/catalog/neighborhoods.js";
import { findCity } from "../src/catalog/places.js";
import {
  appSettings,
  demands,
  marketplaceConnections,
  offers,
  properties,
} from "../src/db/schema.js";
import {
  createDemand,
  findDemand,
  listDemands,
  listShareableDemands,
  setDemandStatus,
} from "../src/demands/demands.js";
import { type DemandInput, parseDemand } from "../src/demands/forms.js";
import { type Demand, isShareable, shareableDemand } from "../src/demands/model.js";
import { createManualConnection, revokeConnection } from "../src/marketplace/credentials.js";
import { identityRows } from "../src/site/settings.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, seedNeighborhood } from "./helpers.js";

const PORTO_SEGURO = 2925303;
const CABRALIA = 2927705;

/** Formulário válido de uma demanda, com dados fictícios. */
const form = (overrides: Record<string, string> = {}): Record<string, string> => ({
  purpose: "sale",
  propertyType: "house",
  state: "BA",
  cityCode: String(PORTO_SEGURO),
  neighborhoodId: "",
  minPrice: "300.000",
  maxPrice: "500.000",
  clientName: "Cliente Exemplo",
  clientContact: "(73) 99999-0002",
  notes: "Quer quintal para o cachorro.",
  visibility: "private",
  ...overrides,
});

const plain = (html: string) => html.replaceAll("\u00a0", " ");

const input: DemandInput = {
  purpose: "sale",
  propertyType: "house",
  cityCode: PORTO_SEGURO,
  neighborhoodId: null,
  minPriceCents: 30_000_000,
  maxPriceCents: 50_000_000,
  minBedrooms: null,
  minParkingSpaces: null,
  minArea: null,
  clientName: "Cliente Exemplo",
  clientContact: "(73) 99999-0002",
  notes: "Observação interna",
  visibility: "private",
};

describe("regras da demanda (#28)", async () => {
  const { db } = await createTestApp();
  const porto = await findCity(db, PORTO_SEGURO);
  if (!porto) throw new Error("município de teste fora da lista");

  it("aceita a demanda completa e a mínima", () => {
    const full = parseDemand(form(), porto, undefined);
    expect(full).toEqual({
      ok: true,
      value: {
        ...input,
        notes: "Quer quintal para o cachorro.",
      },
    });
    const minimal = parseDemand(
      form({
        propertyType: "",
        minPrice: "",
        maxPrice: "",
        clientName: "",
        clientContact: "",
        notes: "",
        purpose: "rent",
      }),
      porto,
      undefined,
    );
    expect(minimal.ok && minimal.value).toMatchObject({
      purpose: "rent",
      propertyType: null,
      minPriceCents: null,
      maxPriceCents: null,
    });
  });

  it("recusa com mensagens fixas por campo", () => {
    const result = parseDemand(
      form({
        purpose: "troca",
        propertyType: "castelo",
        minPrice: "abc",
        visibility: "",
        clientName: "x".repeat(121),
      }),
      porto,
      undefined,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.errors).sort()).toEqual(
      ["clientName", "minPrice", "propertyType", "purpose", "visibility"].sort(),
    );
    const range = parseDemand(form({ minPrice: "600.000", maxPrice: "500.000" }), porto, undefined);
    expect(range.ok || range.errors.maxPrice).toBe(
      "O valor máximo precisa ser maior ou igual ao mínimo.",
    );
    const noCity = parseDemand(form(), undefined, undefined);
    expect(noCity.ok || noCity.errors.cityCode).toBe("Escolha o município na lista.");
    const wrongState = parseDemand(form({ state: "SP" }), porto, undefined);
    expect(wrongState.ok || wrongState.errors.cityCode).toBe(
      "Escolha um município da UF escolhida.",
    );
  });

  it("o bairro precisa ser da lista e do município escolhido", () => {
    const area = {
      id: crypto.randomUUID(),
      cityCode: CABRALIA,
      name: "",
      slug: "",
      description: "",
    };
    const other = parseDemand(form({ neighborhoodId: area.id }), porto, area);
    expect(other.ok || other.errors.neighborhoodId).toBe(
      "Escolha um bairro do município escolhido.",
    );
    const unknown = parseDemand(form({ neighborhoodId: area.id }), porto, undefined);
    expect(unknown.ok || unknown.errors.neighborhoodId).toBe("Escolha o bairro na lista.");
  });

  it("só a demanda ativa e marcada para o marketplace pode sair, sem os dados do cliente", () => {
    const demand: Demand = {
      ...input,
      id: crypto.randomUUID(),
      customerId: null,
      erased: false,
      visibility: "marketplace",
      status: "active",
      createdByUserId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      closedAt: null,
    };
    expect(isShareable(demand)).toBe(true);
    expect(isShareable({ ...demand, visibility: "private" })).toBe(false);
    expect(isShareable({ ...demand, status: "closed" })).toBe(false);
    const shared = shareableDemand(demand);
    expect(Object.keys(shared ?? {}).sort()).toEqual(
      [
        "cityCode",
        "id",
        "maxPriceCents",
        "minPriceCents",
        "neighborhoodId",
        "propertyType",
        "purpose",
        "updatedAt",
      ].sort(),
    );
    expect(JSON.stringify(shared)).not.toContain("Cliente Exemplo");
    expect(shareableDemand({ ...demand, visibility: "private" })).toBeNull();
  });
});

describe("demandas no painel (#28)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  let bia: SeededBroker;
  let caio: SeededBroker;
  afterAll(async () => {
    await db.delete(marketplaceConnections);
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    await db.delete(marketplaceConnections);
    await resetCatalogData(db);
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
    bia = await seedBroker(db, "Bia Exemplo", "bia@imobiliaria-exemplo.test", "5573999991001");
    caio = await seedBroker(db, "Caio Exemplo", "caio@imobiliaria-exemplo.test", "5573999991002");
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Porto Seguro", color: "#1f5f8b" }),
      );
  });

  const ownerActor = () => ({ userId: users.owner.id, role: "owner" as const, memberId: null });
  const brokerActor = (broker: SeededBroker) => ({
    userId: broker.id,
    role: "broker" as const,
    memberId: broker.memberId,
  });

  async function post(jar: CookieJar, url: string, fields: Record<string, string> = {}) {
    // O token vale para a sessão; qualquer página do painel o entrega.
    const csrf = await csrfToken(app, jar, "/painel/demandas/nova");
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrf, ...fields } });
  }

  it("o corretor cria, edita, encerra e reabre uma demanda", async () => {
    const jar = await loginWithLink(app, mailer, bia.email);
    const menu = await browse(app, jar, { url: "/painel" });
    expect(menu.body).toContain('href="/painel/demandas"');

    const nova = await browse(app, jar, { url: "/painel/demandas/nova" });
    expect(nova.statusCode).toBe(200);
    // A visibilidade começa em "só no painel".
    expect(nova.body).toMatch(/value="private"[^>]*checked/);

    const centro = await seedNeighborhood(db, "Centro");
    const created = await post(jar, "/painel/demandas", form({ neighborhoodId: centro }));
    expect(created.statusCode).toBe(303);
    const [row] = await db.select().from(demands);
    expect(row).toMatchObject({
      purpose: "sale",
      propertyType: "house",
      cityCode: PORTO_SEGURO,
      neighborhoodId: centro,
      minPriceCents: 30_000_000,
      maxPriceCents: 50_000_000,
      visibility: "private",
      status: "active",
      createdByUserId: bia.id,
      closedAt: null,
    });
    if (!row) throw new Error("sem demanda");
    // Depois de cadastrar, a página da demanda já mostra os imóveis que combinam.
    const url = `/painel/demandas/${row.id}`;
    expect(created.headers.location).toBe(`${url}?aviso=demanda-criada`);
    const page = await browse(app, jar, { url: `${url}?aviso=demanda-criada` });
    expect(page.body).toContain("Demanda cadastrada.");
    expect(page.body).toContain("Nenhum imóvel no ar combina");
    expect(page.body).toContain("Quer quintal para o cachorro.");

    const list = await browse(app, jar, { url: "/painel/demandas" });
    // O cliente no título, e o WhatsApp porque o contato é um telefone.
    expect(list.body).toMatch(new RegExp(`href="${url}">Cliente Exemplo<`));
    expect(list.body).toContain("https://wa.me/5573999990002?text=");
    expect(list.body).toContain("Compra · Casa");
    expect(list.body).toContain("Centro, Porto Seguro – BA");
    // O formato da moeda usa espaço não separável entre "R$" e o número.
    expect(plain(list.body)).toContain("De R$ 300.000,00 a R$ 500.000,00");
    expect(list.body).not.toContain("Pode ir ao marketplace");

    const edit = await browse(app, jar, { url: `${url}/editar` });
    expect(edit.statusCode).toBe(200);
    expect(edit.body).toContain('value="300.000,00"');
    const saved = await post(
      jar,
      url,
      form({ purpose: "rent", minPrice: "", maxPrice: "3.000", visibility: "marketplace" }),
    );
    expect(saved.statusCode).toBe(303);
    expect(saved.headers.location).toBe(`${url}?aviso=demanda-salva`);
    expect(await findDemand(db, brokerActor(bia), row.id)).toMatchObject({
      purpose: "rent",
      minPriceCents: null,
      maxPriceCents: 300_000,
      visibility: "marketplace",
      neighborhoodId: null,
    });

    const closed = await post(jar, `${url}/encerrar`);
    expect(closed.headers.location).toBe(`${url}?aviso=demanda-encerrada`);
    const afterClose = await findDemand(db, brokerActor(bia), row.id);
    expect(afterClose?.status).toBe("closed");
    expect(afterClose?.closedAt).toBeInstanceOf(Date);
    expect((await browse(app, jar, { url: "/painel/demandas" })).body).toContain(
      "Nenhuma demanda nesta lista.",
    );
    const encerradas = await browse(app, jar, { url: "/painel/demandas?estado=encerradas" });
    expect(plain(encerradas.body)).toContain("Até R$ 3.000,00/mês");

    const reopened = await post(jar, `${url}/reabrir`);
    expect(reopened.headers.location).toBe(`${url}?aviso=demanda-reaberta`);
    expect(await findDemand(db, brokerActor(bia), row.id)).toMatchObject({
      status: "active",
      closedAt: null,
    });
  });

  it("formulário inválido volta com 400, os valores digitados e as mensagens", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const response = await post(
      jar,
      "/painel/demandas",
      form({ minPrice: "muito", visibility: "", clientName: 'Fulana "Exemplo"' }),
    );
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Confira os campos destacados.");
    expect(response.body).toContain("Escolha onde a demanda pode aparecer.");
    expect(response.body).toContain('value="Fulana &#34;Exemplo&#34;"');
    expect(await db.select().from(demands)).toHaveLength(0);

    // "Atualizar municípios" só remonta a tela, sem gravar.
    const refresh = await post(jar, "/painel/demandas", form({ acao: "municipios" }));
    expect(refresh.statusCode).toBe(200);
    expect(await db.select().from(demands)).toHaveLength(0);
  });

  it("o corretor vê e muda só as próprias; dono e assistente veem todas", async () => {
    const own = await createDemand(db, brokerActor(bia), input);
    const foreign = await createDemand(db, brokerActor(caio), {
      ...input,
      clientName: "Cliente do Caio",
    });
    const jar = await loginWithLink(app, mailer, bia.email);
    const list = await browse(app, jar, { url: "/painel/demandas?estado=todas" });
    expect(list.body).toContain(own);
    expect(list.body).not.toContain(foreign);
    expect(list.body).not.toContain("Cliente do Caio");

    const ownCsrf = await csrfToken(app, jar, `/painel/demandas/${own}`);
    for (const [method, path] of [
      ["GET", ""],
      ["GET", "/editar"],
      ["POST", ""],
      ["POST", "/encerrar"],
      ["POST", "/reabrir"],
    ] as const) {
      const response = await browse(app, jar, {
        method,
        url: `/painel/demandas/${foreign}${path}`,
        ...(method === "POST"
          ? { form: { _csrf: ownCsrf, ...form({ clientName: "Invadido" }) } }
          : {}),
      });
      expect(response.statusCode, `${method} ${path}`).toBe(404);
      expect(response.body).not.toContain("Cliente do Caio");
    }
    expect(await findDemand(db, ownerActor(), foreign)).toMatchObject({
      clientName: "Cliente do Caio",
      status: "active",
    });
    // Inexistente: a mesma resposta.
    const missing = await browse(app, jar, { url: `/painel/demandas/${crypto.randomUUID()}` });
    expect(missing.statusCode).toBe(404);

    const assistant = await loginWithLink(app, mailer, users.assistant.email);
    const all = await browse(app, assistant, { url: "/painel/demandas" });
    expect(all.body).toContain(own);
    expect(all.body).toContain(foreign);
    expect((await browse(app, assistant, { url: `/painel/demandas/${foreign}` })).statusCode).toBe(
      200,
    );
    expect(await listDemands(db, ownerActor())).toHaveLength(2);
  });

  /** Imóvel com a oferta no ar, fictício. */
  async function seedOffer(
    title: string,
    property: Partial<typeof properties.$inferInsert> = {},
    offer: Partial<typeof offers.$inferInsert> = {},
  ) {
    const id = crypto.randomUUID();
    const now = new Date();
    const address = { city: "", neighborhood: "", reference: "Referência Interna" };
    await db.insert(properties).values({
      id,
      type: "house",
      title,
      description: "",
      ...address,
      cityCode: PORTO_SEGURO,
      locationPrecision: "neighborhood",
      createdAt: now,
      updatedAt: now,
      ...property,
    });
    await db.insert(offers).values({
      id: crypto.randomUUID(),
      propertyId: id,
      purpose: "sale",
      priceCents: 40_000_000,
      status: "published",
      available: true,
      publishedAt: now,
      createdAt: now,
      updatedAt: now,
      ...offer,
    });
    return id;
  }

  it("mostra só os imóveis no ar que combinam, com o link para enviar", async () => {
    const centro = await seedNeighborhood(db, "Centro");
    const house = await seedOffer("Casa Que Combina", { neighborhoodId: centro });
    await seedOffer("Bairro Escondido", { neighborhoodId: centro, locationPrecision: "city" });
    await seedOffer("Outro Bairro");
    await seedOffer("Outro Tipo", { neighborhoodId: centro, type: "apartment" });
    await seedOffer("Outra Cidade", { cityCode: CABRALIA });
    await seedOffer("Cara", { neighborhoodId: centro }, { priceCents: 50_000_001 });
    await seedOffer("Barata", { neighborhoodId: centro }, { priceCents: 29_999_999 });
    await seedOffer("Aluguel", { neighborhoodId: centro }, { purpose: "rent" });
    await seedOffer("Rascunho", { neighborhoodId: centro }, { status: "draft" });
    await seedOffer("Indisponível", { neighborhoodId: centro }, { available: false });
    const narrow = await createDemand(db, brokerActor(bia), { ...input, neighborhoodId: centro });
    const wide = await createDemand(db, brokerActor(bia), {
      ...input,
      clientName: "",
      clientContact: "cliente@exemplo.test",
    });
    const jar = await loginWithLink(app, mailer, bia.email);
    const list = await browse(app, jar, { url: "/painel/demandas" });
    expect(list.body).toContain("1 imóvel combina");
    expect(list.body).toContain("3 imóveis combinam");

    const page = await browse(app, jar, { url: `/painel/demandas/${narrow}` });
    expect(page.body).toContain("Imóveis no ar que combinam (1)");
    expect(page.body).toContain("Casa Que Combina");
    expect(page.body).toContain(`href="/imoveis/${house}?finalidade=sale"`);
    expect(page.body).toContain(encodeURIComponent(`/i/${house.slice(0, 8).toUpperCase()}?o=wa`));
    for (const title of [
      "Bairro Escondido",
      "Outro Bairro",
      "Outro Tipo",
      "Outra Cidade",
      "Cara",
      "Barata",
      "Rascunho",
      "Indisponível",
      "Referência Interna",
    ]) {
      expect(page.body, title).not.toContain(title);
    }

    // Contato por e-mail: o WhatsApp pergunta para quem enviar. O bairro escondido segue escondido.
    const open = await browse(app, jar, { url: `/painel/demandas/${wide}` });
    expect(open.body).toContain("Cliente sem nome");
    expect(open.body).toContain("Bairro Escondido");
    expect(open.body).toContain('href="https://wa.me/?text=');
    expect(open.body).not.toContain("tel:");

    await setDemandStatus(db, brokerActor(bia), narrow, "closed");
    const closed = await browse(app, jar, { url: `/painel/demandas/${narrow}` });
    expect(closed.body).not.toContain("Casa Que Combina");
    expect(closed.body).toContain("Reabrir demanda");
  });

  it("a busca acha por nome, telefone e região, sem o termo na URL nem demanda alheia", async () => {
    for (let index = 0; index < 9; index++) {
      await createDemand(db, brokerActor(bia), { ...input, clientName: `Pessoa ${index}` });
    }
    await createDemand(db, brokerActor(caio), { ...input, clientName: "Cliente do Caio" });
    const jar = await loginWithLink(app, mailer, bia.email);
    // Com poucas demandas, não há campo de busca.
    expect((await browse(app, jar, { url: "/painel/demandas" })).body).not.toContain(
      'name="termo"',
    );
    const joao = await createDemand(db, brokerActor(bia), {
      ...input,
      clientName: "João Modelo",
      clientContact: "(73) 98888-0003",
    });
    await setDemandStatus(db, brokerActor(bia), joao, "closed");
    expect((await browse(app, jar, { url: "/painel/demandas" })).body).toContain('name="termo"');
    for (const [termo, found] of [
      ["joao", "1 demanda encontrada"],
      ["73988880003", "1 demanda encontrada"],
      ["porto seguro", "10 demandas encontradas"],
      ["caio", "Nenhuma demanda encontrada"],
    ] as const) {
      const response = await post(jar, "/painel/demandas/busca", { termo });
      expect(response.headers.location).toMatch(/^\/painel\/demandas\?busca=[\w-]+$/);
      const page = await browse(app, jar, { url: response.headers.location as string });
      expect(page.body, termo).toContain(found);
      expect(page.body).not.toContain("Cliente do Caio");
    }
    const form = { termo: "joao" };
    const url = "/painel/demandas/busca";
    expect((await browse(app, jar, { method: "POST", url, form })).statusCode).toBe(403);
  });

  it("recusa sem sessão e sem CSRF", async () => {
    const anonymous = await app.inject({ url: "/painel/demandas" });
    expect(anonymous.statusCode).toBe(303);
    expect(anonymous.headers.location).toMatch(/^\/entrar(\?|$)/);
    const post401 = await app.inject({
      method: "POST",
      url: "/painel/demandas",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams(form()).toString(),
    });
    expect(post401.statusCode).toBe(401);
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const noCsrf = await browse(app, jar, {
      method: "POST",
      url: "/painel/demandas",
      form: form(),
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(await db.select().from(demands)).toHaveLength(0);
  });

  it("compartilha só a demanda ativa, marcada e com o marketplace conectado, sem o cliente", async () => {
    const shared = await createDemand(db, ownerActor(), { ...input, visibility: "marketplace" });
    await createDemand(db, ownerActor(), input);
    const closed = await createDemand(db, ownerActor(), { ...input, visibility: "marketplace" });
    await setDemandStatus(db, ownerActor(), closed, "closed");

    // Sem a conexão do dono, nada sai.
    expect(await listShareableDemands(db)).toEqual([]);
    const connection = await createManualConnection(db, users.owner.id, "Portal Exemplo");
    if (connection === "limit") throw new Error("limite");
    const list = await listShareableDemands(db);
    expect(list.map((item) => item.id)).toEqual([shared]);
    const text = JSON.stringify(list);
    expect(text).not.toContain("Cliente Exemplo");
    expect(text).not.toContain("99999-0002");
    expect(text).not.toContain("Observação interna");
    expect(text).not.toContain(users.owner.id);

    // Encerrar tira a demanda; revogar a conexão tira todas.
    await setDemandStatus(db, ownerActor(), shared, "closed");
    expect(await listShareableDemands(db)).toEqual([]);
    await setDemandStatus(db, ownerActor(), shared, "active");
    expect(await listShareableDemands(db)).toHaveLength(1);
    await revokeConnection(db, connection.id);
    expect(await listShareableDemands(db)).toEqual([]);
  });

  it("excluir o bairro deixa a demanda com qualquer bairro do município", async () => {
    const area = await seedNeighborhood(db, "Taperapuã");
    const id = await createDemand(db, ownerActor(), { ...input, neighborhoodId: area });
    expect(await deleteNeighborhood(db, area)).toBe("deleted");
    const [row] = await db.select().from(demands).where(eq(demands.id, id));
    expect(row).toMatchObject({ neighborhoodId: null, cityCode: PORTO_SEGURO });
  });

  it("remover o acesso do corretor mantém as demandas dele para o dono", async () => {
    const id = await createDemand(db, brokerActor(bia), input);
    await resetAuthData(db);
    const [row] = await db.select().from(demands).where(eq(demands.id, id));
    expect(row).toMatchObject({ createdByUserId: null, clientName: "Cliente Exemplo" });
  });
});
