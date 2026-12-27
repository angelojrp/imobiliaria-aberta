import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  freeSlots,
  MAX_REQUESTED_PER_PHONE,
  parseScheduleForm,
  publicSlots,
  readSchedule,
  SLOT_DAYS,
  saveSchedule,
  VisitSlotError,
  type VisitWindow,
} from "../src/agenda/schedule.js";
import { addDays, brasiliaToDate, dateToBrasilia, dayTimeText } from "../src/agenda/time.js";
import {
  checkVisitDraft,
  confirmRequestedVisit,
  createVisit,
  findVisit,
  rescheduleVisit,
  setVisitStatus,
  VisitConflictError,
} from "../src/agenda/visits.js";
import {
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { eraseContact, saveContactRequest } from "../src/contacts/contacts.js";
import { DISTRIBUTION_KEY } from "../src/contacts/distribution.js";
import { signFormStamp } from "../src/contacts/form-guard.js";
import { type ContactRequest, parseContactForm, slotValue } from "../src/contacts/model.js";
import { appSettings, contacts, users, visits } from "../src/db/schema.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  CookieJar,
  csrfFrom,
  loginWithLink,
  nextAddress,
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
  termFrom,
} from "./helpers.js";

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
/** Todo dia, das 9h às 12h: três visitas de uma hora. */
const mornings: VisitWindow[] = EVERY_DAY.map((weekday) => ({
  weekday,
  from: "09:00",
  to: "12:00",
}));
const hourly = { durationMinutes: 60, windows: mornings };
const at = (day: string, time: string) => brasiliaToDate(day, time) as Date;
const times = (slots: Date[], day: string) =>
  slots
    .map(dateToBrasilia)
    .filter((slot) => slot.day === day)
    .map((slot) => slot.time);

describe("horários livres (#495)", () => {
  // Quinta-feira, 03/12/2026, 08:00 em Brasília.
  const now = at("2026-12-03", "08:00");

  it("divide os períodos pela duração, em 14 dias, sem o que está em cima da hora", () => {
    const slots = freeSlots(hourly, [], now);
    // Com duas horas de antecedência, o das 9h de hoje já não entra.
    expect(times(slots, "2026-12-03")).toEqual(["10:00", "11:00"]);
    expect(times(slots, "2026-12-04")).toEqual(["09:00", "10:00", "11:00"]);
    expect(new Set(slots.map((slot) => dateToBrasilia(slot).day)).size).toBe(SLOT_DAYS);
    expect(times(slots, addDays("2026-12-03", SLOT_DAYS))).toEqual([]);
  });

  it("só nos dias escolhidos, e só a visita que cabe inteira no período", () => {
    const windows = [
      { weekday: 5, from: "14:00", to: "16:00" },
      { weekday: 5, from: "09:00", to: "10:00" },
    ];
    const slots = freeSlots({ durationMinutes: 90, windows }, [], now);
    expect(slots.map(dateToBrasilia)).toEqual([
      { day: "2026-12-04", time: "14:00" },
      { day: "2026-12-11", time: "14:00" },
    ]);
  });

  it("tira todo horário que se sobrepõe a uma visita, e não o vizinho", () => {
    const busy = (time: string, durationMinutes: number) =>
      times(
        freeSlots(hourly, [{ startsAt: at("2026-12-04", time), durationMinutes }], now),
        "2026-12-04",
      );
    expect(busy("10:00", 60)).toEqual(["09:00", "11:00"]);
    expect(busy("09:30", 60)).toEqual(["11:00"]);
    expect(busy("08:00", 120)).toEqual(["10:00", "11:00"]);
  });
});

describe("formulário dos horários (#495)", () => {
  it("lê os períodos e ignora o dia em branco", () => {
    const parsed = parseScheduleForm({
      duracao: "45",
      "de-1-0": "14:00",
      "ate-1-0": "18:00",
      "de-1-1": "09:00:00",
      "ate-1-1": "12:00:00",
    });
    expect(parsed).toEqual({
      ok: true,
      value: {
        durationMinutes: 45,
        windows: [
          { weekday: 1, from: "09:00", to: "12:00" },
          { weekday: 1, from: "14:00", to: "18:00" },
        ],
      },
    });
  });

  it("recusa período pela metade, invertido, curto ou sobreposto e duração fora da lista", () => {
    const days = (body: Record<string, string>) => {
      const parsed = parseScheduleForm({ duracao: "60", ...body });
      return parsed.ok ? [] : [...parsed.errors.days.keys()];
    };
    expect(days({ "de-2-0": "09:00" })).toEqual([2]);
    expect(days({ "de-2-0": "12:00", "ate-2-0": "09:00" })).toEqual([2]);
    expect(days({ "de-2-0": "09:00", "ate-2-0": "09:30" })).toEqual([2]);
    expect(days({ "de-2-0": "25:00", "ate-2-0": "26:00" })).toEqual([2]);
    expect(
      days({ "de-0-0": "09:00", "ate-0-0": "12:00", "de-0-1": "11:00", "ate-0-1": "13:00" }),
    ).toEqual([0]);
    expect(parseScheduleForm({ duracao: "7" }).ok).toBe(false);
  });
});

describe("horário no formulário do anúncio (#495)", () => {
  const input = {
    offerId: "x",
    kind: "visita",
    name: "Ana Souza",
    phone: "(11) 90000-0000",
    email: "",
    period: "",
    message: "",
    consent: true,
    origin: "",
  };

  it("o horário dispensa o período, que sai dele", () => {
    const period = (slot: string) => {
      const parsed = parseContactForm({ ...input, slot });
      return parsed.ok ? parsed.value.period : parsed.errors;
    };
    expect(period("2026-12-03T10:00")).toBe("morning");
    expect(period("2026-12-03T14:00")).toBe("afternoon");
    expect(period("2026-12-05T10:00")).toBe("saturday");
    expect(period("")).toHaveProperty("period");
    expect(period("2026-02-30T10:00")).toEqual({ slot: "Escolha um horário da lista." });
  });

  it("quem pede informação não leva horário", () => {
    const parsed = parseContactForm({
      ...input,
      kind: "informacao",
      period: "tarde",
      slot: "2026-12-03T10:00",
    });
    expect(parsed.ok && parsed.value.visitAt).toBeNull();
  });
});

describe("visita com horário escolhido no anúncio (#495)", async () => {
  const { app, db, mailer, config } = await createTestApp();
  const house: PropertyInput = {
    type: "house",
    title: "Casa com quintal e 3 quartos",
    description: "Casa térrea.",
    bedrooms: 3,
    bathrooms: 2,
    parkingSpaces: 1,
    builtArea: 120,
    landArea: 300,
    cityCode: 2925303,
    city: "",
    neighborhoodId: null,
    reference: "Rua Exemplo, 100",
    latitude: "-14.123456",
    longitude: "-39.123456",
    locationPrecision: "neighborhood",
  };
  let team: SeededUsers;
  let broker: SeededBroker;
  const tomorrow = addDays(dateToBrasilia(new Date()).day, 1);
  const ten = at(tomorrow, "10:00");
  const eleven = at(tomorrow, "11:00");

  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    await resetCatalogData(db);
    house.neighborhoodId = await seedNeighborhood(db, "Centro");
    await resetAuthData(db);
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
      ]);
    team = await seedUsers(db);
    broker = await seedBroker(db);
    mailer.messages.length = 0;
  });

  /** Imóvel publicado; com `memberId`, essa pessoa é a responsável. */
  async function seedListing(memberId?: string, purpose: "sale" | "seasonal" = "sale") {
    const id = await createListing(db, house, { purpose, priceCents: 48_000_00 });
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("Oferta não criada.");
    await publishOffer(db, id, offer.id);
    if (memberId) await setResponsibleMember(db, id, memberId);
    return { id, offerId: offer.id };
  }

  async function submit(
    id: string,
    form: Record<string, string>,
    jar: CookieJar = new CookieJar(),
  ) {
    const page = await browse(app, jar, { url: `/imoveis/${id}` });
    const offer = page.body.match(/name="oferta" value="([^"]+)"/)?.[1] ?? "";
    return browse(app, jar, {
      method: "POST",
      url: `/imoveis/${id}/pedido`,
      form: {
        _csrf: csrfFrom(page.body),
        oferta: offer,
        origem: "direct",
        t: signFormStamp(config.AUTH_SECRET, new Date(Date.now() - 10_000)),
        tipo: "visita",
        nome: "Ana Souza",
        telefone: "(11) 90000-0000",
        termo: termFrom(page.body),
        consentimento: "sim",
        ...form,
      },
      remoteAddress: nextAddress(),
    });
  }

  const request = (offerId: string, phone: string, visitAt: Date | null): ContactRequest => ({
    offerId,
    kind: "visit",
    name: "Ana Souza",
    phone,
    email: null,
    period: "morning",
    visitAt,
    message: null,
    origin: "direct",
  });

  const allVisits = () => db.select().from(visits);

  async function post(
    jar: CookieJar,
    id: string,
    form: Record<string, string>,
    action = "situacao",
  ) {
    const page = await browse(app, jar, {
      url: action === "situacao" ? `/painel/agenda/${id}` : `/painel/agenda/${id}/${action}`,
    });
    return browse(app, jar, {
      method: "POST",
      url: `/painel/agenda/${id}/${action}`,
      form: { _csrf: csrfFrom(page.body), ...form },
    });
  }

  describe("de quem são os horários", () => {
    it("do responsável com acesso; sem horários dele, o formulário fica como antes", async () => {
      const { id } = await seedListing(broker.memberId);
      await saveSchedule(db, team.owner.id, hourly);
      // O responsável não configurou: os horários do dono não entram no lugar.
      expect(await publicSlots(db, id)).toEqual([]);
      const before = await app.inject({ url: `/imoveis/${id}` });
      expect(before.body).not.toContain('name="horario"');
      expect(before.body).toContain('<legend class="label">Melhor período</legend>');
      await saveSchedule(db, broker.id, hourly);
      const after = await app.inject({ url: `/imoveis/${id}` });
      expect(after.body).toContain('name="horario"');
      expect(after.body).toContain(`<option value="${slotValue(ten)}">`);
      expect(after.body).toContain("Combinar com o corretor");
      // Horários sem nenhum período valem como não configurados.
      await saveSchedule(db, broker.id, { durationMinutes: 60, windows: [] });
      expect(await publicSlots(db, id)).toEqual([]);
    });

    it("sem responsável com acesso, os do único dono que os configurou, fora do rodízio", async () => {
      const { id } = await seedListing();
      expect(await publicSlots(db, id)).toEqual([]);
      await saveSchedule(db, team.owner.id, hourly);
      expect((await publicSlots(db, id)).length).toBeGreaterThan(0);
      const other = randomUUID();
      const now = new Date();
      await db.insert(users).values({
        id: other,
        name: "Outra dona",
        email: "outra-dona@exemplo.test",
        role: "owner",
        createdAt: now,
        updatedAt: now,
      });
      await saveSchedule(db, other, hourly);
      expect(await publicSlots(db, id)).toEqual([]);
      await db.delete(users).where(eq(users.id, other));
      expect((await publicSlots(db, id)).length).toBeGreaterThan(0);
      await db
        .insert(appSettings)
        .values({ key: DISTRIBUTION_KEY, value: "rotation" })
        .onDuplicateKeyUpdate({ set: { value: "rotation" } });
      expect(await publicSlots(db, id)).toEqual([]);
    });

    it("na temporada, o pedido continua sem horário", async () => {
      const { id, offerId } = await seedListing(broker.memberId, "seasonal");
      await saveSchedule(db, broker.id, hourly);
      const page = await app.inject({ url: `/imoveis/${id}` });
      expect(page.body).not.toContain('name="horario"');
      await expect(
        saveContactRequest(db, request(offerId, "5511900000001", ten), accepted()),
      ).rejects.toBeInstanceOf(VisitSlotError);
    });
  });

  describe("pedido", () => {
    beforeEach(() => saveSchedule(db, broker.id, hourly));

    it("entra como visita a confirmar, sem mudar a etapa, e tira o horário da lista", async () => {
      const { id } = await seedListing(broker.memberId);
      const other = await seedListing(broker.memberId);
      const response = await submit(id, { horario: slotValue(ten), email: "ana@exemplo.test" });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe(`/imoveis/${id}?pedido=horario-email#pedido`);
      const [contact] = await db.select().from(contacts);
      expect(contact).toMatchObject({ status: "new", kind: "visit" });
      const [visit] = await allVisits();
      expect(visit).toMatchObject({
        contactId: contact?.id,
        propertyId: id,
        agentUserId: broker.id,
        startsAt: ten,
        durationMinutes: 60,
        status: "requested",
        fromSite: true,
        createdByUserId: null,
      });
      const sent = await app.inject({ url: response.headers.location as string });
      expect(sent.body).toContain("O horário ainda não está confirmado");
      // Só os avisos conhecidos trocam o formulário pela mensagem de enviado.
      const unknown = await app.inject({ url: `/imoveis/${id}?pedido=constructor` });
      expect(unknown.body).toContain('name="telefone"');

      await app.backgroundTasks.settled();
      const receipt = mailer.messages.find((item) => item.to === "ana@exemplo.test");
      expect(receipt?.subject).not.toContain("confirmada");
      expect(receipt?.text).toContain(`Horário pedido: ${dayTimeText(ten)}, ainda a confirmar`);
      expect(receipt?.html).toContain("ainda a confirmar");
      expect(receipt?.icalEvent).toBeUndefined();

      // O horário some dos dois anúncios do corretor, sem dizer por quê nem de quem.
      for (const listing of [id, other.id]) {
        const page = await app.inject({ url: `/imoveis/${listing}` });
        expect(page.body).not.toContain(slotValue(ten));
        expect(page.body).toContain(slotValue(eleven));
        for (const secret of ["Ana Souza", "ana@exemplo", "ocupad", visit?.id ?? "?", broker.id]) {
          expect(page.body).not.toContain(secret);
        }
      }
    });

    it("desconta a visita marcada no painel e volta a oferecer a cancelada", async () => {
      const { id } = await seedListing(broker.memberId);
      const visitId = randomUUID();
      const now = new Date();
      await db.insert(visits).values({
        id: visitId,
        propertyId: id,
        guestName: "Sentinela495",
        agentUserId: broker.id,
        startsAt: at(tomorrow, "09:30"),
        status: "pending",
        createdAt: now,
        updatedAt: now,
      });
      expect(times(await publicSlots(db, id), tomorrow)).toEqual(["11:00"]);
      expect((await app.inject({ url: `/imoveis/${id}` })).body).not.toContain("Sentinela495");
      await db.update(visits).set({ status: "canceled" }).where(eq(visits.id, visitId));
      expect(times(await publicSlots(db, id), tomorrow)).toEqual(["09:00", "10:00", "11:00"]);
    });

    it("recusa o horário ocupado ou fora da lista e não grava nada", async () => {
      const { id, offerId } = await seedListing(broker.memberId);
      await saveContactRequest(db, request(offerId, "5511900000009", ten), accepted());
      const taken = await submit(id, { horario: slotValue(ten) });
      expect(taken.statusCode).toBe(409);
      expect(taken.body).toContain("Este horário não está mais livre");
      // Volta com o que foi digitado e com os outros horários.
      expect(taken.body).toContain('value="Ana Souza"');
      expect(taken.body).toContain(slotValue(eleven));
      const invented = await submit(id, { horario: `${tomorrow}T03:00` });
      expect(invented.statusCode).toBe(409);
      expect(await db.select().from(contacts)).toHaveLength(1);
      expect(await allVisits()).toHaveLength(1);
    });

    it("diz por que recusou quando não sobra nenhum horário", async () => {
      const { id } = await seedListing(broker.memberId);
      await saveSchedule(db, broker.id, { durationMinutes: 60, windows: [] });
      const refused = await submit(id, { horario: slotValue(ten) });
      expect(refused.statusCode).toBe(409);
      expect(refused.body).not.toContain('name="horario"');
      expect(refused.body).toContain("O horário não pôde ser reservado, e não há outro livre");
      expect(await db.select().from(contacts)).toHaveLength(0);
      const period = await submit(id, { periodo: "manha" });
      expect(period.statusCode).toBe(303);
    });

    it("dois pedidos ao mesmo tempo para o mesmo horário: só um entra", async () => {
      const { offerId } = await seedListing(broker.memberId);
      const results = await Promise.allSettled(
        Array.from({ length: 5 }, (_, index) =>
          saveContactRequest(db, request(offerId, `551190000001${index}`, ten), accepted()),
        ),
      );
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      for (const result of results) {
        if (result.status === "rejected") expect(result.reason).toBeInstanceOf(VisitSlotError);
      }
      expect(await allVisits()).toHaveLength(1);
      expect(await db.select().from(contacts)).toHaveLength(1);
    });

    it("o pedido repetido troca o horário em vez de ocupar dois", async () => {
      const { offerId } = await seedListing(broker.memberId);
      const first = await saveContactRequest(
        db,
        request(offerId, "5511900000001", ten),
        accepted(),
      );
      const second = await saveContactRequest(
        db,
        request(offerId, "5511900000001", eleven),
        accepted(),
      );
      expect(first.visit).toBe("created");
      expect(second).toMatchObject({ id: first.id, outcome: "updated", visit: "updated" });
      const list = await allVisits();
      expect(list).toHaveLength(1);
      expect(list[0]?.startsAt).toEqual(eleven);
    });

    it("limita as visitas a confirmar por telefone, sem dizer quantas são", async () => {
      const listings = [];
      for (let index = 0; index <= MAX_REQUESTED_PER_PHONE; index++) {
        listings.push(await seedListing(broker.memberId));
      }
      const free = await publicSlots(db, listings[0]?.id ?? "");
      for (let index = 0; index < MAX_REQUESTED_PER_PHONE; index++) {
        const slot = free[index] as Date;
        await saveContactRequest(
          db,
          request(listings[index]?.offerId ?? "", "5511900000000", slot),
          accepted(),
        );
      }
      const last = listings[MAX_REQUESTED_PER_PHONE];
      const slot = slotValue(free[MAX_REQUESTED_PER_PHONE] as Date);
      const refused = await submit(last?.id ?? "", { horario: slot });
      expect(refused.statusCode).toBe(409);
      expect(refused.body).toContain("Não foi possível pedir um horário agora");
      expect(await allVisits()).toHaveLength(MAX_REQUESTED_PER_PHONE);
      // Sem horário, o pedido entra; e outro telefone usa o horário que ficou livre.
      const plain = await submit(last?.id ?? "", { horario: "", periodo: "manha" });
      expect(plain.statusCode).toBe(303);
      expect(plain.headers.location).toContain("pedido=enviado");
      const other = await submit(last?.id ?? "", { horario: slot, telefone: "(11) 90000-0077" });
      expect(other.statusCode).toBe(303);
    });

    it("apagar o contato cancela o pedido e libera o horário", async () => {
      const { id, offerId } = await seedListing(broker.memberId);
      const saved = await saveContactRequest(
        db,
        request(offerId, "5511900000001", ten),
        accepted(),
      );
      await eraseContact(db, saved.id);
      expect((await allVisits())[0]?.status).toBe("canceled");
      expect(times(await publicSlots(db, id), tomorrow)).toContain("10:00");
    });
  });

  describe("resposta do corretor", () => {
    beforeEach(() => saveSchedule(db, broker.id, hourly));

    async function requested(email = "ana@exemplo.test") {
      const { id, offerId } = await seedListing(broker.memberId);
      const saved = await saveContactRequest(
        db,
        {
          ...request(offerId, "5511900000001", ten),
          email: email || null,
        },
        accepted(),
      );
      const [visit] = await allVisits();
      if (!visit) throw new Error("Visita não criada.");
      const jar = await loginWithLink(app, mailer, broker.email);
      mailer.messages.length = 0;
      return { propertyId: id, contactId: saved.id, visit, jar };
    }

    const stage = async (id: string) =>
      (await db.select().from(contacts).where(eq(contacts.id, id)))[0]?.status;

    it("confirma: o interessado recebe o convite com o .ics e o contato muda de etapa", async () => {
      const { contactId, visit, jar } = await requested();
      const contact = await browse(app, jar, { url: `/painel/contatos/${contactId}` });
      expect(contact.body).toContain(`${dayTimeText(ten)}, a confirmar`);
      expect(contact.body).toContain(`href="/painel/agenda/${visit.id}"`);
      const page = await browse(app, jar, { url: `/painel/agenda/${visit.id}` });
      expect(page.body).toContain("A confirmar");
      expect(page.body).toContain("Propor outro horário");
      expect(await stage(contactId)).toBe("new");
      const response = await post(jar, visit.id, {
        situacao: "confirmed",
        inicio: ten.toISOString(),
      });
      expect(response.headers.location).toContain("aviso=confirmada-convite");
      expect((await allVisits())[0]?.status).toBe("confirmed");
      expect(await stage(contactId)).toBe("visit_scheduled");
      await app.backgroundTasks.settled();
      const [message] = mailer.messages;
      expect(mailer.messages).toHaveLength(1);
      expect(message?.to).toBe("ana@exemplo.test");
      expect(message?.subject).toBe(`Visita confirmada · ${house.title}`);
      expect(message?.icalEvent?.content).toContain("STATUS:CONFIRMED");
    });

    it("sem e-mail, o aviso manda falar pelo WhatsApp", async () => {
      const { visit, jar } = await requested("");
      const response = await post(jar, visit.id, { situacao: "confirmed" });
      expect(response.headers.location).toContain("aviso=confirmada-sem-email");
      const page = await browse(app, jar, { url: response.headers.location as string });
      expect(page.body).toContain("avise pelo WhatsApp");
    });

    it("propõe outro horário: aguarda o interessado, sem .ics, e depois confirma", async () => {
      const { propertyId, contactId, visit, jar } = await requested();
      const response = await post(
        jar,
        visit.id,
        { imovel: propertyId, dia: tomorrow, hora: "15:00", convite: "1" },
        "remarcar",
      );
      expect(response.headers.location).toContain("aviso=proposta-convite");
      expect((await allVisits())[0]).toMatchObject({
        status: "pending",
        startsAt: at(tomorrow, "15:00"),
      });
      expect(await stage(contactId)).toBe("visit_scheduled");
      await app.backgroundTasks.settled();
      expect(mailer.messages[0]?.subject).toBe(`Novo horário proposto · ${house.title}`);
      expect(mailer.messages[0]?.text).toContain("ainda não está confirmado");
      expect(mailer.messages[0]?.icalEvent).toBeUndefined();
      // O horário pedido antes voltou a ficar livre, e o interessado pode responder pelo anúncio.
      expect(times(await publicSlots(db, propertyId), tomorrow)).toContain("10:00");
      const [contact] = await db.select().from(contacts);
      const again = await saveContactRequest(
        db,
        {
          ...request(contact?.offerId ?? "", "5511900000001", eleven),
          email: "ana@exemplo.test",
        },
        accepted(),
      );
      // O corretor volta a ter um pedido a confirmar: é avisado como de um horário novo.
      expect(again).toMatchObject({ outcome: "updated", visit: "created" });
      expect(await allVisits()).toHaveLength(1);
      expect((await allVisits())[0]).toMatchObject({ status: "requested", startsAt: eleven });
      await post(jar, visit.id, { situacao: "confirmed" });
      await app.backgroundTasks.settled();
      expect(mailer.messages[1]?.icalEvent?.content).toContain("STATUS:CONFIRMED");
    });

    it("o pedido que responde a uma proposta vale para o imóvel do anúncio", async () => {
      const { propertyId, visit } = await requested();
      const other = await seedListing(broker.memberId);
      // O corretor propôs outro horário e outro imóvel.
      await db
        .update(visits)
        .set({ propertyId: other.id, status: "pending", startsAt: at(tomorrow, "15:00") })
        .where(eq(visits.id, visit.id));
      const [contact] = await db.select().from(contacts);
      await saveContactRequest(
        db,
        {
          ...request(contact?.offerId ?? "", "5511900000001", eleven),
          email: "ana@exemplo.test",
        },
        accepted(),
      );
      const list = await allVisits();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ propertyId, status: "requested", startsAt: eleven });
    });

    it("não confirma dois pedidos do mesmo horário, nem reaberto nem ao mesmo tempo", async () => {
      const { visit, jar } = await requested();
      await post(jar, visit.id, { situacao: "canceled" });
      const [first] = await db.select().from(contacts);
      const second = await saveContactRequest(
        db,
        request(first?.offerId ?? "", "5511900000002", ten),
        accepted(),
      );
      expect(second.visit).toBe("created");
      await post(jar, visit.id, { situacao: "requested" });
      const actor = { userId: team.owner.id, role: "owner" as const, memberId: null };
      const both = await Promise.all(
        (await allVisits()).map((row) => findVisit(db, actor, row.id)),
      );
      expect(both.map((row) => row?.status)).toEqual(["requested", "requested"]);
      const results = await Promise.all(
        both.map((row) => (row ? confirmRequestedVisit(db, row) : null)),
      );
      expect(results.sort()).toEqual(["confirmed", "taken"]);
      const list = await allVisits();
      expect(list.filter((row) => row.status === "confirmed")).toHaveLength(1);
      const waiting = list.find((row) => row.status === "requested");
      const refused = await post(jar, waiting?.id ?? "", { situacao: "confirmed" });
      expect(refused.headers.location).toContain("aviso=horario-ocupado");
    });

    it("não confirma um horário que o interessado trocou depois de a página abrir", async () => {
      const { visit, jar } = await requested();
      await db.update(visits).set({ startsAt: eleven }).where(eq(visits.id, visit.id));
      const response = await post(jar, visit.id, {
        situacao: "confirmed",
        inicio: ten.toISOString(),
      });
      expect(response.headers.location).toContain("aviso=horario-mudou");
      expect((await allVisits())[0]?.status).toBe("requested");
    });

    it("não cancela, conclui nem remarca o horário que o interessado trocou nesse meio-tempo", async () => {
      const { propertyId, visit, jar } = await requested();
      const form = await browse(app, jar, { url: `/painel/agenda/${visit.id}/remarcar` });
      expect(form.body).toContain(`name="inicio" value="${ten.toISOString()}"`);
      await db.update(visits).set({ startsAt: eleven }).where(eq(visits.id, visit.id));
      const inicio = ten.toISOString();
      const proposal = { imovel: propertyId, dia: tomorrow, hora: "15:00", convite: "1", inicio };
      const responses = [
        await post(jar, visit.id, { situacao: "canceled", inicio }),
        await post(jar, visit.id, { situacao: "done", inicio }),
        await post(jar, visit.id, proposal, "remarcar"),
      ];
      for (const response of responses) {
        expect(response.headers.location).toContain("aviso=horario-mudou");
      }
      expect((await allVisits())[0]).toMatchObject({ status: "requested", startsAt: eleven });

      // A troca que entra entre a leitura e a gravação também não se perde.
      const actor = { userId: broker.id, role: "broker" as const, memberId: broker.memberId };
      const read = await findVisit(db, actor, visit.id);
      if (!read) throw new Error("Visita não encontrada.");
      const stale = { ...read, startsAt: ten };
      expect(await setVisitStatus(db, stale, "canceled", null)).toBe(false);
      const checked = await checkVisitDraft(
        db,
        actor,
        {
          contactId: read.contactId,
          guestName: null,
          propertyId,
          agentUserId: broker.id,
          startsAt: at(tomorrow, "15:00"),
          sendInvite: false,
        },
        read,
      );
      if (!checked.ok) throw new Error("Visita recusada.");
      expect(await rescheduleVisit(db, stale, checked.value)).toBeNull();
      expect((await allVisits())[0]).toMatchObject({ status: "requested", startsAt: eleven });
      await app.backgroundTasks.settled();
      expect(mailer.messages).toEqual([]);
    });

    it("a visita marcada no painel e o pedido do site não ficam no mesmo horário", async () => {
      const { propertyId, contactId } = await requested();
      const [contact] = await db.select().from(contacts).where(eq(contacts.id, contactId));
      const actor = { userId: broker.id, role: "broker" as const, memberId: broker.memberId };
      const checked = await checkVisitDraft(db, actor, {
        contactId: null,
        guestName: "Carla Nunes",
        propertyId,
        agentUserId: broker.id,
        startsAt: eleven,
        sendInvite: false,
      });
      if (!checked.ok) throw new Error("Visita recusada.");
      const results = await Promise.allSettled([
        createVisit(db, actor, checked.value),
        saveContactRequest(
          db,
          request(contact?.offerId ?? "", "5511900000002", eleven),
          accepted(),
        ),
      ]);
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      const [refused] = results.flatMap((result) =>
        result.status === "rejected" ? [result.reason] : [],
      );
      expect(refused instanceof VisitConflictError || refused instanceof VisitSlotError).toBe(true);
      const atEleven = (await allVisits()).filter(
        (row) => row.startsAt.getTime() === eleven.getTime(),
      );
      expect(atEleven).toHaveLength(1);
      // "Salvar mesmo assim" continua valendo.
      await createVisit(db, actor, checked.value, new Date(), { allowConflict: true });
      expect(await allVisits()).toHaveLength(3);
    });
  });

  describe("Meus horários de visita", () => {
    const url = "/painel/agenda/horarios";

    async function save(jar: CookieJar, form: Record<string, string>) {
      const page = await browse(app, jar, { url });
      return browse(app, jar, {
        method: "POST",
        url,
        form: { _csrf: csrfFrom(page.body), ...form },
      });
    }

    it("cada pessoa grava só os próprios e vê de novo o que gravou", async () => {
      expect((await app.inject({ url })).statusCode).toBe(303);
      const jar = await loginWithLink(app, mailer, broker.email);
      const agenda = await browse(app, jar, { url: "/painel/agenda" });
      expect(agenda.body).toContain(`href="${url}"`);
      const response = await save(jar, {
        duracao: "30",
        "de-6-0": "09:00",
        "ate-6-0": "12:00",
      });
      expect(response.headers.location).toBe(`${url}?aviso=salvo`);
      expect(await readSchedule(db, broker.id)).toEqual({
        durationMinutes: 30,
        windows: [{ weekday: 6, from: "09:00", to: "12:00" }],
      });
      expect(await readSchedule(db, team.owner.id)).toBeNull();
      const page = await browse(app, jar, { url });
      expect(page.body).toMatch(/name="de-6-0" value="09:00"/);
      expect(page.body).toContain('<option value="30" selected>');
    });

    it("recusado, volta com o digitado e a mensagem no dia, sem gravar", async () => {
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const response = await save(jar, { duracao: "60", "de-1-0": "12:00", "ate-1-0": "09:00" });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("O fim precisa vir depois do começo");
      expect(response.body).toMatch(/name="de-1-0" value="12:00"/);
      expect(await readSchedule(db, team.owner.id)).toBeNull();
      const forged = await browse(app, jar, { method: "POST", url, form: { duracao: "60" } });
      expect(forged.statusCode).toBe(403);
    });

    it("o assistente não tem a página", async () => {
      const jar = await loginWithLink(app, mailer, team.assistant.email);
      expect((await browse(app, jar, { url })).headers.location).toBe("/painel/agenda");
      expect((await browse(app, jar, { url: "/painel/agenda" })).body).not.toContain(url);
    });
  });
});
