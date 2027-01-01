import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { brasiliaToDate, dateToBrasilia, type VisitStatus } from "../src/agenda/model.js";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { appSettings, contacts, offers, propertyOwners, visits } from "../src/db/schema.js";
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
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";

/** Início do painel (#274): visitas de hoje, quem espera há mais tempo e o primeiro dia. */

const base: PropertyInput = {
  type: "house",
  title: "",
  description: "Casa térrea com quintal.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 2,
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
const DAY = 86_400_000;

describe("início do painel", async () => {
  const { app, db, mailer } = await createTestApp();
  let seeded: SeededUsers;
  let broker: SeededBroker;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    seeded = await seedUsers(db);
    broker = await seedBroker(db);
    mailer.messages.length = 0;
  });

  const home = async (jar: CookieJar, url = "/painel") => (await browse(app, jar, { url })).body;

  async function seedProperty(title: string, options: { mine?: boolean; publish?: boolean } = {}) {
    const id = await createListing(
      db,
      { ...base, title },
      { purpose: "sale", priceCents: 45_000_000 },
      options.mine ? { userId: broker.id, responsibleMemberId: broker.memberId } : undefined,
    );
    const offerId = (await findProperty(db, id))?.offers[0]?.id ?? "";
    if (options.publish !== false) await publishOffer(db, id, offerId);
    return { id, offerId };
  }

  async function seedContact(offerId: string, name: string, createdAt: Date, status = "new") {
    const id = randomUUID();
    await db.insert(contacts).values({
      id,
      offerId,
      kind: "visit",
      period: "morning",
      name,
      phone: "5573999990009",
      origin: "direct",
      status: status as "new",
      consentVersion: "contact-v2",
      consentAt: createdAt,
      createdAt,
      updatedAt: createdAt,
    });
    return id;
  }

  async function seedVisit(
    propertyId: string,
    fields: {
      time?: string;
      contactId?: string;
      guestName?: string;
      agentUserId?: string;
      status?: VisitStatus;
      dayOffset?: number;
    },
  ) {
    const today = dateToBrasilia(new Date()).day;
    const at = brasiliaToDate(today, fields.time ?? "10:00") as Date;
    await db.insert(visits).values({
      id: randomUUID(),
      propertyId,
      contactId: fields.contactId ?? null,
      guestName: fields.guestName ?? null,
      agentUserId: fields.agentUserId ?? seeded.owner.id,
      startsAt: new Date(at.getTime() + (fields.dayOffset ?? 0) * DAY),
      status: fields.status ?? "confirmed",
      createdByUserId: seeded.owner.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  it("mostra as visitas de hoje por horário, com o WhatsApp do contato", async () => {
    const { id, offerId } = await seedProperty("Casa da visita");
    const contactId = await seedContact(offerId, "Cliente Exemplo", new Date(), "visit_scheduled");
    await seedVisit(id, { time: "15:00", guestName: "Visitante da Tarde" });
    await seedVisit(id, { time: "09:00", contactId });
    await seedVisit(id, { guestName: "Visita Cancelada", status: "canceled" });
    await seedVisit(id, { guestName: "Visita Feita", status: "done" });
    await seedVisit(id, { guestName: "Visita de Amanhã", dayOffset: 1 });
    const body = await home(await loginWithLink(app, mailer, seeded.owner.email));
    const block = body.slice(body.indexOf("data-today-visits"), body.indexOf('id="pendencias"'));
    expect(block.indexOf("09:00")).toBeGreaterThan(0);
    expect(block.indexOf("09:00")).toBeLessThan(block.indexOf("15:00"));
    expect(block).toContain("Cliente Exemplo");
    expect(block.match(/https:\/\/wa\.me\/5573999990009/g)).toHaveLength(1);
    expect(block).not.toMatch(/Visita (Cancelada|Feita|de Amanhã)/);
  });

  it("o corretor vê só as visitas dele, e o WhatsApp só do contato que ele vê", async () => {
    const mine = await seedProperty("Casa do corretor", { mine: true });
    const other = await seedProperty("Casa alheia");
    const now = new Date();
    const hidden = await seedContact(other.offerId, "Cliente Alheio", now, "visit_scheduled");
    await seedVisit(mine.id, { guestName: "Visitante Meu" });
    // Visita que o corretor faz em imóvel alheio: aparece, sem o telefone (ADR-011 §2).
    await seedVisit(other.id, { time: "11:00", contactId: hidden, agentUserId: broker.id });
    await seedVisit(other.id, { time: "12:00", guestName: "Visitante Alheio" });
    const body = await home(await loginWithLink(app, mailer, broker.email));
    expect(body).toContain("Visitante Meu");
    expect(body).toContain("Cliente Alheio");
    expect(body).not.toContain("Visitante Alheio");
    expect(body).not.toContain("wa.me/5573999990009");
  });

  it("lista primeiro quem espera há mais tempo e leva aos demais", async () => {
    const { offerId } = await seedProperty("Casa com pedidos");
    const now = Date.now();
    for (let index = 0; index < 7; index++) {
      await seedContact(offerId, `Cliente ${index}`, new Date(now - (index + 1) * DAY));
    }
    const body = await home(await loginWithLink(app, mailer, seeded.assistant.email));
    const names = [...body.matchAll(/Cliente \d/g)].map(([name]) => name);
    expect(names).toEqual(["Cliente 6", "Cliente 5", "Cliente 4", "Cliente 3", "Cliente 2"]);
    expect(body).toContain("Ver os 7 contatos novos");
  });

  it("'e mais N' abre a pendência inteira", async () => {
    for (let index = 0; index < 7; index++) {
      const { id, offerId } = await seedProperty(`Casa parada ${index}`);
      await db
        .update(offers)
        .set({ availabilityCheckedAt: new Date(Date.now() - 40 * DAY) })
        .where(eq(offers.id, offerId));
      await db.insert(propertyOwners).values({
        propertyId: id,
        name: "Proprietária Exemplo",
        authType: "exclusive",
        startsOn: "2026-01-01",
        expiresOn: dateToBrasilia(new Date(Date.now() + 3 * DAY)).day,
        notifyBeforeExpiry: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
    const jar = await loginWithLink(app, mailer, seeded.owner.email);
    const rows = (body: string) => body.match(/Continua disponível: /g)?.length;
    const opens = (body: string) => body.match(/\/proprietario"/g)?.length;
    const short = await home(jar);
    expect([rows(short), opens(short)]).toEqual([5, 5]);
    expect(short).toContain('href="/painel?ver=stale-offer#p-stale-offer"');
    expect(short).toContain('href="/painel?ver=autorizacoes#pendencia-autorizacoes"');
    expect(rows(await home(jar, "/painel?ver=stale-offer"))).toBe(7);
    expect(opens(await home(jar, "/painel?ver=autorizacoes"))).toBe(7);
  });

  it("'Não está mais disponível' pede confirmação e volta ao Início", async () => {
    const { id, offerId } = await seedProperty("Casa vendida", { mine: true });
    const other = await seedProperty("Casa alheia");
    const path = (target: { id: string; offerId: string }) =>
      `/painel/imoveis/${target.id}/ofertas/${target.offerId}/indisponivel?voltar=inicio`;
    expect((await app.inject({ url: path({ id, offerId }) })).headers.location).toContain(
      "/entrar",
    );
    const jar = await loginWithLink(app, mailer, broker.email);
    expect((await browse(app, jar, { url: path(other) })).statusCode).toBe(404);
    const page = await browse(app, jar, { url: path({ id, offerId }) });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("sai do site");
    expect((await findProperty(db, id))?.offers[0]?.available).toBe(true);
    const done = await browse(app, jar, {
      method: "POST",
      url: path({ id, offerId }),
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(done.headers.location).toBe("/painel?aviso=oferta-indisponivel#pendencias");
    expect((await findProperty(db, id))?.offers[0]?.available).toBe(false);
  });

  it("os números levam à lista filtrada e contam os mesmos imóveis", async () => {
    await seedProperty("Casa no site");
    await seedProperty("Casa em rascunho", { publish: false });
    await seedProperty("Outro rascunho", { publish: false });
    const jar = await loginWithLink(app, mailer, seeded.owner.email);
    const body = await home(jar);
    expect(body).toMatch(/href="\/painel\/imoveis\?situacao=rascunhos"><b class="num">2</);
    const list = await home(jar, "/painel/imoveis?situacao=rascunhos");
    expect(list.match(/class="prop-row"/g)).toHaveLength(2);
  });

  it("'Deixe o site pronto' acompanha os passos, só para o dono, e some no fim", async () => {
    const jar = await loginWithLink(app, mailer, seeded.owner.email);
    const todo = (body: string) =>
      [...body.matchAll(/data-setup-todo="(\w+)"/g)].map((match) => match[1]);
    const first = await home(jar);
    expect(todo(first)).toEqual(["contact", "brand", "property", "publish"]);
    expect(first).not.toContain("Nenhuma pendência");
    const { id, offerId } = await seedProperty("Primeira casa", { publish: false });
    const second = await home(jar);
    expect(todo(second)).toEqual(["contact", "brand", "publish"]);
    expect(second).toContain(`href="/painel/imoveis/${id}"`);
    await publishOffer(db, id, offerId);
    await db.insert(appSettings).values({ key: "site.whatsapp", value: "5573999990000" });
    expect(todo(await home(jar))).toEqual(["brand"]);
    // Basta a foto ou o logotipo.
    for (const key of ["site.portrait", "site.logo"]) {
      const value = JSON.stringify({
        key: "00000000-0000-4000-8000-000000000000.png",
        format: "png",
        width: 400,
        height: 400,
      });
      await db.insert(appSettings).values({ key, value });
      expect(await home(jar)).not.toContain("data-setup");
      await db.delete(appSettings).where(eq(appSettings.key, key));
    }

    await resetCatalogData(db);
    for (const email of [seeded.assistant.email, broker.email]) {
      expect(await home(await loginWithLink(app, mailer, email))).not.toContain("data-setup");
    }
  });
});
