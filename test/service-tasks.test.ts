import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { brasiliaToDate, dateToBrasilia, dayTimeText } from "../src/agenda/time.js";
import type { CatalogActor } from "../src/catalog/access.js";
import {
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { eraseContact, findContact, purgeExpiredContacts } from "../src/contacts/contacts.js";
import { readContactAlertPreference } from "../src/contacts/new-contact-alert.js";
import { eraseCustomer, findCustomer, purgeExpiredCustomers } from "../src/customers/customers.js";
import {
  appSettings,
  contacts,
  customers,
  properties,
  serviceTasks,
  users as userTable,
} from "../src/db/schema.js";
import { sendWeeklyDigests, writeDigestPreference } from "../src/pending/digest.js";
import { ensurePushKeys } from "../src/push/keys.js";
import {
  isOverdue,
  parseTask,
  TASK_FORM_MESSAGES,
  TASK_TEXT_MAX,
  type TaskTarget,
} from "../src/service-tasks/model.js";
import {
  readTaskReminderPreference,
  sendTaskReminders,
  writeTaskReminderPreference,
} from "../src/service-tasks/reminders.js";
import {
  completeTask,
  createTask,
  findTask,
  listAssigneeChoices,
  listDueTasks,
  updateTask,
} from "../src/service-tasks/tasks.js";
import { createSiteSettings, identityRows } from "../src/site/settings.js";
import { readTaskStates } from "../src/tasks/runs.js";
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
  TEST_BASE_URL,
} from "./helpers.js";
import { CapturingPush, FakeDevice } from "./push-helpers.js";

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

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** Dados do cliente e texto livre marcados: nada disso pode sair num aviso ou e-mail. */
const PERSON = {
  name: "Sentinela Cliente",
  phone: "5511987650000",
  email: "sentinela@exemplo.test",
  message: "Mensagem sentinela",
  text: "Ligar para Sentinela Cliente no 11 98765-0000",
};
const MARKS = ["Sentinela", "sentinela", "98765", "Ligar para"];

function monthsAgo(months: number, from = new Date()): Date {
  const date = new Date(from);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date;
}

describe("formulário da tarefa", () => {
  const now = brasiliaToDate("2026-12-02", "10:00") as Date;
  const input = { text: " Ligar  amanhã ", day: "2026-12-03", time: "09:00", assignee: "a" };
  const parse = (more: Partial<typeof input> = {}, current?: Date) =>
    parseTask({ ...input, ...more }, { now, assignees: ["a", "b"], ...(current && { current }) });

  it("limpa o texto e lê o horário de Brasília", () => {
    expect(parse()).toEqual({
      ok: true,
      value: {
        text: "Ligar amanhã",
        dueAt: new Date("2026-12-03T12:00:00Z"),
        assigneeUserId: "a",
      },
    });
    expect(parse({ text: "🏠".repeat(TASK_TEXT_MAX) }).ok).toBe(true);
  });

  it("recusa cada campo com a mensagem fixa dele", () => {
    const errorsOf = (more: Partial<typeof input>) => {
      const parsed = parse(more);
      return parsed.ok ? {} : parsed.errors;
    };
    const { text, day, time, past, tooFar, assignee } = TASK_FORM_MESSAGES;
    expect(errorsOf({ text: "  " })).toEqual({ text });
    expect(errorsOf({ text: "x".repeat(TASK_TEXT_MAX + 1) })).toEqual({ text });
    expect(errorsOf({ day: "2026-02-30" })).toEqual({ day });
    expect(errorsOf({ time: "25:00" })).toEqual({ time });
    expect(errorsOf({ day: "2026-12-02", time: "10:00" })).toEqual({ time: past });
    expect(errorsOf({ day: "9999-12-31" })).toEqual({ day: tooFar });
    expect(errorsOf({ assignee: "c" })).toEqual({ assignee });
  });

  it("corrigir o texto de uma tarefa atrasada não exige outro horário", () => {
    const late = brasiliaToDate("2026-12-01", "09:00") as Date;
    expect(parse({ day: "2026-12-01" }, late).ok).toBe(true);
    expect(parse({ day: "2026-12-01", time: "09:30" }, late).ok).toBe(false);
  });

  it("só a tarefa aberta atrasa", () => {
    expect(isOverdue({ dueAt: now, completedAt: null }, now)).toBe(true);
    expect(isOverdue({ dueAt: now, completedAt: now }, now)).toBe(false);
    expect(isOverdue({ dueAt: new Date(now.getTime() + 1), completedAt: null }, now)).toBe(false);
  });
});

describe("tarefas do atendimento (#499)", async () => {
  const push = new CapturingPush();
  let clock = new Date();
  const { app, db, mailer, config } = await createTestApp(
    {},
    { pushTransport: push.transport, taskReminders: { clock: () => clock } },
  );
  let users: SeededUsers;
  let broker: SeededBroker;
  let other: SeededBroker;
  let owner: CatalogActor;
  let assistant: CatalogActor;
  let agent: CatalogActor;
  let otherAgent: CatalogActor;

  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    await app.backgroundTasks.settled();
    await app.taskReminders?.idle();
    // Antes de qualquer tarefa: só o teste do disparo move este relógio.
    clock = new Date("2020-01-01T00:00:00Z");
    await resetCatalogData(db);
    house.neighborhoodId = await seedNeighborhood(db, "Centro");
    await resetAuthData(db);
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
    assistant = { userId: users.assistant.id, role: "assistant", memberId: null };
    agent = { userId: broker.id, role: "broker", memberId: broker.memberId };
    otherAgent = { userId: other.id, role: "broker", memberId: other.memberId };
    mailer.messages.length = 0;
    push.sent.length = 0;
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
      name: PERSON.name,
      phone: PERSON.phone,
      email: PERSON.email,
      message: PERSON.message,
      origin: "site",
      status: "talking",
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
      name: PERSON.name,
      phone: PERSON.phone,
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

  /** Grava a tarefa direto no banco, com qualquer horário. */
  async function seedTask(
    target: TaskTarget,
    more: Partial<typeof serviceTasks.$inferInsert> = {},
  ): Promise<string> {
    const id = randomUUID();
    const column = { contact: "contactId", customer: "customerId", property: "propertyId" }[
      target.kind
    ];
    await db.insert(serviceTasks).values({
      id,
      [column]: target.id,
      text: PERSON.text,
      dueAt: new Date(Date.now() - HOUR),
      assigneeUserId: broker.id,
      authorUserId: broker.id,
      createdAt: new Date(Date.now() - 2 * HOUR),
      ...more,
    });
    return id;
  }

  const tasks = () => db.select().from(serviceTasks).orderBy(asc(serviceTasks.createdAt));
  const task = async (id: string) =>
    (await db.select().from(serviceTasks).where(eq(serviceTasks.id, id)))[0];
  const login = (user: { email: string }) => loginWithLink(app, mailer, user.email);

  async function post(jar: CookieJar, url: string, form: Record<string, string> = {}) {
    const page = await browse(app, jar, { url: "/painel/seguranca" });
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrfFrom(page.body), ...form } });
  }

  const tomorrow = () => dateToBrasilia(new Date(Date.now() + DAY)).day;
  const form = (more: Record<string, string> = {}) => ({
    texto: "Mandar as fotos",
    dia: tomorrow(),
    hora: "10:00",
    ...more,
  });

  describe("no painel", () => {
    it("cria no contato, com o aviso de atraso, e mostra a tarefa e a linha do tempo", async () => {
      const { offerId } = await seedListing();
      const id = await seedContact(offerId);
      const url = `/painel/contatos/${id}`;
      const jar = await login(broker);
      const before = await browse(app, jar, { url });
      expect(before.body).toContain(`href="/painel/atendimento/tarefas/nova?contato=${id}"`);

      const page = await browse(app, jar, {
        url: `/painel/atendimento/tarefas/nova?contato=${id}`,
      });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("Num site com poucos acessos, ele pode atrasar.");
      expect(page.body).toContain("Não anote documentos");
      // O corretor cria só para ele: o campo não aparece, e um valor forjado não vale.
      expect(page.body).not.toContain('name="quem"');
      const saved = await post(
        jar,
        `/painel/atendimento/tarefas/nova?contato=${id}`,
        form({ texto: 'Levar <b>chaves</b> "já"', quem: other.id }),
      );
      expect(saved.statusCode).toBe(303);
      expect(saved.headers.location).toBe(`${url}?aviso=tarefa-criada`);
      const [created] = await tasks();
      expect(created).toMatchObject({
        contactId: id,
        customerId: null,
        propertyId: null,
        text: 'Levar <b>chaves</b> "já"',
        dueAt: brasiliaToDate(tomorrow(), "10:00"),
        assigneeUserId: broker.id,
        authorUserId: broker.id,
        completedAt: null,
        remindedAt: null,
      });

      const { body } = await browse(app, jar, { url: `${url}?aviso=tarefa-criada` });
      expect(body).toContain("Tarefa criada.");
      expect(body).toContain(`Tarefa criada para ${dayTimeText(created?.dueAt as Date)}`);
      expect(body).toContain("Levar &lt;b>chaves&lt;/b>");
      // Fora do aria-label, com as aspas escapadas, o texto nunca vira HTML.
      expect(body).toContain('aria-label="Concluir: Levar <b>chaves</b> &#34;já&#34;"');
      expect(body.replace(/aria-label="[^"]*"/g, "")).not.toContain("<b>chaves</b>");
    });

    it("cria na ficha e no imóvel; o dono escolhe quem faz entre quem vê o registro", async () => {
      const { id: propertyId } = await seedListing();
      const customerId = await seedCustomer();
      const jar = await login(users.owner);
      for (const [query, base] of [
        [`cliente=${customerId}`, `/painel/clientes/${customerId}`],
        [`imovel=${propertyId}`, `/painel/imoveis/${propertyId}`],
      ] as const) {
        const page = await browse(app, jar, { url: `/painel/atendimento/tarefas/nova?${query}` });
        expect(page.body).toContain(`value="${broker.id}"`);
        expect(page.body).toContain(`value="${users.assistant.id}"`);
        // O outro corretor não vê a ficha nem o imóvel: não pode receber a tarefa.
        expect(page.body).not.toContain(other.id);
        const refused = await post(
          jar,
          `/painel/atendimento/tarefas/nova?${query}`,
          form({ quem: other.id }),
        );
        expect(refused.statusCode).toBe(422);
        expect(refused.body).toContain(TASK_FORM_MESSAGES.assignee);
        const saved = await post(
          jar,
          `/painel/atendimento/tarefas/nova?${query}`,
          form({ quem: broker.id }),
        );
        expect(saved.headers.location).toBe(`${base}?aviso=tarefa-criada`);
        const shown = await browse(app, jar, { url: base });
        expect(shown.body).toContain("Mandar as fotos");
        expect(shown.body).toContain("Nova tarefa");
      }
      expect(await tasks()).toHaveLength(2);
      const page = await browse(app, jar, {
        url: `/painel/atendimento/tarefas/nova?imovel=${propertyId}`,
      });
      expect(page.body).toContain("Não anote dados de cliente aqui");
    });

    it("devolve o que foi digitado com o erro, e nada é gravado", async () => {
      const id = await seedCustomer();
      const jar = await login(broker);
      const url = `/painel/atendimento/tarefas/nova?cliente=${id}`;
      const refused = await post(jar, url, form({ texto: "Passado", dia: "2020-01-01" }));
      expect(refused.statusCode).toBe(422);
      expect(refused.body).toContain(TASK_FORM_MESSAGES.past);
      expect(refused.body).toContain('value="Passado"');
      expect(refused.body).toContain('aria-invalid="true"');
      const forged = await browse(app, jar, { method: "POST", url, form: form() });
      expect(forged.statusCode).toBe(403);
      expect(await tasks()).toEqual([]);
    });

    it("edita, conclui, reabre e apaga", async () => {
      const { offerId } = await seedListing();
      const contactId = await seedContact(offerId);
      const late = brasiliaToDate("2026-01-05", "09:00") as Date;
      const id = await seedTask(
        { kind: "contact", id: contactId },
        { dueAt: late, remindedAt: late },
      );
      const url = `/painel/atendimento/tarefas/${id}`;
      const jar = await login(broker);
      const page = await browse(app, jar, { url });
      expect(page.body).toContain("Atrasada");
      expect(page.body).toContain(`href="/painel/contatos/${contactId}"`);

      // Só o texto: o horário que já passou continua, e o lembrete não sai de novo.
      await post(jar, `${url}/editar`, { texto: "Outro texto", dia: "2026-01-05", hora: "09:00" });
      expect(await task(id)).toMatchObject({ text: "Outro texto", dueAt: late, remindedAt: late });
      // Outro horário é outro lembrete.
      await post(jar, `${url}/editar`, form());
      expect(await task(id)).toMatchObject({ text: "Mandar as fotos", remindedAt: null });
      // Outra pessoa também: ela não recebeu o lembrete que já saiu.
      const reminded = { text: "Mandar as fotos", dueAt: late, assigneeUserId: broker.id };
      await db.update(serviceTasks).set({ ...reminded, remindedAt: late });
      expect(await updateTask(db, id, reminded)).toBe(true);
      expect(await task(id)).toMatchObject({ remindedAt: late });
      expect(await updateTask(db, id, { ...reminded, assigneeUserId: users.owner.id })).toBe(true);
      expect(await task(id)).toMatchObject({ assigneeUserId: users.owner.id, remindedAt: null });
      await updateTask(db, id, reminded);

      const done = await post(jar, `${url}/concluir`, { voltar: "registro" });
      expect(done.headers.location).toBe(`/painel/contatos/${contactId}?aviso=tarefa-concluida`);
      expect(await task(id)).toMatchObject({ completedByUserId: broker.id });
      const contact = await browse(app, jar, { url: `/painel/contatos/${contactId}` });
      expect(contact.body).toContain("Tarefa concluída");
      expect(contact.body).toContain("Concluídas (1)");
      const closed = await post(jar, `${url}/editar`, form({ texto: "Tarde demais" }));
      expect(closed.headers.location).toBe(`${url}?aviso=tarefa-fechada`);
      expect((await task(id))?.text).toBe("Mandar as fotos");

      await post(jar, `${url}/reabrir`);
      expect(await task(id)).toMatchObject({ completedAt: null, completedByUserId: null });
      const question = await browse(app, jar, { url: `${url}/apagar` });
      expect(question.body).toContain("Apagar esta tarefa?");
      const erased = await post(jar, `${url}/apagar`);
      expect(erased.headers.location).toBe(`/painel/contatos/${contactId}?aviso=tarefa-apagada`);
      expect(await tasks()).toEqual([]);
    });

    it("envios iguais criam uma tarefa só, e dois toques concluem uma vez", async () => {
      const target = { kind: "customer", id: await seedCustomer() } as const;
      const data = {
        text: "Ligar",
        dueAt: new Date("2030-01-01T12:00:00Z"),
        assigneeUserId: broker.id,
      };
      const ids = await Promise.all([0, 1, 2].map(() => createTask(db, target, data, broker.id)));
      expect(new Set(ids).size).toBe(1);
      // A mesma tarefa para outra pessoa é outra tarefa.
      const forOwner = { ...data, assigneeUserId: users.owner.id };
      expect(await createTask(db, target, forOwner, broker.id)).not.toBe(ids[0]);
      expect(await tasks()).toHaveLength(2);
      const shown = await findTask(db, agent, ids[0] as string, new Date());
      if (!shown) throw new Error("Tarefa não visível.");
      const first = new Date();
      await completeTask(db, shown, broker.id, first);
      await completeTask(db, shown, users.owner.id, new Date(first.getTime() + HOUR));
      expect(await task(shown.id)).toMatchObject({
        completedAt: first,
        completedByUserId: broker.id,
      });
      expect(await updateTask(db, shown.id, data)).toBe(false);
    });

    it("a linha do tempo da ficha traz as tarefas dela e as dos contatos ligados", async () => {
      const { offerId } = await seedListing();
      const customerId = await seedCustomer();
      const contactId = await seedContact(offerId, { customerId });
      await seedTask({ kind: "customer", id: customerId }, { text: "Tarefa da ficha" });
      await seedTask(
        { kind: "contact", id: contactId },
        { text: "Tarefa do contato", completedAt: new Date(), completedByUserId: broker.id },
      );
      const jar = await login(broker);
      const { body } = await browse(app, jar, { url: `/painel/clientes/${customerId}` });
      const history = body.slice(body.indexOf('id="historico"'));
      expect(history).toContain("Tarefa da ficha");
      expect(history).toContain("Tarefa do contato");
      expect(history).toContain("Tarefa concluída");
    });
  });

  describe("pendências", () => {
    it("a vencida e a de hoje aparecem no Início sem o lembrete ter saído", async () => {
      const { offerId } = await seedListing();
      const target = { kind: "contact", id: await seedContact(offerId) } as const;
      const late = await seedTask(target, { text: "Tarefa vencida", dueAt: monthsAgo(1) });
      await seedTask(target, {
        text: "Tarefa de hoje",
        dueAt: brasiliaToDate(dateToBrasilia(new Date()).day, "23:59") as Date,
      });
      await seedTask(target, { text: "Tarefa futura", dueAt: new Date(Date.now() + 2 * DAY) });
      await seedTask(target, { text: "Tarefa feita", completedAt: new Date() });
      expect((await task(late))?.remindedAt).toBeNull();

      const jar = await login(broker);
      const { body } = await browse(app, jar, { url: "/painel" });
      const start = body.indexOf('id="tarefas"');
      const block = body.slice(start, body.indexOf("</section>", start));
      expect(block).toContain("Tarefas de hoje e atrasadas");
      expect(block).toContain("Tarefa vencida");
      expect(block.indexOf("Tarefa vencida")).toBeLessThan(block.indexOf("Tarefa de hoje"));
      expect(block).toContain("Atrasada");
      expect(block).not.toContain("Tarefa futura");
      expect(block).not.toContain("Tarefa feita");

      const done = await post(jar, `/painel/atendimento/tarefas/${late}/concluir`, {
        voltar: "inicio",
      });
      expect(done.headers.location).toBe("/painel?aviso=tarefa-concluida");
      const after = await browse(app, jar, { url: "/painel?aviso=tarefa-concluida" });
      expect(after.body).toContain("Tarefa concluída.");
      expect(after.body).not.toContain("Tarefa vencida");
    });

    it("cada pessoa vê as dela e as sem responsável dos registros que vê", async () => {
      const target = { kind: "customer", id: await seedCustomer() } as const;
      await seedTask(target, { text: "Da corretora" });
      await seedTask(target, { text: "Do dono", assigneeUserId: users.owner.id });
      await seedTask(target, { text: "De ninguém", assigneeUserId: null });
      const texts = async (actor: CatalogActor) =>
        (await listDueTasks(db, actor, new Date())).map(({ text }) => text).sort();
      expect(await texts(agent)).toEqual(["Da corretora", "De ninguém"]);
      expect(await texts(owner)).toEqual(["De ninguém", "Do dono"]);
      expect(await texts(assistant)).toEqual(["De ninguém"]);
      expect(await texts(otherAgent)).toEqual([]);
    });

    it("o resumo semanal leva só a contagem", async () => {
      const monday = new Date("2026-12-07T12:00:00Z");
      const at = new Date("2026-12-01T12:00:00Z");
      await db.update(userTable).set({ createdAt: new Date("2026-01-05T12:00:00Z") });
      await writeDigestPreference(db, users.owner.id, false);
      await writeDigestPreference(db, broker.id, true);
      const customerId = await seedCustomer({ interactedAt: at });
      await seedTask({ kind: "customer", id: customerId }, { dueAt: at, createdAt: at });
      const deps = {
        db,
        mailer,
        site: createSiteSettings(db, "Imobiliária Aberta"),
        baseUrl: TEST_BASE_URL,
        log: app.log,
      };
      expect((await sendWeeklyDigests(deps, monday)).sent).toBe(1);
      const [message] = mailer.messages;
      expect(message?.text).toContain("Tarefas de hoje e atrasadas (1)");
      for (const mark of MARKS) expect(JSON.stringify(message)).not.toContain(mark);
    });
  });

  describe("acesso", () => {
    it("o corretor não vê a tarefa nem o registro alheio: o mesmo 404", async () => {
      const { id: propertyId, offerId } = await seedListing();
      const contactId = await seedContact(offerId);
      const customerId = await seedCustomer();
      const jar = await login(other);
      const content = (body: string) => body.slice(body.indexOf("<main"), body.indexOf("</main>"));
      const missing = await browse(app, jar, {
        url: `/painel/atendimento/tarefas/${randomUUID()}`,
      });
      expect(missing.statusCode).toBe(404);
      expect(content(missing.body)).toContain("Tarefa não encontrada");
      for (const target of [
        { kind: "contact", id: contactId },
        { kind: "customer", id: customerId },
        { kind: "property", id: propertyId },
      ] as const) {
        const id = await seedTask(target);
        for (const path of ["", "/editar", "/apagar"]) {
          const response = await browse(app, jar, {
            url: `/painel/atendimento/tarefas/${id}${path}`,
          });
          expect(response.statusCode).toBe(404);
          expect(content(response.body)).toBe(content(missing.body));
        }
        for (const path of ["concluir", "reabrir", "apagar"]) {
          expect((await post(jar, `/painel/atendimento/tarefas/${id}/${path}`)).statusCode).toBe(
            404,
          );
        }
        expect(
          (await post(jar, `/painel/atendimento/tarefas/${id}/editar`, form())).statusCode,
        ).toBe(404);
        expect(await task(id)).toMatchObject({ text: PERSON.text, completedAt: null });
      }
      for (const query of [
        `contato=${contactId}`,
        `cliente=${customerId}`,
        `imovel=${propertyId}`,
        "imovel=nada",
        "",
      ]) {
        const url = `/painel/atendimento/tarefas/nova?${query}`;
        expect((await browse(app, jar, { url })).statusCode).toBe(404);
        expect((await post(jar, url, form())).statusCode).toBe(404);
      }
      expect(await tasks()).toHaveLength(3);
      expect((await browse(app, jar, { url: "/painel/atendimento/tarefas/nada" })).statusCode).toBe(
        404,
      );
      // A tarefa é de um registro só.
      const both = `/painel/atendimento/tarefas/nova?contato=${contactId}&cliente=${customerId}`;
      expect((await browse(app, await login(broker), { url: both })).statusCode).toBe(404);
    });

    it("quem perdeu o acesso ao registro vê a própria tarefa sem o nome nem o link", async () => {
      const { offerId } = await seedListing(other.memberId);
      const contactId = await seedContact(offerId, { assignedMemberId: broker.memberId });
      const id = await seedTask({ kind: "contact", id: contactId }, { text: "Combinar a visita" });
      expect((await findTask(db, agent, id, new Date()))?.recordName).toBe(PERSON.name);
      await db
        .update(contacts)
        .set({ assignedMemberId: other.memberId })
        .where(eq(contacts.id, contactId));
      expect(await findContact(db, agent, contactId)).toBeNull();
      const jar = await login(broker);
      const { statusCode, body } = await browse(app, jar, {
        url: `/painel/atendimento/tarefas/${id}`,
      });
      expect(statusCode).toBe(200);
      expect(body).toContain("Você não tem acesso a este registro.");
      expect(body).not.toContain(PERSON.name);
      expect(body).not.toContain(contactId);
      const done = await post(jar, `/painel/atendimento/tarefas/${id}/concluir`, {
        voltar: "registro",
      });
      expect(done.headers.location).toBe("/painel?aviso=tarefa-concluida");
    });

    it("o corretor apaga só a tarefa que criou; o assistente, qualquer uma", async () => {
      const target = { kind: "customer", id: await seedCustomer() } as const;
      const id = await seedTask(target, { authorUserId: users.owner.id });
      const url = `/painel/atendimento/tarefas/${id}`;
      const jar = await login(broker);
      expect((await browse(app, jar, { url })).body).not.toContain(`${url}/apagar`);
      expect((await post(jar, `${url}/apagar`)).statusCode).toBe(404);
      expect(await tasks()).toHaveLength(1);
      const erased = await post(await login(users.assistant), `${url}/apagar`);
      expect(erased.statusCode).toBe(303);
      expect(await tasks()).toEqual([]);
    });

    it("a lista de quem faz segue a matriz de acesso de cada registro", async () => {
      const { id: propertyId, offerId } = await seedListing();
      const contactId = await seedContact(offerId, { assignedMemberId: other.memberId });
      const customerId = await seedCustomer();
      const ids = async (target: TaskTarget, actor = owner) =>
        (await listAssigneeChoices(db, actor, target)).map(({ id }) => id).sort();
      const all = [users.owner.id, users.assistant.id, broker.id];
      expect(await ids({ kind: "property", id: propertyId })).toEqual([...all].sort());
      expect(await ids({ kind: "customer", id: customerId })).toEqual([...all].sort());
      // O contato é também de quem o atende.
      expect(await ids({ kind: "contact", id: contactId })).toEqual([...all, other.id].sort());
      expect(await ids({ kind: "contact", id: contactId }, agent)).toEqual([broker.id]);
      expect(await ids({ kind: "contact", id: randomUUID() })).toEqual([]);
    });
  });

  describe("exclusão e prazo", () => {
    it("apagar o contato apaga as tarefas dele, e só as dele", async () => {
      const { offerId } = await seedListing();
      const gone = await seedContact(offerId);
      await seedTask({ kind: "contact", id: gone });
      const kept = await seedTask({ kind: "contact", id: await seedContact(offerId) });
      await eraseContact(db, gone);
      expect((await tasks()).map(({ id }) => id)).toEqual([kept]);
    });

    it("apagar a ficha apaga as tarefas dela e as dos contatos ligados", async () => {
      const { offerId } = await seedListing();
      const customerId = await seedCustomer();
      const contactId = await seedContact(offerId, { customerId });
      await seedTask({ kind: "customer", id: customerId });
      await seedTask({ kind: "contact", id: contactId });
      await eraseCustomer(db, customerId, new Date());
      expect(await tasks()).toEqual([]);
    });

    it("a limpeza por prazo apaga as tarefas do contato e da ficha vencidos", async () => {
      const { offerId } = await seedListing();
      const old = monthsAgo(40);
      const contactId = await seedContact(offerId, {
        createdAt: old,
        status: "closed",
        closedAt: old,
      });
      const customerId = await seedCustomer({ interactedAt: old });
      const dates = { createdAt: old, dueAt: old };
      const ids = [
        await seedTask({ kind: "contact", id: contactId }, dates),
        await seedTask({ kind: "customer", id: customerId }, dates),
      ];
      // Vencido, o registro some das telas antes da limpeza, e a tarefa vai com ele.
      for (const id of ids) expect(await findTask(db, owner, id, new Date())).toBeNull();
      expect(await listDueTasks(db, agent, new Date())).toEqual([]);
      await purgeExpiredCustomers(db, new Date());
      await purgeExpiredContacts(db, new Date());
      expect(await tasks()).toEqual([]);
    });

    it("excluir o imóvel apaga as tarefas dele", async () => {
      const { id } = await seedListing();
      await seedTask({ kind: "property", id });
      await db.delete(properties).where(eq(properties.id, id));
      expect(await tasks()).toEqual([]);
    });

    it("criar e concluir contam como atendimento da ficha; o dia marcado, não", async () => {
      const { offerId } = await seedListing();
      const customerId = await seedCustomer({ interactedAt: monthsAgo(6) });
      const last = async () =>
        (await findCustomer(db, owner, customerId, new Date()))?.lastInteraction;
      const created = new Date(Date.now() - 20 * DAY);
      await seedTask(
        { kind: "customer", id: customerId },
        { createdAt: created, dueAt: new Date(Date.now() + 300 * DAY) },
      );
      expect(await last()).toEqual(created);
      const contactId = await seedContact(offerId, { customerId, createdAt: monthsAgo(5) });
      const completedAt = new Date(Date.now() - 10 * DAY);
      await seedTask(
        { kind: "contact", id: contactId },
        { createdAt: created, completedAt, completedByUserId: broker.id },
      );
      expect(await last()).toEqual(completedAt);
      // O contato sai, e a ficha guarda o dia.
      await eraseContact(db, contactId);
      expect(dateToBrasilia((await last()) as Date).day).toBe(dateToBrasilia(completedAt).day);
    });

    it("o acesso removido deixa a tarefa sem responsável, e ela não some", async () => {
      const id = await seedTask({ kind: "customer", id: await seedCustomer() });
      await db.delete(userTable).where(eq(userTable.id, broker.id));
      expect(await task(id)).toMatchObject({ assigneeUserId: null, authorUserId: null });
      expect((await listDueTasks(db, owner, new Date())).map((item) => item.id)).toEqual([id]);
    });
  });

  describe("lembrete", () => {
    const deps = () => ({
      db,
      mailer,
      push: app.push,
      site: createSiteSettings(db, "Imobiliária Aberta"),
      baseUrl: TEST_BASE_URL,
      log: app.log,
    });

    async function enablePush(user: { email: string }) {
      await ensurePushKeys(db, config.AUTH_SECRET, TEST_BASE_URL);
      const device = new FakeDevice();
      const jar = await login(user);
      const saved = await post(jar, "/painel/avisos-no-celular/aparelhos", device.subscription());
      expect(saved.headers.location).toContain("ativado");
      mailer.messages.length = 0;
      push.sent.length = 0;
      return device;
    }

    it("sai por e-mail e no celular, sem dado do cliente nem o texto da tarefa", async () => {
      const { id: propertyId, offerId } = await seedListing();
      const device = await enablePush(broker);
      const dueAt = new Date(Date.now() - 5 * 60_000);
      const targets: [TaskTarget, string][] = [
        [{ kind: "contact", id: await seedContact(offerId) }, "Contato · Casa com quintal"],
        [{ kind: "customer", id: await seedCustomer() }, "Ficha de cliente"],
        [{ kind: "property", id: propertyId }, "Imóvel · Casa com quintal"],
      ];
      for (const [target, about] of targets) {
        const id = await seedTask(target, { dueAt });
        mailer.messages.length = 0;
        push.sent.length = 0;
        expect(await sendTaskReminders(deps(), new Date())).toBe(1);

        expect(mailer.messages).toHaveLength(1);
        const [message] = mailer.messages;
        expect(message?.to).toBe(broker.email);
        expect(message?.subject).toBe(`Lembrete de tarefa · ${dayTimeText(dueAt)}`);
        expect(message?.text).toContain(`Sobre: ${about}`);
        expect(message?.text).toContain(`${TEST_BASE_URL}/painel/atendimento/tarefas/${id}`);
        expect(message?.text).toContain("/painel/seguranca#lembretes-de-tarefas");

        expect(push.sent).toHaveLength(1);
        const notice = device.read(push.sent[0] as (typeof push.sent)[number]);
        expect(notice).toEqual({
          title: `Tarefa para ${dayTimeText(dueAt)}`,
          body: about,
          path: `/painel/atendimento/tarefas/${id}`,
          tag: `tarefa-${id}`,
        });
        for (const mark of MARKS) {
          expect(JSON.stringify(message)).not.toContain(mark);
          expect(JSON.stringify(notice)).not.toContain(mark);
        }
      }
    });

    it("sai uma única vez, também com disparos ao mesmo tempo", async () => {
      const target = { kind: "customer", id: await seedCustomer() } as const;
      await enablePush(broker);
      for (let index = 0; index < 5; index++) await seedTask(target);
      const now = new Date();
      const sent = await Promise.all([1, 2, 3, 4].map(() => sendTaskReminders(deps(), now)));
      expect(sent.reduce((sum, count) => sum + count, 0)).toBe(5);
      expect(mailer.messages).toHaveLength(5);
      expect(push.sent).toHaveLength(5);
      expect(await sendTaskReminders(deps(), new Date(now.getTime() + DAY))).toBe(0);
      expect(mailer.messages).toHaveLength(5);
    });

    it("não sai antes da hora, da concluída, sem responsável nem de registro vencido", async () => {
      const target = { kind: "customer", id: await seedCustomer() } as const;
      const old = monthsAgo(40);
      const expired = { kind: "customer", id: await seedCustomer({ interactedAt: old }) } as const;
      await seedTask(target, { dueAt: new Date(Date.now() + HOUR) });
      await seedTask(target, { completedAt: new Date() });
      await seedTask(target, { assigneeUserId: null });
      await seedTask(expired, { createdAt: old, dueAt: old });
      expect(await sendTaskReminders(deps(), new Date())).toBe(0);
      expect(mailer.messages).toEqual([]);
    });

    it("a pessoa desliga só o e-mail do lembrete dela", async () => {
      const target = { kind: "customer", id: await seedCustomer() } as const;
      await enablePush(broker);
      const jar = await login(broker);
      const account = await browse(app, jar, { url: "/painel/seguranca" });
      expect(account.body).toContain('id="lembretes-de-tarefas"');
      expect(await readTaskReminderPreference(db, broker.id)).toBe(true);
      const saved = await post(jar, "/painel/lembretes-de-tarefas");
      expect(saved.headers.location).toBe(
        "/painel/seguranca?aviso=lembretes-desligados#lembretes-de-tarefas",
      );
      expect(await readTaskReminderPreference(db, broker.id)).toBe(false);
      expect(await readContactAlertPreference(db, broker.id)).toBe(true);
      expect(await readTaskReminderPreference(db, users.owner.id)).toBe(true);
      mailer.messages.length = 0;
      await seedTask(target);
      expect(await sendTaskReminders(deps(), new Date())).toBe(1);
      expect(mailer.messages).toEqual([]);
      expect(push.sent).toHaveLength(1);
      await writeTaskReminderPreference(db, broker.id, true);
      await seedTask(target);
      await sendTaskReminders(deps(), new Date());
      expect(mailer.messages).toHaveLength(1);
    });

    it("o assistente recebe o lembrete e ativa o próprio aparelho", async () => {
      const target = { kind: "customer", id: await seedCustomer() } as const;
      const device = await enablePush(users.assistant);
      await seedTask(target, { assigneeUserId: users.assistant.id });
      await sendTaskReminders(deps(), new Date());
      expect(mailer.messages.map(({ to }) => to)).toEqual([users.assistant.email]);
      expect(device.read(push.sent[0] as (typeof push.sent)[number])).toMatchObject({
        body: "Ficha de cliente",
      });
    });

    it("a falha do e-mail não repete o lembrete nem leva dados ao log", async () => {
      const id = await seedTask({ kind: "customer", id: await seedCustomer() });
      const warn = vi.fn();
      const log = { warn, info: vi.fn() } as unknown as typeof app.log;
      const failing = {
        isConfigured: () => true,
        send: async () => {
          throw Object.assign(new Error(`recusado: ${broker.email}`), { code: "EAUTH" });
        },
      };
      expect(await sendTaskReminders({ ...deps(), mailer: failing, log }, new Date())).toBe(1);
      expect((await task(id))?.remindedAt).not.toBeNull();
      const logged = JSON.stringify(warn.mock.calls);
      expect(logged).toContain("EAUTH");
      expect(logged).not.toContain(broker.email);
      expect(await sendTaskReminders(deps(), new Date())).toBe(0);
    });

    it("o primeiro acesso depois da hora marcada dispara, sem repetir", async () => {
      const dueAt = brasiliaToDate(dateToBrasilia(new Date()).day, "12:00") as Date;
      await seedTask({ kind: "customer", id: await seedCustomer() }, { dueAt });
      const visit = async (offset: number) => {
        clock = new Date(dueAt.getTime() + offset);
        await Promise.all([app.inject({ url: "/healthz" }), app.inject({ url: "/robots.txt" })]);
        await app.taskReminders?.idle();
        return mailer.messages.length;
      };
      expect(await visit(-1000)).toBe(0);
      expect(await visit(30_000)).toBe(1);
      expect(await visit(45_000)).toBe(1);
      expect(await visit(10 * 60_000)).toBe(1);
      // Pelo registro único (#502), que também atende o disparo externo e guarda o resultado.
      expect(app.tasks.ids).toContain("task-reminders");
      expect((await readTaskStates(db, ["task-reminders"])).get("task-reminders")).toMatchObject({
        ok: true,
      });
      await seedTask({ kind: "customer", id: await seedCustomer() }, { dueAt });
      clock = new Date(dueAt.getTime() + 20 * 60_000);
      expect(await app.tasks.call()).toBe(true);
      expect(mailer.messages).toHaveLength(2);
    });
  });
});
