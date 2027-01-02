// Prazo e exclusão dos dados do cliente na demanda sem ficha (#574, ADR-011).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { CatalogActor } from "../src/catalog/access.js";
import { createRetentionScheduler } from "../src/contacts/retention.js";
import { unlinkEffect } from "../src/customers/customers.js";
import { appSettings, customers, demands, marketplaceConnections } from "../src/db/schema.js";
import {
  createDemand,
  eraseDemand,
  findDemand,
  listAllActiveDemands,
  listAllDemands,
  listDemands,
  listExpiringDemands,
  listResponsibleDemands,
  listShareableDemands,
  renewDemand,
  setDemandStatus,
  updateDemand,
} from "../src/demands/demands.js";
import type { DemandInput } from "../src/demands/forms.js";
import { demandExpiry, purgeExpiredDemands } from "../src/demands/retention.js";
import { createManualConnection } from "../src/marketplace/credentials.js";
import { digestMessage } from "../src/pending/digest.js";
import { demandGraceNotices, loadRetentionOverview } from "../src/retention/overview.js";
import { syncRetention } from "../src/retention/settings.js";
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
import {
  CUSTOMER_CONSENT_VERSION,
  createTestApp,
  monthsAgo,
  resetAuthData,
  resetCatalogData,
} from "./helpers.js";

const DAY = 24 * 60 * 60 * 1000;
const later = (from: Date, days: number) => new Date(from.getTime() + days * DAY);
const BASE = "/painel/demandas";

const input: DemandInput = {
  purpose: "sale",
  propertyType: "house",
  cityCode: 2925303,
  neighborhoodId: null,
  minPriceCents: 30_000_000,
  maxPriceCents: 50_000_000,
  minBedrooms: null,
  minParkingSpaces: null,
  minArea: null,
  clientName: "Cliente Exemplo",
  clientContact: "(73) 99999-0002",
  notes: "Quer quintal",
  visibility: "marketplace",
};
const ERASED = { clientName: "", clientContact: "", notes: "", status: "closed" } as const;

describe("prazo dos dados do cliente na demanda (#574)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  let bia: SeededBroker;
  let caio: SeededBroker;
  let owner: CatalogActor;
  let agent: CatalogActor;
  let otherAgent: CatalogActor;

  afterAll(async () => {
    await db.delete(marketplaceConnections);
    await resetCatalogData(db);
    await resetAuthData(db);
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
    owner = { userId: users.owner.id, role: "owner", memberId: null };
    agent = { userId: bia.id, role: "broker", memberId: bia.memberId };
    otherAgent = { userId: caio.id, role: "broker", memberId: caio.memberId };
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Porto Seguro", color: "#1f5f8b" }),
      );
  });

  const rowOf = async (id: string) =>
    (await db.select().from(demands).where(eq(demands.id, id)))[0];

  async function seedDemand(more: Partial<typeof demands.$inferInsert> = {}) {
    const id = randomUUID();
    const at = more.updatedAt ?? new Date();
    await db.insert(demands).values({
      ...input,
      id,
      status: "active",
      createdByUserId: bia.id,
      createdAt: at,
      updatedAt: at,
      ...more,
    });
    return id;
  }

  async function seedCustomer() {
    const id = randomUUID();
    const now = new Date();
    await db.insert(customers).values({
      id,
      name: "Ana Souza",
      phone: "5511900000000",
      notes: "",
      assignedMemberId: bia.memberId,
      consentVersion: CUSTOMER_CONSENT_VERSION,
      consentOn: now.toISOString().slice(0, 10),
      retentionMonths: 24,
      interactedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  }

  async function post(jar: CookieJar, url: string, fields: Record<string, string> = {}) {
    const csrf = await csrfToken(app, jar, `${BASE}/nova`);
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrf, ...fields } });
  }

  it("a vencida some das telas antes da limpeza, e a limpeza tira os dados e a encerra", async () => {
    const created = new Date("2026-03-10T12:00:00.000Z");
    const id = await createDemand(db, agent, input, created);
    const before = new Date("2026-09-10T11:59:00.000Z");
    const after = new Date("2026-09-10T12:01:00.000Z");

    expect(await purgeExpiredDemands(db, before)).toBe(0);
    expect(await findDemand(db, agent, id, before)).toMatchObject({
      clientName: "Cliente Exemplo",
      erased: false,
      status: "active",
    });
    // Só com uma conexão ativa a demanda pode sair do site.
    await createManualConnection(db, users.owner.id, "Portal Exemplo");
    expect(await listShareableDemands(db, before)).toHaveLength(1);

    // Sem a limpeza: o banco ainda tem os dados, e nenhuma leitura os mostra.
    expect(await findDemand(db, agent, id, after)).toMatchObject({ ...ERASED, erased: true });
    expect(await listDemands(db, owner, "active", after)).toEqual([]);
    expect(await listDemands(db, owner, "closed", after)).toMatchObject([{ id, ...ERASED }]);
    expect(await listDemands(db, owner, undefined, after)).toMatchObject([{ id, ...ERASED }]);
    expect(await listResponsibleDemands(db, { userId: bia.id, role: "broker" }, after)).toEqual([]);
    expect(await listAllActiveDemands(db, after)).toEqual([]);
    expect(await listShareableDemands(db, after)).toEqual([]);
    expect(await listAllDemands(db, after)).toMatchObject([{ id, ...ERASED }]);
    expect((await rowOf(id))?.clientName).toBe("Cliente Exemplo");

    // Nada a traz de volta.
    expect(await updateDemand(db, agent, id, input, after)).toBeNull();
    expect(await setDemandStatus(db, agent, id, "active", after)).toBe(false);
    expect(await renewDemand(db, agent, id, after)).toBeNull();
    expect(await eraseDemand(db, agent, id, after)).toBe(false);

    const scheduler = createRetentionScheduler({
      db,
      log: app.log,
      settings: { contact: 6, customer: 24 },
      clock: () => after,
    });
    await scheduler.run();
    const row = await rowOf(id);
    expect(row).toMatchObject({ ...ERASED, maxPriceCents: 50_000_000 });
    expect(row?.anonymizedAt).toBeInstanceOf(Date);
    expect(row?.closedAt).toEqual(after);
    expect(await purgeExpiredDemands(db, after)).toBe(0);
  });

  it("conta do encerramento, e a que só tem os critérios não vence", async () => {
    const now = new Date();
    const closed = await seedDemand({
      status: "closed",
      createdAt: monthsAgo(20, now),
      closedAt: monthsAgo(5, now),
      updatedAt: monthsAgo(5, now),
    });
    const old = await seedDemand({
      status: "closed",
      closedAt: monthsAgo(7, now),
      // Uma gravação depois do encerramento não adia o prazo.
      updatedAt: monthsAgo(1, now),
    });
    const criteria = await seedDemand({
      clientName: "",
      clientContact: "",
      notes: "",
      updatedAt: monthsAgo(40, now),
    });
    const noteOnly = await seedDemand({
      clientName: "",
      clientContact: "",
      updatedAt: monthsAgo(7, now),
    });
    expect(await purgeExpiredDemands(db, now)).toBe(2);
    expect(await rowOf(closed)).toMatchObject({ clientName: "Cliente Exemplo" });
    expect(await rowOf(old)).toMatchObject(ERASED);
    expect(await rowOf(noteOnly)).toMatchObject(ERASED);
    expect(await rowOf(criteria)).toMatchObject({ status: "active", anonymizedAt: null });
    expect(await demandExpiry(db, criteria, now)).toBeNull();
  });

  it("a encerrada fora do prazo não recebe dados do cliente antes de ser reaberta", async () => {
    const now = new Date();
    const criteria = { ...input, clientName: "", clientContact: "", notes: "" };
    const id = await seedDemand({
      ...criteria,
      status: "closed",
      createdAt: monthsAgo(9, now),
      closedAt: monthsAgo(7, now),
      updatedAt: monthsAgo(7, now),
    });
    // Só os critérios continuam editáveis.
    expect(await updateDemand(db, agent, id, { ...criteria, minBedrooms: 2 }, now)).toBe("saved");
    expect(await updateDemand(db, agent, id, input, now)).toBe("reopen-first");

    const jar = await loginWithLink(app, mailer, bia.email);
    const refused = await post(jar, `${BASE}/${id}`, {
      purpose: "sale",
      propertyType: "house",
      state: "BA",
      cityCode: "2925303",
      clientName: "Cliente Exemplo",
      visibility: "private",
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.body).toContain("Reabra a procura antes de anotar");
    expect(refused.body).toContain('value="Cliente Exemplo"');
    expect(await rowOf(id)).toMatchObject({ clientName: "", anonymizedAt: null, minBedrooms: 2 });

    expect(await setDemandStatus(db, agent, id, "active", now)).toBe(true);
    expect(await updateDemand(db, agent, id, input, now)).toBe("saved");
    expect(await purgeExpiredDemands(db, now)).toBe(0);
    expect(await rowOf(id)).toMatchObject({ clientName: "Cliente Exemplo", status: "active" });
  });

  it("guarda o prazo em vigor, o aumento não o estende, e a redução espera a carência", async () => {
    const now = new Date();
    const short = await createDemand(db, agent, input, monthsAgo(7, now));
    await syncRetention(db, "contact", 12, now);
    const long = await createDemand(db, agent, input, monthsAgo(7, now));
    expect((await rowOf(long))?.retentionMonths).toBe(12);
    expect(await findDemand(db, agent, short, now)).toMatchObject({ erased: true });
    expect(await findDemand(db, agent, long, now)).toMatchObject({ erased: false });

    await syncRetention(db, "contact", 6, now);
    const overview = await loadRetentionOverview(db, [], now);
    expect(overview.find((item) => item.kind === "contact")?.reduction?.erased).toBe(1);
    // A pendência de quem cadastrou usa a data da redução, e não o prazo antigo.
    const [expiring] = await listExpiringDemands(db, agent, now);
    expect(expiring?.id).toBe(long);
    const wait = (expiring?.expiresAt.getTime() ?? 0) - now.getTime();
    expect(Math.round(wait / DAY)).toBe(30);
    expect(await purgeExpiredDemands(db, later(now, 29))).toBe(1);
    await syncRetention(db, "contact", 6, later(now, 31));
    expect(await purgeExpiredDemands(db, later(now, 31))).toBe(1);
  });

  it("avisa 30 dias antes; renovar e editar adiam, abrir não", async () => {
    const now = new Date();
    const id = await seedDemand({ updatedAt: later(monthsAgo(6, now), 10) });
    const far = await seedDemand({ updatedAt: later(monthsAgo(6, now), 60) });
    const closed = await seedDemand({ status: "closed", closedAt: later(monthsAgo(6, now), 10) });
    const due = await listExpiringDemands(db, agent, now);
    expect(due.map((row) => row.id)).toEqual([id]);
    expect(await listExpiringDemands(db, otherAgent, now)).toEqual([]);

    const jar = await loginWithLink(app, mailer, bia.email);
    const home = await browse(app, jar, { url: "/painel" });
    expect(home.body).toContain("Clientes que ainda procuram?");
    expect(home.body).toContain(`action="${BASE}/${id}/renovar"`);
    expect(home.body).not.toContain(`${BASE}/${far}/renovar`);

    const stale = (await rowOf(id))?.updatedAt;
    const page = await browse(app, jar, { url: `${BASE}/${id}` });
    expect(page.body).toContain("Os dados do cliente ficam até");
    expect(page.body).toContain("Ainda procura");
    await browse(app, jar, { url: `${BASE}/${id}/editar` });
    expect((await rowOf(id))?.updatedAt).toEqual(stale);
    expect((await browse(app, jar, { url: `${BASE}/${far}` })).body).not.toContain("/renovar");

    const renewed = await post(jar, `${BASE}/${id}/renovar`, { voltar: "inicio" });
    expect(renewed.headers.location).toBe("/painel?aviso=demanda-renovada");
    expect((await rowOf(id))?.updatedAt.getTime()).toBeGreaterThan(now.getTime() - DAY);
    expect(await listExpiringDemands(db, agent, new Date())).toEqual([]);
    expect(await findDemand(db, agent, id, later(now, 150))).toMatchObject({ erased: false });

    expect(await updateDemand(db, agent, far, input, now)).toBe("saved");
    expect(await findDemand(db, agent, far, later(now, 150))).toMatchObject({ erased: false });
    // Na encerrada, "Ainda procura" não muda nada.
    expect(await renewDemand(db, agent, closed, now)).toBe("unchanged");
  });

  it("o resumo semanal leva só a contagem", () => {
    const message = digestMessage({
      name: "Bia Exemplo",
      siteName: "Imobiliária Exemplo",
      baseUrl: "https://site.exemplo.test",
      range: { start: "2026-12-21", end: "2026-12-27" },
      totals: { views: 0, whatsappClicks: 0 },
      previous: { views: 0, whatsappClicks: 0 },
      groups: [],
      newContacts: 0,
      authorizations: [],
      expiringDemands: 2,
    });
    expect(message.text).toContain("Procuras perto de perder os dados do cliente (2)");
  });

  it("Apagar agora tem o mesmo efeito, e a alheia responde como a inexistente", async () => {
    const own = await seedDemand();
    const foreign = await seedDemand({ createdByUserId: caio.id });
    const jar = await loginWithLink(app, mailer, bia.email);

    const missing = randomUUID();
    const content = (html: string) => html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    for (const action of ["apagar", "renovar"]) {
      const hidden = await post(jar, `${BASE}/${foreign}/${action}`);
      const absent = await post(jar, `${BASE}/${missing}/${action}`);
      expect([hidden.statusCode, absent.statusCode]).toEqual([404, 404]);
      expect(content(hidden.body)).toBe(content(absent.body));
      expect(content(hidden.body)).toContain("não existe ou não está entre as suas");
    }
    const hidden = await browse(app, jar, { url: `${BASE}/${foreign}/apagar` });
    const absent = await browse(app, jar, { url: `${BASE}/${missing}/apagar` });
    expect([hidden.statusCode, absent.statusCode]).toEqual([404, 404]);
    expect(await rowOf(foreign)).toMatchObject({ clientName: "Cliente Exemplo" });

    const confirm = await browse(app, jar, { url: `${BASE}/${own}/apagar` });
    expect(confirm.body).toContain("Apagar os dados deste cliente?");
    expect(await rowOf(own)).toMatchObject({ clientName: "Cliente Exemplo" });
    const noToken = await browse(app, jar, {
      method: "POST",
      url: `${BASE}/${own}/apagar`,
      form: {},
    });
    expect(noToken.statusCode).toBe(403);

    const done = await post(jar, `${BASE}/${own}/apagar`);
    expect(done.headers.location).toBe(`${BASE}/${own}?aviso=demanda-apagada`);
    const row = await rowOf(own);
    expect(row).toMatchObject({ ...ERASED, maxPriceCents: 50_000_000 });
    expect(row?.anonymizedAt).toBeInstanceOf(Date);
    const page = await browse(app, jar, { url: `${BASE}/${own}?aviso=demanda-apagada` });
    expect(page.body).toContain("Dados do cliente apagados.");
    expect(page.body).not.toContain("Cliente Exemplo");
    expect(page.body).not.toContain("Quer quintal");
    expect((await post(jar, `${BASE}/${own}/apagar`)).statusCode).toBe(404);

    // O dono apaga a de qualquer pessoa.
    expect(await eraseDemand(db, owner, foreign)).toBe(true);
  });

  it("a ligada a uma ficha segue a ficha, e apagar a demanda não apaga a ficha", async () => {
    const now = new Date();
    const customerId = await seedCustomer();
    const linked = {
      customerId,
      clientName: "",
      clientContact: "",
      updatedAt: monthsAgo(12, now),
      createdAt: monthsAgo(12, now),
    };
    const id = await seedDemand(linked);
    expect(await purgeExpiredDemands(db, now)).toBe(0);
    expect(await findDemand(db, agent, id, now)).toMatchObject({
      clientName: "Ana Souza",
      notes: "Quer quintal",
      erased: false,
    });
    expect(await demandExpiry(db, id, now)).toBeNull();
    expect(await listExpiringDemands(db, agent, now)).toEqual([]);
    expect(await renewDemand(db, agent, id, now)).toBe("unchanged");
    // Desligada, ela volta ao próprio prazo, que já passou.
    expect(await unlinkEffect(db, customerId, { kind: "demand", id }, now)).toMatchObject({
      recordExpires: true,
    });

    expect(await eraseDemand(db, agent, id, now)).toBe(true);
    expect(await rowOf(id)).toMatchObject({ ...ERASED, customerId: null });
    const [customer] = await db.select().from(customers).where(eq(customers.id, customerId));
    expect(customer?.name).toBe("Ana Souza");
  });

  it("a migração dá 30 dias às que já existiam, e o dono vê a data e a quantidade", async () => {
    const now = new Date();
    const old = await seedDemand({ updatedAt: monthsAgo(20, now) });
    const oldClosed = await seedDemand({
      status: "closed",
      closedAt: monthsAgo(20, now),
      updatedAt: monthsAgo(20, now),
    });
    const fresh = await seedDemand();
    await syncRetention(db, "contact", 12, now);
    const update = readFileSync(
      new URL("../drizzle/0064_procura_com_prazo.sql", import.meta.url),
      "utf8",
    )
      .split("--> statement-breakpoint")
      .find((statement) => statement.includes("UPDATE `demands`"));
    if (!update) throw new Error("Atualização não encontrada na migração.");
    await db.execute(sql.raw(update));
    const grace = (await rowOf(old))?.graceUntil;
    if (!grace) throw new Error("Sem carência.");
    expect(Math.round((grace.getTime() - now.getTime()) / DAY)).toBe(30);
    expect((await rowOf(old))?.retentionMonths).toBe(12);
    // Rodar de novo não recomeça a carência.
    await db.execute(sql.raw(update));
    expect((await rowOf(old))?.graceUntil).toEqual(grace);

    expect(await purgeExpiredDemands(db, later(now, 29))).toBe(0);
    expect(await findDemand(db, agent, old, later(now, 29))).toMatchObject({ erased: false });
    const [notice, ...rest] = await demandGraceNotices(db, now);
    expect(rest).toEqual([]);
    expect(notice?.text).toContain("2 procuras antigas");
    const day = new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "short",
      timeZone: "America/Sao_Paulo",
    }).format(grace);
    expect(notice?.title).toContain(day);

    const jar = await loginWithLink(app, mailer, users.owner.email);
    for (const url of ["/painel", "/painel/configuracoes/prazos"]) {
      expect((await browse(app, jar, { url })).body, url).toContain("2 procuras antigas");
    }
    const broker = await loginWithLink(app, mailer, bia.email);
    const home = (await browse(app, broker, { url: "/painel" })).body;
    expect(home).not.toContain("procuras antigas");
    // A ativa aparece para quem a cadastrou, e renovar a tira da conta do dono.
    expect(home).toContain(`${BASE}/${old}/renovar`);
    expect(await renewDemand(db, agent, old, now)).toBe("renewed");
    expect((await demandGraceNotices(db, now))[0]?.text).toContain("1 procura antiga");

    expect(await purgeExpiredDemands(db, later(now, 31))).toBe(1);
    expect(await rowOf(oldClosed)).toMatchObject(ERASED);
    expect(await rowOf(old)).toMatchObject({ clientName: "Cliente Exemplo" });
    expect(await rowOf(fresh)).toMatchObject({ clientName: "Cliente Exemplo" });
    expect(await demandGraceNotices(db, later(now, 31))).toEqual([]);
  });

  it("o formulário orienta o que não anotar e diz o prazo", async () => {
    const jar = await loginWithLink(app, mailer, bia.email);
    const { body } = await browse(app, jar, { url: `${BASE}/nova` });
    expect(body).toContain("documentos");
    expect(body).toContain("dados bancários");
    expect(body).toContain("são apagados 6 meses depois que a procura é encerrada");
  });

  it("depois de um aumento, a edição mostra o prazo da procura, e o cadastro, o novo", async () => {
    const id = await createDemand(db, agent, input);
    await syncRetention(db, "contact", 12, new Date());
    const jar = await loginWithLink(app, mailer, bia.email);
    const page = async (url: string) => (await browse(app, jar, { url })).body;
    const text = (months: number) => `são apagados ${months} meses depois que a procura`;
    expect(await page(`${BASE}/${id}/editar`)).toContain(text(6));
    expect(await page(`${BASE}/nova`)).toContain(text(12));
  });

  it("o aviso de privacidade tem a seção da procura, com âncora própria", async () => {
    const { body } = await app.inject({ url: "/privacidade" });
    expect(body).toContain('id="procura"');
    expect(body).toContain("Procura por um imóvel");
    expect(body).toContain("são apagados 6 meses depois que a procura é encerrada");
  });
});
