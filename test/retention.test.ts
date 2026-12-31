// Prazos de guarda por variável de ambiente (#483, ADR-011, emenda da #481 §§4 e 5).
import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { feedUrl, renewFeedKey } from "../src/agenda/feeds.js";
import { createVisit, purgeExpiredVisits } from "../src/agenda/visits.js";
import { createListing, findProperty } from "../src/catalog/catalog.js";
import { loadConfig } from "../src/config.js";
import { purgeExpiredContacts, saveContactRequest } from "../src/contacts/contacts.js";
import { saveOwnerLead } from "../src/contacts/owner-leads.js";
import { createRetentionScheduler } from "../src/contacts/retention.js";
import { appSettings, contacts, visits } from "../src/db/schema.js";
import { digestMessage } from "../src/pending/digest.js";
import {
  GRACE_DAYS,
  nextRetentionState,
  parseRetentionMonths,
  type RetentionState,
} from "../src/retention/model.js";
import { loadRetentionOverview, retentionNotices } from "../src/retention/overview.js";
import { readRetention, retentionCutoff, syncRetention } from "../src/retention/settings.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { consentInForce } from "../src/terms/terms.js";
import { browse, loginWithLink, type SeededUsers, seedUsers } from "./auth-helpers.js";
import {
  accepted,
  CONSENT_VERSION,
  createTestApp,
  monthsAgo,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  TEST_BASE_URL,
} from "./helpers.js";

const DAY = 24 * 60 * 60 * 1000;
const later = (from: Date, days: number) => new Date(from.getTime() + days * DAY);

describe("variável CONTACT_RETENTION_MONTHS", () => {
  const load = (value?: string) => {
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: "mysql://u:p@db.exemplo.test/site",
      BASE_URL: TEST_BASE_URL,
      AUTH_SECRET: "test-secret-0123456789abcdef0123456789",
      CONTACT_RETENTION_MONTHS: value,
    });
    return [config.CONTACT_RETENTION_MONTHS, config.invalidRetention];
  };

  it("ausente ou vazia, vale 6 meses, sem aviso", () => {
    for (const value of [undefined, "", "  "]) expect(load(value)).toEqual([6, []]);
  });

  it("aceita um inteiro de 6 a 60", () => {
    expect(load("6")).toEqual([6, []]);
    expect(load(" 12 ")).toEqual([12, []]);
    expect(load("60")).toEqual([60, []]);
  });

  it("inválida ou fora dos limites, não derruba o site: vale o padrão, com a marca", () => {
    for (const value of ["5", "61", "0", "-6", "6.5", "1e1", "12 meses", "seis", "0x10"]) {
      expect(load(value), value).toEqual([6, ["contact"]]);
      expect(parseRetentionMonths("contact", value), value).toBeUndefined();
    }
  });
});

describe("mudança do prazo", () => {
  const now = new Date("2026-12-26T12:00:00.000Z");
  const end = later(now, GRACE_DAYS);
  const at = (applied: number, months?: number): RetentionState => ({
    applied,
    reduction: months === undefined ? null : { months, at: end },
  });

  it("sem mudança, devolve o mesmo estado", () => {
    const state = at(6);
    expect(nextRetentionState(state, 6, now)).toBe(state);
    const waiting = at(12, 6);
    expect(nextRetentionState(waiting, 6, later(now, 29))).toBe(waiting);
  });

  it("o aumento vale na hora, e a redução espera 30 dias", () => {
    expect(nextRetentionState(at(6), 12, now)).toEqual(at(12));
    expect(nextRetentionState(at(12), 6, now)).toEqual(at(12, 6));
    expect(nextRetentionState(at(12, 6), 6, end)).toEqual(at(6));
  });

  it("voltar ao prazo aplicado ou superá-lo cancela a redução", () => {
    expect(nextRetentionState(at(12, 6), 12, now)).toEqual(at(12));
    expect(nextRetentionState(at(12, 6), 24, now)).toEqual(at(24));
  });

  it("outro valor menor recomeça a carência, mesmo com a anterior vencida", () => {
    const day40 = later(now, 40);
    for (const months of [8, 6]) {
      expect(nextRetentionState(at(12, 7), months, day40)).toEqual({
        applied: 12,
        reduction: { months, at: later(day40, GRACE_DAYS) },
      });
    }
  });
});

describe("prazo no banco", async () => {
  const { app, db, mailer } = await createTestApp();
  let team: SeededUsers;
  let ids: { propertyId: string; offerId: string };

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    team = await seedUsers(db);
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
      ]);
    const neighborhoodId = await seedNeighborhood(db, "Centro");
    const propertyId = await createListing(
      db,
      {
        type: "house",
        title: "Casa de teste",
        description: "Casa térrea.",
        bedrooms: 3,
        bathrooms: 2,
        parkingSpaces: 1,
        builtArea: 120,
        landArea: 300,
        cityCode: 2925303,
        city: "",
        neighborhoodId,
        reference: "",
        latitude: null,
        longitude: null,
        locationPrecision: "neighborhood",
      },
      { purpose: "sale", priceCents: 45_000_000 },
    );
    const [offer] = (await findProperty(db, propertyId))?.offers ?? [];
    if (!offer) throw new Error("Oferta não criada.");
    ids = { propertyId, offerId: offer.id };
  });

  afterAll(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    await app.close();
  });

  const closedContact = async (closedAt: Date, retentionMonths = 6, name = "Pessoa Exemplo") => {
    const id = randomUUID();
    await db.insert(contacts).values({
      id,
      offerId: ids.offerId,
      kind: "visit",
      name,
      phone: "5511900000000",
      origin: "direct",
      status: "closed",
      consentVersion: CONSENT_VERSION,
      consentAt: closedAt,
      retentionMonths,
      createdAt: closedAt,
      updatedAt: closedAt,
      closedAt,
    });
    return id;
  };
  const guestVisit = async (startsAt: Date, retentionMonths = 6) => {
    const id = randomUUID();
    await db.insert(visits).values({
      id,
      propertyId: ids.propertyId,
      guestName: "Avulso Exemplo",
      agentUserId: team.owner.id,
      startsAt,
      status: "done",
      retentionMonths,
      createdAt: startsAt,
      updatedAt: startsAt,
    });
    return id;
  };
  const nameOf = async (id: string) =>
    (await db.select({ name: contacts.name }).from(contacts).where(eq(contacts.id, id)))[0]?.name;
  const guestOf = async (id: string) =>
    (await db.select({ name: visits.guestName }).from(visits).where(eq(visits.id, id)))[0]?.name;
  const scheduler = (months: number, now: Date) =>
    createRetentionScheduler({
      db,
      log: app.log,
      settings: { contact: months, customer: 24 },
      clock: () => now,
    });

  it("conta os meses no calendário, sem encurtar o prazo nos meses curtos", async () => {
    const cutoff = async (iso: string, months: number) => {
      const [rows] = (await db.execute(
        sql`select date_format(${retentionCutoff(new Date(iso), sql`${months}`)}, '%Y-%m-%dT%H:%i:%s') as at`,
      )) as unknown as [{ at: string }[]];
      return rows[0]?.at;
    };
    expect(await cutoff("2026-12-02T15:30:00.000Z", 6)).toBe("2026-06-02T15:30:00");
    expect(await cutoff("2026-08-31T12:00:00.000Z", 6)).toBe("2026-02-28T12:00:00");
    expect(await cutoff("2028-08-31T12:00:00.000Z", 6)).toBe("2028-02-29T12:00:00");
    expect(await cutoff("2026-01-15T08:00:00.000Z", 12)).toBe("2025-01-15T08:00:00");
    // O auxiliar dos testes conta igual ao banco, também no fim do mês (#605).
    for (const day of ["2026-12-31", "2027-03-31", "2028-02-29", "2026-10-14"]) {
      const iso = `${day}T12:00:00.000Z`;
      for (let months = 1; months <= 24; months++) {
        const expected = monthsAgo(months, new Date(iso)).toISOString().slice(0, 19);
        expect(await cutoff(iso, months), `${months} meses antes de ${day}`).toBe(expected);
      }
    }
  });

  it("sem a variável, contato, pedido do proprietário e visita seguem os 6 meses, e nada é gravado", async () => {
    expect(await syncRetention(db, "contact", 6, new Date())).toBeNull();
    const keys = (await db.select({ key: appSettings.key }).from(appSettings)).map((r) => r.key);
    expect(keys.filter((key) => key.startsWith("retention"))).toEqual([]);

    const now = new Date();
    const lead = await saveOwnerLead(
      db,
      {
        name: "Rita Modelo",
        phone: "5511900000009",
        email: null,
        purpose: "sale",
        propertyType: "house",
        city: { ibgeCode: 2925303, name: "Porto Seguro", stateCode: "BA" },
        neighborhood: "Centro",
        area: null,
        bedrooms: null,
        message: null,
        origin: "site",
      },
      accepted("owner-lead-v1"),
      now,
    );
    const contact = await closedContact(now);
    const visit = await guestVisit(now);
    await purgeExpiredContacts(db, later(now, 180));
    await purgeExpiredVisits(db, later(now, 180));
    expect([await nameOf(contact), await nameOf(lead.id), await guestOf(visit)]).toEqual([
      "Pessoa Exemplo",
      "Rita Modelo",
      "Avulso Exemplo",
    ]);
    expect(await purgeExpiredContacts(db, later(now, 185))).toBe(2);
    expect(await purgeExpiredVisits(db, later(now, 185))).toBe(1);
  });

  it("o prazo dos termos é o que o registro guarda e a limpeza aplica", async () => {
    const configured = await createTestApp({ CONTACT_RETENTION_MONTHS: "12" });
    try {
      const now = new Date();
      const consent = await consentInForce(db, "contact");
      expect(consent.token).toBe(`${CONSENT_VERSION}:12`);
      expect(consent.text).toContain("apagados 12 meses depois do atendimento");
      expect((await consentInForce(db, "owner-lead")).text).toContain("12 meses");
      const privacy = (await configured.app.inject({ url: "/privacidade" })).body;
      expect(privacy).toContain("12 meses depois do encerramento");
      expect(privacy).not.toContain("6 meses");

      const { id } = await saveContactRequest(
        db,
        {
          offerId: ids.offerId,
          kind: "visit",
          period: "morning",
          name: "Nova Exemplo",
          phone: "5511900000001",
          email: null,
          message: null,
          origin: "direct",
        },
        accepted(CONSENT_VERSION, now, consent.months ?? 0),
        now,
      );
      const visitId = await createVisit(
        db,
        { userId: team.owner.id, role: "owner", memberId: null },
        {
          draft: {
            contactId: null,
            guestName: "Avulso Exemplo",
            propertyId: ids.propertyId,
            agentUserId: team.owner.id,
            startsAt: now,
            sendInvite: false,
          },
          contact: null,
          property: {} as never,
          durationMinutes: 60,
        },
        now,
      );
      const [row] = await db.select().from(contacts).where(eq(contacts.id, id));
      expect(row?.retentionMonths).toBe(12);

      const jar = await loginWithLink(configured.app, configured.mailer, team.owner.email);
      const page = async (url: string) => (await browse(configured.app, jar, { url })).body;
      expect(await page(`/painel/contatos/${id}`)).toContain("12 meses depois do encerramento");
      expect(await page("/painel/agenda/nova")).toContain("apaga 12 meses depois da visita");
      expect(await page("/painel/configuracoes/prazos")).toContain("12 meses depois do fim");

      // 11 meses depois, continua; 13 meses depois, a limpeza apaga.
      expect(await purgeExpiredContacts(db, later(now, 335))).toBe(0);
      expect(await purgeExpiredVisits(db, later(now, 335))).toBe(0);
      expect(await purgeExpiredContacts(db, later(now, 370))).toBe(1);
      expect(await purgeExpiredVisits(db, later(now, 370))).toBe(1);
      expect(await guestOf(visitId)).toBeNull();
    } finally {
      await configured.app.close();
    }
  });

  it("o aumento não estende o prazo de quem aceitou o menor", async () => {
    const now = new Date();
    await syncRetention(db, "contact", 24, now);
    const old = await closedContact(later(now, -200), 6);
    const recent = await closedContact(later(now, -200), 24);
    const oldVisit = await guestVisit(later(now, -200), 6);
    const jar = await loginWithLink(app, mailer, team.owner.email);
    expect((await browse(app, jar, { url: `/painel/contatos/${old}` })).statusCode).toBe(404);
    expect((await browse(app, jar, { url: `/painel/contatos/${recent}` })).statusCode).toBe(200);
    await scheduler(24, now).run();
    expect([await nameOf(old), await nameOf(recent), await guestOf(oldVisit)]).toEqual([
      null,
      "Pessoa Exemplo",
      null,
    ]);
  });

  it("a redução não apaga nada antes da carência, avisa o dono e depois apaga de uma vez", async () => {
    const now = new Date();
    await syncRetention(db, "contact", 12, now);
    // Vence só pela redução, vence pelo prazo anterior e fica nos dois.
    const affected = await closedContact(later(now, -250), 12, "Afetada Exemplo");
    const visit = await guestVisit(later(now, -10), 12);
    const affectedVisit = await guestVisit(later(now, -250), 12);
    const expired = await closedContact(later(now, -400), 12, "Vencida Exemplo");
    const kept = await closedContact(later(now, -10), 12, "Recente Exemplo");

    const reduced = await createTestApp({ CONTACT_RETENTION_MONTHS: "6" });
    try {
      // Os termos mostram o prazo novo na hora.
      expect((await consentInForce(db, "contact")).months).toBe(6);
      const state = await readRetention(db, "contact");
      expect(state).toMatchObject({ applied: 12, reduction: { months: 6 } });
      const end = state.reduction?.at as Date;
      expect(Math.round((end.getTime() - now.getTime()) / DAY)).toBe(GRACE_DAYS);

      const jar = await loginWithLink(reduced.app, reduced.mailer, team.owner.email);
      const home = (await browse(reduced.app, jar, { url: "/painel" })).body;
      expect(home).toContain('data-pending="prazos"');
      expect(home).toContain("de 12 meses para 6 meses");
      expect(home).toContain("apaga 2 registros");
      const contact = await browse(reduced.app, jar, { url: `/painel/contatos/${affected}` });
      expect(contact.statusCode).toBe(200);
      const assistant = await loginWithLink(reduced.app, reduced.mailer, team.assistant.email);
      expect((await browse(reduced.app, assistant, { url: "/painel" })).body).not.toContain(
        'data-pending="prazos"',
      );

      await scheduler(6, later(now, 29)).run();
      expect(await nameOf(affected)).toBe("Afetada Exemplo");
      expect(await guestOf(affectedVisit)).toBe("Avulso Exemplo");
      expect(await nameOf(expired)).toBeNull();

      await scheduler(6, later(now, 31)).run();
      expect(await readRetention(db, "contact")).toEqual({ applied: 6, reduction: null });
      expect([await nameOf(affected), await guestOf(affectedVisit)]).toEqual([null, null]);
      expect([await nameOf(kept), await guestOf(visit)]).toEqual([
        "Recente Exemplo",
        "Avulso Exemplo",
      ]);
      expect((await browse(reduced.app, jar, { url: "/painel" })).body).not.toContain(
        'data-pending="prazos"',
      );
    } finally {
      await reduced.app.close();
    }
  });

  it("voltar ao prazo anterior durante a carência não apaga nada", async () => {
    const now = new Date();
    await syncRetention(db, "contact", 12, now);
    const id = await closedContact(later(now, -250), 12);
    await syncRetention(db, "contact", 6, now);
    await scheduler(12, later(now, 20)).run();
    expect(await readRetention(db, "contact")).toEqual({ applied: 12, reduction: null });
    await scheduler(12, later(now, 60)).run();
    expect(await nameOf(id)).toBe("Pessoa Exemplo");
  });

  it("um valor inválido vai para o log e para as pendências, sem o valor, e corre a carência", async () => {
    await syncRetention(db, "contact", 12, new Date());
    const lines: string[] = [];
    const broken = await createTestApp(
      { CONTACT_RETENTION_MONTHS: "doze-e-pouco", LOG_LEVEL: "info" },
      {
        logStream: new Writable({
          write(chunk, _encoding, done) {
            lines.push(String(chunk));
            done();
          },
        }),
      },
    );
    try {
      expect(await readRetention(db, "contact")).toMatchObject({
        applied: 12,
        reduction: { months: 6 },
      });
      const log = lines.join("");
      expect(log).toContain("CONTACT_RETENTION_MONTHS precisa ser um número inteiro de 6 a 60");
      expect(log).not.toContain("doze-e-pouco");
      const jar = await loginWithLink(broken.app, broken.mailer, team.owner.email);
      for (const url of ["/painel", "/painel/configuracoes/prazos"]) {
        const { body } = await browse(broken.app, jar, { url });
        expect(body, url).toContain("O valor de CONTACT_RETENTION_MONTHS não serve");
        expect(body, url).not.toContain("doze-e-pouco");
      }
    } finally {
      await broken.app.close();
    }
  });

  it("o resumo semanal leva os avisos dos prazos", async () => {
    const notices = retentionNotices(await loadRetentionOverview(db, ["contact"], new Date()));
    expect(notices).toHaveLength(1);
    const message = digestMessage({
      name: "Dona Exemplo",
      siteName: "Imobiliária Exemplo",
      baseUrl: TEST_BASE_URL,
      range: { start: "2026-11-30", end: "2026-12-06" },
      totals: { views: 0, whatsappClicks: 0 },
      previous: { views: 0, whatsappClicks: 0 },
      groups: [],
      newContacts: 0,
      authorizations: [],
      retention: notices,
    });
    expect(message.subject).toContain("1 pendência");
    expect(message.text).toContain("CONTACT_RETENTION_MONTHS");
  });

  it("um prazo ilegível no banco nunca encurta o mínimo", async () => {
    await db.insert(appSettings).values({ key: "retention.contact.applied", value: "abc" });
    const id = await closedContact(later(new Date(), -100));
    expect((await readRetention(db, "contact")).applied).toBe(6);
    expect(await purgeExpiredContacts(db)).toBe(0);
    expect(await nameOf(id)).toBe("Pessoa Exemplo");
  });

  it("a assinatura da agenda esconde o nome avulso pelo prazo da visita", async () => {
    const recent = await guestVisit(later(new Date(), -10), 6);
    const key = await renewFeedKey(db, team.owner.id, "test-secret-0123456789abcdef0123456789");
    const { pathname, search } = new URL(feedUrl(TEST_BASE_URL, key));
    expect((await app.inject({ url: `${pathname}${search}` })).body).toContain("Visita: Avulso");
    expect(await guestOf(recent)).toBe("Avulso Exemplo");
  });

  it("a tela de prazos é só do dono e não tem nada para editar", async () => {
    const owner = await loginWithLink(app, mailer, team.owner.email);
    const settings = await browse(app, owner, { url: "/painel/configuracoes" });
    expect(settings.body).toContain('href="/painel/configuracoes/prazos"');
    const page = await browse(app, owner, { url: "/painel/configuracoes/prazos" });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("6 meses depois do fim");
    expect(page.body).toContain("7 dias");
    expect(page.body.split("<main")[1]).not.toMatch(/<(input|textarea|select)/);
    const assistant = await loginWithLink(app, mailer, team.assistant.email);
    expect((await browse(app, assistant, { url: "/painel/configuracoes/prazos" })).statusCode).toBe(
      403,
    );
  });
});
