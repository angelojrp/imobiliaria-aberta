import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  createListing,
  findProperty,
  publishOffer,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { saveContactRequest } from "../src/contacts/contacts.js";
import { appSettings, contacts, messageTemplates, teamMembers } from "../src/db/schema.js";
import { DEFAULT_TEMPLATES } from "../src/messages/model.js";
import { importTemplate, listStoredTemplates, loadTemplates } from "../src/messages/templates.js";
import { identityRows } from "../src/site/settings.js";
import {
  browse,
  CookieJar,
  csrfFrom,
  loginWithLink,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import {
  accepted,
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
} from "./helpers.js";

const house: PropertyInput = {
  type: "house",
  subtype: null,
  title: "Casa azul",
  description: "Perto da praia.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120,
  landArea: 300,
  cityCode: 2925303,
  city: "",
  neighborhoodId: null,
  reference: "",
  latitude: null,
  longitude: null,
  locationPrecision: "neighborhood",
};

/** Os textos dos links do WhatsApp da página, decodificados. */
const chatTexts = (body: string) =>
  [...body.matchAll(/https:\/\/wa\.me\/\d*\?text=([^"&]+)/g)].map((match) =>
    decodeURIComponent(match[1] ?? ""),
  );

describe("modelos de mensagem do WhatsApp (#494)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  let bia: SeededBroker;

  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    await app.backgroundTasks.settled();
    await resetCatalogData(db);
    house.neighborhoodId = await seedNeighborhood(db, "Centro");
    await resetAuthData(db);
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
    users = await seedUsers(db);
    bia = await seedBroker(db, "Bia Corretora", "bia@imobiliaria-exemplo.test", "5573999991001");
  });

  async function seedContact() {
    const propertyId = await createListing(db, house, { purpose: "sale", priceCents: 48_000_000 });
    const offerId = (await findProperty(db, propertyId))?.offers[0]?.id;
    if (!offerId) throw new Error("Oferta não criada.");
    await publishOffer(db, propertyId, offerId);
    const { id } = await saveContactRequest(
      db,
      {
        offerId,
        kind: "visit",
        name: "Ana Souza",
        phone: "5511900000000",
        email: null,
        period: "morning",
        message: null,
        origin: "direct",
      },
      accepted(),
    );
    await db.update(contacts).set({ assignedMemberId: bia.memberId }).where(eq(contacts.id, id));
    return { id, propertyId, offerId };
  }

  const login = (email: string) => loginWithLink(app, mailer, email);
  const owner = () => login(users.owner.email);

  async function post(jar: CookieJar, url: string, form: Record<string, string> = {}) {
    const page = await browse(app, jar, { url: "/painel/seguranca" });
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrfFrom(page.body), ...form } });
  }
  const save = (jar: CookieJar, situation: string, texto: string) =>
    post(jar, `/painel/modelos/${situation}`, { texto });

  it("o contato novo abre com o primeiro retorno; o respondido oferece outros modelos", async () => {
    const { id } = await seedContact();
    const jar = await owner();
    const passage = await post(jar, `/painel/contatos/${id}/responder`);
    expect(passage.statusCode).toBe(303);
    const [first] = chatTexts(
      (await browse(app, jar, { url: passage.headers.location as string })).body,
    );
    expect(first).toContain('Recebi o seu pedido sobre o imóvel "Casa azul"');

    const page = await browse(app, jar, { url: `/painel/contatos/${id}` });
    expect(page.body).toContain("Outra mensagem no WhatsApp");
    const texts = chatTexts(page.body);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain("Você ainda está procurando um imóvel?");
    expect(texts[1]).toContain('Recebi o seu pedido sobre o imóvel "Casa azul"');
    expect(texts.join(" ")).not.toContain("Souza");
  });

  it("não cita o título nem o link do anúncio que saiu do ar", async () => {
    const { id, propertyId, offerId } = await seedContact();
    await withdrawOffer(db, propertyId, offerId);
    const page = await browse(app, await owner(), { url: `/painel/contatos/${id}` });
    const [text] = chatTexts(page.body);
    expect(text).toBe(
      "Olá, Ana! Aqui é Dona Exemplo, de Imobiliária Exemplo. Recebi o seu pedido. Como posso ajudar?",
    );
  });

  it("o dono muda o modelo do site, e o corretor usa o próprio por cima", async () => {
    const { id } = await seedContact();
    const ownerJar = await owner();
    expect((await save(ownerJar, "first_reply", "Oi, {nome}! Sobre {titulo}.")).statusCode).toBe(
      303,
    );
    const brokerJar = await login(bia.email);
    const page = await browse(app, brokerJar, { url: "/painel/modelos" });
    expect(page.body).toContain("Usando o modelo do site.");
    expect((await save(brokerJar, "first_reply", "{corretor} aqui, {nome}.")).statusCode).toBe(303);

    const mine = await browse(app, brokerJar, { url: `/painel/contatos/${id}` });
    expect(chatTexts(mine.body)[0]).toBe("Bia Corretora aqui, Ana.");
    const theirs = await browse(app, ownerJar, { url: `/painel/contatos/${id}` });
    expect(chatTexts(theirs.body)[0]).toBe("Oi, Ana! Sobre Casa azul.");

    await post(brokerJar, "/painel/modelos/first_reply/restaurar");
    expect((await loadTemplates(db, bia.memberId)).first_reply).toMatchObject({
      body: "Oi, {nome}! Sobre {titulo}.",
      source: "site",
    });
  });

  it("não guarda cópia do texto igual ao herdado", async () => {
    await save(await owner(), "follow_up", DEFAULT_TEMPLATES.follow_up);
    expect(await db.select().from(messageTemplates)).toEqual([]);
  });

  it("recusa campo que não existe, sem gravar e devolvendo o texto", async () => {
    const response = await save(await owner(), "first_reply", "Olá {cpf}");
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("O campo {cpf} não existe.");
    expect(response.body).toContain("Olá {cpf}");
    expect(await db.select().from(messageTemplates)).toEqual([]);
  });

  it("o assistente e quem não entrou não editam", async () => {
    const jar = await login(users.assistant.email);
    expect((await browse(app, jar, { url: "/painel/modelos" })).statusCode).toBe(403);
    expect((await save(jar, "first_reply", "Oi")).statusCode).toBe(403);
    expect((await browse(app, new CookieJar(), { url: "/painel/modelos" })).statusCode).toBe(303);
  });

  it("o modelo do corretor some com a pessoa da Equipe, e a importação não sobrescreve", async () => {
    expect(await importTemplate(db, bia.memberId, "follow_up", "Primeiro")).toBe(true);
    expect(await importTemplate(db, bia.memberId, "follow_up", "Segundo")).toBe(false);
    expect(await listStoredTemplates(db)).toEqual([
      { situation: "follow_up", memberId: bia.memberId, text: "Primeiro" },
    ]);
    await db.delete(teamMembers).where(eq(teamMembers.id, bia.memberId));
    expect(await listStoredTemplates(db)).toEqual([]);
  });
});
