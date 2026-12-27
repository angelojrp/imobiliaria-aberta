import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { renewFeedKey } from "../src/agenda/feeds.js";
import { dateToBrasilia } from "../src/agenda/model.js";
import { findVisit } from "../src/agenda/visits.js";
import type { CatalogActor } from "../src/catalog/access.js";
import {
  addOffer,
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { loadConfig } from "../src/config.js";
import {
  countContacts,
  eraseContact,
  findContact,
  monthSummary,
  setContactStage,
} from "../src/contacts/contacts.js";
import { signLinkToken } from "../src/contacts/link-token.js";
import {
  countCustomers,
  countCustomersErasedByReduction,
  createCustomer,
  eraseContactPerson,
  eraseCustomer,
  findCustomer,
  linkToCustomer,
  listExpiringCustomers,
  listSamePhone,
  purgeExpiredCustomers,
  unlinkEffect,
  unlinkFromCustomer,
} from "../src/customers/customers.js";
import {
  appSettings,
  contacts,
  customers,
  demands,
  ownerReportLinks,
  teamMembers,
  visits,
} from "../src/db/schema.js";
import {
  findDemand,
  findDemandItem,
  setDemandStatus,
  updateDemand,
} from "../src/demands/demands.js";
import { digestMessage } from "../src/pending/digest.js";
import { ZipReader } from "../src/portability/zip.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  type CookieJar,
  csrfFrom,
  loginWithLink,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import {
  CONSENT_VERSION,
  CUSTOMER_CONSENT_VERSION,
  createTestApp,
  expectNoThirdPartyData,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  seedThirdPartyData,
  TEST_BASE_URL,
  termFrom,
} from "./helpers.js";

const house: PropertyInput = {
  type: "house",
  title: "Casa com quintal",
  description: "Casa térrea.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120,
  landArea: 300,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  neighborhoodId: null,
  reference: "",
  latitude: null,
  longitude: null,
  locationPrecision: "neighborhood",
};

const BASE = "/painel/clientes";
const PHONE = "5511900000000";
const DAY = 24 * 60 * 60 * 1000;

/** O mesmo dia, `months` meses antes de `from`. */
function monthsAgo(months: number, from = new Date()): Date {
  const date = new Date(from);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date;
}

describe("variável CUSTOMER_RETENTION_MONTHS", () => {
  const read = (value?: string) => {
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: "mysql://u:p@db.exemplo.test/site",
      BASE_URL: TEST_BASE_URL,
      AUTH_SECRET: "test-secret-0123456789abcdef0123456789",
      CUSTOMER_RETENTION_MONTHS: value,
    });
    return [config.CUSTOMER_RETENTION_MONTHS, config.invalidRetention];
  };

  it("sem a variável, o prazo é de 24 meses; fora dos limites, também, com aviso", () => {
    expect(read()).toEqual([24, []]);
    expect(read("")).toEqual([24, []]);
    expect(read("36")).toEqual([36, []]);
    for (const value of ["5", "61", "doze"]) expect(read(value), value).toEqual([24, ["customer"]]);
  });
});

describe("ficha de cliente (#487)", async () => {
  const { app, db, mailer, config } = await createTestApp();
  let users: SeededUsers;
  let broker: SeededBroker;
  let other: SeededBroker;
  let owner: CatalogActor;
  let agent: CatalogActor;
  let otherAgent: CatalogActor;

  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    await resetCatalogData(db);
    house.neighborhoodId = await seedNeighborhood(db, "Centro");
    await resetAuthData(db);
    mailer.messages.length = 0;
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
      ]);
    users = await seedUsers(db);
    broker = await seedBroker(db);
    other = await seedBroker(
      db,
      "Outro Corretor",
      "outro@imobiliaria-exemplo.test",
      "5573999991002",
    );
    owner = { userId: users.owner.id, role: "owner", memberId: null };
    agent = { userId: broker.id, role: "broker", memberId: broker.memberId };
    otherAgent = { userId: other.id, role: "broker", memberId: other.memberId };
  });

  async function seedListing(memberId: string | null = broker.memberId, title = house.title) {
    const id = await createListing(
      db,
      { ...house, title },
      { purpose: "sale", priceCents: 48_000_000 },
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("Oferta não criada.");
    await publishOffer(db, id, offer.id);
    if (memberId) await setResponsibleMember(db, id, memberId);
    return { id, offerId: offer.id };
  }

  async function seedContact(
    offerId: string | null,
    more: Partial<typeof contacts.$inferInsert> = {},
  ) {
    const id = randomUUID();
    const at = more.createdAt ?? new Date();
    await db.insert(contacts).values({
      id,
      offerId,
      kind: "visit",
      period: "morning",
      name: "Ana Souza",
      phone: PHONE,
      email: "ana@exemplo.test",
      message: "Quero visitar",
      origin: "site",
      status: "new",
      consentVersion: CONSENT_VERSION,
      consentAt: at,
      retentionMonths: 6,
      createdAt: at,
      updatedAt: at,
      ...more,
    });
    return id;
  }

  async function seedVisit(propertyId: string, more: Partial<typeof visits.$inferInsert> = {}) {
    const id = randomUUID();
    await db.insert(visits).values({
      id,
      propertyId,
      guestName: more.contactId ? null : "Ana Souza",
      agentUserId: broker.id,
      startsAt: new Date(),
      status: "pending",
      createdAt: new Date(),
      updatedAt: new Date(),
      ...more,
    });
    return id;
  }

  async function seedDemand(more: Partial<typeof demands.$inferInsert> = {}) {
    const id = randomUUID();
    await db.insert(demands).values({
      id,
      purpose: "sale",
      cityCode: house.cityCode,
      clientName: "Ana Souza",
      clientContact: "(11) 90000-0000",
      notes: "Quer quintal",
      visibility: "private",
      status: "active",
      createdByUserId: broker.id,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...more,
    });
    return id;
  }

  async function seedCustomer(more: Partial<typeof customers.$inferInsert> = {}) {
    const id = randomUUID();
    const at = more.interactedAt ?? new Date();
    await db.insert(customers).values({
      id,
      name: "Ana Souza",
      phone: PHONE,
      email: "ana@exemplo.test",
      notes: "Prefere manhã",
      assignedMemberId: broker.memberId,
      consentVersion: CUSTOMER_CONSENT_VERSION,
      consentOn: dateToBrasilia(at).day,
      retentionMonths: 24,
      registeredByUserId: broker.id,
      interactedAt: at,
      createdAt: at,
      updatedAt: at,
      ...more,
    });
    return id;
  }

  const contactRow = async (id: string) =>
    (await db.select().from(contacts).where(eq(contacts.id, id)))[0];
  const visitRow = async (id: string) =>
    (await db.select().from(visits).where(eq(visits.id, id)))[0];
  const demandRow = async (id: string) =>
    (await db.select().from(demands).where(eq(demands.id, id)))[0];
  const customerRow = async (id: string) =>
    (await db.select().from(customers).where(eq(customers.id, id)))[0];
  const findDemandInput = async (id: string) => {
    const demand = await findDemand(db, owner, id);
    if (!demand) throw new Error("Demanda não encontrada.");
    return {
      purpose: demand.purpose,
      propertyType: demand.propertyType,
      cityCode: demand.cityCode,
      neighborhoodId: demand.neighborhoodId,
      minPriceCents: demand.minPriceCents,
      maxPriceCents: demand.maxPriceCents,
      minBedrooms: demand.minBedrooms,
      minParkingSpaces: demand.minParkingSpaces,
      minArea: demand.minArea,
      clientName: "Ana Souza",
      clientContact: PHONE,
      notes: demand.notes,
      visibility: demand.visibility,
    };
  };
  const allCustomers = () => db.select().from(customers);
  const login = (user: { email: string }) => loginWithLink(app, mailer, user.email);

  /** POST com o CSRF da lista de clientes. */
  async function post(jar: CookieJar, url: string, form: Record<string, string> = {}) {
    const page = await browse(app, jar, { url: "/painel/clientes/nova" });
    return browse(app, jar, {
      method: "POST",
      url,
      form: { _csrf: csrfFrom(page.body), ...form },
    });
  }

  const today = () => dateToBrasilia(new Date()).day;
  const form = (more: Record<string, string> = {}) => ({
    nome: "Ana Souza",
    telefone: "(11) 90000-0000",
    email: "",
    observacoes: "",
    termo: `${CUSTOMER_CONSENT_VERSION}:24`,
    concordancia: "1",
    dia: today(),
    ...more,
  });

  describe("criar", () => {
    it("a partir do contato: já preenchida, com a concordância registrada, e ligada a ele", async () => {
      const { offerId } = await seedListing();
      const contactId = await seedContact(offerId);
      const jar = await login(broker);
      const detail = await browse(app, jar, { url: `/painel/contatos/${contactId}` });
      expect(detail.body).toContain(`${BASE}/nova?contato=${contactId}`);

      const page = await browse(app, jar, { url: `${BASE}/nova?contato=${contactId}` });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('value="Ana Souza"');
      expect(page.body).toContain('value="+55 (11) 90000-0000"');
      expect(page.body).toContain('value="ana@exemplo.test"');
      expect(page.body).toContain("Os dados são apagados 24 meses depois do último atendimento");
      expect(page.body).toContain("Não anote documentos");
      expect(page.body).not.toMatch(/name="concordancia"[^>]*checked/);
      expect(page.body).not.toContain('name="responsavel"');
      expect(termFrom(page.body)).toBe(`${CUSTOMER_CONSENT_VERSION}:24`);

      // O corretor é o responsável, mesmo que o envio diga outra pessoa.
      const saved = await post(
        jar,
        `${BASE}/nova`,
        form({ contato: contactId, responsavel: other.memberId, observacoes: "Tem um cachorro" }),
      );
      expect(saved.statusCode).toBe(303);
      const [customer] = await allCustomers();
      expect(saved.headers.location).toBe(`${BASE}/${customer?.id}?aviso=criada`);
      expect(customer).toMatchObject({
        name: "Ana Souza",
        phone: PHONE,
        email: null,
        notes: "Tem um cachorro",
        assignedMemberId: broker.memberId,
        consentVersion: CUSTOMER_CONSENT_VERSION,
        consentOn: today(),
        retentionMonths: 24,
        registeredByUserId: broker.id,
      });
      // O contato mantém a versão e o prazo que a pessoa aceitou no formulário.
      expect(await contactRow(contactId)).toMatchObject({
        customerId: customer?.id,
        consentVersion: CONSENT_VERSION,
        retentionMonths: 6,
      });
      // Outra ficha do mesmo contato não nasce: a tela volta a ele.
      const again = await post(jar, `${BASE}/nova`, form({ contato: contactId }));
      expect(again.headers.location).toBe(`/painel/contatos/${contactId}#ficha`);
      expect(await allCustomers()).toHaveLength(1);
    });

    it("abre uma seleção nova pela ficha, sem levar a pessoa no endereço (#493)", async () => {
      const id = await seedCustomer();
      const page = await browse(app, await login(users.owner), { url: `/painel/clientes/${id}` });
      expect(page.body).toContain('href="/painel/selecoes/nova"');
    });

    it("sem a marcação, com dia futuro ou dado inválido, nada é gravado", async () => {
      const jar = await login(broker);
      const tomorrow = dateToBrasilia(new Date(Date.now() + DAY)).day;
      const cases: [Record<string, string>, string][] = [
        [{ concordancia: "" }, "Marque que a pessoa foi informada"],
        [{ dia: tomorrow }, "Não pode ser um dia futuro"],
        [{ dia: "" }, "Informe o dia"],
        [{ nome: "" }, "Informe o nome da pessoa"],
        [{ telefone: "90000-0000" }, "Informe o telefone com DDD"],
        [{ email: "ana@" }, "Confira o e-mail"],
        [{ observacoes: "a".repeat(2001) }, "As observações podem ter até 2000"],
      ];
      for (const [change, message] of cases) {
        const response = await post(jar, `${BASE}/nova`, form(change));
        expect(response.statusCode, message).toBe(400);
        expect(response.body, message).toContain(message);
      }
      // O texto ou o prazo mudou com a tela aberta: volta com o novo e a caixa vazia.
      const stale = await post(
        jar,
        `${BASE}/nova`,
        form({ termo: `${CUSTOMER_CONSENT_VERSION}:36`, observacoes: "Digitado" }),
      );
      expect(stale.statusCode).toBe(400);
      expect(stale.body).toContain("O texto da autorização mudou");
      expect(stale.body).toContain("Digitado");
      expect(stale.body).not.toMatch(/name="concordancia"[^>]*checked/);
      expect(await allCustomers()).toHaveLength(0);
    });

    it("sugere a ficha com o mesmo telefone, só entre as que a pessoa vê", async () => {
      const mine = await seedCustomer({ name: "Ana Minha" });
      const { offerId } = await seedListing(other.memberId);
      const contactId = await seedContact(offerId, { assignedMemberId: other.memberId });

      // Para o outro corretor, a ficha não existe: nem sugestão nem aviso, na tela e no envio.
      const outsider = await login(other);
      const page = await browse(app, outsider, { url: `${BASE}/nova?contato=${contactId}` });
      expect(page.body).not.toContain("Ana Minha");
      expect(page.body).not.toContain("Já há ficha");
      const contact = await browse(app, outsider, { url: `/painel/contatos/${contactId}` });
      expect(contact.body).not.toContain("Ana Minha");
      expect(contact.body).not.toContain("Já há ficha");
      expect(await listSamePhone(db, otherAgent, PHONE, new Date())).toEqual([]);
      const saved = await post(outsider, `${BASE}/nova`, form({ contato: contactId }));
      expect(saved.statusCode).toBe(303);

      // Para quem a vê, o envio para e oferece as duas saídas.
      const jar = await login(broker);
      const repeated = await post(jar, `${BASE}/nova`, form());
      expect(repeated.statusCode).toBe(409);
      expect(repeated.body).toContain("Ana Minha");
      expect(repeated.body).toContain(`${BASE}/${mine}`);
      expect(repeated.body).toContain("Criar mesmo assim");
      expect(await allCustomers()).toHaveLength(2);
      const forced = await post(jar, `${BASE}/nova`, form({ mesmo_assim: "1" }));
      expect(forced.statusCode).toBe(303);
      expect(await allCustomers()).toHaveLength(3);
    });

    it("a partir da demanda: aproveita o telefone e deixa de guardar o nome em texto livre", async () => {
      const demandId = await seedDemand();
      const jar = await login(broker);
      const page = await browse(app, jar, { url: `${BASE}/nova?demanda=${demandId}` });
      expect(page.body).toContain('value="Ana Souza"');
      expect(page.body).toContain('value="+55 (11) 90000-0000"');
      expect((await post(jar, `${BASE}/nova`, form({ demanda: demandId }))).statusCode).toBe(303);
      expect(await demandRow(demandId)).toMatchObject({
        clientName: "",
        clientContact: "",
        notes: "Quer quintal",
      });
      // Quem vê a ficha continua lendo o nome e o contato, agora dela.
      const demand = await browse(app, jar, { url: `/painel/demandas/${demandId}` });
      expect(demand.body).toContain("Ana Souza");
      expect(demand.body).toContain("+55 (11) 90000-0000");
      const list = await browse(app, jar, { url: "/painel/demandas" });
      expect(list.body).toContain("Ana Souza");
    });

    it("dono escolhe o responsável; o pedido do proprietário não vira ficha", async () => {
      const { offerId } = await seedListing();
      const contactId = await seedContact(offerId, { assignedMemberId: broker.memberId });
      const jar = await login(users.owner);
      const page = await browse(app, jar, { url: `${BASE}/nova?contato=${contactId}` });
      expect(page.body).toMatch(new RegExp(`value="${broker.memberId}" selected`));
      const wrong = await post(jar, `${BASE}/nova`, form({ responsavel: randomUUID() }));
      expect(wrong.statusCode).toBe(400);
      expect(wrong.body).toContain("Escolha uma pessoa da lista.");
      const free = await post(jar, `${BASE}/nova`, form({ responsavel: "" }));
      expect(free.statusCode).toBe(303);
      expect((await allCustomers())[0]).toMatchObject({ assignedMemberId: null });

      const lead = await seedContact(null, { kind: "owner", period: null });
      expect((await browse(app, jar, { url: `${BASE}/nova?contato=${lead}` })).statusCode).toBe(
        404,
      );
      const refused = await post(jar, `${BASE}/nova`, form({ contato: lead, mesmo_assim: "1" }));
      expect(refused.statusCode).toBe(404);
      const [customer] = await allCustomers();
      expect(await linkToCustomer(db, customer?.id ?? "", { kind: "contact", id: lead })).toBe(
        false,
      );
    });

    it("o corretor sem pessoa da Equipe não cria uma ficha que ele não veria", async () => {
      await db.update(teamMembers).set({ userId: null }).where(eq(teamMembers.id, broker.memberId));
      const jar = await login(broker);
      const page = await browse(app, jar, { url: `${BASE}/nova` });
      expect(page.body).toContain("não está ligado a uma pessoa da Equipe");
      const other = await browse(app, jar, { url: "/painel/demandas/nova" });
      const response = await browse(app, jar, {
        method: "POST",
        url: `${BASE}/nova`,
        form: { _csrf: csrfFrom(other.body), ...form() },
      });
      expect(response.statusCode).toBe(403);
      expect(await allCustomers()).toHaveLength(0);
    });

    it("dois cliques ao mesmo tempo criam uma ficha só", async () => {
      const { offerId } = await seedListing();
      const id = await seedContact(offerId);
      const create = () =>
        createCustomer(
          db,
          agent,
          {
            name: "Ana Souza",
            phone: PHONE,
            email: null,
            notes: "",
            assignedMemberId: broker.memberId,
            consentVersion: CUSTOMER_CONSENT_VERSION,
            consentOn: today(),
            retentionMonths: 24,
          },
          { source: { kind: "contact", id }, allowSamePhone: true, now: new Date() },
        );
      const outcomes = (await Promise.all([create(), create()])).map((result) => result.outcome);
      expect(outcomes.sort()).toEqual(["created", "source-changed"]);
      expect(await allCustomers()).toHaveLength(1);
    });
  });

  describe("quem vê", () => {
    it("o corretor recebe o mesmo 404 na ficha alheia, na inexistente e na malformada", async () => {
      const id = await seedCustomer();
      const { offerId } = await seedListing(other.memberId);
      const contactId = await seedContact(offerId, { assignedMemberId: other.memberId });
      const jar = await login(other);
      const bodies = new Set<string>();
      for (const target of [id, randomUUID(), "abc"]) {
        for (const path of ["", "/editar", "/apagar", "/desligar?contato=abc"]) {
          const response = await browse(app, jar, { url: `${BASE}/${target}${path}` });
          expect(response.statusCode, `${target}${path}`).toBe(404);
          expect(response.body).not.toContain("Ana Souza");
          bodies.add(response.body.replace(/(name="_csrf" value|data-csrf)="[^"]*"/g, ""));
        }
        expect((await post(jar, `${BASE}/${target}/editar`, form())).statusCode).toBe(404);
        expect((await post(jar, `${BASE}/${target}/apagar`)).statusCode).toBe(404);
        const link = await post(jar, `${BASE}/ligar`, { ficha: target, contato: contactId });
        expect(link.statusCode).toBe(404);
        const demand = await browse(app, jar, { url: `/painel/demandas/nova?cliente=${target}` });
        expect(demand.statusCode).toBe(404);
      }
      expect(bodies.size).toBe(1);
      expect(await customerRow(id)).toMatchObject({ name: "Ana Souza" });
      expect((await contactRow(contactId))?.customerId).toBeNull();
      // Só o dono e o assistente trocam o responsável, também na ficha do próprio corretor.
      const mine = await login(broker);
      const reassigned = await post(mine, `${BASE}/${id}/responsavel`, {
        responsavel: other.memberId,
      });
      expect(reassigned.statusCode).toBe(403);
    });

    it("a lista e a busca trazem todas para dono e assistente, e só as dele para o corretor", async () => {
      await seedCustomer({ name: "Ana Souza" });
      await seedCustomer({
        name: "Bruno Lima",
        phone: "5511911112222",
        assignedMemberId: other.memberId,
      });
      for (const user of [users.owner, users.assistant]) {
        const { body } = await browse(app, await login(user), { url: BASE });
        expect(body).toContain("Ana Souza");
        expect(body).toContain("Bruno Lima");
      }
      const jar = await login(broker);
      const { body } = await browse(app, jar, { url: BASE });
      expect(body).toContain("Ana Souza");
      expect(body).not.toContain("Bruno Lima");
      const search = async (termo: string) => {
        const sent = await post(jar, `${BASE}/busca`, { termo });
        // O nome e o telefone nunca vão no endereço.
        expect(sent.headers.location).not.toContain(termo);
        return (await browse(app, jar, { url: sent.headers.location ?? "" })).body;
      };
      expect(await search("souza")).toContain("1 ficha encontrada");
      expect(await search("90000-0000")).toContain("Ana Souza");
      expect(await search("Bruno")).toContain("Nenhuma ficha encontrada");
      expect(await search("91111")).toContain("Nenhuma ficha encontrada");
      expect(await countCustomers(db, owner, new Date(), "91111")).toBe(1);
    });

    it("a ficha mostra cada registro ligado só a quem já podia vê-lo", async () => {
      const id = await seedCustomer();
      const mine = await seedListing(broker.memberId, "Casa da Corretora");
      const theirs = await seedListing(other.memberId, "Casa do Outro");
      const linked = { customerId: id };
      const contactId = await seedContact(mine.offerId, linked);
      await seedContact(theirs.offerId, { ...linked, assignedMemberId: other.memberId });
      const ofContact = await seedVisit(mine.id, { contactId });
      const alone = await seedVisit(mine.id, linked);
      await seedVisit(theirs.id, { ...linked, agentUserId: other.id });
      const demandId = await seedDemand({ ...linked, clientName: "", clientContact: "" });
      const hiddenDemand = await seedDemand({ ...linked, createdByUserId: other.id });

      const { body } = await browse(app, await login(broker), { url: `${BASE}/${id}` });
      for (const url of [
        `/painel/contatos/${contactId}`,
        `/painel/agenda/${ofContact}`,
        `/painel/agenda/${alone}`,
        `/painel/demandas/${demandId}`,
      ]) {
        expect(body).toContain(`href="${url}"`);
      }
      expect(body).not.toContain("Casa do Outro");
      expect(body).not.toContain(hiddenDemand);
      const all = await browse(app, await login(users.owner), { url: `${BASE}/${id}` });
      expect(all.body).toContain("Casa do Outro");
      expect(all.body).toContain(`/painel/demandas/${hiddenDemand}`);
    });

    it("quem vê o registro, mas não a ficha, não descobre de quem ela é", async () => {
      const id = await seedCustomer({ name: "Nome Da Ficha", phone: "5511933334444" });
      const { id: propertyId, offerId } = await seedListing(other.memberId);
      const contactId = await seedContact(offerId, { customerId: id });
      const demandId = await seedDemand({
        customerId: id,
        createdByUserId: other.id,
        clientName: "",
        clientContact: "",
      });
      const visitId = await seedVisit(propertyId, { customerId: id, agentUserId: other.id });
      const jar = await login(other);
      for (const url of [
        `/painel/contatos/${contactId}`,
        `/painel/demandas/${demandId}`,
        `/painel/demandas/${demandId}/editar`,
        `/painel/agenda/${visitId}`,
        "/painel/demandas",
      ]) {
        const page = await browse(app, jar, { url });
        expect(page.statusCode, url).toBe(200);
        expect(page.body, url).not.toContain("Nome Da Ficha");
        expect(page.body, url).not.toContain("3333-4444");
        expect(page.body, url).not.toContain("33334444");
        expect(page.body, url).not.toContain(id);
        if (url !== "/painel/demandas") expect(page.body, url).toContain("que você não vê");
      }
      expect(await findDemand(db, otherAgent, demandId)).toMatchObject({
        clientName: "",
        clientContact: "",
        notes: "Quer quintal",
      });
    });
  });

  describe("prazo", () => {
    const at = async (id: string, now = new Date()) =>
      (await findCustomer(db, owner, id, now))?.lastInteraction;

    it("a última interação é a data do fato mais recente, e não a da ligação", async () => {
      const id = await seedCustomer({ interactedAt: monthsAgo(20) });
      const listing = await seedListing();
      const set = (months: number) => monthsAgo(months);

      // Ligar hoje um contato antigo não estende o prazo; o mais novo estende.
      const oldContact = await seedContact(listing.offerId, { createdAt: set(23) });
      expect(await linkToCustomer(db, id, { kind: "contact", id: oldContact })).toBe(true);
      expect((await at(id))?.getTime()).toBeCloseTo(set(20).getTime(), -4);
      const arrived = set(15);
      await seedContact(listing.offerId, { createdAt: arrived, customerId: id });
      expect(await at(id)).toEqual(arrived);

      // Demanda criada e, depois, reaberta.
      const created = set(12);
      const demandId = await seedDemand({ customerId: id, createdAt: created, status: "closed" });
      expect(await at(id)).toEqual(created);
      const reopened = set(9);
      expect(await setDemandStatus(db, owner, demandId, "active", reopened)).toBe(true);
      expect(await at(id)).toEqual(reopened);

      // Etapa mudada por uma pessoa.
      const moved = set(6);
      await setContactStage(db, oldContact, "talking", null, moved);
      expect(await at(id)).toEqual(moved);

      // Visita: a cancelada não conta; a futura conta, também a do contato.
      const future = new Date(Date.now() + 40 * DAY);
      const canceled = await seedVisit(listing.id, {
        customerId: id,
        startsAt: future,
        status: "canceled",
      });
      expect(await at(id)).toEqual(moved);
      await db.update(visits).set({ status: "pending" }).where(eq(visits.id, canceled));
      expect(await at(id)).toEqual(future);
      const later = new Date(future.getTime() + DAY);
      await seedVisit(listing.id, { contactId: oldContact, startsAt: later });
      expect(await at(id)).toEqual(later);
    });

    it("abrir, corrigir um dado e trocar o responsável não contam", async () => {
      const interactedAt = monthsAgo(10);
      const id = await seedCustomer({ interactedAt });
      const jar = await login(users.owner);
      await browse(app, jar, { url: `${BASE}/${id}` });
      const edited = await post(jar, `${BASE}/${id}/editar`, {
        nome: "Ana Souza Lima",
        telefone: "(11) 91111-2222",
        email: "",
        observacoes: "",
      });
      expect(edited.headers.location).toBe(`${BASE}/${id}?aviso=salva`);
      const moved = await post(jar, `${BASE}/${id}/responsavel`, { responsavel: other.memberId });
      expect(moved.headers.location).toBe(`${BASE}/${id}?aviso=responsavel`);
      expect(await customerRow(id)).toMatchObject({
        name: "Ana Souza Lima",
        phone: "5511911112222",
        email: null,
        assignedMemberId: other.memberId,
        interactedAt,
      });
      expect(await at(id)).toEqual(interactedAt);
    });

    it("a vencida some das consultas antes de a limpeza rodar, com os registros ligados", async () => {
      const now = new Date();
      const id = await seedCustomer({ interactedAt: monthsAgo(25) });
      const listing = await seedListing();
      const contactId = await seedContact(listing.offerId, {
        createdAt: monthsAgo(25),
        updatedAt: monthsAgo(1),
        customerId: id,
      });
      const visitId = await seedVisit(listing.id, {
        customerId: id,
        startsAt: monthsAgo(25),
        status: "done",
      });
      const demandId = await seedDemand({
        customerId: id,
        createdAt: monthsAgo(25),
        clientName: "",
        clientContact: "",
      });
      expect(await customerRow(id)).toBeDefined();
      expect(await findCustomer(db, owner, id, now)).toBeNull();
      expect(await countCustomers(db, owner, now)).toBe(0);
      expect(await listSamePhone(db, owner, PHONE, now)).toEqual([]);
      const jar = await login(users.owner);
      expect((await browse(app, jar, { url: `${BASE}/${id}` })).statusCode).toBe(404);
      expect((await browse(app, jar, { url: BASE })).body).not.toContain("Ana Souza");
      expect(await findContact(db, owner, contactId, now)).toBeNull();
      expect(await findVisit(db, owner, visitId, now)).toMatchObject({ name: null });
      expect(await findDemandItem(db, owner, demandId, now)).toMatchObject({
        clientName: "",
        clientContact: "",
        notes: "",
      });

      // A limpeza aplica o mesmo, e repetir não muda nada.
      expect(await purgeExpiredCustomers(db, now)).toBe(1);
      expect(await purgeExpiredCustomers(db, now)).toBe(0);
      expect(await customerRow(id)).toBeUndefined();
      expect(await contactRow(contactId)).toMatchObject({ name: null, customerId: null });
    });

    it("agir num registro ligado não traz de volta a ficha vencida", async () => {
      const id = await seedCustomer({ interactedAt: monthsAgo(25) });
      const other = await seedCustomer({ interactedAt: monthsAgo(25), phone: "5511955556666" });
      const listing = await seedListing();
      const old = { createdAt: monthsAgo(25), clientName: "", clientContact: "" };
      const demandId = await seedDemand({ ...old, customerId: id, status: "closed" });
      const contactId = await seedContact(listing.offerId, {
        createdAt: monthsAgo(25),
        updatedAt: monthsAgo(1),
        customerId: other,
      });
      const canceled = await seedVisit(listing.id, {
        contactId,
        startsAt: new Date(Date.now() + 5 * DAY),
        status: "canceled",
      });
      const jar = await login(broker);
      expect(await setDemandStatus(db, agent, demandId, "active")).toBe(false);
      const reopened = await post(jar, `/painel/demandas/${demandId}/reabrir`);
      expect(reopened.statusCode).toBe(404);
      await post(jar, `/painel/agenda/${canceled}/situacao`, { situacao: "pending" });
      expect(await findCustomer(db, owner, id, new Date())).toBeNull();
      expect(await findCustomer(db, owner, other, new Date())).toBeNull();
      await app.retention?.run();
      expect(await allCustomers()).toHaveLength(0);
      expect(await contactRow(contactId)).toMatchObject({ name: null, phone: null });
    });

    it("corrigir só o motivo da perda não conta como atendimento", async () => {
      const id = await seedCustomer({ interactedAt: monthsAgo(22) });
      const { offerId } = await seedListing();
      const contactId = await seedContact(offerId, {
        customerId: id,
        createdAt: monthsAgo(21),
      });
      const lost = monthsAgo(20);
      expect(await setContactStage(db, contactId, "lost", "price", lost)).toBe("changed");
      expect(await setContactStage(db, contactId, "lost", "no_reply")).toBe("changed");
      expect(await contactRow(contactId)).toMatchObject({ lostReason: "no_reply", closedAt: lost });
      expect(await at(id)).toEqual(lost);
    });

    it("o contato ligado segue o prazo da ficha; o que não virou ficha, o do formulário", async () => {
      const id = await seedCustomer();
      const { id: propertyId, offerId } = await seedListing();
      const closed = { status: "closed" as const, createdAt: monthsAgo(9), closedAt: monthsAgo(8) };
      const linked = await seedContact(offerId, { ...closed, customerId: id });
      const alone = await seedContact(offerId, { ...closed, phone: "5511922223333" });
      const past = { startsAt: monthsAgo(8), status: "done" as const, retentionMonths: 6 };
      const linkedVisit = await seedVisit(propertyId, { ...past, customerId: id });
      const aloneVisit = await seedVisit(propertyId, past);
      await app.retention?.run();
      expect(await contactRow(linked)).toMatchObject({ name: "Ana Souza", customerId: id });
      expect(await contactRow(alone)).toMatchObject({ name: null, phone: null, email: null });
      expect(await visitRow(linkedVisit)).toMatchObject({ guestName: "Ana Souza" });
      expect(await visitRow(aloneVisit)).toMatchObject({ guestName: null });
      expect(await findContact(db, owner, linked)).toMatchObject({ name: "Ana Souza" });
      expect(await findVisit(db, owner, linkedVisit)).toMatchObject({ name: "Ana Souza" });

      // Também quando o da ficha é menor: o contato recente sai com ela.
      const short = await seedCustomer({ retentionMonths: 6, interactedAt: monthsAgo(7) });
      const recent = await seedContact(offerId, {
        createdAt: monthsAgo(7),
        updatedAt: new Date(),
        customerId: short,
      });
      await app.retention?.run();
      expect(await contactRow(recent)).toMatchObject({ name: null });
    });

    it("avisa nas pendências 30 dias antes, a quem vê a ficha, e só a contagem por e-mail", async () => {
      const soon = await seedCustomer({
        name: "Ana Vence",
        interactedAt: new Date(monthsAgo(24).getTime() + 20 * DAY),
      });
      await seedCustomer({
        name: "Bruno Fica",
        interactedAt: new Date(monthsAgo(24).getTime() + 40 * DAY),
      });
      expect((await listExpiringCustomers(db, agent, new Date())).map((item) => item.id)).toEqual([
        soon,
      ]);
      expect(await listExpiringCustomers(db, otherAgent, new Date())).toEqual([]);
      for (const user of [users.owner, users.assistant, broker]) {
        const { body } = await browse(app, await login(user), { url: "/painel" });
        expect(body).toContain("Fichas de cliente perto de sair");
        expect(body).toContain("Ana Vence");
        expect(body).not.toContain("Bruno Fica");
      }
      const outsider = await browse(app, await login(other), { url: "/painel" });
      expect(outsider.body).not.toContain("Fichas de cliente perto de sair");
      const message = digestMessage({
        name: "Dona Exemplo",
        siteName: "Imobiliária Exemplo",
        baseUrl: config.BASE_URL,
        range: { start: "2026-12-14", end: "2026-12-20" },
        totals: { views: 0, whatsappClicks: 0 },
        previous: { views: 0, whatsappClicks: 0 },
        groups: [],
        newContacts: 0,
        authorizations: [],
        expiringCustomers: 1,
      });
      expect(message.text).toContain("Fichas de cliente perto de sair (1)");
      expect(message.text).not.toContain("Ana Vence");
    });

    it("a redução do prazo em carência entra no aviso, na data dela", async () => {
      const now = new Date();
      const id = await seedCustomer({ interactedAt: monthsAgo(13) });
      expect(await listExpiringCustomers(db, owner, now)).toEqual([]);
      const reduction = { months: 12, at: new Date(now.getTime() + 10 * DAY) };
      await db.insert(appSettings).values([
        { key: "retention.customer.applied", value: "24" },
        { key: "retention.customer.reduction", value: JSON.stringify(reduction) },
      ]);
      expect(await listExpiringCustomers(db, owner, now)).toMatchObject([
        { id, expiresAt: reduction.at },
      ]);
      expect(await countCustomersErasedByReduction(db, 12, reduction.at)).toBe(1);
      expect(await findCustomer(db, owner, id, now)).not.toBeNull();
      // O dono também vê a redução, com a contagem.
      const { body } = await browse(app, await login(users.owner), { url: "/painel" });
      expect(body).toContain("Fichas de cliente, com os contatos e as visitas ligados");
      expect(body).toContain("a limpeza apaga 1 registro");
    });
  });

  describe("ligar e desligar", () => {
    it("liga pela tela um contato, uma demanda e uma visita com nome avulso", async () => {
      const id = await seedCustomer({ phone: "5511955556666" });
      const listing = await seedListing();
      const contactId = await seedContact(listing.offerId);
      const visitId = await seedVisit(listing.id);
      const demandId = await seedDemand();
      const jar = await login(broker);
      for (const [param, recordId, page] of [
        ["contato", contactId, `/painel/contatos/${contactId}`],
        ["visita", visitId, `/painel/agenda/${visitId}`],
        ["demanda", demandId, `/painel/demandas/${demandId}`],
      ] as const) {
        expect((await browse(app, jar, { url: page })).body, param).toContain("Ligar à ficha");
        const linked = await post(jar, `${BASE}/ligar`, { ficha: id, [param]: recordId });
        expect(linked.headers.location, param).toBe(`${BASE}/${id}?aviso=ligada`);
        expect((await browse(app, jar, { url: page })).body, param).toContain(`${BASE}/${id}`);
      }
      expect((await contactRow(contactId))?.customerId).toBe(id);
      expect((await visitRow(visitId))?.customerId).toBe(id);
      expect(await demandRow(demandId)).toMatchObject({ customerId: id, clientName: "" });

      // Editar a demanda ligada não traz de volta o nome em texto livre.
      const edited = await post(jar, `/painel/demandas/${demandId}`, {
        purpose: "sale",
        propertyType: "",
        state: "BA",
        cityCode: String(house.cityCode),
        neighborhoodId: "",
        minPrice: "",
        maxPrice: "500.000",
        minBedrooms: "",
        minParkingSpaces: "",
        minArea: "",
        clientName: "Nome Digitado",
        clientContact: "(11) 98888-7777",
        notes: "Quer varanda",
        visibility: "private",
      });
      expect(edited.statusCode).toBe(303);
      expect(await demandRow(demandId)).toMatchObject({
        clientName: "",
        clientContact: "",
        notes: "Quer varanda",
        maxPriceCents: 50_000_000,
      });

      // Uma demanda nova pela ficha já nasce ligada.
      const blank = await browse(app, jar, { url: `/painel/demandas/nova?cliente=${id}` });
      expect(blank.body).toContain(`name="cliente" value="${id}"`);
      expect(blank.body).not.toContain('name="clientName"');
      const created = await post(jar, "/painel/demandas", {
        cliente: id,
        purpose: "rent",
        state: "BA",
        cityCode: String(house.cityCode),
        visibility: "private",
      });
      const newId = created.headers.location?.match(/demandas\/([0-9a-f-]{36})/)?.[1] ?? "";
      expect(await demandRow(newId)).toMatchObject({ customerId: id, clientName: "" });
    });

    it("não liga à ficha um registro alheio, nem dois de uma vez", async () => {
      const id = await seedCustomer();
      const { offerId } = await seedListing(other.memberId);
      const contactId = await seedContact(offerId, { assignedMemberId: other.memberId });
      const demandId = await seedDemand();
      const jar = await login(broker);
      for (const fields of [
        { contato: contactId },
        { contato: randomUUID() },
        { contato: contactId, demanda: demandId },
        {},
      ]) {
        const response = await post(jar, `${BASE}/ligar`, { ficha: id, ...fields });
        expect(response.statusCode, JSON.stringify(fields)).toBe(404);
      }
      expect((await contactRow(contactId))?.customerId).toBeNull();
      expect((await demandRow(demandId))?.customerId).toBeNull();
    });

    it("desligar devolve o prazo do formulário, e a tela avisa quando ele já passou", async () => {
      const id = await seedCustomer();
      const { offerId } = await seedListing();
      const contactId = await seedContact(offerId, {
        status: "closed",
        createdAt: monthsAgo(9),
        closedAt: monthsAgo(8),
        customerId: id,
      });
      const fresh = await seedContact(offerId, { customerId: id });
      const jar = await login(broker);
      const confirm = await browse(app, jar, {
        url: `${BASE}/${id}/desligar?contato=${contactId}`,
      });
      expect(confirm.body).toContain("Esse prazo já passou");
      const other = await browse(app, jar, { url: `${BASE}/${id}/desligar?contato=${fresh}` });
      expect(other.body).not.toContain("Esse prazo já passou");
      const done = await post(jar, `${BASE}/${id}/desligar?contato=${contactId}`);
      expect(done.headers.location).toBe(`${BASE}/${id}?aviso=desligado`);
      expect(await contactRow(contactId)).toMatchObject({ name: "Ana Souza", customerId: null });
      expect(await findContact(db, owner, contactId)).toBeNull();
      await app.retention?.run();
      expect(await contactRow(contactId)).toMatchObject({ name: null });
      expect(await contactRow(fresh)).toMatchObject({ name: "Ana Souza" });
    });

    it("desligar a única interação recente avisa que a ficha também sai", async () => {
      const now = new Date();
      const id = await seedCustomer({ interactedAt: monthsAgo(30) });
      const demandId = await seedDemand({ customerId: id, clientName: "", clientContact: "" });
      const record = { kind: "demand", id: demandId } as const;
      expect(await unlinkEffect(db, id, record, now)).toEqual({
        recordExpires: false,
        customerExpires: true,
      });
      const jar = await login(broker);
      const done = await post(jar, `${BASE}/${id}/desligar?demanda=${demandId}`);
      expect(done.headers.location).toBe(`${BASE}?aviso=desligado`);
      // A demanda fica sem o nome, que era da ficha.
      expect(await demandRow(demandId)).toMatchObject({ customerId: null, clientName: "" });
      expect(await unlinkFromCustomer(db, id, record)).toBe(false);
    });
  });

  describe("apagar", () => {
    it("tira a identificação dos ligados e mantém as contagens", async () => {
      const id = await seedCustomer();
      const listing = await seedListing();
      const open = await seedContact(listing.offerId, { customerId: id });
      const won = await seedContact(listing.offerId, {
        customerId: id,
        status: "closed",
        closedAt: new Date(),
      });
      const ofContact = await seedVisit(listing.id, { contactId: open, feedback: "Gostou" });
      const alone = await seedVisit(listing.id, {
        customerId: id,
        status: "done",
        feedback: "Vai pensar",
      });
      const demandId = await seedDemand({ customerId: id, clientName: "", clientContact: "" });
      const before = await monthSummary(db, owner);

      const jar = await login(broker);
      const confirm = await browse(app, jar, { url: `${BASE}/${id}/apagar` });
      expect(confirm.body).toContain("inclusive os que você não vê");
      expect(await customerRow(id)).toBeDefined();
      const done = await post(jar, `${BASE}/${id}/apagar`);
      expect(done.headers.location).toBe(`${BASE}?aviso=apagada`);

      expect(await allCustomers()).toHaveLength(0);
      const blank = { name: null, phone: null, email: null, message: null, customerId: null };
      expect(await contactRow(open)).toMatchObject({
        ...blank,
        status: "lost",
        lostReason: "no_reply",
      });
      expect(await contactRow(won)).toMatchObject({ ...blank, status: "closed" });
      expect(await visitRow(ofContact)).toMatchObject({ feedback: null });
      expect(await visitRow(alone)).toMatchObject({
        guestName: null,
        feedback: null,
        customerId: null,
        status: "done",
      });
      expect((await visitRow(alone))?.anonymizedAt).not.toBeNull();
      expect(await demandRow(demandId)).toMatchObject({
        clientName: "",
        clientContact: "",
        notes: "",
        status: "closed",
        customerId: null,
        purpose: "sale",
      });
      expect((await demandRow(demandId))?.closedAt).not.toBeNull();
      const after = await monthSummary(db, owner);
      expect(after.total).toBe(before.total);
      expect(after.closed).toBe(before.closed);
      expect((await db.select().from(visits)).length).toBe(2);
      // Nada do que sobrou aponta para a pessoa.
      const rest = JSON.stringify([
        await db.select().from(contacts),
        await db.select().from(visits),
        await db.select().from(demands),
      ]);
      for (const text of ["Ana Souza", PHONE, "ana@exemplo.test", "Quer quintal"]) {
        expect(rest).not.toContain(text);
      }
    });

    it("Apagar agora num contato ligado apaga só ele, e a ficha guarda o dia da interação", async () => {
      const id = await seedCustomer({ interactedAt: monthsAgo(25) });
      const { offerId } = await seedListing();
      const contactId = await seedContact(offerId, { customerId: id });
      const jar = await login(broker);
      const confirm = await browse(app, jar, { url: `/painel/contatos/${contactId}/apagar` });
      expect(confirm.body).toContain("A ficha de cliente ligada continua");
      await eraseContact(db, contactId);
      expect(await contactRow(contactId)).toMatchObject({ name: null, customerId: null });
      const customer = await findCustomer(db, owner, id, new Date());
      expect(customer).toMatchObject({ name: "Ana Souza" });
      expect(dateToBrasilia(customer?.lastInteraction ?? new Date(0))).toEqual({
        day: today(),
        time: "00:00",
      });
    });

    it("Apagar meus dados, no e-mail de um contato ligado, apaga também a ficha", async () => {
      const id = await seedCustomer({ notes: "Anotação da ficha" });
      const { offerId } = await seedListing();
      const contactId = await seedContact(offerId, { customerId: id });
      const second = await seedContact(offerId, { customerId: id });
      const token = signLinkToken(config.AUTH_SECRET ?? "", "contact-erase", contactId);
      const url = `/privacidade/apagar?${new URLSearchParams({ c: contactId, t: token })}`;
      const page = await app.inject({ url });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("ficha de cliente");
      for (const text of ["Ana Souza", "90000-0000", "Anotação da ficha", id]) {
        expect(page.body).not.toContain(text);
      }
      const cookie = page.cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
      const done = await app.inject({
        method: "POST",
        url,
        headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        payload: new URLSearchParams({ _csrf: csrfFrom(page.body) }).toString(),
      });
      expect(done.statusCode).toBe(200);
      expect(await allCustomers()).toHaveLength(0);
      expect(await contactRow(contactId)).toMatchObject({ name: null });
      expect(await contactRow(second)).toMatchObject({ name: null });
    });

    it("um formulário aberto antes não traz de volta os dados da demanda apagada", async () => {
      const id = await seedCustomer();
      const demandId = await seedDemand({ customerId: id, clientName: "", clientContact: "" });
      const jar = await login(broker);
      const stale = await browse(app, jar, { url: `/painel/demandas/${demandId}/editar` });
      expect(stale.statusCode).toBe(200);
      await eraseCustomer(db, id, new Date());

      const saved = await post(jar, `/painel/demandas/${demandId}`, {
        purpose: "sale",
        state: "BA",
        cityCode: String(house.cityCode),
        clientName: "Ana Souza",
        clientContact: "(11) 90000-0000",
        notes: "Quer quintal",
        visibility: "private",
      });
      expect(saved.statusCode).toBe(404);
      const reopened = await post(jar, `/painel/demandas/${demandId}/reabrir`);
      expect(reopened.statusCode).toBe(404);
      const input = { ...(await findDemandInput(demandId)), notes: "Quer quintal" };
      expect(await updateDemand(db, agent, demandId, input)).toBe(false);
      expect(await demandRow(demandId)).toMatchObject({
        clientName: "",
        clientContact: "",
        notes: "",
        status: "closed",
      });
      // Também não ganha outra ficha: a tela só mostra o que ela procurava.
      const page = await browse(app, jar, { url: `/painel/demandas/${demandId}` });
      expect(page.body).toContain("Os dados do cliente foram apagados");
      expect(page.body).not.toContain("Criar ficha");
      expect(page.body).not.toContain("Reabrir demanda");
      const next = await seedCustomer();
      expect(await linkToCustomer(db, next, { kind: "demand", id: demandId })).toBe(false);
    });

    it("apagar e ligar o contato ao mesmo tempo nunca deixa a ficha para trás", async () => {
      const { offerId } = await seedListing();
      for (let round = 0; round < 5; round++) {
        const id = await seedCustomer();
        const contactId = await seedContact(offerId);
        const [linked] = await Promise.all([
          linkToCustomer(db, id, { kind: "contact", id: contactId }),
          eraseContactPerson(db, contactId),
        ]);
        // Ligou antes: a ficha saiu junto. Apagou antes: não havia mais o que ligar.
        expect((await customerRow(id)) === undefined).toBe(linked);
        expect(await contactRow(contactId)).toMatchObject({ name: null, customerId: null });
      }
    });

    it("um atendimento de última hora salva a ficha da limpeza", async () => {
      const now = new Date();
      const id = await seedCustomer({ interactedAt: monthsAgo(25) });
      await seedDemand({ customerId: id });
      expect(await eraseCustomer(db, id, now, { onlyExpired: true })).toBe(false);
      expect(await customerRow(id)).toBeDefined();
    });

    it("excluir a pessoa da Equipe deixa a ficha só com o dono e o assistente", async () => {
      const id = await seedCustomer();
      await db.delete(teamMembers).where(eq(teamMembers.id, broker.memberId));
      expect(await findCustomer(db, owner, id, new Date())).toMatchObject({ assignedName: null });
      expect(await findCustomer(db, { ...agent, memberId: null }, id, new Date())).toBeNull();
    });
  });

  describe("fora do painel", () => {
    it("nenhuma resposta sem login leva algo da ficha", async () => {
      const marker = "Sentinela487";
      const { id, offerId } = await seedListing();
      await addOffer(db, id, { purpose: "rent", priceCents: 250_000 });
      await seedThirdPartyData(db, { propertyId: id, offerId }, marker);
      const report = "a".repeat(43);
      expect((await db.select().from(ownerReportLinks)).length).toBe(0);
      for (const url of [
        "/",
        "/?busca=Cliente",
        `/?busca=${marker}`,
        "/bairros",
        "/equipe",
        "/sobre",
        "/contato",
        "/privacidade",
        "/anuncie-seu-imovel",
        `/imoveis/${id}`,
        `/imoveis/${id}/fotos`,
        "/sitemap.xml",
        "/robots.txt",
        "/llms.txt",
        "/agenda.ics",
        `/agenda.ics?chave=${report}`,
        "/feed/v2",
        "/healthz",
        "/nao-existe",
        BASE,
        `${BASE}/${randomUUID()}`,
      ]) {
        const response = await app.inject({ url, headers: { accept: "text/html" } });
        // A busca devolve ao visitante o termo que ele digitou; o resto não pode aparecer.
        const body = url.includes(marker) ? response.body.replaceAll(marker, "") : response.body;
        expectNoThirdPartyData(body, marker);
        expect(JSON.stringify(response.headers), url).not.toContain("987654321");
      }
      for (const url of [BASE, `${BASE}/nova`]) {
        const response = await app.inject({ url });
        expect(response.statusCode, url).toBe(303);
        expect(response.headers.location, url).toContain("/entrar");
      }
    });

    it("a agenda assinada no celular leva só o primeiro nome, e nada da ficha", async () => {
      const id = await seedCustomer({ notes: "Anotação da ficha" });
      const listing = await seedListing();
      const contactId = await seedContact(listing.offerId, { customerId: id });
      const startsAt = new Date(Date.now() + DAY);
      await seedVisit(listing.id, { customerId: id, startsAt });
      await seedVisit(listing.id, { contactId, startsAt: new Date(startsAt.getTime() + DAY) });
      const key = await renewFeedKey(db, broker.id, config.AUTH_SECRET ?? "");
      const { statusCode, body } = await app.inject({ url: `/agenda.ics?chave=${key}` });
      expect(statusCode).toBe(200);
      const text = body.replace(/\r?\n[ \t]/g, "");
      expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(2);
      expect(text).toContain("Ana");
      for (const hidden of ["Souza", PHONE, "90000-0000", "ana@exemplo.test", "Anotação", id]) {
        expect(text).not.toContain(hidden);
      }
    });

    it("a ficha A4 e o cartaz do imóvel não levam nada da ficha de cliente", async () => {
      const { id, offerId } = await seedListing();
      await seedThirdPartyData(db, { propertyId: id, offerId }, "Sentinela487");
      const jar = await login(users.owner);
      const share = await browse(app, jar, {
        url: `/painel/imoveis/${id}/ofertas/${offerId}/ficha`,
      });
      expect(share.statusCode).toBe(200);
      expectNoThirdPartyData(share.body, "Sentinela487");
    });

    it("a exportação aberta leva a demanda ligada só com os critérios", async () => {
      const id = await seedCustomer({ notes: "Anotação da ficha" });
      const linked = await seedDemand({
        customerId: id,
        clientName: "",
        clientContact: "",
        notes: "Observação do atendimento",
      });
      const free = await seedDemand({ clientName: "Bruno Lima" });
      const jar = await login(users.owner);
      const response = await browse(app, jar, { url: "/painel/dados/exportar" });
      expect(response.statusCode).toBe(200);
      const dir = await mkdtemp(join(tmpdir(), "ficha-"));
      const path = join(dir, "exportacao.zip");
      await writeFile(path, response.rawPayload);
      const zip = await ZipReader.open(path);
      const text = String(await zip.read("data.json", 10_000_000));
      await zip.close();
      await rm(dir, { recursive: true });
      const rows = new Map(
        (JSON.parse(text).demands as { id: string }[]).map((row) => [row.id, row]),
      );
      expect(rows.get(linked)).toMatchObject({
        clientName: "",
        clientContact: "",
        notes: "",
        purpose: "sale",
      });
      expect(rows.get(free)).toMatchObject({ clientName: "Bruno Lima", notes: "Quer quintal" });
      for (const hidden of ["Observação do atendimento", "Anotação da ficha", "Ana Souza", id]) {
        expect(text).not.toContain(hidden);
      }
    });
  });

  it("as etapas e os contatos seguem iguais com a ficha ligada", async () => {
    const id = await seedCustomer();
    const { offerId } = await seedListing();
    const contactId = await seedContact(offerId, { customerId: id });
    expect(await setContactStage(db, contactId, "talking", null)).toBe("changed");
    expect((await countContacts(db, agent)).talking).toBe(1);
    const { body } = await browse(app, await login(broker), {
      url: `/painel/contatos/${contactId}`,
    });
    expect(body).toContain("seguem o prazo da ficha de cliente");
  });
});
