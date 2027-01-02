import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import {
  appSettings,
  contacts,
  offerDailyStats,
  offers,
  properties,
  propertyOwners,
  users,
  weeklyDigests,
} from "../src/db/schema.js";
import {
  digestMessage,
  readDigestPreference,
  sendWeeklyDigests,
  writeDigestPreference,
} from "../src/pending/digest.js";
import {
  DEFAULT_STALE_DAYS,
  digestEnabled,
  digestRanges,
  digestWeek,
  isDigestDue,
  parseStaleDays,
} from "../src/pending/model.js";
import { createSiteSettings, identityRows } from "../src/site/settings.js";
import {
  browse,
  csrfFrom,
  loginWithLink,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import {
  CapturingMailer,
  createTestApp,
  resetAuthData,
  resetCatalogData,
  TEST_BASE_URL,
} from "./helpers.js";

const DAY = 86_400_000;

describe("regras das pendências e do resumo semanal", () => {
  it("a semana do resumo começa na segunda, no horário de Brasília", () => {
    // Segunda, 07/12/2026, 06:59 em Brasília (09:59 UTC): ainda não vence.
    expect(digestWeek(new Date("2026-12-07T09:59:00Z"))).toBe("2026-12-07");
    expect(isDigestDue(new Date("2026-12-07T09:59:00Z"))).toBe(false);
    expect(isDigestDue(new Date("2026-12-07T10:00:00Z"))).toBe(true);
    // Domingo, 06/12, 23:30 em Brasília (já é segunda em UTC): semana anterior.
    expect(digestWeek(new Date("2026-12-07T02:30:00Z"))).toBe("2026-11-30");
    expect(isDigestDue(new Date("2026-12-07T02:30:00Z"))).toBe(true);
    expect(digestWeek(new Date("2026-12-10T15:00:00Z"))).toBe("2026-12-07");
    expect(digestRanges("2026-12-07")).toEqual({
      current: { start: "2026-11-30", end: "2026-12-06" },
      previous: { start: "2026-11-23", end: "2026-11-29" },
    });
  });

  it("valida o prazo e liga o resumo por padrão só para o dono", () => {
    expect(parseStaleDays("30")).toBe(30);
    expect(parseStaleDays(" 7 ")).toBe(7);
    for (const value of ["0", "366", "-1", "1e2", "abc", "", undefined, 30]) {
      expect(parseStaleDays(value), String(value)).toBeUndefined();
    }
    expect(digestEnabled("owner", null)).toBe(true);
    expect(digestEnabled("assistant", null)).toBe(false);
    expect(digestEnabled("broker", undefined)).toBe(false);
    expect(digestEnabled("owner", false)).toBe(false);
    expect(digestEnabled("broker", true)).toBe(true);
  });

  it("monta o texto com os números, as pendências e o caminho para desligar", () => {
    const message = digestMessage({
      name: "Dona Exemplo",
      siteName: "Imobiliária Exemplo",
      baseUrl: TEST_BASE_URL,
      range: { start: "2026-11-30", end: "2026-12-06" },
      totals: { views: 118, whatsappClicks: 1 },
      previous: { views: 100, whatsappClicks: 0 },
      groups: [
        {
          kind: "stale-offer",
          title: "Disponibilidade para reconfirmar",
          items: [
            {
              propertyId: "p",
              offerId: "o",
              title: "Sobrado perto da praça",
              purpose: "sale",
              detail: "Confirmada há 34 dias",
            },
          ],
        },
        { kind: "low-views", title: "Anúncios pouco vistos", items: [] },
      ],
      newContacts: 0,
      authorizations: [],
    });
    expect(message.subject).toBe("Sua semana no site · 1 pendência");
    expect(message.text).toContain("de 30/11 a 06/12");
    expect(message.text).toContain("118 visualizações dos anúncios (+18% em relação");
    expect(message.text).toContain("1 clique no WhatsApp (na semana anterior, nenhuma)");
    expect(message.text).toContain("- Sobrado perto da praça (Venda): Confirmada há 34 dias");
    expect(message.text).not.toContain("Anúncios pouco vistos");
    expect(message.text).toContain(`${TEST_BASE_URL}/painel`);
    expect(message.text).toContain("Para não receber mais");
  });

  it("soma os contatos sem resposta e as autorizações perto de vencer, sem dado do interessado", () => {
    const message = digestMessage({
      name: "Dona Exemplo",
      siteName: "Imobiliária Exemplo",
      baseUrl: TEST_BASE_URL,
      range: { start: "2026-11-30", end: "2026-12-06" },
      totals: { views: 0, whatsappClicks: 0 },
      previous: { views: 0, whatsappClicks: 0 },
      groups: [],
      newContacts: 2,
      authorizations: [
        {
          propertyId: "p",
          propertyTitle: "Casa com autorização",
          authType: "exclusive",
          expiresOn: "2026-12-10",
          daysLeft: 3,
        },
      ],
    });
    expect(message.subject).toBe("Sua semana no site · 3 pendências");
    expect(message.text).toContain(
      `Contatos sem resposta (2): responda pelo painel, em ${TEST_BASE_URL}/painel/contatos`,
    );
    expect(message.text).toContain("Autorizações perto de vencer (1):");
    expect(message.text).toContain("- Casa com autorização (Exclusiva): Vence em 3 dias");
  });
});

const base: PropertyInput = {
  type: "house",
  title: "Casa com quintal no Centro",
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

describe("pendências no início do painel e resumo semanal", async () => {
  const { app, db, mailer } = await createTestApp();
  let seeded: SeededUsers;
  let broker: SeededBroker;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    seeded = await seedUsers(db);
    broker = await seedBroker(db);
    // Acessos antigos: o resumo pula quem entrou na semana corrente.
    await db.update(users).set({ createdAt: new Date("2026-01-05T12:00:00Z") });
    await db.insert(appSettings).values([
      ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      // Com CRECI, a pendência dele (test/creci-pending.test.ts) não entra nas contagens.
      { key: "site.creci", value: "CRECI-BA 00000-F" },
    ]);
    mailer.messages.length = 0;
  });

  /** Imóvel com a oferta de venda publicada e confirmada em `checkedAt`. */
  async function seed(
    title: string,
    checkedAt: Date | null,
    author?: { userId: string; memberId: string },
  ) {
    const id = await createListing(
      db,
      { ...base, title },
      { purpose: "sale", priceCents: 45_000_000 },
      author ? { userId: author.userId, responsibleMemberId: author.memberId } : undefined,
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("sem oferta");
    await publishOffer(db, id, offer.id);
    // Com a marca, a pendência de autorização (#577) não entra nas contagens.
    await db.update(properties).set({ authorizationWaiver: "own" }).where(eq(properties.id, id));
    await db
      .update(offers)
      .set({ availabilityCheckedAt: checkedAt })
      .where(eq(offers.id, offer.id));
    return { id, offerId: offer.id };
  }

  const daysAgo = (days: number, from = Date.now()) => new Date(from - days * DAY);

  it("lista a oferta sem confirmação há mais de 30 dias e a tira ao confirmar ali", async () => {
    const stale = await seed("Sobrado perto da praça", daysAgo(31));
    await seed("Casa confirmada há pouco", daysAgo(10));
    const owner = await loginWithLink(app, mailer, seeded.owner.email);

    const home = await browse(app, owner, { url: "/painel" });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain("1 pendência hoje.");
    expect(home.body).toContain('data-pending="stale-offer"');
    expect(home.body).toContain("Sobrado perto da praça");
    expect(home.body).toContain("Confirmada há 31 dias");
    expect(home.body).not.toContain("Casa confirmada há pouco");
    const action = `/painel/imoveis/${stale.id}/ofertas/${stale.offerId}/disponivel`;
    expect(home.body).toContain(`action="${action}"`);

    const confirm = await browse(app, owner, {
      method: "POST",
      url: action,
      form: { _csrf: csrfFrom(home.body), voltar: "inicio" },
    });
    expect(confirm.statusCode).toBe(303);
    expect(confirm.headers.location).toBe("/painel?aviso=disponibilidade-confirmada#pendencias");

    const after = await browse(app, owner, { url: "/painel?aviso=disponibilidade-confirmada" });
    expect(after.body).toContain("Disponibilidade confirmada.");
    expect(after.body).toContain("Nenhuma pendência hoje.");
    // Primeiro as pendências, depois os números.
    expect(after.body.indexOf('id="pendencias"')).toBeLessThan(after.body.indexOf('class="stats"'));
    expect(after.body).toContain("data-pending-empty");
    expect(after.body).not.toContain('data-pending="stale-offer"');
    const [row] = await db.select().from(offers).where(eq(offers.id, stale.offerId));
    expect(Date.now() - (row?.availabilityCheckedAt?.getTime() ?? 0)).toBeLessThan(60_000);
  });

  it("o aviso do Início só vale para códigos conhecidos, não para nomes herdados do objeto", async () => {
    const owner = await loginWithLink(app, mailer, seeded.owner.email);
    for (const aviso of ["toString", "constructor", "__proto__"]) {
      const home = await browse(app, owner, { url: `/painel?aviso=${aviso}` });
      expect(home.statusCode).toBe(200);
      expect(home.body).not.toContain("native code");
    }
  });

  it("escreve '1 dia' no singular quando o prazo é de um dia", async () => {
    await seed("Casa no limite", daysAgo(1.5));
    await db
      .insert(appSettings)
      .values({ key: "pending.stale_days", value: "1" })
      .onDuplicateKeyUpdate({ set: { value: "1" } });
    const owner = await loginWithLink(app, mailer, seeded.owner.email);
    const home = await browse(app, owner, { url: "/painel" });
    await db.delete(appSettings).where(eq(appSettings.key, "pending.stale_days"));
    expect(home.body).toContain("Confirmada há 1 dia<");
    expect(home.body).not.toContain("há 1 dias");
  });

  it("o dono ajusta o prazo; os outros papéis não", async () => {
    await seed("Casa confirmada há 10 dias", daysAgo(10));
    const owner = await loginWithLink(app, mailer, seeded.owner.email);
    const home = await browse(app, owner, { url: "/painel/email" });
    expect(home.body).toContain('action="/painel/pendencias/prazo"');
    expect(home.body).toContain(`value="${DEFAULT_STALE_DAYS}"`);

    const csrf = csrfFrom(home.body);
    const invalid = await browse(app, owner, {
      method: "POST",
      url: "/painel/pendencias/prazo",
      form: { _csrf: csrf, dias: "0" },
    });
    expect(invalid.headers.location).toBe("/painel/email?aviso=prazo-invalido#reconfirmacao");
    expect(
      (await browse(app, owner, { url: "/painel/email?aviso=prazo-invalido" })).body,
    ).toContain("Informe um prazo de 1 a 365 dias.");

    const saved = await browse(app, owner, {
      method: "POST",
      url: "/painel/pendencias/prazo",
      form: { _csrf: csrf, dias: "7" },
    });
    expect(saved.headers.location).toBe("/painel/email?aviso=prazo-salvo");
    const after = await browse(app, owner, { url: "/painel" });
    expect(after.body).toContain("Casa confirmada há 10 dias");
    expect(after.body).not.toContain('action="/painel/pendencias/prazo"');
    expect((await browse(app, owner, { url: "/painel/email" })).body).toContain('value="7"');

    const assistant = await loginWithLink(app, mailer, seeded.assistant.email);
    const assistantHome = await browse(app, assistant, { url: "/painel/seguranca" });
    expect(assistantHome.body).not.toContain('action="/painel/pendencias/prazo"');
    const denied = await browse(app, assistant, {
      method: "POST",
      url: "/painel/pendencias/prazo",
      form: { _csrf: csrfFrom(assistantHome.body), dias: "90" },
    });
    expect(denied.statusCode).toBe(403);
  });

  it("o corretor vê só as pendências dos imóveis que mantém", async () => {
    await seed("Imóvel da agência", daysAgo(40));
    await seed("Imóvel da corretora", daysAgo(40), {
      userId: broker.id,
      memberId: broker.memberId,
    });
    const jar = await loginWithLink(app, mailer, broker.email);
    const home = await browse(app, jar, { url: "/painel" });
    expect(home.body).toContain("Imóvel da corretora");
    expect(home.body).not.toContain("Imóvel da agência");
    expect(home.body).toContain("1 pendência hoje.");
  });

  it("cada pessoa liga ou desliga o próprio resumo", async () => {
    expect(await readDigestPreference(db, { id: seeded.owner.id, role: "owner" })).toBe(true);
    expect(await readDigestPreference(db, { id: broker.id, role: "broker" })).toBe(false);

    const owner = await loginWithLink(app, mailer, seeded.owner.email);
    const home = await browse(app, owner, { url: "/painel/seguranca" });
    expect(home.body).toMatch(/name="receber" value="1" checked/);
    const off = await browse(app, owner, {
      method: "POST",
      url: "/painel/resumo-semanal",
      form: { _csrf: csrfFrom(home.body) },
    });
    expect(off.headers.location).toBe("/painel/seguranca?aviso=resumo-desligado");
    expect(await readDigestPreference(db, { id: seeded.owner.id, role: "owner" })).toBe(false);
    expect((await browse(app, owner, { url: "/painel/seguranca" })).body).not.toMatch(
      /name="receber" value="1" checked/,
    );

    // O assistente, desligado por padrão, também tem a opção.
    const assistant = await loginWithLink(app, mailer, seeded.assistant.email);
    expect((await browse(app, assistant, { url: "/painel/seguranca" })).body).toContain(
      'action="/painel/resumo-semanal"',
    );

    const jar = await loginWithLink(app, mailer, broker.email);
    const brokerHome = await browse(app, jar, { url: "/painel/seguranca" });
    const on = await browse(app, jar, {
      method: "POST",
      url: "/painel/resumo-semanal",
      form: { _csrf: csrfFrom(brokerHome.body), receber: "1" },
    });
    expect(on.headers.location).toBe("/painel/seguranca?aviso=resumo-ligado");
    expect(await readDigestPreference(db, { id: broker.id, role: "broker" })).toBe(true);
    // A escolha do corretor não muda a do dono.
    expect(await readDigestPreference(db, { id: seeded.owner.id, role: "owner" })).toBe(false);
  });

  // Segunda, 07/12/2026, 09:00 em Brasília.
  const MONDAY = new Date("2026-12-07T12:00:00Z");
  const deps = (target = mailer) => ({
    db,
    mailer: target,
    site: createSiteSettings(db, "Imobiliária Aberta"),
    baseUrl: TEST_BASE_URL,
    log: app.log,
  });

  it("o resumo chega uma vez por semana, sem duplicar, e respeita quem desligou", async () => {
    const stale = await seed("Sobrado perto da praça", daysAgo(35, MONDAY.getTime()));
    // Semana fechada: 30/11 a 06/12; a anterior, 23/11 a 29/11.
    await db.insert(offerDailyStats).values([
      { offerId: stale.offerId, day: "2026-12-01", source: "google", views: 12, whatsappClicks: 2 },
      { offerId: stale.offerId, day: "2026-11-24", source: "direct", views: 10, whatsappClicks: 0 },
      // Fora da semana: não entra.
      { offerId: stale.offerId, day: "2026-12-07", source: "direct", views: 99, whatsappClicks: 9 },
    ]);

    const first = await sendWeeklyDigests(deps(), MONDAY);
    expect(first).toEqual({ week: "2026-12-07", sent: 1 });
    const [message] = mailer.messages;
    expect(message?.to).toBe(seeded.owner.email);
    expect(message?.subject).toBe("Sua semana no site · 1 pendência");
    expect(message?.text).toContain("12 visualizações dos anúncios (+20% em relação");
    expect(message?.text).toContain("2 cliques no WhatsApp");
    expect(message?.text).toContain("Sobrado perto da praça (Venda): Confirmada há 35 dias");

    // Outra execução na mesma semana (outra requisição, outro processo): nada sai.
    const again = await Promise.all([
      sendWeeklyDigests(deps(), new Date(MONDAY.getTime() + 3600_000)),
      sendWeeklyDigests(deps(), new Date(MONDAY.getTime() + 2 * DAY)),
    ]);
    expect(again.map((result) => result.sent)).toEqual([0, 0]);
    expect(mailer.messages).toHaveLength(1);

    // Na semana seguinte, sai de novo; desligado, não sai.
    await writeDigestPreference(db, seeded.owner.id, false);
    expect((await sendWeeklyDigests(deps(), new Date(MONDAY.getTime() + 7 * DAY))).sent).toBe(0);
    await writeDigestPreference(db, seeded.owner.id, true);
    expect((await sendWeeklyDigests(deps(), new Date(MONDAY.getTime() + 7 * DAY))).sent).toBe(1);
    expect(mailer.messages).toHaveLength(2);
  });

  it("segunda antes das 7h e acesso criado na semana não recebem", async () => {
    expect(await sendWeeklyDigests(deps(), new Date("2026-12-07T09:00:00Z"))).toMatchObject({
      sent: 0,
      skipped: "not-due",
    });
    await db
      .update(users)
      .set({ createdAt: new Date("2026-12-07T11:00:00Z") })
      .where(eq(users.id, seeded.owner.id));
    expect((await sendWeeklyDigests(deps(), MONDAY)).sent).toBe(0);
    expect(mailer.messages).toHaveLength(0);
  });

  it("sem e-mail de envio, não reivindica a semana e manda depois de configurado", async () => {
    const offline = new CapturingMailer(false);
    expect(await sendWeeklyDigests(deps(offline), MONDAY)).toMatchObject({
      sent: 0,
      skipped: "no-mailer",
    });
    expect(offline.messages).toHaveLength(0);
    expect(await db.select().from(weeklyDigests)).toHaveLength(0);
    expect((await sendWeeklyDigests(deps(), MONDAY)).sent).toBe(1);
  });

  it("o resumo do corretor traz só os imóveis dele", async () => {
    await writeDigestPreference(db, seeded.owner.id, false);
    await writeDigestPreference(db, broker.id, true);
    await seed("Imóvel da agência", daysAgo(40, MONDAY.getTime()));
    await seed("Imóvel da corretora", daysAgo(40, MONDAY.getTime()), {
      userId: broker.id,
      memberId: broker.memberId,
    });
    expect((await sendWeeklyDigests(deps(), MONDAY)).sent).toBe(1);
    const [message] = mailer.messages;
    expect(message?.to).toBe(broker.email);
    expect(message?.text).toContain("Imóvel da corretora");
    expect(message?.text).not.toContain("Imóvel da agência");
  });

  it("contatos sem resposta e autorizações vencendo entram no Início e no resumo (#166, #171)", async () => {
    const { id, offerId } = await seed("Casa com pedido", daysAgo(1, MONDAY.getTime()));
    // Sem a marca: no relógio real do Início, a autorização já venceu e conta no grupo da #577.
    await db.update(properties).set({ authorizationWaiver: null }).where(eq(properties.id, id));
    const created = daysAgo(1, MONDAY.getTime());
    await db.insert(contacts).values({
      id: randomUUID(),
      offerId,
      kind: "visit",
      period: "morning",
      name: "Interessada Exemplo",
      phone: "5573999990009",
      origin: "direct",
      status: "new",
      consentVersion: "contact-v2",
      consentAt: created,
      createdAt: created,
      updatedAt: created,
    });
    await db.insert(propertyOwners).values({
      propertyId: id,
      name: "Proprietária Exemplo",
      authType: "exclusive",
      startsOn: "2026-06-01",
      expiresOn: "2026-12-10",
      notifyBeforeExpiry: true,
      createdAt: created,
      updatedAt: created,
    });
    expect((await sendWeeklyDigests(deps(), MONDAY)).sent).toBe(1);
    const [message] = mailer.messages;
    expect(message?.subject).toBe("Sua semana no site · 2 pendências");
    expect(message?.text).toContain("Contatos sem resposta (1)");
    expect(message?.text).toContain("- Casa com pedido (Exclusiva): Vence em 3 dias");
    expect(message?.text).not.toContain("Interessada Exemplo");
    expect(message?.text).not.toContain("Proprietária Exemplo");

    // No Início, o resumo conta as duas e não diz que não há pendência.
    mailer.messages.length = 0;
    const jar = await loginWithLink(app, mailer, seeded.owner.email);
    const home = await browse(app, jar, { url: "/painel" });
    expect(home.body).toContain("Contatos sem resposta");
    expect(home.body).not.toContain("data-pending-empty");
    expect(home.body).toMatch(/\d+ pendências hoje/);
  });
});

describe("disparo do resumo pelo acesso ao site", async () => {
  let now = new Date("2026-12-07T12:00:00Z");
  const { app, db, mailer } = await createTestApp({}, { weeklyDigest: { clock: () => now } });
  afterAll(() => app.close());

  it("o primeiro acesso da semana envia; os seguintes não", async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    await seedUsers(db);
    await db.update(users).set({ createdAt: new Date("2026-01-05T12:00:00Z") });
    mailer.messages.length = 0;

    expect((await app.inject({ url: "/healthz" })).statusCode).toBe(200);
    await app.weeklyDigest?.idle();
    expect(mailer.messages.map((message) => message.subject)).toEqual(["Sua semana no site"]);

    await app.inject({ url: "/healthz" });
    await app.weeklyDigest?.idle();
    expect(mailer.messages).toHaveLength(1);

    // Segunda seguinte.
    now = new Date("2026-12-14T12:00:00Z");
    await app.inject({ url: "/robots.txt" });
    await app.weeklyDigest?.idle();
    expect(mailer.messages).toHaveLength(2);
  });
});

describe("painel sem e-mail de envio", async () => {
  const { app, db, mailer } = await createTestApp({}, { emailConfigured: false });
  afterAll(() => app.close());

  it("o aviso de e-mail não configurado aparece uma vez por tela", async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    const seeded = await seedUsers(db);
    const count = (body: string) => body.match(/data-email-missing|data-digest-no-email/g)?.length;
    const owner = await loginWithLink(app, mailer, seeded.owner.email);
    const home = await browse(app, owner, { url: "/painel" });
    // Na instalação nova, o aviso é um passo do "Deixe o site pronto" (#274).
    expect(home.body).toContain('data-setup-todo="email"');
    expect(count(home.body)).toBeUndefined();
    for (const url of ["/painel/imoveis", "/painel/seguranca", "/painel/email"]) {
      expect(count((await browse(app, owner, { url })).body), url).toBe(1);
    }
    // O assistente não vê o aviso do dono, só o do próprio resumo.
    const assistant = await loginWithLink(app, mailer, seeded.assistant.email);
    expect(count((await browse(app, assistant, { url: "/painel" })).body)).toBeUndefined();
    const account = await browse(app, assistant, { url: "/painel/seguranca" });
    expect(account.body).toContain("data-digest-no-email");
    expect(count(account.body)).toBe(1);
  });
});
