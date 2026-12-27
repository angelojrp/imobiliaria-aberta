import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import {
  findContact,
  monthSummary,
  purgeExpiredContacts,
  saveContactRequest,
  setContactStage,
} from "../src/contacts/contacts.js";
import {
  DISTRIBUTION_KEY,
  ROTATION_LAST_KEY,
  saveDistribution,
} from "../src/contacts/distribution.js";
import { OTHER_PORTAL } from "../src/contacts/model.js";
import {
  appSettings,
  contacts,
  customers,
  offerDailyStats,
  portalFeedKeys,
  teamMembers,
  visits,
} from "../src/db/schema.js";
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
  accepted,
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

const PORTAL_ID = "11111111-1111-4111-8111-111111111111";
const EMAIL = "ana@exemplo.test";
const PHONE = "5511900000000";
const NEW = "/painel/contatos/novo";

describe("contato registrado no painel (#488)", async () => {
  const { app, db, mailer } = await createTestApp();
  let team: SeededUsers;
  let broker: SeededBroker;

  const reset = () => db.delete(portalFeedKeys).where(eq(portalFeedKeys.id, PORTAL_ID));

  afterAll(async () => {
    await reset();
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    await reset();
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

  /** Imóvel com venda e aluguel; com `memberId`, essa pessoa é a responsável. */
  async function seedListing(
    options: { title?: string; memberId?: string; publish?: boolean } = {},
  ) {
    const id = await createListing(
      db,
      { ...house, title: options.title ?? house.title },
      { purpose: "sale", priceCents: 48_000_000 },
    );
    await addOffer(db, id, { purpose: "rent", priceCents: 250_000 });
    const offers = (await findProperty(db, id))?.offers ?? [];
    if (options.publish !== false) {
      for (const offer of offers) await publishOffer(db, id, offer.id);
    }
    if (options.memberId) await setResponsibleMember(db, id, options.memberId);
    const sale = offers.find((offer) => offer.purpose === "sale");
    if (!sale) throw new Error("Oferta não criada.");
    return { id, offerId: sale.id };
  }

  const form = (offerId: string, more: Record<string, string> = {}) => ({
    oferta: offerId,
    nome: "Ana Souza",
    telefone: "(11) 90000-0000",
    email: "",
    tipo: "visita",
    canal: "phone",
    portal: "",
    ...more,
  });

  async function submit(jar: CookieJar, body: Record<string, string>) {
    const page = await browse(app, jar, { url: "/painel/contatos" });
    const response = await browse(app, jar, {
      method: "POST",
      url: NEW,
      form: { _csrf: csrfFrom(page.body), ...body },
    });
    await app.backgroundTasks.settled();
    return response;
  }

  const all = () => db.select().from(contacts);
  const idOf = (location: unknown) =>
    String(location).match(/contatos\/([0-9a-f-]{36})\?/)?.[1] ?? "";
  const asOwner = () => loginWithLink(app, mailer, team.owner.email);
  const asBroker = () => loginWithLink(app, mailer, broker.email);
  const owner = () => ({ userId: team.owner.id, role: "owner" as const, memberId: null });
  const actor = () => ({ userId: broker.id, role: "broker" as const, memberId: broker.memberId });
  /** Mensagens depois dos links de entrada. */
  const sentTo = (email: string) =>
    mailer.messages.filter(
      (item) => item.to === email && !item.subject.startsWith("Seu link de acesso"),
    );

  it("grava sem aceite nem origem de visita, e a página diz quem registrou", async () => {
    const { offerId } = await seedListing();
    const jar = await asOwner();
    const list = await browse(app, jar, { url: "/painel/contatos" });
    expect(list.body).toContain(`href="${NEW}"`);
    expect((await browse(app, jar, { url: NEW })).body).toContain('href="/painel/demandas/nova"');

    const response = await submit(jar, form(offerId, { canal: "whatsapp" }));
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toMatch(/\?aviso=registrado$/);
    expect(await all()).toMatchObject([
      {
        offerId,
        kind: "visit",
        name: "Ana Souza",
        phone: PHONE,
        email: null,
        channel: "whatsapp",
        destinationId: null,
        registeredByUserId: team.owner.id,
        origin: null,
        consentVersion: null,
        consentAt: null,
        retentionMonths: 6,
        status: "new",
      },
    ]);
    const page = await browse(app, jar, { url: String(response.headers.location) });
    expect(page.body).toContain("Registrado no painel");
    expect(page.body).toContain("Ela não marcou a autorização do site.");
    expect(page.body).not.toContain("Autorização aceita");
    expect(page.body).not.toContain("Veio de");
    // Nenhuma visita ao site foi contada.
    expect(await db.select().from(offerDailyStats)).toEqual([]);
  });

  it("salva e segue para a ficha de cliente, já preenchida e ainda sem gravar nada nela", async () => {
    const { offerId } = await seedListing({ memberId: broker.memberId });
    const jar = await asBroker();
    expect((await browse(app, jar, { url: NEW })).body).toContain('name="ficha"');
    const response = await submit(jar, form(offerId, { ficha: "1" }));
    expect(response.statusCode).toBe(303);
    const [contact] = await all();
    expect(response.headers.location).toBe(`/painel/clientes/nova?contato=${contact?.id}`);
    const page = await browse(app, jar, { url: String(response.headers.location) });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('value="Ana Souza"');
    expect(page.body).toContain('name="concordancia"');
    expect(await db.select().from(customers)).toEqual([]);

    // Sem pessoa da Equipe, o corretor não veria a ficha: o botão some, e o campo é ignorado.
    await db.delete(contacts);
    const owned = await asOwner();
    await db.update(teamMembers).set({ userId: null }).where(eq(teamMembers.id, broker.memberId));
    expect((await browse(app, owned, { url: NEW })).body).toContain('name="ficha"');
    expect((await browse(app, jar, { url: NEW })).body).not.toContain('name="ficha"');
  });

  it("confere os campos no servidor e devolve o que foi digitado", async () => {
    const { offerId } = await seedListing();
    const jar = await asOwner();
    const cases: [Record<string, string>, string][] = [
      [{ oferta: "inexistente" }, "Escolha um imóvel da lista."],
      [{ nome: "A" }, "Informe o nome"],
      [{ telefone: "123" }, "Informe um telefone com DDD"],
      [{ email: "ana@" }, "Informe um e-mail válido"],
      [{ tipo: "owner" }, "Escolha entre visita e informação."],
      [{ canal: "site" }, "Escolha como o contato chegou."],
      [{ canal: "portal" }, "Escolha o portal."],
      [{ canal: "portal", portal: PORTAL_ID }, "Escolha o portal."],
      [{ confirmacao: "1" }, "Informe o e-mail para enviar a confirmação."],
    ];
    for (const [change, message] of cases) {
      const response = await submit(jar, form(offerId, change));
      expect(response.statusCode, message).toBe(400);
      expect(response.body).toContain(message);
      if (!change.nome) expect(response.body).toContain('value="Ana Souza"');
    }
    expect(await all()).toEqual([]);
  });

  it("o portal vem dos destinos ligados, e o nome continua depois de desligar", async () => {
    const { offerId } = await seedListing({ memberId: broker.memberId });
    await db
      .insert(portalFeedKeys)
      .values({ id: PORTAL_ID, name: "Portal Exemplo", createdAt: new Date() });
    const jar = await asBroker();
    expect((await browse(app, jar, { url: NEW })).body).toContain("Portal Exemplo");
    const response = await submit(jar, form(offerId, { canal: "portal", portal: PORTAL_ID }));
    expect(response.statusCode).toBe(303);
    await db
      .update(portalFeedKeys)
      .set({ revokedAt: new Date() })
      .where(eq(portalFeedKeys.id, PORTAL_ID));
    const page = await browse(app, jar, { url: String(response.headers.location) });
    expect(page.body).toContain("Portal · Portal Exemplo");
    expect((await browse(app, jar, { url: NEW })).body).not.toContain("Portal Exemplo");

    // Portal fora da lista; e o destino só vale com o canal "portal".
    const other = { telefone: "(11) 90000-0002", canal: "portal", portal: OTHER_PORTAL };
    expect((await submit(jar, form(offerId, other))).statusCode).toBe(303);
    const sign = { telefone: "(11) 90000-0003", canal: "sign", portal: OTHER_PORTAL };
    expect((await submit(jar, form(offerId, sign))).statusCode).toBe(303);
    const rows = await all();
    expect(rows.find((row) => row.phone?.endsWith("2"))).toMatchObject({
      channel: "portal",
      destinationId: null,
    });
    expect(rows.find((row) => row.phone?.endsWith("3"))).toMatchObject({
      channel: "sign",
      destinationId: null,
    });
  });

  it("o corretor só registra em imóvel que mantém, e é ele quem atende", async () => {
    const own = await seedListing({ title: "Casa do corretor", memberId: broker.memberId });
    const other = await seedListing({ title: "Casa alheia" });
    const jar = await asBroker();
    const page = await browse(app, jar, { url: NEW });
    expect(page.body).toContain("Casa do corretor");
    expect(page.body).not.toContain("Casa alheia");
    const refused = await submit(jar, form(other.offerId));
    expect(refused.statusCode).toBe(400);
    expect(refused.body).toContain("Escolha um imóvel da lista.");
    expect(await all()).toEqual([]);

    expect((await submit(jar, form(own.offerId))).statusCode).toBe(303);
    expect((await all())[0]?.assignedMemberId).toBe(broker.memberId);
    // Quem registrou já sabe do contato: nenhum aviso.
    expect(sentTo(broker.email)).toEqual([]);
    expect(sentTo(team.owner.email)).toEqual([]);
  });

  it("dono e assistente deixam com o responsável, que é avisado sem dado da pessoa", async () => {
    const { offerId } = await seedListing({ memberId: broker.memberId });
    await submit(await loginWithLink(app, mailer, team.assistant.email), form(offerId));
    expect((await all())[0]?.assignedMemberId).toBe(broker.memberId);
    const [alert] = sentTo(broker.email);
    expect(alert?.subject).toContain("Novo pedido de visita");
    expect(alert?.text).toContain("registrado no painel de Imobiliária Exemplo");
    expect(JSON.stringify(alert)).not.toMatch(/Ana|Souza|90000/);
  });

  it("sem responsável, não gasta a vez do rodízio", async () => {
    const { offerId } = await seedListing();
    await saveDistribution(db, "rotation", [broker.memberId]);
    await submit(await asOwner(), form(offerId));
    expect((await all())[0]?.assignedMemberId).toBeNull();
    const pointer = await db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, ROTATION_LAST_KEY));
    expect(pointer).toEqual([]);
    await db.delete(appSettings).where(eq(appSettings.key, DISTRIBUTION_KEY));
  });

  it("avisa do telefone repetido só com os contatos que a pessoa vê", async () => {
    const own = await seedListing({ title: "Casa do corretor", memberId: broker.memberId });
    const other = await seedListing({ title: "Casa alheia" });
    const ownerJar = await asOwner();
    await submit(ownerJar, form(other.offerId, { nome: "Nome Alheio" }));

    // O corretor não vê o contato da casa alheia: nada é dito, e o registro passa.
    const jar = await asBroker();
    const first = await submit(jar, form(own.offerId));
    expect(first.statusCode).toBe(303);

    const repeated = await submit(jar, form(own.offerId, { nome: "Ana de Novo" }));
    expect(repeated.statusCode).toBe(409);
    expect(repeated.body).toContain("Já há contato aberto com este telefone.");
    expect(repeated.body).toContain(`href="/painel/contatos/${idOf(first.headers.location)}"`);
    expect(repeated.body).not.toContain("Nome Alheio");
    expect(repeated.body).not.toContain("Casa alheia");
    expect(await all()).toHaveLength(2);

    const seen = await submit(ownerJar, form(own.offerId));
    expect(seen.statusCode).toBe(409);
    expect(seen.body).toContain("Nome Alheio");

    const forced = await submit(jar, form(own.offerId, { mesmo_assim: "1" }));
    expect(forced.statusCode).toBe(303);
    expect(await all()).toHaveLength(3);

    // Encerrado não conta.
    for (const row of await all()) await setContactStage(db, row.id, "lost", "no_reply");
    expect((await submit(jar, form(own.offerId))).statusCode).toBe(303);
  });

  it("dois envios ao mesmo tempo não criam dois contatos", async () => {
    const { offerId } = await seedListing();
    const jar = await asOwner();
    const page = await browse(app, jar, { url: NEW });
    const send = () =>
      browse(app, jar, {
        method: "POST",
        url: NEW,
        form: { _csrf: csrfFrom(page.body), ...form(offerId) },
      });
    const codes = (await Promise.all([send(), send()])).map((response) => response.statusCode);
    await app.backgroundTasks.settled();
    expect(codes.sort()).toEqual([303, 409]);
    expect(await all()).toHaveLength(1);
  });

  it("o pedido do site não sobrescreve o contato registrado", async () => {
    const { offerId } = await seedListing();
    await submit(await asOwner(), form(offerId));
    const saved = await saveContactRequest(
      db,
      {
        offerId,
        kind: "info",
        period: "morning",
        name: "Ana pelo Site",
        phone: PHONE,
        email: null,
        message: null,
        origin: "qr",
      },
      accepted(),
    );
    expect(saved.outcome).toBe("created");
    const manual = (await all()).find((row) => row.channel === "phone");
    expect(manual).toMatchObject({ name: "Ana Souza", consentVersion: null, origin: null });
  });

  describe("confirmação por e-mail", () => {
    it("o e-mail informado, sem a marcação, não recebe nada", async () => {
      const { offerId } = await seedListing();
      const response = await submit(await asOwner(), form(offerId, { email: EMAIL }));
      expect(response.headers.location).toMatch(/aviso=registrado$/);
      expect(sentTo(EMAIL)).toEqual([]);
      expect(await all()).toMatchObject([{ email: EMAIL, confirmationSentAt: null }]);
    });

    it("com a marcação, sai com o link de apagar e sem dizer que veio do anúncio", async () => {
      const { offerId } = await seedListing();
      const jar = await asOwner();
      const body = form(offerId, { email: EMAIL, confirmacao: "1" });
      const response = await submit(jar, body);
      expect(response.headers.location).toMatch(/aviso=registrado-email$/);
      const [message] = sentTo(EMAIL);
      for (const text of [message?.text, message?.html]) {
        expect(text).toContain("registrado pela equipe de Imobiliária Exemplo");
        expect(text).not.toContain("feito no anúncio");
        expect(text).not.toContain("Período escolhido");
        expect(text).toContain("/privacidade/apagar?");
      }
      // O mesmo endereço não recebe outra em 24 horas, e a tela diz.
      const again = await submit(jar, { ...body, mesmo_assim: "1" });
      expect(again.headers.location).toMatch(/aviso=registrado-sem-email$/);
      expect(sentTo(EMAIL)).toHaveLength(1);
    });

    it("com o anúncio fora do site, registra e avisa que a confirmação não saiu", async () => {
      const { offerId } = await seedListing({ publish: false });
      const body = form(offerId, { email: EMAIL, confirmacao: "1" });
      const response = await submit(await asOwner(), body);
      expect(response.headers.location).toMatch(/aviso=registrado-sem-email$/);
      expect(sentTo(EMAIL)).toEqual([]);
    });
  });

  it("segue as mesmas etapas, agenda, prazo e exclusão", async () => {
    const { id: propertyId, offerId } = await seedListing({ memberId: broker.memberId });
    const jar = await asBroker();
    const id = idOf((await submit(jar, form(offerId))).headers.location);

    // Agenda: marcar a visita passa a etapa.
    const visitPage = await browse(app, jar, { url: `/painel/agenda/nova?contato=${id}` });
    expect(visitPage.body).toContain("Ana Souza");
    const booked = await browse(app, jar, {
      method: "POST",
      url: "/painel/agenda/nova",
      form: {
        _csrf: csrfFrom(visitPage.body),
        contato: id,
        fixo: "1",
        imovel: propertyId,
        dia: "2030-01-10",
        hora: "10:00",
      },
    });
    expect(booked.statusCode).toBe(303);
    expect(await db.select().from(visits)).toMatchObject([{ contactId: id }]);
    expect((await findContact(db, actor(), id))?.status).toBe("visit_scheduled");

    // Prazo: fechado há mais de 6 meses, some das telas e perde a identificação.
    const closed = new Date();
    await setContactStage(db, id, "closed", null, closed);
    const later = new Date(closed);
    later.setUTCMonth(later.getUTCMonth() + 7);
    expect(await findContact(db, actor(), id, later)).toBeNull();
    expect(await purgeExpiredContacts(db, later)).toBe(1);
    expect(await all()).toMatchObject([
      { name: null, phone: null, email: null, channel: "phone", consentAt: null, status: "closed" },
    ]);
  });

  it("Apagar agora tira a identificação e mantém como chegou", async () => {
    const { offerId } = await seedListing();
    const jar = await asOwner();
    const id = idOf((await submit(jar, form(offerId, { canal: "referral" }))).headers.location);
    const page = await browse(app, jar, { url: `/painel/contatos/${id}/apagar` });
    await browse(app, jar, {
      method: "POST",
      url: `/painel/contatos/${id}/apagar`,
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(await all()).toMatchObject([
      { name: null, phone: null, channel: "referral", status: "lost", lostReason: "no_reply" },
    ]);
  });

  it("o resumo do mês separa como o contato chegou, dentro do que a pessoa vê", async () => {
    const own = await seedListing({ title: "Casa do corretor", memberId: broker.memberId });
    const other = await seedListing({ title: "Casa alheia" });
    const jar = await asOwner();
    await saveContactRequest(
      db,
      {
        offerId: other.offerId,
        kind: "info",
        period: "morning",
        name: "Bia do Site",
        phone: "5511900000009",
        email: null,
        message: null,
        origin: "qr",
      },
      accepted(),
    );
    await submit(jar, form(own.offerId));
    await submit(jar, form(own.offerId, { telefone: "(11) 90000-0001" }));
    await submit(jar, form(other.offerId, { telefone: "(11) 90000-0002", canal: "sign" }));
    expect((await monthSummary(db, owner())).byChannel).toEqual([
      { channel: "site", count: 1 },
      { channel: "phone", count: 2 },
      { channel: "sign", count: 1 },
    ]);
    expect(await monthSummary(db, actor())).toMatchObject({
      total: 2,
      byChannel: [{ channel: "phone", count: 2 }],
    });
    const list = await browse(app, jar, { url: "/painel/contatos" });
    expect(list.body).toContain("Como chegaram: Site 1 · Telefone 2 · Placa 1");
  });

  it("nenhuma resposta pública mostra o contato registrado (teste-sentinela)", async () => {
    const { id, offerId } = await seedListing();
    await submit(
      await asOwner(),
      form(offerId, { nome: "Sentinela488", telefone: "(11) 98765-4321" }),
    );
    const urls = ["/", `/imoveis/${id}`, `/imoveis/${id}/fotos`, "/privacidade", "/sitemap.xml"];
    for (const url of urls) {
      const response = await app.inject({ url });
      expect(response.body, url).not.toContain("Sentinela488");
      expect(response.body, url).not.toContain("987654321");
    }
  });
});
