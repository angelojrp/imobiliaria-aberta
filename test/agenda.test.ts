import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { buildCalendar, escapeText, foldLine } from "../src/agenda/ical.js";
import {
  addDays,
  brasiliaToDate,
  dateToBrasilia,
  parseVisitForm,
  weekStart,
} from "../src/agenda/model.js";
import { purgeExpiredVisits } from "../src/agenda/visits.js";
import { removeUser } from "../src/auth/users.js";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { eraseContact, purgeExpiredContacts } from "../src/contacts/contacts.js";
import { CONSENT_VERSION } from "../src/contacts/model.js";
import { appSettings, calendarFeeds, contacts, visits } from "../src/db/schema.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  type CookieJar,
  csrfFrom,
  csrfToken,
  loginWithLink,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, seedNeighborhood } from "./helpers.js";

const house: PropertyInput = {
  type: "house",
  title: "Casa com quintal e 3 quartos",
  description: "Casa térrea.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120,
  landArea: 300,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  // Bairro da lista (#176): o "Centro" é criado no beforeEach.
  neighborhoodId: null,
  reference: "Rua Exemplo, 100",
  latitude: "-14.123456",
  longitude: "-39.123456",
  locationPrecision: "neighborhood",
};

const DAY = 24 * 60 * 60 * 1000;

describe("agenda de visitas (#169)", async () => {
  const { app, db, mailer } = await createTestApp();
  let team: SeededUsers;
  let broker: SeededBroker;

  /** Daqui a dois dias, no horário de Brasília: dentro da semana mostrada ou da seguinte. */
  const visitDay = addDays(dateToBrasilia(new Date()).day, 2);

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
    team = await seedUsers(db);
    broker = await seedBroker(db);
  });

  /** Imóvel com a oferta de venda publicada; `author` o põe no escopo do corretor. */
  async function seedProperty(title = house.title, author?: SeededBroker) {
    const id = await createListing(
      db,
      { ...house, title },
      { purpose: "sale", priceCents: 48_000_000 },
      author ? { userId: author.id, responsibleMemberId: author.memberId } : undefined,
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("Oferta não criada.");
    await publishOffer(db, id, offer.id);
    return { id, offerId: offer.id };
  }

  /** Pedido do anúncio gravado direto no banco. */
  async function seedContact(
    offerId: string,
    overrides: Partial<typeof contacts.$inferInsert> = {},
  ) {
    const id = randomUUID();
    const now = new Date();
    await db.insert(contacts).values({
      id,
      offerId,
      kind: "visit",
      period: "morning",
      name: "Ana Souza",
      phone: "5511900000000",
      email: "ana@exemplo.test",
      message: null,
      origin: "qr",
      status: "new",
      consentVersion: CONSENT_VERSION,
      consentAt: now,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });
    return id;
  }

  /** Abre a agenda e envia o "Marcar visita". */
  async function mark(jar: CookieJar, form: Record<string, string>) {
    const page = await browse(app, jar, { url: "/painel/agenda" });
    return browse(app, jar, {
      method: "POST",
      url: "/painel/agenda",
      form: { _csrf: csrfFrom(page.body), dia: visitDay, hora: "10:00", ...form },
    });
  }

  async function allVisits() {
    return db.select().from(visits);
  }

  describe("painel", () => {
    it("pede sessão e aparece no menu", async () => {
      const anonymous = await app.inject({ url: "/painel/agenda" });
      expect(anonymous.statusCode).toBe(303);
      expect(anonymous.headers.location).toMatch(/^\/entrar(\?|$)/);
      const jar = await loginWithLink(app, mailer, team.assistant.email);
      const page = await browse(app, jar, { url: "/painel/agenda" });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("Agenda de visitas");
      expect(page.body).toMatch(/href="\/painel\/agenda" aria-current="page"/);
      expect(page.body).toContain("Assinar no celular (.ics)");
      expect(page.body).toContain("Nenhuma visita nesta semana.");
    });

    it("marca a visita de um pedido, manda o convite e passa o contato a Visita marcada", async () => {
      const { id, offerId } = await seedProperty();
      const contactId = await seedContact(offerId);
      const jar = await loginWithLink(app, mailer, team.owner.email);
      mailer.messages.length = 0;
      const preset = await browse(app, jar, { url: `/painel/agenda?contato=${contactId}` });
      expect(preset.body).toContain(`<option value="${contactId}" selected>`);
      expect(preset.body).toContain(`<option value="${id}" selected>`);
      const response = await mark(jar, {
        contato: contactId,
        imovel: id,
        corretor: broker.id,
        convite: "1",
      });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toContain("aviso=marcada-convite");
      const [visit] = await allVisits();
      expect(visit).toMatchObject({
        contactId,
        guestName: null,
        propertyId: id,
        agentUserId: broker.id,
        status: "pending",
        sequence: 0,
        createdByUserId: team.owner.id,
      });
      expect(visit?.startsAt).toEqual(brasiliaToDate(visitDay, "10:00"));
      const [contact] = await db.select().from(contacts).where(eq(contacts.id, contactId));
      expect(contact?.status).toBe("visit_scheduled");

      const week = await browse(app, jar, { url: response.headers.location as string });
      expect(week.body).toContain("Visita marcada. O convite vai para o e-mail do interessado.");
      expect(week.body).toContain(house.title);
      expect(week.body).toContain("Ana Souza · com Corretora Exemplo");
      expect(week.body).toContain("Aguardando resposta");
      expect(week.body).toMatch(/· 1 visita</);

      await app.backgroundTasks.settled();
      const message = mailer.messages.find((item) => item.to === "ana@exemplo.test");
      expect(message?.subject).toBe(`Visita marcada · ${house.title}`);
      expect(message?.text).toContain("Olá, Ana!");
      expect(message?.text).toContain("Hora: 10:00 (horário de Brasília)");
      expect(message?.text).toContain(`${visitDay.slice(8, 10)}/${visitDay.slice(5, 7)}`);
      expect(message?.text).toContain("Local: Centro, Porto Seguro – BA");
      expect(message?.text).toContain("Corretora Exemplo, pelo telefone");
      expect(message?.text).toContain("/privacidade/apagar?c=");
      // A precisão do anúncio é o bairro: a referência e o ponto não saem.
      expect(message?.text).not.toContain("Rua Exemplo");
      const ics = message?.icalEvent?.content ?? "";
      expect(message?.icalEvent?.method).toBe("PUBLISH");
      expect(ics).toContain("BEGIN:VEVENT");
      expect(ics).toContain(`UID:visita-${visit?.id}@`);
      expect(ics).toContain("SEQUENCE:0");
      expect(ics).toContain(`DTSTART:${visitDay.replace(/-/g, "")}T130000Z`);
      expect(ics).toContain(`DTEND:${visitDay.replace(/-/g, "")}T140000Z`);
      expect(ics).toContain("LOCATION:Centro\\, Porto Seguro – BA");
      expect(ics).not.toContain("Rua Exemplo");
      expect(ics).not.toContain("-14.12");
    });

    it("visita com nome avulso: pede o nome e não manda convite", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      mailer.messages.length = 0;
      const missing = await mark(jar, {
        contato: "",
        nome: " ",
        imovel: id,
        corretor: team.owner.id,
      });
      expect(missing.statusCode).toBe(400);
      expect(missing.body).toContain("Informe o nome do interessado");
      expect(await allVisits()).toHaveLength(0);
      const response = await mark(jar, {
        contato: "",
        nome: "Rui  Martins",
        imovel: id,
        corretor: team.owner.id,
        convite: "1",
      });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toContain("aviso=marcada-sem-email");
      const [visit] = await allVisits();
      expect(visit?.guestName).toBe("Rui Martins");
      await app.backgroundTasks.settled();
      expect(mailer.messages).toHaveLength(0);
    });

    it("recusa dia, hora, imóvel e corretor inválidos", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const badDay = await mark(jar, {
        nome: "Rui",
        imovel: id,
        corretor: team.owner.id,
        dia: "2026-02-30",
      });
      expect(badDay.statusCode).toBe(400);
      expect(badDay.body).toContain("Informe o dia da visita.");
      const badTime = await mark(jar, {
        nome: "Rui",
        imovel: id,
        corretor: team.owner.id,
        hora: "25:00",
      });
      expect(badTime.body).toContain("Informe a hora, por exemplo 10:00.");
      const badProperty = await mark(jar, {
        nome: "Rui",
        imovel: randomUUID(),
        corretor: team.owner.id,
      });
      expect(badProperty.statusCode).toBe(400);
      expect(badProperty.body).toContain("Escolha um imóvel da lista.");
      const badAgent = await mark(jar, { nome: "Rui", imovel: id, corretor: randomUUID() });
      expect(badAgent.body).toContain("Escolha quem faz a visita.");
      expect(await allVisits()).toHaveLength(0);
    });

    it("avisa do horário ocupado e deixa salvar mesmo assim", async () => {
      const { id } = await seedProperty();
      const other = await seedProperty("Sobrado perto da praça");
      const jar = await loginWithLink(app, mailer, team.owner.email);
      await mark(jar, { nome: "Rui Martins", imovel: other.id, corretor: team.owner.id });
      const clash = await mark(jar, {
        nome: "Carla Nunes",
        imovel: id,
        corretor: team.owner.id,
        hora: "10:30",
      });
      expect(clash.statusCode).toBe(409);
      expect(clash.body).toContain(
        "Você já tem visita às 10:00 no imóvel Sobrado perto da praça. Escolha outro horário ou salve mesmo assim.",
      );
      expect(clash.body).toContain('name="mesmo_assim" value="1"');
      expect(clash.body).toContain('value="Carla Nunes"');
      expect(await allVisits()).toHaveLength(1);
      // Uma hora depois não se sobrepõe; outra pessoa no mesmo horário também não.
      const later = await mark(jar, {
        nome: "Lia Costa",
        imovel: id,
        corretor: team.owner.id,
        hora: "11:00",
      });
      expect(later.statusCode).toBe(303);
      const otherAgent = await mark(jar, {
        nome: "Lia Costa",
        imovel: id,
        corretor: broker.id,
        hora: "10:30",
      });
      expect(otherAgent.statusCode).toBe(303);
      const forced = await mark(jar, {
        nome: "Carla Nunes",
        imovel: id,
        corretor: team.owner.id,
        hora: "10:30",
        mesmo_assim: "1",
      });
      expect(forced.statusCode).toBe(303);
      expect(await allVisits()).toHaveLength(4);
    });

    it("trocar só quem acompanha sobe a versão do convite", async () => {
      const { id, offerId } = await seedProperty();
      const contactId = await seedContact(offerId);
      const jar = await loginWithLink(app, mailer, team.owner.email);
      await mark(jar, { contato: contactId, imovel: id, corretor: team.owner.id });
      const [visit] = await allVisits();
      const url = `/painel/agenda/${visit?.id}`;
      const detail = await browse(app, jar, { url });
      const moved = await browse(app, jar, {
        method: "POST",
        url,
        form: {
          _csrf: csrfFrom(detail.body),
          imovel: id,
          corretor: team.assistant.id,
          dia: visitDay,
          hora: "10:00",
        },
      });
      expect(moved.statusCode).toBe(303);
      const [after] = await allVisits();
      expect(after?.agentUserId).toBe(team.assistant.id);
      expect(after?.sequence).toBe(1);
    });

    it("remarca com convite novo, muda a situação e cancela", async () => {
      const { id, offerId } = await seedProperty();
      const contactId = await seedContact(offerId);
      const jar = await loginWithLink(app, mailer, team.owner.email);
      await mark(jar, { contato: contactId, imovel: id, corretor: team.owner.id });
      const [visit] = await allVisits();
      const url = `/painel/agenda/${visit?.id}`;
      mailer.messages.length = 0;
      const detail = await browse(app, jar, { url });
      expect(detail.statusCode).toBe(200);
      expect(detail.body).toContain("Remarcar");
      expect(detail.body).toContain(`href="/painel/contatos/${contactId}"`);
      const moved = await browse(app, jar, {
        method: "POST",
        url,
        form: {
          _csrf: csrfFrom(detail.body),
          imovel: id,
          corretor: team.owner.id,
          dia: addDays(visitDay, 1),
          hora: "15:30",
          convite: "1",
        },
      });
      expect(moved.statusCode).toBe(303);
      expect(moved.headers.location).toBe(`${url}?aviso=remarcada-convite`);
      const [after] = await allVisits();
      expect(after?.startsAt).toEqual(brasiliaToDate(addDays(visitDay, 1), "15:30"));
      expect(after?.sequence).toBe(1);
      expect(after?.contactId).toBe(contactId);
      await app.backgroundTasks.settled();
      expect(mailer.messages[0]?.subject).toBe(`Visita remarcada · ${house.title}`);
      expect(mailer.messages[0]?.icalEvent?.content).toContain("SEQUENCE:1");

      const page = await browse(app, jar, { url });
      const done = await browse(app, jar, {
        method: "POST",
        url: `${url}/situacao`,
        form: {
          _csrf: csrfFrom(page.body),
          situacao: "done",
          retorno: "Gostou; quer ver de novo.",
        },
      });
      expect(done.statusCode).toBe(303);
      const [doneRow] = await allVisits();
      expect(doneRow).toMatchObject({ status: "done", feedback: "Gostou; quer ver de novo." });
      const shown = await browse(app, jar, { url });
      expect(shown.body).toContain("Gostou; quer ver de novo.");

      const canceled = await browse(app, jar, {
        method: "POST",
        url: `${url}/situacao`,
        form: { _csrf: csrfFrom(shown.body), situacao: "canceled" },
      });
      expect(canceled.statusCode).toBe(303);
      const week = await browse(app, jar, {
        url: `/painel/agenda?semana=${addDays(visitDay, 1)}`,
      });
      expect(week.body).toContain("Cancelada");
      expect(week.body).toMatch(/· 0 visitas</);
      // A cancelada libera o horário.
      const again = await mark(jar, {
        nome: "Rui Martins",
        imovel: id,
        corretor: team.owner.id,
        dia: addDays(visitDay, 1),
        hora: "15:30",
      });
      expect(again.statusCode).toBe(303);
    });

    it("situação fora da lista não muda nada", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      await mark(jar, { nome: "Rui Martins", imovel: id, corretor: team.owner.id });
      const [visit] = await allVisits();
      const page = await browse(app, jar, { url: `/painel/agenda/${visit?.id}` });
      await browse(app, jar, {
        method: "POST",
        url: `/painel/agenda/${visit?.id}/situacao`,
        form: { _csrf: csrfFrom(page.body), situacao: "lost" },
      });
      const [after] = await allVisits();
      expect(after?.status).toBe("pending");
    });

    it("exige o token CSRF", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const response = await browse(app, jar, {
        method: "POST",
        url: "/painel/agenda",
        form: { nome: "Rui", imovel: id, corretor: team.owner.id, dia: visitDay, hora: "10:00" },
      });
      expect(response.statusCode).toBe(403);
      expect(await allVisits()).toHaveLength(0);
    });

    it("o corretor vê as visitas dos próprios imóveis e as que faz, e marca só para si", async () => {
      const own = await seedProperty("Casa do corretor", broker);
      const alien = await seedProperty("Casa de outro");
      const ownerJar = await loginWithLink(app, mailer, team.owner.email);
      await mark(ownerJar, { nome: "Lia Costa", imovel: own.id, corretor: team.owner.id });
      await mark(ownerJar, {
        nome: "Pedro Lopes",
        imovel: alien.id,
        corretor: team.owner.id,
        hora: "14:00",
      });
      await mark(ownerJar, {
        nome: "Joana Alves",
        imovel: alien.id,
        corretor: broker.id,
        hora: "16:00",
      });
      const rows = await allVisits();
      const hiddenVisit = rows.find((row) => row.guestName === "Pedro Lopes");

      const jar = await loginWithLink(app, mailer, broker.email);
      const week = await browse(app, jar, { url: `/painel/agenda?semana=${visitDay}` });
      expect(week.body).toContain("Lia Costa");
      expect(week.body).toContain("Joana Alves");
      expect(week.body).not.toContain("Pedro Lopes");
      expect(week.body).not.toContain('name="corretor"');
      // O imóvel alheio não é oferecido.
      expect(week.body).not.toContain(`<option value="${alien.id}"`);
      const hidden = await browse(app, jar, { url: `/painel/agenda/${hiddenVisit?.id}` });
      expect(hidden.statusCode).toBe(404);
      const malformed = await browse(app, jar, { url: "/painel/agenda/nao-existe" });
      expect(malformed.statusCode).toBe(404);
      const changed = await browse(app, jar, {
        method: "POST",
        url: `/painel/agenda/${hiddenVisit?.id}/situacao`,
        form: { _csrf: csrfFrom(week.body), situacao: "done" },
      });
      expect(changed.statusCode).toBe(404);

      // Marca no imóvel alheio: recusado; no próprio, a visita é dele mesmo pedindo outra pessoa.
      const refused = await mark(jar, { nome: "Rui Martins", imovel: alien.id, hora: "18:00" });
      expect(refused.statusCode).toBe(400);
      expect(refused.body).toContain("Escolha um imóvel da lista.");
      const accepted = await mark(jar, {
        nome: "Rui Martins",
        imovel: own.id,
        corretor: team.owner.id,
        hora: "18:00",
      });
      expect(accepted.statusCode).toBe(303);
      const created = (await allVisits()).find((row) => row.guestName === "Rui Martins");
      expect(created?.agentUserId).toBe(broker.id);
    });

    it("ao remarcar, o aviso não mostra a visita que o corretor não vê", async () => {
      const own = await seedProperty("Casa do corretor", broker);
      const alien = await seedProperty("Casa de outro imóvel");
      const ownerJar = await loginWithLink(app, mailer, team.owner.email);
      // Visita no imóvel do corretor feita pela dona, e outra da dona num imóvel alheio.
      await mark(ownerJar, { nome: "Lia Costa", imovel: own.id, corretor: team.owner.id });
      await mark(ownerJar, {
        nome: "Pedro Lopes",
        imovel: alien.id,
        corretor: team.owner.id,
        hora: "14:00",
      });
      const visit = (await allVisits()).find((row) => row.guestName === "Lia Costa");
      const jar = await loginWithLink(app, mailer, broker.email);
      const page = await browse(app, jar, { url: `/painel/agenda/${visit?.id}` });
      const moved = await browse(app, jar, {
        method: "POST",
        url: `/painel/agenda/${visit?.id}`,
        form: { _csrf: csrfFrom(page.body), imovel: own.id, dia: visitDay, hora: "14:30" },
      });
      expect(moved.statusCode).toBe(409);
      expect(moved.body).toContain(
        "Dona Exemplo já tem outra visita nesse horário. Escolha outro horário ou salve mesmo assim.",
      );
      expect(moved.body).not.toContain("Casa de outro imóvel");
      expect(moved.body).not.toContain("às 14:00");
    });

    it("Apagar agora tira o nome avulso e o retorno, e mantém a visita", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      await mark(jar, { nome: "Rui Martins", imovel: id, corretor: team.owner.id });
      const [visit] = await allVisits();
      await db.update(visits).set({ feedback: "Quer voltar" });
      const url = `/painel/agenda/${visit?.id}`;
      const detail = await browse(app, jar, { url });
      expect(detail.body).toContain(`href="${url}/apagar"`);
      const confirm = await browse(app, jar, { url: `${url}/apagar` });
      expect(confirm.body).toContain("Apagar o nome desta visita?");
      const erased = await browse(app, jar, {
        method: "POST",
        url: `${url}/apagar`,
        form: { _csrf: csrfFrom(confirm.body) },
      });
      expect(erased.statusCode).toBe(303);
      const [after] = await allVisits();
      expect(after).toMatchObject({ guestName: null, feedback: null, status: "pending" });
      expect(after?.anonymizedAt).not.toBeNull();
      const shown = await browse(app, jar, { url: erased.headers.location as string });
      expect(shown.body).toContain("Nome apagado. A visita ficou só para a contagem.");
      expect(shown.body).not.toContain("Rui Martins");
      expect(shown.body).not.toContain(`href="${url}/apagar"`);
    });

    it("o corretor marca no imóvel de um pedido atribuído a ele", async () => {
      const alien = await seedProperty("Casa sem responsável");
      const contactId = await seedContact(alien.offerId, { assignedMemberId: broker.memberId });
      const jar = await loginWithLink(app, mailer, broker.email);
      const page = await browse(app, jar, { url: "/painel/agenda" });
      expect(page.body).toContain(`<option value="${alien.id}"`);
      const response = await mark(jar, { contato: contactId, imovel: alien.id });
      expect(response.statusCode).toBe(303);
      const [visit] = await allVisits();
      expect(visit?.agentUserId).toBe(broker.id);
    });

    it("o contato mostra o botão Marcar visita", async () => {
      const { offerId } = await seedProperty();
      const contactId = await seedContact(offerId);
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const detail = await browse(app, jar, { url: `/painel/contatos/${contactId}` });
      expect(detail.body).toContain(`href="/painel/agenda?contato=${contactId}#marcar"`);
    });
  });

  describe("assinatura no celular", () => {
    /** Cria o endereço pela tela e devolve a chave. */
    async function createFeed(jar: CookieJar) {
      const page = await browse(app, jar, { url: "/painel/agenda/assinatura" });
      expect(page.body).toContain("Criar endereço");
      const created = await browse(app, jar, {
        method: "POST",
        url: "/painel/agenda/assinatura",
        form: { _csrf: csrfFrom(page.body) },
      });
      expect(created.statusCode).toBe(303);
      const shown = await browse(app, jar, { url: "/painel/agenda/assinatura" });
      const key = shown.body.match(/agenda\.ics\?chave=([A-Za-z0-9_-]{43})/)?.[1];
      if (!key) throw new Error("Endereço não mostrado.");
      expect(shown.body).toContain(`webcal://`);
      return { key, page: shown };
    }

    it("mostra só as visitas do usuário, na janela, com o primeiro nome", async () => {
      const { id, offerId } = await seedProperty();
      const contactId = await seedContact(offerId, {
        name: "Ana Souza Lima",
        phone: "5511987654321",
      });
      const jar = await loginWithLink(app, mailer, team.owner.email);
      await mark(jar, { contato: contactId, imovel: id, corretor: team.owner.id });
      await mark(jar, { nome: "Rui Martins", imovel: id, corretor: broker.id, hora: "15:00" });
      const first = (await allVisits()).find((row) => row.contactId === contactId);
      await db
        .update(visits)
        .set({ feedback: "Retorno reservado" })
        .where(eq(visits.contactId, contactId));
      // Fora da janela: 200 dias à frente.
      await db.insert(visits).values({
        id: randomUUID(),
        propertyId: id,
        guestName: "Longe Demais",
        agentUserId: team.owner.id,
        startsAt: new Date(Date.now() + 200 * DAY),
        status: "confirmed",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const { key } = await createFeed(jar);
      const response = await app.inject({ url: `/agenda.ics?chave=${key}` });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toBe("text/calendar; charset=utf-8");
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.headers["x-robots-tag"]).toBe("noindex");
      // Desfaz as linhas dobradas (RFC 5545) antes de procurar.
      const body = response.body.replace(/\r\n /g, "");
      expect(body).toContain("BEGIN:VCALENDAR");
      expect(body).toContain(`SUMMARY:Visita: Ana · ${house.title}`);
      expect(body).toContain(`UID:visita-${first?.id}@`);
      expect(body).toContain("LOCATION:Centro\\, Porto Seguro – BA");
      expect(body).toContain(`/painel/agenda/${first?.id}`);
      expect(body).not.toContain("Souza");
      expect(body).not.toContain("987654321");
      expect(body).not.toContain("ana@exemplo.test");
      expect(body).not.toContain("Retorno reservado");
      expect(body).not.toContain("Rua Exemplo");
      // A visita do corretor e a que está fora da janela não entram.
      expect(body).not.toContain("Rui");
      expect(body).not.toContain("Longe");
    });

    it("trocar a chave revoga o endereço antigo; desligar e remover o acesso também", async () => {
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const { key } = await createFeed(jar);
      expect((await app.inject({ url: `/agenda.ics?chave=${key}` })).statusCode).toBe(200);
      const confirm = await browse(app, jar, { url: "/painel/agenda/assinatura/trocar" });
      expect(confirm.body).toContain("Trocar o endereço da agenda?");
      const renewed = await browse(app, jar, {
        method: "POST",
        url: "/painel/agenda/assinatura/trocar",
        form: { _csrf: await csrfToken(app, jar, "/painel/seguranca") },
      });
      expect(renewed.statusCode).toBe(303);
      expect((await app.inject({ url: `/agenda.ics?chave=${key}` })).statusCode).toBe(404);
      const shown = await browse(app, jar, { url: "/painel/agenda/assinatura" });
      const fresh = shown.body.match(/agenda\.ics\?chave=([A-Za-z0-9_-]{43})/)?.[1];
      expect(fresh).toBeDefined();
      expect(fresh).not.toBe(key);
      expect((await app.inject({ url: `/agenda.ics?chave=${fresh}` })).statusCode).toBe(200);
      const off = await browse(app, jar, {
        method: "POST",
        url: "/painel/agenda/assinatura/desligar",
        form: { _csrf: await csrfToken(app, jar, "/painel/seguranca") },
      });
      expect(off.statusCode).toBe(303);
      expect((await app.inject({ url: `/agenda.ics?chave=${fresh}` })).statusCode).toBe(404);

      const brokerJar = await loginWithLink(app, mailer, broker.email);
      const brokerFeed = await createFeed(brokerJar);
      await removeUser(db, team.owner.id, broker.id);
      expect(await db.select().from(calendarFeeds)).toHaveLength(0);
      expect((await app.inject({ url: `/agenda.ics?chave=${brokerFeed.key}` })).statusCode).toBe(
        404,
      );
    });

    it("chave ausente, malformada ou desconhecida responde 404", async () => {
      for (const url of [
        "/agenda.ics",
        "/agenda.ics?chave=abc",
        `/agenda.ics?chave=${"a".repeat(43)}`,
      ]) {
        const response = await app.inject({ url });
        expect(response.statusCode, url).toBe(404);
        expect(response.body).not.toContain("BEGIN:VCALENDAR");
      }
    });

    it("não registra a chave no log", async () => {
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const { key } = await createFeed(jar);
      const lines: string[] = [];
      const logged = await createTestApp(
        { LOG_LEVEL: "info" },
        {
          logStream: new Writable({
            write(chunk, _encoding, done) {
              lines.push(String(chunk));
              done();
            },
          }),
        },
      );
      await logged.app.inject({ url: `/agenda.ics?chave=${key}` });
      await logged.app.close();
      expect(lines.join("")).toContain("/agenda.ics");
      expect(lines.join("")).not.toContain(key);
    });
  });

  describe("prazo e exclusão", () => {
    it("6 meses depois da visita, o nome avulso e o retorno somem", async () => {
      const { id } = await seedProperty();
      const old = new Date(Date.now() - 200 * DAY);
      const recent = new Date(Date.now() - 10 * DAY);
      const base = {
        propertyId: id,
        agentUserId: team.owner.id,
        status: "done" as const,
        feedback: "Gostou",
        createdAt: old,
        updatedAt: old,
      };
      await db.insert(visits).values([
        { ...base, id: randomUUID(), guestName: "Velho Exemplo", startsAt: old },
        { ...base, id: randomUUID(), guestName: "Novo Exemplo", startsAt: recent },
      ]);
      // A tela já esconde o vencido antes da limpeza.
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const week = await browse(app, jar, {
        url: `/painel/agenda?semana=${dateToBrasilia(old).day}`,
      });
      expect(week.body).not.toContain("Velho Exemplo");
      expect(week.body).toContain("Nome apagado");
      expect(await purgeExpiredVisits(db)).toBe(1);
      expect(await purgeExpiredVisits(db)).toBe(0);
      const rows = await allVisits();
      const purged = rows.find((row) => row.startsAt.getTime() === old.getTime());
      expect(purged).toMatchObject({ guestName: null, feedback: null, status: "done" });
      expect(purged?.anonymizedAt).not.toBeNull();
      expect(rows.find((row) => row.guestName === "Novo Exemplo")?.feedback).toBe("Gostou");
    });

    it("apagar o contato tira o nome e o retorno das visitas dele", async () => {
      const { id, offerId } = await seedProperty();
      const contactId = await seedContact(offerId);
      const jar = await loginWithLink(app, mailer, team.owner.email);
      await mark(jar, { contato: contactId, imovel: id, corretor: team.owner.id });
      await db.update(visits).set({ feedback: "Quer financiar" });
      await eraseContact(db, contactId);
      const [visit] = await allVisits();
      expect(visit).toMatchObject({ contactId, feedback: null, status: "pending" });
      const detail = await browse(app, jar, { url: `/painel/agenda/${visit?.id}` });
      expect(detail.body).toContain("Nome apagado");
      expect(detail.body).not.toContain("Ana Souza");
      expect(detail.body).not.toContain("Quer financiar");
    });

    it("contato vencido pelo prazo some da visita", async () => {
      const { id, offerId } = await seedProperty();
      const old = new Date(Date.now() - 200 * DAY);
      const contactId = await seedContact(offerId, {
        status: "closed",
        closedAt: old,
        createdAt: old,
        updatedAt: old,
      });
      await db.insert(visits).values({
        id: randomUUID(),
        propertyId: id,
        contactId,
        agentUserId: team.owner.id,
        startsAt: new Date(),
        status: "done",
        feedback: "Retorno antigo",
        createdAt: old,
        updatedAt: old,
      });
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const week = await browse(app, jar, { url: "/painel/agenda" });
      expect(week.body).not.toContain("Ana Souza");
      await purgeExpiredContacts(db);
      const [visit] = await allVisits();
      expect(visit?.feedback).toBeNull();
    });

    it("o aviso de privacidade explica a visita marcada", async () => {
      const response = await app.inject({ url: "/privacidade" });
      expect(response.body).toContain("Visita marcada");
      expect(response.body).toContain("art. 7º, V");
      expect(response.body).toContain("6 meses depois da data da visita");
    });

    it("nenhuma resposta pública mostra os dados das visitas", async () => {
      const { id } = await seedProperty();
      const marker = "Sentinela169";
      await db.insert(visits).values({
        id: randomUUID(),
        propertyId: id,
        guestName: `Nome ${marker}`,
        agentUserId: team.owner.id,
        startsAt: new Date(),
        status: "done",
        feedback: `Retorno ${marker}`,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      for (const url of [
        "/",
        "/?local=Centro",
        `/imoveis/${id}`,
        `/imoveis/${id}/fotos`,
        "/privacidade",
        "/sobre",
        "/equipe",
        "/contato",
        "/agenda.ics",
      ]) {
        const response = await app.inject({ url });
        expect(response.body, url).not.toContain(marker);
      }
    });
  });
});

describe("iCalendar e horários da agenda", () => {
  it("escapa o texto e dobra as linhas em 75 octetos sem partir caracteres", () => {
    expect(escapeText("a,b;c\\d\ne")).toBe("a\\,b\\;c\\\\d\\ne");
    const long = `SUMMARY:${"ção ".repeat(40)}`;
    const folded = foldLine(long);
    for (const line of folded.split("\r\n")) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    }
    expect(folded.replace(/\r\n /g, "")).toBe(long);
  });

  it("monta o calendário com CRLF, UTC e a atualização a cada hora", () => {
    const ics = buildCalendar({
      name: "Visitas · Imobiliária Exemplo",
      refreshHourly: true,
      events: [
        {
          uid: "visita-1@exemplo.test",
          sequence: 2,
          start: new Date("2026-12-03T13:00:00Z"),
          end: new Date("2026-12-03T14:00:00Z"),
          stamp: new Date("2026-12-01T12:00:00Z"),
          summary: "Visita: Ana · Casa",
          description: "Linha 1\nLinha 2",
          status: "TENTATIVE",
        },
      ],
    });
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("DTSTART:20261203T130000Z\r\n");
    expect(ics).toContain("SEQUENCE:2\r\n");
    expect(ics).toContain("DESCRIPTION:Linha 1\\nLinha 2\r\n");
    expect(ics).toContain("REFRESH-INTERVAL;VALUE=DURATION:PT1H\r\n");
    expect(ics).not.toMatch(/[^\r]\n/);
  });

  it("converte o horário de Brasília e acha a segunda-feira da semana", () => {
    expect(brasiliaToDate("2026-12-03", "10:00")?.toISOString()).toBe("2026-12-03T13:00:00.000Z");
    expect(brasiliaToDate("2026-12-31", "23:30")?.toISOString()).toBe("2027-01-01T02:30:00.000Z");
    expect(brasiliaToDate("2026-02-29", "10:00")).toBeNull();
    expect(brasiliaToDate("2026-12-03", "24:00")).toBeNull();
    expect(dateToBrasilia(new Date("2027-01-01T02:30:00Z"))).toEqual({
      day: "2026-12-31",
      time: "23:30",
    });
    expect(weekStart("2026-12-03")).toBe("2026-11-30");
    expect(weekStart("2026-12-06")).toBe("2026-11-30");
    expect(weekStart("2026-11-30")).toBe("2026-11-30");
  });

  it("confere o formulário: nome avulso só sem pedido", () => {
    const base = {
      contact: "",
      guestName: "",
      property: randomUUID(),
      agent: randomUUID(),
      day: "2026-12-03",
      time: "10:00",
      sendInvite: false,
    };
    const parsed = parseVisitForm(base);
    expect(parsed.ok).toBe(false);
    const linked = parseVisitForm({ ...base, contact: randomUUID() });
    expect(linked.ok && linked.value.guestName).toBeNull();
  });
});
