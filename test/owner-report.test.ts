import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { addDays } from "../src/agenda/model.js";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { CONSENT_VERSION } from "../src/contacts/model.js";
import {
  appSettings,
  contacts,
  offerAvailabilityChecks,
  offerDailyStats,
  ownerReportLinks,
  propertyOwners,
  visits,
} from "../src/db/schema.js";
import {
  buildOwnerReport,
  groupSources,
  isReportKeyFormat,
  REPORT_SOURCE_GROUPS,
} from "../src/owners/report.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { countEvent } from "../src/stats/counters.js";
import { localDay, TRAFFIC_SOURCES } from "../src/stats/model.js";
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
  createTestApp,
  expectNoThirdPartyData,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  seedThirdPartyData,
} from "./helpers.js";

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
  neighborhoodId: null,
  reference: "Rua Exemplo, 100",
  latitude: null,
  longitude: null,
  locationPrecision: "city",
};

const DAY = 24 * 60 * 60 * 1000;

describe("relatório ao proprietário: regras (#177)", () => {
  it("soma as origens nas quatro barras do protótipo", () => {
    const views = Object.fromEntries(TRAFFIC_SOURCES.map((source) => [source, 0])) as Record<
      (typeof TRAFFIC_SOURCES)[number],
      number
    >;
    Object.assign(views, { google: 5, wa: 3, ig: 2, qr: 4, site: 1, direct: 6 });
    expect(groupSources(views)).toEqual([
      { label: "Busca no Google", views: 5 },
      { label: "WhatsApp e redes", views: 5 },
      { label: "QR Code da placa", views: 4 },
      { label: "Site e outros", views: 7 },
    ]);
    // Toda origem da lista fechada cai em exatamente um grupo.
    const grouped = REPORT_SOURCE_GROUPS.flatMap((group) => group.sources).sort();
    expect(grouped).toEqual([...TRAFFIC_SOURCES].sort());
  });

  it("aceita só chaves no formato gerado", () => {
    expect(isReportKeyFormat("a".repeat(43))).toBe(true);
    expect(isReportKeyFormat("a".repeat(42))).toBe(false);
    expect(isReportKeyFormat(`${"a".repeat(42)}=`)).toBe(false);
    expect(isReportKeyFormat("")).toBe(false);
  });
});

describe("relatório ao proprietário por link privado (#177)", async () => {
  const { app, db, mailer } = await createTestApp();
  let team: SeededUsers;
  let broker: SeededBroker;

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

  async function seedOwner(propertyId: string) {
    const now = new Date();
    await db.insert(propertyOwners).values({
      propertyId,
      name: "Maria das Dores",
      phone: "5573999990001",
      email: "maria@exemplo.test",
      createdAt: now,
      updatedAt: now,
    });
  }

  /** Clica em "Enviar relatório ao proprietário" e devolve a chave mostrada na aba. */
  async function generate(jar: CookieJar, id: string) {
    const page = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario` });
    const response = await browse(app, jar, {
      method: "POST",
      url: `/painel/imoveis/${id}/proprietario/relatorio`,
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe(
      `/painel/imoveis/${id}/proprietario?aviso=relatorio-gerado`,
    );
    const tab = await browse(app, jar, { url: String(response.headers.location) });
    const match = tab.body.match(/value="https:\/\/[^"/]+\/relatorio\?chave=([A-Za-z0-9_-]{43})"/);
    if (!match?.[1]) throw new Error("Link do relatório não aparece na aba.");
    return { key: match[1], tab };
  }

  const open = (key: string) => app.inject({ url: `/relatorio?chave=${key}` });

  describe("a aba Proprietário", () => {
    it("mostra o botão e, depois de gerar, o link com os atalhos de envio", async () => {
      const { id } = await seedProperty();
      await seedOwner(id);
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const before = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario` });
      expect(before.body).toContain("Enviar relatório ao proprietário");
      expect(before.body).not.toContain("/relatorio?chave=");

      const { key, tab } = await generate(jar, id);
      expect(tab.body).toContain("Link do relatório gerado. Ele vale por 30 dias.");
      expect(tab.body).toContain("data-copy");
      expect(tab.body).toContain("Vale até ");
      expect(tab.body).toContain("https://wa.me/5573999990001?text=");
      expect(tab.body).toContain("mailto:maria@exemplo.test?subject=");
      expect(tab.body).toContain(encodeURIComponent(`/relatorio?chave=${key}`));
      expect(tab.body).toContain("Gerar link novo");
      expect(tab.body).toContain("Revogar link");
      const [row] = await db.select().from(ownerReportLinks);
      expect(row?.propertyId).toBe(id);
      // Só o hash e a chave cifrada ficam no banco.
      expect(JSON.stringify(row)).not.toContain(key);
      const days = ((row?.expiresAt.getTime() ?? 0) - (row?.createdAt.getTime() ?? 0)) / DAY;
      expect(days).toBe(30);
    });

    it("sem telefone nem e-mail do proprietário, mostra só o link", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.assistant.email);
      const { tab } = await generate(jar, id);
      expect(tab.body).not.toContain("https://wa.me/5573");
      expect(tab.body).not.toContain("mailto:");
      expect(tab.body).toContain("Abrir relatório");
    });

    it("pede sessão para gerar e revogar", async () => {
      const { id } = await seedProperty();
      const post = await app.inject({
        method: "POST",
        url: `/painel/imoveis/${id}/proprietario/relatorio`,
      });
      expect(post.statusCode).toBe(401);
      const get = await app.inject({ url: `/painel/imoveis/${id}/proprietario/relatorio/revogar` });
      expect(get.statusCode).toBe(303);
      expect(get.headers.location).toMatch(/^\/entrar(\?|$)/);
      expect(await db.select().from(ownerReportLinks)).toHaveLength(0);
    });

    it("o corretor gera o link do imóvel que mantém", async () => {
      const { id } = await seedProperty("Casa do corretor", broker);
      const jar = await loginWithLink(app, mailer, broker.email);
      const { key } = await generate(jar, id);
      expect((await open(key)).statusCode).toBe(200);
    });
  });

  describe("o link", () => {
    it("abre sem login, sem cache, sem indexação e sem mandar o endereço como Referer", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const { key } = await generate(jar, id);
      const response = await open(key);
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.headers["x-robots-tag"]).toBe("noindex");
      expect(response.headers["referrer-policy"]).toBe("no-referrer");
      expect(response.body).toContain("Relatório para o proprietário · últimos 30 dias");
      expect(response.body).toContain(house.title);
      expect(response.body).toContain(`Cód. ${id.slice(0, 8).toUpperCase()}`);
      expect(response.body).toContain(`anunciado desde ${dayText(localDay(new Date()))}`);
      expect(response.body).toContain("Não mostra dados de interessados.");
    });

    it("chave ausente, malformada ou desconhecida responde a mesma página 404", async () => {
      await seedProperty();
      const bodies: string[] = [];
      for (const url of [
        "/relatorio",
        "/relatorio?chave=",
        "/relatorio?chave=curta",
        `/relatorio?chave=${"x".repeat(43)}`,
        `/relatorio?chave=${"x".repeat(200)}`,
        "/relatorio?chave=a&outro=1",
      ]) {
        const response = await app.inject({ url });
        expect(response.statusCode, url).toBe(404);
        expect(response.headers["cache-control"], url).toBe("private, no-store");
        bodies.push(response.body);
      }
      expect(new Set(bodies).size).toBe(1);
      expect(bodies[0]).toContain("Relatório indisponível");
    });

    it("link vencido não abre", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const { key } = await generate(jar, id);
      await db
        .update(ownerReportLinks)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(ownerReportLinks.propertyId, id));
      expect((await open(key)).statusCode).toBe(404);
      const tab = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario` });
      expect(tab.body).toContain("O link anterior venceu em");
      expect(tab.body).toContain("Enviar relatório ao proprietário");
      expect(tab.body).not.toContain(key);
    });

    it("link revogado não abre, e o painel volta ao botão", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const { key } = await generate(jar, id);
      const confirm = await browse(app, jar, {
        url: `/painel/imoveis/${id}/proprietario/relatorio/revogar`,
      });
      expect(confirm.statusCode).toBe(200);
      expect(confirm.body).toContain("Revogar o link do relatório?");
      const revoked = await browse(app, jar, {
        method: "POST",
        url: `/painel/imoveis/${id}/proprietario/relatorio/revogar`,
        form: { _csrf: csrfFrom(confirm.body) },
      });
      expect(revoked.statusCode).toBe(303);
      expect(revoked.headers.location).toBe(
        `/painel/imoveis/${id}/proprietario?aviso=relatorio-revogado`,
      );
      expect((await open(key)).statusCode).toBe(404);
      expect(await db.select().from(ownerReportLinks)).toHaveLength(0);
      const tab = await browse(app, jar, { url: String(revoked.headers.location) });
      expect(tab.body).toContain("Link do relatório revogado. Ele não abre mais.");
      expect(tab.body).not.toContain("/relatorio?chave=");
    });

    it("gerar um link novo desliga o anterior na hora", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const first = await generate(jar, id);
      const second = await generate(jar, id);
      expect(second.key).not.toBe(first.key);
      expect((await open(first.key)).statusCode).toBe(404);
      expect((await open(second.key)).statusCode).toBe(200);
      expect(await db.select().from(ownerReportLinks)).toHaveLength(1);
    });

    it("apagar o imóvel apaga o link", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const { key } = await generate(jar, id);
      await resetCatalogData(db);
      expect(await db.select().from(ownerReportLinks)).toHaveLength(0);
      expect((await open(key)).statusCode).toBe(404);
    });

    it("abrir o relatório não conta como visualização do anúncio", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const { key } = await generate(jar, id);
      await app.inject({
        url: `/relatorio?chave=${key}`,
        headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0" },
      });
      expect(await db.select().from(offerDailyStats)).toHaveLength(0);
    });

    it("não registra a chave no log", async () => {
      const lines: string[] = [];
      const stream = new Writable({
        write(chunk, _encoding, done) {
          lines.push(String(chunk));
          done();
        },
      });
      const logged = await createTestApp({ LOG_LEVEL: "info" }, { logStream: stream });
      let key = "";
      try {
        const { id } = await seedProperty();
        const jar = await loginWithLink(logged.app, logged.mailer, team.owner.email);
        const page = await browse(logged.app, jar, { url: `/painel/imoveis/${id}/proprietario` });
        await browse(logged.app, jar, {
          method: "POST",
          url: `/painel/imoveis/${id}/proprietario/relatorio`,
          form: { _csrf: csrfFrom(page.body) },
        });
        const tab = await browse(logged.app, jar, { url: `/painel/imoveis/${id}/proprietario` });
        key = tab.body.match(/relatorio\?chave=([A-Za-z0-9_-]{43})/)?.[1] ?? "";
        expect(key).not.toBe("");
        const response = await logged.app.inject({ url: `/relatorio?chave=${key}` });
        expect(response.statusCode).toBe(200);
      } finally {
        await logged.app.close();
      }
      const log = lines.join("");
      expect(log).toContain("/relatorio");
      expect(log).toContain("relatório do proprietário: link gerado");
      expect(log).not.toContain(key);
    });
  });

  describe("o conteúdo", () => {
    /** Contato do anúncio gravado direto no banco. */
    async function seedContact(
      offerId: string,
      overrides: Partial<typeof contacts.$inferInsert> = {},
    ) {
      const now = new Date();
      await db.insert(contacts).values({
        id: randomUUID(),
        offerId,
        kind: "visit",
        period: "morning",
        name: "Ana Souza",
        phone: "5511900000000",
        message: null,
        origin: "qr",
        status: "new",
        consentVersion: CONSENT_VERSION,
        consentAt: now,
        createdAt: now,
        updatedAt: now,
        ...overrides,
      });
    }

    async function seedVisit(
      propertyId: string,
      startsAt: Date,
      status: (typeof visits.$inferInsert)["status"],
    ) {
      await db.insert(visits).values({
        id: randomUUID(),
        propertyId,
        guestName: "Visita Exemplo",
        agentUserId: team.owner.id,
        startsAt,
        status,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    it("mostra só os números dos últimos 30 dias do imóvel", async () => {
      const now = new Date();
      const { id, offerId } = await seedProperty();
      const other = await seedProperty("Outro imóvel");
      // Visualizações e cliques: no período, fora dele e de outro imóvel.
      const recent = new Date(now.getTime() - 3 * DAY);
      for (const [source, total] of [
        ["google", 4],
        ["wa", 2],
        ["ig", 1],
        ["qr", 3],
        ["direct", 1],
      ] as const) {
        for (let i = 0; i < total; i += 1) {
          await countEvent(db, { offerId, source, event: "view", at: recent });
        }
      }
      await countEvent(db, { offerId, source: "wa", event: "whatsapp", at: recent });
      await countEvent(db, { offerId, source: "wa", event: "whatsapp", at: now });
      await countEvent(db, {
        offerId,
        source: "google",
        event: "view",
        at: new Date(now.getTime() - 40 * DAY),
      });
      await countEvent(db, { offerId: other.offerId, source: "google", event: "view", at: now });
      // Pedidos de visita: dois no período (um já apagado), um antigo, um de
      // informação e um de outro imóvel.
      await seedContact(offerId, { createdAt: new Date(now.getTime() - 5 * DAY) });
      await seedContact(offerId, {
        name: null,
        phone: null,
        anonymizedAt: now,
        createdAt: new Date(now.getTime() - 2 * DAY),
      });
      await seedContact(offerId, { createdAt: new Date(now.getTime() - 40 * DAY) });
      await seedContact(offerId, { kind: "info" });
      await seedContact(other.offerId);
      // Visitas feitas: uma no período; marcada, antiga e de outro imóvel não contam.
      await seedVisit(id, new Date(now.getTime() - 4 * DAY), "done");
      await seedVisit(id, new Date(now.getTime() - 1 * DAY), "confirmed");
      await seedVisit(id, new Date(now.getTime() - 45 * DAY), "done");
      await seedVisit(other.id, new Date(now.getTime() - 4 * DAY), "done");
      // Confirmações: hoje (a publicação), 10 dias atrás e uma antiga.
      const today = localDay(now);
      await db.insert(offerAvailabilityChecks).values([
        { offerId, day: addDays(today, -10) },
        { offerId, day: addDays(today, -40) },
        { offerId: other.offerId, day: addDays(today, -7) },
      ]);

      const report = await buildOwnerReport(db, id, now);
      expect(report).toMatchObject({
        title: house.title,
        code: id.slice(0, 8).toUpperCase(),
        views: 11,
        whatsappClicks: 2,
        visitRequests: 2,
        doneVisits: 1,
        sources: [
          { label: "Busca no Google", views: 4 },
          { label: "WhatsApp e redes", views: 3 },
          { label: "QR Code da placa", views: 3 },
          { label: "Site e outros", views: 1 },
        ],
        confirmedDays: [today, addDays(today, -10)],
      });
      expect(report?.range).toEqual({ start: addDays(today, -29), end: today });

      const jar = await loginWithLink(app, mailer, team.owner.email);
      const { key } = await generate(jar, id);
      const page = await open(key);
      const kpi = (value: number, label: string) =>
        new RegExp(`<b class="num">${value}</b>\\s*<span class="small t2">${label}</span>`);
      expect(page.body).toMatch(kpi(11, "visualizações"));
      expect(page.body).toMatch(kpi(2, "cliques no WhatsApp"));
      expect(page.body).toMatch(kpi(2, "pedidos de visita"));
      expect(page.body).toMatch(kpi(1, "visitas feitas"));
      expect(page.body).toContain("De onde vieram as visitas");
      expect(page.body).toContain("WhatsApp e redes");
      const short = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
      expect(page.body).toContain(`${short(today)} · ${short(addDays(today, -10))}`);
      expect(page.body).not.toContain(short(addDays(today, -40)));
    });

    it("sem movimento, diz que não houve visualização nem confirmação", async () => {
      const id = await createListing(db, house, { purpose: "sale", priceCents: 48_000_000 });
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const { key } = await generate(jar, id);
      const page = await open(key);
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("fora do ar no momento");
      expect(page.body).toContain("Nenhuma visualização no período.");
      expect(page.body).toContain("Nenhuma confirmação no período.");
    });

    it("confirmar a disponibilidade pelo painel entra no histórico, uma vez por dia", async () => {
      const { id, offerId } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      for (let i = 0; i < 2; i += 1) {
        const page = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario` });
        const response = await browse(app, jar, {
          method: "POST",
          url: `/painel/imoveis/${id}/ofertas/${offerId}/disponivel`,
          form: { _csrf: csrfFrom(page.body) },
        });
        expect(response.statusCode).toBe(303);
      }
      const page = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario` });
      await browse(app, jar, {
        method: "POST",
        url: `/painel/imoveis/${id}/ofertas/${offerId}/indisponivel`,
        form: { _csrf: csrfFrom(page.body) },
      });
      const rows = await db.select().from(offerAvailabilityChecks);
      expect(rows).toEqual([{ offerId, day: localDay(new Date()) }]);
    });

    it("teste-sentinela: o relatório não mostra interessado, visita nem proprietário", async () => {
      const { id, offerId } = await seedProperty();
      const marker = "Sentinela177";
      await seedThirdPartyData(db, { propertyId: id, offerId }, marker);
      await seedVisit(id, new Date(Date.now() - DAY), "done");
      await db
        .update(visits)
        .set({ guestName: `Visitante ${marker}`, feedback: `Retorno ${marker}` })
        .where(eq(visits.propertyId, id));
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const { key } = await generate(jar, id);
      const page = await open(key);
      expect(page.statusCode).toBe(200);
      expect(page.body).toMatch(/<b class="num">1<\/b>\s*<span class="small t2">visitas feitas/);
      expectNoThirdPartyData(page.body, marker);
      expect(page.body).not.toContain("Maria");
      expect(page.body).not.toContain("Rua Exemplo");
    });
  });
});

/** "2026-12-03" → "03/12/2026". */
function dayText(day: string): string {
  const [year, month, date] = day.split("-");
  return `${date}/${month}/${year}`;
}
