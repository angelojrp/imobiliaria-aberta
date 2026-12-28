import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { listPanelOffers } from "../src/catalog/catalog.js";
import { findCity } from "../src/catalog/places.js";
import { appSettings, demands, offers, properties, pushSubscriptions } from "../src/db/schema.js";
import { listNewPropertyMatches } from "../src/demands/alerts.js";
import {
  createDemand,
  type DemandListItem,
  listDemands,
  setDemandStatus,
} from "../src/demands/demands.js";
import { type DemandInput, parseDemand } from "../src/demands/forms.js";
import { matchingDemands, offerMatches } from "../src/demands/matches.js";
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
import { createTestApp, resetAuthData, resetCatalogData, TEST_BASE_URL } from "./helpers.js";
import { CapturingPush, FakeDevice } from "./push-helpers.js";

const PORTO_SEGURO = 2925303;

const input: DemandInput = {
  purpose: "sale",
  propertyType: null,
  cityCode: PORTO_SEGURO,
  neighborhoodId: null,
  minPriceCents: null,
  maxPriceCents: 50_000_000,
  minBedrooms: null,
  minParkingSpaces: null,
  minArea: null,
  clientName: "Cliente Sigiloso",
  clientContact: "(73) 99999-0002",
  notes: "Observação interna",
  visibility: "private",
};

const base: Record<string, string> = {
  purpose: "sale",
  propertyType: "",
  state: "BA",
  cityCode: String(PORTO_SEGURO),
  neighborhoodId: "",
  minPrice: "",
  maxPrice: "",
  clientName: "",
  clientContact: "",
  notes: "",
  visibility: "private",
};

describe("demanda detalhada e aviso de imóvel compatível (#492)", async () => {
  const push = new CapturingPush();
  const { app, db, mailer } = await createTestApp({}, { pushTransport: push.transport });
  let users: SeededUsers;
  let bia: SeededBroker;
  let caio: SeededBroker;

  afterAll(async () => {
    await app.backgroundTasks.settled();
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    await app.backgroundTasks.settled();
    await resetCatalogData(db);
    await resetAuthData(db);
    mailer.messages.length = 0;
    push.sent.length = 0;
    users = await seedUsers(db);
    bia = await seedBroker(db, "Bia Exemplo", "bia@imobiliaria-exemplo.test", "5573999991001");
    caio = await seedBroker(db, "Caio Exemplo", "caio@imobiliaria-exemplo.test", "5573999991002");
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Porto Seguro", color: "#1f5f8b" }),
      );
  });

  const ownerActor = () => ({ userId: users.owner.id, role: "owner" as const });
  const brokerActor = (broker: SeededBroker) => ({
    userId: broker.id,
    role: "broker" as const,
    memberId: broker.memberId,
  });

  /** Imóvel com uma oferta, fictício; por padrão, no ar desde agora. */
  async function seedProperty(
    title: string,
    property: Partial<typeof properties.$inferInsert> = {},
    offer: Partial<typeof offers.$inferInsert> = {},
  ) {
    const id = crypto.randomUUID();
    const offerId = crypto.randomUUID();
    const now = new Date();
    await db.insert(properties).values({
      id,
      type: "house",
      title,
      description: "",
      city: "",
      neighborhood: "",
      reference: "",
      cityCode: PORTO_SEGURO,
      locationPrecision: "neighborhood",
      bedrooms: 3,
      parkingSpaces: 2,
      builtArea: 120,
      landArea: 300,
      createdAt: now,
      updatedAt: now,
      ...property,
    });
    await db.insert(offers).values({
      id: offerId,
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
    return { id, offerId };
  }

  async function post(jar: CookieJar, url: string, fields: Record<string, string> = {}) {
    const csrf = await csrfToken(app, jar, "/painel/demandas/nova");
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrf, ...fields } });
  }

  async function enableDevice(email: string) {
    const jar = await loginWithLink(app, mailer, email);
    const device = new FakeDevice();
    // A tela gera as chaves de envio do site na primeira visita.
    await browse(app, jar, { url: "/painel/avisos-no-celular" });
    await post(jar, "/painel/avisos-no-celular/aparelhos", device.subscription());
    return { jar, device };
  }

  const received = (device: FakeDevice) =>
    push.sent
      .filter((request) => request.endpoint === device.endpoint)
      .map((request) => device.read(request));

  it("lê os mínimos do formulário, com os limites da busca pública", async () => {
    const porto = await findCity(db, PORTO_SEGURO);
    const parsed = parseDemand(
      { ...base, minBedrooms: "3", minParkingSpaces: "1", minArea: "1.200,5" },
      porto,
      undefined,
    );
    expect(parsed.ok && parsed.value).toMatchObject({
      minBedrooms: 3,
      minParkingSpaces: 1,
      minArea: 1200.5,
    });
    const empty = parseDemand(base, porto, undefined);
    expect(empty.ok && empty.value).toMatchObject({
      minBedrooms: null,
      minParkingSpaces: null,
      minArea: null,
    });
    const wrong = parseDemand(
      { ...base, minBedrooms: "0", minParkingSpaces: "21", minArea: "grande" },
      porto,
      undefined,
    );
    expect(wrong.ok ? [] : Object.keys(wrong.errors).sort()).toEqual([
      "minArea",
      "minBedrooms",
      "minParkingSpaces",
    ]);
  });

  it("grava os mínimos pela tela e os mostra na demanda e na edição", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const created = await post(jar, "/painel/demandas", {
      ...base,
      minBedrooms: "3",
      minParkingSpaces: "1",
      minArea: "90,5",
    });
    expect(created.statusCode).toBe(303);
    const [row] = await db.select().from(demands);
    expect(row).toMatchObject({ minBedrooms: 3, minParkingSpaces: 1, minArea: 90.5 });
    const url = `/painel/demandas/${row?.id}`;
    const page = await browse(app, jar, { url });
    expect(page.body).toContain("3+ quartos · 1+ vaga · a partir de 90,5 m²");
    const edit = await browse(app, jar, { url: `${url}/editar` });
    expect(edit.body).toContain('value="90,5"');
  });

  it("os dois lados usam a mesma regra; demanda sem mínimos combina como antes", async () => {
    await seedProperty("Casa Completa");
    await seedProperty("Casa Sem Dados", {
      bedrooms: null,
      parkingSpaces: null,
      builtArea: null,
      landArea: null,
    });
    await seedProperty("Casa Pequena", { bedrooms: 1, parkingSpaces: 0, builtArea: 50 });
    await seedProperty("Terreno Grande", {
      type: "land",
      bedrooms: null,
      parkingSpaces: null,
      builtArea: null,
      landArea: 500,
    });
    const old = await createDemand(db, brokerActor(bia), input);
    const rooms = await createDemand(db, brokerActor(bia), {
      ...input,
      minBedrooms: 3,
      minParkingSpaces: 2,
    });
    // Área: construída na casa, do terreno no terreno.
    const area = await createDemand(db, brokerActor(bia), { ...input, minArea: 120 });
    const big = await createDemand(db, brokerActor(bia), { ...input, minArea: 301 });

    const all = await listPanelOffers(db);
    const items = await listDemands(db, brokerActor(bia));
    const titles = (demand: DemandListItem) =>
      all
        .filter((offer) => offerMatches(demand, offer))
        .map((offer) => offer.property.title)
        .sort();
    const byId = new Map(items.map((item) => [item.id, titles(item)]));
    expect(byId.get(old)).toEqual([
      "Casa Completa",
      "Casa Pequena",
      "Casa Sem Dados",
      "Terreno Grande",
    ]);
    expect(byId.get(rooms)).toEqual(["Casa Completa"]);
    expect(byId.get(area)).toEqual(["Casa Completa", "Terreno Grande"]);
    expect(byId.get(big)).toEqual(["Terreno Grande"]);

    // Do lado do imóvel, o resultado é o mesmo, oferta a oferta.
    for (const offer of all) {
      expect(
        matchingDemands(items, [offer])
          .map((match) => match.demand.id)
          .sort(),
      ).toEqual(
        items
          .filter((item) => byId.get(item.id)?.includes(offer.property.title))
          .map((item) => item.id)
          .sort(),
      );
    }
  });

  it("o imóvel mostra quem procura, sem demanda alheia, encerrada nem imóvel fora do ar", async () => {
    const { id } = await seedProperty("Casa da Bia", { createdByUserId: bia.id });
    const own = await createDemand(db, brokerActor(bia), input);
    const foreign = await createDemand(db, brokerActor(caio), {
      ...input,
      clientName: "Cliente do Caio",
    });
    const closed = await createDemand(db, brokerActor(bia), {
      ...input,
      clientName: "Cliente Encerrado",
    });
    await setDemandStatus(db, brokerActor(bia), closed, "closed");

    const jar = await loginWithLink(app, mailer, bia.email);
    const page = await browse(app, jar, { url: `/painel/imoveis/${id}` });
    expect(page.body).toContain("Quem procura algo assim");
    expect(page.body).toContain("1 procura de cliente combina com este imóvel.");
    expect(page.body).toContain(`/painel/demandas/${own}`);
    expect(page.body).not.toContain(foreign);
    expect(page.body).not.toContain("Cliente do Caio");
    expect(page.body).not.toContain("Cliente Encerrado");
    // A mensagem para copiar leva o link do anúncio.
    expect(page.body).toContain("data-copy-message");
    expect(page.body).toContain(`${TEST_BASE_URL}/i/${id.slice(0, 8).toUpperCase()}?o=wa`);

    const owner = await loginWithLink(app, mailer, users.owner.email);
    const all = await browse(app, owner, { url: `/painel/imoveis/${id}` });
    expect(all.body).toContain("2 procuras de clientes combinam com este imóvel.");
    expect(all.body).toContain("Cliente do Caio");

    await db.update(offers).set({ available: false }).where(eq(offers.propertyId, id));
    const off = await browse(app, jar, { url: `/painel/imoveis/${id}` });
    expect(off.body).not.toContain("Quem procura algo assim");
    expect(off.body).not.toContain("Cliente Sigiloso");
    const match = await browse(app, jar, { url: `/painel/demandas/combinam/${id}` });
    expect(match.body).toContain("Este imóvel não está no ar.");
    expect(match.body).not.toContain("Cliente Sigiloso");
  });

  it("nenhum dado da demanda aparece em resposta pública", async () => {
    const { id } = await seedProperty("Casa Pública");
    await createDemand(db, ownerActor() as never, { ...input, visibility: "marketplace" });
    for (const url of ["/", "/imoveis", `/imoveis/${id}`, "/sitemap.xml"]) {
      const response = await app.inject({ url });
      expect(response.body, url).not.toContain("Cliente Sigiloso");
      expect(response.body, url).not.toContain("99999-0002");
      expect(response.body, url).not.toContain("Observação interna");
      expect(response.body, url).not.toContain("Quem procura");
    }
    const match = await app.inject({ url: `/painel/demandas/combinam/${id}` });
    expect(match.statusCode).toBe(303);
  });

  it("o Início avisa o responsável, com a contagem só das demandas dele", async () => {
    const { id } = await seedProperty("Casa Nova");
    await seedProperty("Casa Antiga", {}, { publishedAt: new Date(Date.now() - 8 * 86_400_000) });
    await createDemand(db, brokerActor(bia), input);
    await createDemand(db, brokerActor(bia), { ...input, clientName: "Outro Cliente" });
    await createDemand(db, brokerActor(caio), input);
    // Sem autor (acesso removido ou importação): é do dono.
    const orphan = await createDemand(db, brokerActor(caio), input);
    await db.update(demands).set({ createdByUserId: null }).where(eq(demands.id, orphan));

    const counts = async (actor: { userId: string; role: "owner" | "broker" | "assistant" }) =>
      (await listNewPropertyMatches(db, actor)).map(({ title, demandCount }) => [
        title,
        demandCount,
      ]);
    expect(await counts(brokerActor(bia))).toEqual([["Casa Nova", 2]]);
    expect(await counts(brokerActor(caio))).toEqual([["Casa Nova", 1]]);
    expect(await counts(ownerActor())).toEqual([["Casa Nova", 1]]);
    expect(await counts({ userId: users.assistant.id, role: "assistant" })).toEqual([]);

    const jar = await loginWithLink(app, mailer, bia.email);
    const home = await browse(app, jar, { url: "/painel" });
    expect(home.body).toContain("1 imóvel novo combina com 2 procuras de clientes");
    expect(home.body).toContain(`href="/painel/demandas/combinam/${id}"`);
    expect(home.body).not.toContain("Cliente Sigiloso");
    expect(home.body).not.toContain("Casa Antiga</a>");

    const match = await browse(app, jar, { url: `/painel/demandas/combinam/${id}` });
    expect(match.body).toContain("Outro Cliente");
    expect(match.body).not.toContain("também combina");
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const ownerMatch = await browse(app, owner, { url: `/painel/demandas/combinam/${id}` });
    expect(ownerMatch.body).toContain("Ver no imóvel as outras 3 procuras que também combinam");
  });

  it("publicar mostra a contagem e avisa no celular cada responsável, sem o cliente", async () => {
    const { id, offerId } = await seedProperty(
      "Casa a Publicar",
      {},
      { status: "draft", publishedAt: null },
    );
    await createDemand(db, brokerActor(bia), input);
    await createDemand(db, brokerActor(bia), input);
    await createDemand(db, brokerActor(caio), input);
    const closed = await createDemand(db, brokerActor(bia), input);
    await setDemandStatus(db, brokerActor(bia), closed, "closed");
    const biaPhone = await enableDevice(bia.email);
    const caioPhone = await enableDevice(caio.email);
    const owner = await enableDevice(users.owner.email);

    const url = `/painel/imoveis/${id}/ofertas/${offerId}/publicar`;
    const published = await post(owner.jar, url);
    expect(published.statusCode).toBe(303);
    await app.backgroundTasks.settled();
    const screen = await browse(app, owner.jar, { url: published.headers.location as string });
    expect(screen.body).toContain(
      "Oferta publicada. Ela já aparece no site. 3 procuras de clientes combinam",
    );

    expect(received(biaPhone.device)).toEqual([
      {
        title: "1 imóvel novo combina com 2 procuras de clientes",
        body: "Casa a Publicar",
        path: `/painel/demandas/combinam/${id}`,
        tag: `demandas-${id}`,
      },
    ]);
    expect(received(caioPhone.device).map((item) => item.title)).toEqual([
      "1 imóvel novo combina com 1 procura de cliente",
    ]);
    // O dono não cadastrou nenhuma delas.
    expect(received(owner.device)).toEqual([]);
    expect(JSON.stringify(received(biaPhone.device))).not.toContain("Sigiloso");

    // Retirar e publicar de novo não é imóvel novo para o celular.
    push.sent.length = 0;
    await post(owner.jar, `/painel/imoveis/${id}/ofertas/${offerId}/retirar`);
    await post(owner.jar, url);
    await app.backgroundTasks.settled();
    expect(push.sent).toHaveLength(0);
    await db.delete(pushSubscriptions);
  });
});
