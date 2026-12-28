import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { dateToBrasilia } from "../src/agenda/model.js";
import { checkVisitDraft, createVisit } from "../src/agenda/visits.js";
import type { CatalogActor } from "../src/catalog/access.js";
import {
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import {
  eraseContact,
  findContact,
  listStalledContacts,
  purgeExpiredContacts,
  reassignContact,
  setContactStage,
} from "../src/contacts/contacts.js";
import { readContactConfig } from "../src/contacts/funnels.js";
import { stalledFor } from "../src/contacts/stalled.js";
import {
  eraseContactPerson,
  eraseCustomer,
  findCustomer,
  purgeExpiredCustomers,
  reassignCustomer,
  unlinkEffect,
} from "../src/customers/customers.js";
import {
  appSettings,
  contacts,
  customers,
  serviceHistory,
  teamMembers,
  users as userTable,
  visits,
} from "../src/db/schema.js";
import {
  addContactEntry,
  addCustomerEntry,
  contactTimeline,
  REPEAT_MS,
  removeEntry,
} from "../src/history/history.js";
import { NOTE_MAX, NOTE_MESSAGES, parseNote } from "../src/history/model.js";
import { identityRows } from "../src/site/settings.js";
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
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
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

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function monthsAgo(months: number, from = new Date()): Date {
  const date = new Date(from);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date;
}

describe("nota digitada", () => {
  it("limpa as pontas, recusa a vazia e a longa e conta caracteres, não bytes", () => {
    expect(parseNote("  Ligar\r\nna sexta \n")).toEqual({ note: "Ligar\nna sexta" });
    expect(parseNote(" \n ")).toEqual({ error: NOTE_MESSAGES.empty });
    expect(parseNote("🏠".repeat(NOTE_MAX))).toEqual({ note: "🏠".repeat(NOTE_MAX) });
    expect(parseNote("a".repeat(NOTE_MAX + 1))).toEqual({ error: NOTE_MESSAGES.tooLong });
  });
});

describe("histórico do atendimento (#498)", async () => {
  const { app, db, mailer } = await createTestApp();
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
    await app.backgroundTasks.settled();
    await resetCatalogData(db);
    house.neighborhoodId = await seedNeighborhood(db, "Centro");
    await resetAuthData(db);
    mailer.messages.length = 0;
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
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

  async function seedListing(memberId = broker.memberId) {
    const id = await createListing(db, house, { purpose: "sale", priceCents: 48_000_000 });
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("Oferta não criada.");
    await publishOffer(db, id, offer.id);
    await setResponsibleMember(db, id, memberId);
    return { id, offerId: offer.id };
  }

  async function seedContact(
    offerId: string,
    more: Partial<typeof contacts.$inferInsert> = {},
  ): Promise<string> {
    const id = randomUUID();
    const at = more.createdAt ?? new Date(Date.now() - DAY);
    await db.insert(contacts).values({
      id,
      offerId,
      kind: "visit",
      period: "morning",
      name: "Ana Souza",
      phone: "5511900000000",
      origin: "site",
      status: "new",
      consentVersion: CONSENT_VERSION,
      consentAt: at,
      createdAt: at,
      updatedAt: at,
      ...more,
    });
    return id;
  }

  async function seedCustomer(more: Partial<typeof customers.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    const at = more.interactedAt ?? new Date(Date.now() - DAY);
    await db.insert(customers).values({
      id,
      name: "Ana Souza",
      phone: "5511900000000",
      notes: "",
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

  const row = async (id: string) => {
    const [found] = await db.select().from(contacts).where(eq(contacts.id, id));
    if (!found) throw new Error("Contato não encontrado.");
    return found;
  };
  const entries = () => db.select().from(serviceHistory).orderBy(asc(serviceHistory.createdAt));
  const kinds = async () => (await entries()).map((entry) => entry.kind);
  const login = (user: { email: string }) => loginWithLink(app, mailer, user.email);
  const timeline = async (actor: CatalogActor, id: string, now = new Date()) => {
    const contact = await findContact(db, actor, id, now);
    if (!contact) throw new Error("Contato não visível.");
    return contactTimeline(db, actor, contact, [], await readContactConfig(db), now);
  };
  const add = async (
    id: string,
    entry: Parameters<typeof addContactEntry>[2],
    now = new Date(),
    author = broker.id,
  ) => addContactEntry(db, { id, customerId: (await row(id)).customerId }, entry, author, now);

  async function post(jar: CookieJar, url: string, form: Record<string, string> = {}) {
    const page = await browse(app, jar, { url: "/painel/seguranca" });
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrfFrom(page.body), ...form } });
  }

  describe("no contato", () => {
    it("registra com um toque, guarda a hora do primeiro retorno e tira de Novo", async () => {
      const { offerId } = await seedListing();
      const id = await seedContact(offerId);
      const url = `/painel/contatos/${id}`;
      const jar = await login(broker);
      const before = await browse(app, jar, { url });
      for (const label of ["Liguei", "Mandei mensagem", "Não atendeu", "Salvar nota"]) {
        expect(before.body).toContain(label);
      }
      expect(before.body).toContain("Não anote documentos");

      const missed = await post(jar, `${url}/retorno`, { tipo: "no_answer" });
      expect(missed.statusCode).toBe(303);
      expect(missed.headers.location).toBe(`${url}?aviso=retorno`);
      const first = (await row(id)).firstReturnAt;
      expect(first).toBeInstanceOf(Date);
      // "Não atendeu" é uma tentativa: o contato segue em Novo.
      expect((await row(id)).status).toBe("new");

      await post(jar, `${url}/retorno`, { tipo: "called" });
      expect(await row(id)).toMatchObject({ status: "talking", firstReturnAt: first });
      expect((await kinds()).sort()).toEqual(["called", "no_answer", "stage"]);

      const { body } = await browse(app, jar, { url: `${url}?aviso=retorno` });
      expect(body).toContain("Retorno registrado.");
      expect(body).toContain("Etapa: Em conversa");
      expect(body).toContain("Pedido de visita pelo site");
      expect(body).toContain("Corretora Exemplo");
    });

    it("salva a nota escapada; a vazia volta com o erro e nada é gravado", async () => {
      const { offerId } = await seedListing();
      const id = await seedContact(offerId);
      const url = `/painel/contatos/${id}`;
      const jar = await login(broker);
      const saved = await post(jar, `${url}/nota`, { texto: "Quer <b>quintal</b>\r\nLigar sexta" });
      expect(saved.headers.location).toBe(`${url}?aviso=nota`);
      expect((await entries())[0]).toMatchObject({
        kind: "note",
        note: "Quer <b>quintal</b>\nLigar sexta",
        contactId: id,
        customerId: null,
        authorUserId: broker.id,
      });
      // A nota não é retorno: nem a etapa nem o primeiro retorno mudam.
      expect(await row(id)).toMatchObject({ status: "new", firstReturnAt: null });
      const { body } = await browse(app, jar, { url });
      expect(body).toContain("Quer &lt;b>quintal&lt;/b>");
      expect(body).not.toContain("<b>quintal</b>");

      for (const [texto, message] of [
        ["   ", NOTE_MESSAGES.empty],
        ["x".repeat(NOTE_MAX + 1), NOTE_MESSAGES.tooLong],
      ] as const) {
        const refused = await post(jar, `${url}/nota`, { texto });
        expect(refused.statusCode).toBe(400);
        expect(refused.body).toContain(message);
        expect(refused.body).toContain('aria-invalid="true"');
        expect(refused.body).toContain(texto);
      }
      expect(await entries()).toHaveLength(1);
    });

    it("sem CSRF ou com tipo desconhecido, nada é gravado", async () => {
      const { offerId } = await seedListing();
      const id = await seedContact(offerId);
      const jar = await login(broker);
      const url = `/painel/contatos/${id}`;
      for (const path of ["retorno", "nota"]) {
        const response = await browse(app, jar, {
          method: "POST",
          url: `${url}/${path}`,
          form: { tipo: "called", texto: "x" },
        });
        expect(response.statusCode).toBeGreaterThanOrEqual(400);
      }
      await post(jar, `${url}/retorno`, { tipo: "stage" });
      expect(await entries()).toEqual([]);
    });

    it("dois toques iguais ao mesmo tempo viram um registro só", async () => {
      const { offerId } = await seedListing();
      const id = await seedContact(offerId);
      const now = new Date();
      const results = await Promise.all(
        [0, 1, 2].map((index) => add(id, { kind: "called" }, new Date(now.getTime() + index))),
      );
      expect(results.sort()).toEqual(["added", "repeated", "repeated"]);
      expect(await add(id, { kind: "called" }, now, other.id)).toBe("added");
      expect(await add(id, { kind: "called" }, new Date(now.getTime() + REPEAT_MS * 2))).toBe(
        "added",
      );
      expect(await add(id, { kind: "note", note: "A" }, now)).toBe("added");
      expect(await add(id, { kind: "note", note: "A" }, now)).toBe("repeated");
      expect(await add(id, { kind: "note", note: "B" }, now)).toBe("added");
    });

    it("Responder no WhatsApp registra a mensagem, e Desfazer a retira", async () => {
      const { offerId } = await seedListing();
      const id = await seedContact(offerId);
      const url = `/painel/contatos/${id}`;
      const jar = await login(broker);
      await post(jar, `${url}/responder`);
      expect((await kinds()).sort()).toEqual(["messaged", "stage"]);
      const replied = await row(id);
      expect(replied.status).toBe("talking");
      expect(replied.firstReturnAt).toEqual(replied.stageChangedAt);
      // O segundo envio não registra de novo.
      await post(jar, `${url}/responder`);
      expect(await entries()).toHaveLength(2);

      const undone = await post(jar, `${url}/desfazer`);
      expect(undone.headers.location).toBe(`${url}?aviso=desfeito`);
      expect(await kinds()).toEqual(["stage", "stage"]);
      expect(await row(id)).toMatchObject({ status: "new", firstReturnAt: null });
    });

    it("Desfazer mantém o retorno registrado antes da resposta", async () => {
      const { offerId } = await seedListing();
      const id = await seedContact(offerId);
      const tried = new Date(Date.now() - 60 * MINUTE);
      await add(id, { kind: "no_answer" }, tried);
      const jar = await login(broker);
      await post(jar, `/painel/contatos/${id}/responder`);
      await post(jar, `/painel/contatos/${id}/desfazer`);
      expect((await row(id)).firstReturnAt).toEqual(tried);
      expect(await kinds()).toEqual(["no_answer", "stage", "stage"]);
    });

    it("Desfazer não apaga a resposta de outra pessoa; dono e assistente podem", async () => {
      const { offerId } = await seedListing();
      const id = await seedContact(offerId);
      const url = `/painel/contatos/${id}`;
      await post(await login(users.owner), `${url}/responder`);
      const [saved, before] = [await row(id), await entries()];
      const refused = await post(await login(broker), `${url}/desfazer`);
      expect(refused.headers.location).toBe(url);
      expect(await row(id)).toEqual(saved);
      expect(await entries()).toEqual(before);
      await post(await login(users.assistant), `${url}/desfazer`);
      expect(await row(id)).toMatchObject({ status: "new", firstReturnAt: null });
      expect(await kinds()).toEqual(["stage", "stage"]);
    });

    it("o sistema registra a etapa, com o motivo, a visita e a troca de responsável", async () => {
      const { id: propertyId, offerId } = await seedListing();
      const id = await seedContact(offerId);
      const base = Date.now() - 60 * MINUTE;
      const at = (minutes: number) => new Date(base + minutes * MINUTE);
      const checked = await checkVisitDraft(db, agent, {
        contactId: id,
        guestName: null,
        propertyId,
        agentUserId: broker.id,
        startsAt: new Date(Date.now() + DAY),
        sendInvite: false,
      });
      if (!checked.ok) throw new Error(checked.reason);
      await createVisit(db, agent, checked.value, at(1));
      await reassignContact(db, id, other.memberId, at(2), users.owner.id);
      await setContactStage(db, id, "lost", "price", at(3), undefined, broker.id);

      const items = await timeline(owner, id);
      expect(items.map((item) => item.title)).toEqual([
        "Etapa: Perdido (preço)",
        "Responsável: Outro Corretor",
        "Etapa: Visita marcada",
        expect.stringMatching(/^Visita para .+ às \d\d:\d\d$/),
        "Pedido de visita pelo site",
      ]);
      expect(items[0]?.authorName).toBe("Corretora Exemplo");
      expect(items[1]?.authorName).toBe("Dona Exemplo");
      // Nada disso se apaga pelo histórico.
      expect(items.every((item) => item.removableId === null)).toBe(true);

      // Quem saiu da Equipe ou perdeu o acesso não quebra a linha do tempo.
      await db.delete(teamMembers).where(eq(teamMembers.id, other.memberId));
      await db.delete(userTable).where(eq(userTable.id, broker.id));
      const titles = (await timeline(owner, id)).map((item) => item.title);
      expect(titles).toContain("Responsável: pessoa que saiu da Equipe");
    });

    it("a visita feita entra no dia dela, com o retorno, só para quem vê a visita", async () => {
      const { offerId } = await seedListing(other.memberId);
      const listing = await seedListing(other.memberId);
      const id = await seedContact(offerId, { assignedMemberId: broker.memberId });
      const startsAt = new Date(Date.now() - 60 * MINUTE);
      await db.insert(visits).values({
        id: randomUUID(),
        propertyId: listing.id,
        contactId: id,
        agentUserId: other.id,
        startsAt,
        status: "done",
        feedback: "Achou a sala pequena",
        createdAt: new Date(Date.now() - DAY / 2),
        updatedAt: new Date(),
      });
      const done = (await timeline(otherAgent, id)).find((item) => item.kind === "visit_done");
      expect(done).toMatchObject({ at: startsAt, note: "Achou a sala pequena" });
      // O corretor atribuído vê o contato, mas não a visita de outra pessoa em imóvel alheio.
      expect((await timeline(agent, id)).map((item) => item.kind)).toEqual(["request"]);
    });

    it("o contato antigo, sem histórico, abre e mostra o que o sistema já sabe", async () => {
      const { offerId } = await seedListing();
      const changed = new Date(Date.now() - 20 * DAY);
      const id = await seedContact(offerId, {
        createdAt: new Date(Date.now() - 30 * DAY),
        status: "lost",
        lostReason: "price",
        stageChangedAt: changed,
        closedAt: changed,
        updatedAt: changed,
      });
      expect(await entries()).toEqual([]);
      const items = await timeline(agent, id);
      expect(items.map(({ title, at }) => [title, at])).toEqual([
        ["Etapa: Perdido (preço)", changed],
        ["Pedido de visita pelo site", (await row(id)).createdAt],
      ]);
      const { statusCode, body } = await browse(app, await login(broker), {
        url: `/painel/contatos/${id}`,
      });
      expect(statusCode).toBe(200);
      expect(body).toContain("Etapa: Perdido (preço)");

      // Sem a data da última mudança, sobra a chegada.
      const older = await seedContact(offerId, { status: "talking" });
      expect(await timeline(agent, older)).toHaveLength(1);
    });
  });

  describe("quem vê e quem apaga", () => {
    it("registro alheio, inexistente e malformado dão o mesmo 404, sem gravar", async () => {
      const { offerId } = await seedListing(other.memberId);
      const contactId = await seedContact(offerId, { assignedMemberId: other.memberId });
      const customerId = await seedCustomer({ assignedMemberId: other.memberId });
      await add(contactId, { kind: "note", note: "Segredo do contato" }, new Date(), other.id);
      await addCustomerEntry(db, customerId, { kind: "note", note: "Segredo da ficha" }, other.id);
      const saved = await entries();
      const jar = await login(broker);
      for (const [base, id] of [
        ["/painel/contatos", contactId],
        ["/painel/clientes", customerId],
      ] as const) {
        const own = saved.find((entry) => entry.contactId === id || entry.customerId === id);
        const bodies = new Set<string>();
        for (const target of [id, randomUUID(), "nao-e-um-id"]) {
          const entryUrl = `${base}/${target}/historico/${own?.id}/apagar`;
          const responses = [
            await browse(app, jar, { url: `${base}/${target}` }),
            await browse(app, jar, { url: entryUrl }),
            await post(jar, `${base}/${target}/retorno`, { tipo: "called" }),
            await post(jar, `${base}/${target}/nota`, { texto: "Invasão" }),
            await post(jar, entryUrl),
          ];
          for (const response of responses) {
            expect(response.statusCode).toBe(404);
            expect(response.body).not.toContain("Segredo");
            bodies.add(response.body.replaceAll(/(data-csrf|value)="[^"]*"/g, ""));
          }
        }
        expect(bodies.size).toBe(1);
      }
      expect(await entries()).toEqual(saved);
    });

    it("quem recebe o contato vê o histórico; o anterior deixa de ver", async () => {
      const { offerId } = await seedListing(other.memberId);
      await seedListing();
      const id = await seedContact(offerId, { assignedMemberId: broker.memberId });
      await add(id, { kind: "note", note: "Prefere manhã" });
      expect((await timeline(otherAgent, id)).some((item) => item.note === "Prefere manhã")).toBe(
        true,
      );
      await reassignContact(db, id, other.memberId);
      expect(await findContact(db, agent, id)).toBeNull();
    });

    it("apaga a própria nota, com confirmação; a dos outros, só dono e assistente", async () => {
      const { offerId } = await seedListing();
      const id = await seedContact(offerId, { status: "talking" });
      const url = `/painel/contatos/${id}`;
      await add(id, { kind: "note", note: "Do dono" }, new Date(Date.now() - 1000), users.owner.id);
      await add(id, { kind: "note", note: "Do corretor" });
      const [fromOwner, fromBroker] = await entries();
      if (!fromOwner || !fromBroker) throw new Error("Notas não gravadas.");
      const erase = (entry: { id: string }) => `${url}/historico/${entry.id}/apagar`;

      const jar = await login(broker);
      const { body } = await browse(app, jar, { url });
      expect(body).toContain(erase(fromBroker));
      expect(body).not.toContain(erase(fromOwner));
      expect((await post(jar, erase(fromOwner))).statusCode).toBe(404);
      const confirm = await browse(app, jar, { url: erase(fromBroker) });
      expect(confirm.body).toContain("Apagar esta nota?");
      expect(await entries()).toHaveLength(2);
      const erased = await post(jar, erase(fromBroker));
      expect(erased.headers.location).toBe(`${url}?aviso=nota-apagada`);
      expect((await entries()).map((entry) => entry.note)).toEqual(["Do dono"]);

      const assistant = await login(users.assistant);
      expect((await post(assistant, erase(fromOwner))).statusCode).toBe(303);
      expect(await entries()).toEqual([]);
    });

    it("apagar um retorno refaz a hora do primeiro; a etapa e o que é de outro registro ficam", async () => {
      const { offerId } = await seedListing();
      const id = await seedContact(offerId);
      const first = new Date(Date.now() - 50 * MINUTE);
      const second = new Date(Date.now() - 10 * MINUTE);
      await add(id, { kind: "called" }, first);
      await add(id, { kind: "messaged" }, second);
      const [called] = (await entries()).filter((entry) => entry.kind === "called");
      const [stage] = (await entries()).filter((entry) => entry.kind === "stage");
      if (!called || !stage) throw new Error("Histórico não gravado.");
      const target = { contactId: id };
      expect(await removeEntry(db, owner, target, stage.id)).toBe(false);
      expect(await removeEntry(db, owner, { contactId: randomUUID() }, called.id)).toBe(false);
      expect(await removeEntry(db, owner, { customerId: id }, called.id)).toBe(false);
      expect(await removeEntry(db, agent, target, called.id)).toBe(true);
      expect(await row(id)).toMatchObject({ firstReturnAt: second, status: "talking" });
    });
  });

  describe("parado há N dias", () => {
    it("conta do último retorno; sem nenhum, da última alteração", async () => {
      const { offerId } = await seedListing();
      const now = new Date();
      const ago = (days: number) => new Date(now.getTime() - days * DAY);
      const id = await seedContact(offerId, {
        createdAt: ago(10),
        updatedAt: ago(8),
        status: "talking",
      });
      const stalled = async () => {
        const [found] = await listStalledContacts(db, agent, now, 2);
        return found ? stalledFor(found, now, 2) : null;
      };
      expect(await stalled()).toBe(8);
      await add(id, { kind: "no_answer" }, ago(5));
      expect(await stalled()).toBe(5);
      // Mudar a etapa não é retorno: a contagem não recomeça.
      await setContactStage(db, id, "proposal", null, ago(1));
      expect(await stalled()).toBe(5);
      await add(id, { kind: "note", note: "Viajou" }, ago(1));
      expect(await stalled()).toBe(5);
      const { body } = await browse(app, await login(broker), { url: `/painel/contatos/${id}` });
      expect(body).toContain("Parado há 5 dias");
      await add(id, { kind: "called" }, ago(0.5));
      expect(await stalled()).toBeNull();
    });
  });

  describe("na ficha de cliente", () => {
    it("junta a ficha e os registros ligados, só os que a pessoa vê", async () => {
      const customerId = await seedCustomer();
      const mine = await seedListing();
      const theirs = await seedListing(other.memberId);
      const own = await seedContact(mine.offerId, { customerId });
      const hidden = await seedContact(theirs.offerId, {
        customerId,
        assignedMemberId: other.memberId,
      });
      await add(own, { kind: "note", note: "Nota do contato visível" });
      await add(hidden, { kind: "note", note: "Nota do contato alheio" }, new Date(), other.id);
      const url = `/painel/clientes/${customerId}`;
      const jar = await login(broker);
      await post(jar, `${url}/nota`, { texto: "Nota da ficha" });
      await post(jar, `${url}/retorno`, { tipo: "messaged" });
      expect((await entries()).filter((entry) => entry.customerId === customerId)).toHaveLength(2);

      const { body } = await browse(app, jar, { url });
      for (const text of ["Nota da ficha", "Nota do contato visível", "Mandei mensagem"]) {
        expect(body).toContain(text);
      }
      expect(body).toContain("Ficha criada");
      expect(body).not.toContain("Nota do contato alheio");
      const full = await browse(app, await login(users.owner), { url });
      expect(full.body).toContain("Nota do contato alheio");

      // O retorno da ficha não mexe no contato, e quem vê só o contato não lê a nota da ficha.
      expect(await row(own)).toMatchObject({ status: "new", firstReturnAt: null });
      const contact = await browse(app, await login(other), { url: `/painel/contatos/${hidden}` });
      expect(contact.body).not.toContain("Nota da ficha");

      const refused = await post(jar, `${url}/nota`, { texto: " " });
      expect(refused.statusCode).toBe(400);
      expect(refused.body).toContain(NOTE_MESSAGES.empty);
    });

    it("registra a troca de responsável, uma vez por mudança", async () => {
      const id = await seedCustomer();
      await reassignCustomer(db, id, broker.memberId, new Date(), users.owner.id);
      expect(await entries()).toEqual([]);
      await reassignCustomer(db, id, other.memberId, new Date(), users.owner.id);
      await reassignCustomer(db, id, null, new Date(Date.now() + 1000), users.owner.id);
      expect(await kinds()).toEqual(["assigned", "unassigned"]);
      const { body } = await browse(app, await login(users.owner), {
        url: `/painel/clientes/${id}`,
      });
      expect(body).toContain("Responsável: Outro Corretor");
      expect(body).toContain("Responsável: sem corretor");
    });
  });

  describe("prazo", () => {
    const last = async (id: string) =>
      (await findCustomer(db, owner, id, new Date()))?.lastInteraction;

    it("nota e retorno contam para a ficha, dela e dos contatos; o que é do sistema, não", async () => {
      const id = await seedCustomer({ interactedAt: monthsAgo(20) });
      const { offerId } = await seedListing();
      const contactId = await seedContact(offerId, {
        customerId: id,
        createdAt: monthsAgo(19),
        status: "talking",
      });
      await reassignCustomer(db, id, null, new Date());
      expect(await last(id)).toEqual((await row(contactId)).createdAt);
      const called = monthsAgo(10);
      await add(contactId, { kind: "called" }, called);
      expect(await last(id)).toEqual(called);
      const noted = monthsAgo(5);
      await addCustomerEntry(db, id, { kind: "note", note: "Voltou a procurar" }, broker.id, noted);
      expect(await last(id)).toEqual(noted);

      // Sem o contato, as notas dele também não contam.
      await db.delete(serviceHistory).where(eq(serviceHistory.customerId, id));
      await db
        .update(customers)
        .set({ interactedAt: monthsAgo(30) })
        .where(eq(customers.id, id));
      expect(await unlinkEffect(db, id, { kind: "contact", id: contactId }, new Date())).toEqual({
        recordExpires: true,
        customerExpires: true,
      });
    });

    it("não registra num contato ou numa ficha já vencidos: a ação não os traz de volta", async () => {
      const id = await seedCustomer({ interactedAt: monthsAgo(25) });
      const { offerId } = await seedListing();
      const linked = await seedContact(offerId, { customerId: id, createdAt: monthsAgo(26) });
      const alone = await seedContact(offerId, { createdAt: monthsAgo(7) });
      expect(await addCustomerEntry(db, id, { kind: "called" }, broker.id)).toBe("not-found");
      expect(await add(linked, { kind: "called" })).toBe("not-found");
      expect(await add(alone, { kind: "called" })).toBe("not-found");
      expect(await entries()).toEqual([]);
      expect(await purgeExpiredCustomers(db, new Date())).toBe(1);
    });

    it("a nota adia o prazo do contato aberto, mas não o do encerrado", async () => {
      const { offerId } = await seedListing();
      const noted = monthsAgo(3);
      const open = await seedContact(offerId, { createdAt: monthsAgo(8), status: "talking" });
      await db
        .update(contacts)
        .set({ updatedAt: monthsAgo(5) })
        .where(eq(contacts.id, open));
      await add(open, { kind: "note", note: "Volta em março" }, noted);
      const ended = await seedContact(offerId, {
        createdAt: monthsAgo(8),
        status: "closed",
        closedAt: monthsAgo(7),
      });
      await add(ended, { kind: "note", note: "Fechou" }, noted);
      expect(await purgeExpiredContacts(db, new Date())).toBe(1);
      expect((await row(open)).name).toBe("Ana Souza");
      expect((await entries()).map((entry) => entry.note)).toEqual(["Volta em março"]);
    });
  });

  describe("apagar", () => {
    async function seedNoted() {
      const customerId = await seedCustomer();
      const { offerId } = await seedListing();
      const linked = await seedContact(offerId, { customerId });
      const free = await seedContact(offerId);
      const at = new Date(Date.now() - 60 * MINUTE);
      await add(linked, { kind: "called" }, at);
      await add(linked, { kind: "note", note: "Nota do ligado" }, at);
      await add(free, { kind: "note", note: "Nota do solto" }, at);
      await addCustomerEntry(
        db,
        customerId,
        { kind: "note", note: "Nota da ficha" },
        broker.id,
        at,
      );
      return { customerId, linked, free };
    }
    const notes = async () =>
      (await entries()).flatMap((entry) => (entry.note ? [entry.note] : [])).sort();

    it("Apagar agora no contato leva o histórico dele e deixa só o dia do primeiro retorno", async () => {
      const { customerId, linked } = await seedNoted();
      const called = (await row(linked)).firstReturnAt;
      await eraseContact(db, linked);
      expect(await notes()).toEqual(["Nota da ficha", "Nota do solto"]);
      const { firstReturnAt } = await row(linked);
      if (!called || !firstReturnAt) throw new Error("Primeiro retorno perdido.");
      expect(dateToBrasilia(firstReturnAt)).toEqual({
        day: dateToBrasilia(called).day,
        time: "00:00",
      });
      expect(await findCustomer(db, owner, customerId, new Date())).not.toBeNull();
    });

    it("a ficha guarda o dia da última nota do contato apagado", async () => {
      const id = await seedCustomer({ interactedAt: monthsAgo(30) });
      const { offerId } = await seedListing();
      const contactId = await seedContact(offerId, { customerId: id, createdAt: monthsAgo(20) });
      const noted = monthsAgo(2);
      await add(contactId, { kind: "note", note: "Ainda procura" }, noted);
      await eraseContact(db, contactId);
      const kept = (await findCustomer(db, owner, id, new Date()))?.lastInteraction;
      expect(kept && dateToBrasilia(kept).day).toBe(dateToBrasilia(noted).day);
    });

    it("Apagar a ficha, e Apagar meus dados, levam as notas da ficha e dos ligados", async () => {
      const first = await seedNoted();
      await eraseCustomer(db, first.customerId, new Date());
      expect(await notes()).toEqual(["Nota do solto"]);
      await db.delete(serviceHistory);
      const second = await seedNoted();
      await eraseContactPerson(db, second.linked);
      expect(await notes()).toEqual(["Nota do solto"]);
      expect(
        await db
          .select()
          .from(serviceHistory)
          .where(and(eq(serviceHistory.contactId, second.linked))),
      ).toEqual([]);
    });

    it("a limpeza por prazo apaga as notas do contato e da ficha", async () => {
      await seedNoted();
      const later = new Date();
      later.setUTCMonth(later.getUTCMonth() + 7);
      expect(await purgeExpiredContacts(db, later)).toBe(1);
      expect(await notes()).toEqual(["Nota da ficha", "Nota do ligado"]);
      later.setUTCMonth(later.getUTCMonth() + 18);
      expect(await purgeExpiredCustomers(db, later)).toBe(1);
      expect(await entries()).toEqual([]);
    });
  });

  it("sem sessão, as rotas não mostram nem gravam nada do histórico", async () => {
    const { offerId } = await seedListing();
    const id = await seedContact(offerId);
    await add(id, { kind: "note", note: "Sentinela498" });
    for (const url of [`/painel/contatos/${id}`, `/painel/contatos/${id}/historico/${id}/apagar`]) {
      const response = await app.inject({ url });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toContain("/entrar");
      expect(response.body).not.toContain("Sentinela498");
    }
    for (const path of ["retorno", "nota"]) {
      const response = await app.inject({ method: "POST", url: `/painel/contatos/${id}/${path}` });
      expect(response.statusCode).toBeGreaterThanOrEqual(300);
      expect(response.statusCode).not.toBe(200);
    }
    expect(await entries()).toHaveLength(1);
  });
});
