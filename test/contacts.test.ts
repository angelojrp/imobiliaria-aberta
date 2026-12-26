import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { dateToBrasilia } from "../src/agenda/model.js";
import {
  addOffer,
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import {
  CONTACT_PAGE_SIZE,
  purgeExpiredContacts,
  retentionCutoff,
  saveContactRequest,
} from "../src/contacts/contacts.js";
import {
  checkFormStamp,
  createGlobalCap,
  HONEYPOT_FIELD,
  signFormStamp,
} from "../src/contacts/form-guard.js";
import { parseContactForm } from "../src/contacts/model.js";
import { createRetentionScheduler } from "../src/contacts/retention.js";
import { appSettings, contacts } from "../src/db/schema.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  CookieJar,
  csrfFrom,
  csrfToken,
  loginWithLink,
  nextAddress,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import {
  accepted,
  CONSENT_VERSION,
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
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
  // Bairro da lista (#176): o "Centro" é criado no beforeEach.
  neighborhoodId: null,
  reference: "",
  latitude: null,
  longitude: null,
  locationPrecision: "neighborhood",
};

/** O texto do formulário, como sempre foi mostrado (contact-v2). */
const CONSENT_TEXT =
  "Autorizo o uso do meu nome, telefone e e-mail (se informado) só para o contato sobre este imóvel. Os dados são apagados 6 meses depois do atendimento.";

const DAY = 24 * 60 * 60 * 1000;

/** Data `months` meses antes de `from`, no calendário. */
function monthsAgo(months: number, from = new Date()): Date {
  const date = new Date(from);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date;
}

/** Valores do formulário do anúncio, como o navegador envia. */
function fields(html: string): Record<string, string> {
  const value = (name: string) => html.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1];
  return {
    _csrf: csrfFrom(html),
    oferta: value("oferta") ?? "",
    origem: value("origem") ?? "",
    t: value("t") ?? "",
    termo: value("termo") ?? "",
  };
}

describe("pedidos de visita e de informação (#166)", async () => {
  const { app, db, mailer, config } = await createTestApp();
  const secret = config.AUTH_SECRET;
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

  /** Imóvel publicado à venda e para alugar; com `memberId`, essa pessoa é a responsável. */
  async function seedListing(title = house.title, memberId?: string) {
    const id = await createListing(
      db,
      { ...house, title },
      { purpose: "sale", priceCents: 48_000_000 },
    );
    await addOffer(db, id, { purpose: "rent", priceCents: 250_000 });
    const offers = (await findProperty(db, id))?.offers ?? [];
    for (const offer of offers) await publishOffer(db, id, offer.id);
    if (memberId) await setResponsibleMember(db, id, memberId);
    const sale = offers.find((offer) => offer.purpose === "sale");
    const rent = offers.find((offer) => offer.purpose === "rent");
    if (!sale || !rent) throw new Error("Ofertas não criadas.");
    return { id, sale, rent };
  }

  /** Abre o anúncio e envia o pedido; `stampAge` recua o carimbo (o mínimo é 3 s). */
  async function submit(
    listingUrl: string,
    form: Record<string, string>,
    options: { stampAge?: number; remoteAddress?: string; jar?: CookieJar } = {},
  ) {
    const jar = options.jar ?? new CookieJar();
    const page = await browse(app, jar, { url: listingUrl });
    const base = fields(page.body);
    const stamp = signFormStamp(secret, new Date(Date.now() - (options.stampAge ?? 10_000)));
    const path = new URL(listingUrl, "https://x.test").pathname;
    return browse(app, jar, {
      method: "POST",
      url: `${path}/pedido`,
      form: { ...base, t: stamp, ...form },
      remoteAddress: options.remoteAddress ?? nextAddress(),
    });
  }

  const validForm = {
    tipo: "visita",
    nome: "Ana Souza",
    telefone: "(11) 90000-0000",
    periodo: "manha",
    mensagem: "",
    consentimento: "sim",
  };

  async function allContacts() {
    return db.select().from(contacts);
  }

  describe("formulário no anúncio", () => {
    it("mostra o bloco com o consentimento, a isca, o carimbo e a origem da visita", async () => {
      const { id, sale } = await seedListing();
      const response = await app.inject({ url: `/imoveis/${id}?o=qr&finalidade=sale` });
      expect(response.statusCode).toBe(200);
      const html = response.body;
      expect(html).toContain("Quero visitar este imóvel");
      // No computador, o formulário começa recolhido em "Marcar uma visita" (#257).
      expect(html).toContain('<details class="visit">');
      expect(html).toContain(CONSENT_TEXT);
      expect(html).toContain('href="/privacidade"');
      expect(html).toContain(`name="${HONEYPOT_FIELD}"`);
      expect(html).toContain('class="hp"');
      expect(html).toContain('name="origem" value="qr"');
      expect(html).toContain(`name="oferta" value="${sale.id}"`);
      expect(html).toContain("Prefiro chamar no WhatsApp");
      expect(html).toContain('action="/imoveis/');
      // O único cookie da página é o do CSRF.
      const cookies = [response.headers["set-cookie"]].flat().filter(Boolean);
      expect(cookies).toHaveLength(1);
      expect(String(cookies[0])).toMatch(/^__Host-imobiliaria-aberta\.csrf=/);
    });

    it("leva ao formulário a origem da visita da lista do ADR-010", async () => {
      const { id } = await seedListing();
      const fromGoogle = await app.inject({
        url: `/imoveis/${id}`,
        headers: { referer: "https://www.google.com/" },
      });
      expect(fromGoogle.body).toContain('name="origem" value="google"');
      const unknown = await app.inject({ url: `/imoveis/${id}?o=desconhecida` });
      expect(unknown.body).toContain('name="origem" value="direct"');
    });

    it("grava o pedido com o período, a origem e o consentimento", async () => {
      const { id, sale } = await seedListing();
      const response = await submit(`/imoveis/${id}?o=qr&finalidade=sale`, {
        ...validForm,
        mensagem: "Posso levar meu cachorro?",
      });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe(
        `/imoveis/${id}?pedido=enviado&finalidade=sale#pedido`,
      );
      const [row, ...rest] = await allContacts();
      expect(rest).toHaveLength(0);
      expect(row).toMatchObject({
        offerId: sale.id,
        kind: "visit",
        period: "morning",
        name: "Ana Souza",
        phone: "5511900000000",
        message: "Posso levar meu cachorro?",
        origin: "qr",
        status: "new",
        consentVersion: CONSENT_VERSION,
        closedAt: null,
        anonymizedAt: null,
      });
      const sent = await app.inject({ url: `/imoveis/${id}?pedido=enviado` });
      expect(sent.body).toContain("Recebemos seu pedido");
      expect(sent.body).not.toContain('name="nome"');
    });

    it("grava a variante de informação na oferta escolhida", async () => {
      const { id, rent } = await seedListing();
      const response = await submit(`/imoveis/${id}?finalidade=rent`, {
        ...validForm,
        tipo: "informacao",
        periodo: "sabado",
      });
      expect(response.headers.location).toBe(
        `/imoveis/${id}?pedido=enviado&finalidade=rent#pedido`,
      );
      const [row] = await allContacts();
      expect(row).toMatchObject({ offerId: rent.id, kind: "info", period: "saturday" });
    });

    it("sem o consentimento marcado, não grava nada", async () => {
      const { id } = await seedListing();
      const { consentimento: _consent, ...withoutConsent } = validForm;
      const response = await submit(`/imoveis/${id}`, {
        ...withoutConsent,
        nome: 'Ana "Souza" <b>',
      });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Marque a autorização para enviarmos o pedido.");
      // O erro mantém o formulário aberto (#257).
      expect(response.body).toContain('<details class="visit" open>');
      // O que foi digitado volta escapado.
      expect(response.body).toMatch(/value="Ana (&quot;|&#34;)Souza(&quot;|&#34;) /);
      expect(response.body).not.toContain('"Souza"');
      expect(await allContacts()).toHaveLength(0);
    });

    it("recusa telefone sem DDD, nome vazio e período fora da lista", async () => {
      const { id } = await seedListing();
      const response = await submit(`/imoveis/${id}`, {
        ...validForm,
        nome: " ",
        telefone: "9000-0000",
        periodo: "madrugada",
      });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Informe um telefone com DDD");
      expect(response.body).toContain("Informe seu nome");
      expect(response.body).toContain("Escolha o melhor período.");
      expect(await allContacts()).toHaveLength(0);
      const parsed = parseContactForm({
        offerId: "x",
        kind: "visita",
        name: "Ana",
        phone: "11 90000-0000",
        email: "",
        period: "tarde",
        message: "a".repeat(501),
        consent: true,
        origin: "qr",
      });
      expect(parsed.ok).toBe(false);
    });

    it("campo isca preenchido responde como sucesso e não grava", async () => {
      const { id } = await seedListing();
      const response = await submit(`/imoveis/${id}?finalidade=rent`, {
        ...validForm,
        [HONEYPOT_FIELD]: "https://spam.test",
      });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe(
        `/imoveis/${id}?pedido=enviado&finalidade=rent#pedido`,
      );
      expect(await allContacts()).toHaveLength(0);
    });

    it("envio rápido demais, vencido ou com carimbo forjado volta com os dados e não grava", async () => {
      const { id } = await seedListing();
      for (const stampAge of [0, 25 * 60 * 60 * 1000]) {
        const response = await submit(`/imoveis/${id}`, validForm, { stampAge });
        expect(response.statusCode).toBe(400);
        expect(response.body).toContain("Confira os dados e envie de novo.");
        expect(response.body).toContain('value="Ana Souza"');
      }
      const forged = await submit(`/imoveis/${id}`, {
        ...validForm,
        t: `${Date.now() - 10_000}.${"A".repeat(43)}`,
      });
      expect(forged.statusCode).toBe(400);
      expect(checkFormStamp(secret, "lixo", new Date())).toBe(false);
      expect(
        checkFormStamp(
          "outro-segredo-0123456789abcdef0123",
          signFormStamp(secret, new Date(Date.now() - 10_000)),
          new Date(),
        ),
      ).toBe(false);
      expect(await allContacts()).toHaveLength(0);
    });

    it("exige o token CSRF", async () => {
      const { id, sale } = await seedListing();
      const response = await app.inject({
        method: "POST",
        url: `/imoveis/${id}/pedido`,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload: new URLSearchParams({
          ...validForm,
          oferta: sale.id,
          t: signFormStamp(secret, new Date(Date.now() - 10_000)),
        }).toString(),
      });
      expect(response.statusCode).toBe(403);
      expect(await allContacts()).toHaveLength(0);
    });

    it("o mesmo telefone na mesma oferta em 24 horas atualiza o pedido aberto", async () => {
      const { id } = await seedListing();
      await submit(`/imoveis/${id}`, validForm);
      await submit(`/imoveis/${id}`, { ...validForm, tipo: "informacao", periodo: "tarde" });
      const rows = await allContacts();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: "info", period: "afternoon" });
      // Depois de 24 horas, é um pedido novo.
      const later = new Date(Date.now() + 2 * DAY);
      const parsed = parseContactForm({
        offerId: rows[0]?.offerId ?? "",
        kind: "visita",
        name: "Ana Souza",
        phone: "11900000000",
        email: "",
        period: "manha",
        message: "",
        consent: true,
        origin: "direct",
      });
      if (!parsed.ok) throw new Error("Formulário inválido.");
      expect((await saveContactRequest(db, parsed.value, accepted(), later)).outcome).toBe(
        "created",
      );
    });

    it("o mesmo telefone com outro e-mail cria outro pedido e não mexe no primeiro", async () => {
      const { id } = await seedListing();
      await submit(`/imoveis/${id}`, { ...validForm, email: "ana@exemplo.test" });
      await submit(`/imoveis/${id}`, {
        ...validForm,
        nome: "Outra Pessoa",
        email: "outra@exemplo.test",
      });
      await submit(`/imoveis/${id}`, { ...validForm, nome: "Sem E-mail", email: "" });
      const rows = await allContacts();
      expect(rows).toHaveLength(3);
      expect(rows.find((row) => row.email === "ana@exemplo.test")?.name).toBe("Ana Souza");
    });

    it("limita os envios por IP", async () => {
      const { id } = await seedListing();
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 6; attempt++) {
        const response = await submit(
          `/imoveis/${id}`,
          { ...validForm, telefone: `(11) 9000${attempt}-0000` },
          { remoteAddress: "203.0.113.66" },
        );
        statuses.push(response.statusCode);
      }
      expect(statuses).toEqual([303, 303, 303, 303, 303, 429]);
      expect(await allContacts()).toHaveLength(5);
    });

    it("oferta que saiu do ar não recebe pedido", async () => {
      const { id, sale, rent } = await seedListing();
      await withdrawOffer(db, id, sale.id);
      await withdrawOffer(db, id, rent.id);
      const response = await app.inject({
        method: "POST",
        url: `/imoveis/${id}/pedido`,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload: new URLSearchParams({ oferta: sale.id }).toString(),
      });
      expect([403, 410]).toContain(response.statusCode);
      expect(await allContacts()).toHaveLength(0);
    });

    it("não registra no log o nome nem o telefone", async () => {
      const lines: string[] = [];
      const stream = new Writable({
        write(chunk, _encoding, done) {
          lines.push(String(chunk));
          done();
        },
      });
      const logged = await createTestApp({ LOG_LEVEL: "info" }, { logStream: stream });
      try {
        const { id } = await seedListing();
        const jar = new CookieJar();
        const page = await browse(logged.app, jar, { url: `/imoveis/${id}` });
        const response = await browse(logged.app, jar, {
          method: "POST",
          url: `/imoveis/${id}/pedido`,
          form: {
            ...fields(page.body),
            ...validForm,
            nome: "Nome Sentinela Log",
            telefone: "(31) 97531-8642",
            t: signFormStamp(logged.config.AUTH_SECRET, new Date(Date.now() - 10_000)),
          },
          remoteAddress: nextAddress(),
        });
        expect(response.statusCode).toBe(303);
      } finally {
        await logged.app.close();
      }
      const log = lines.join("");
      expect(log).toContain("/pedido");
      expect(log).not.toContain("Sentinela");
      expect(log).not.toContain("97531");
      expect(log).not.toContain("8642");
    });
  });

  describe("teto global por hora", async () => {
    const capped = await createTestApp({}, { contactCap: createGlobalCap(1) });
    afterAll(() => capped.app.close());

    it("atingido o teto, o formulário dá lugar ao WhatsApp", async () => {
      const { id } = await seedListing();
      const jar = new CookieJar();
      const send = async () => {
        const page = await browse(capped.app, jar, { url: `/imoveis/${id}` });
        return browse(capped.app, jar, {
          method: "POST",
          url: `/imoveis/${id}/pedido`,
          form: {
            ...fields(page.body),
            ...validForm,
            t: signFormStamp(capped.config.AUTH_SECRET, new Date(Date.now() - 10_000)),
          },
          remoteAddress: nextAddress(),
        });
      };
      expect((await send()).statusCode).toBe(303);
      const page = await capped.app.inject({ url: `/imoveis/${id}` });
      expect(page.body).toContain("Recebemos muitos pedidos pelo site nesta hora");
      expect(page.body).not.toContain('name="nome"');
      expect(page.body).toContain("Prefiro chamar no WhatsApp");
      expect(await allContacts()).toHaveLength(1);
    });
  });

  describe("painel", () => {
    /** Contato gravado direto no banco, para os testes do painel. */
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

    it("pede sessão", async () => {
      const response = await app.inject({ url: "/painel/contatos" });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toMatch(/^\/entrar(\?|$)/);
    });

    it("mostra o pedido enviado no anúncio, com o imóvel, o período e a origem", async () => {
      const { id } = await seedListing();
      await submit(`/imoveis/${id}?o=qr`, validForm);
      const [row] = await allContacts();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const list = await browse(app, jar, { url: "/painel/contatos" });
      expect(list.statusCode).toBe(200);
      expect(list.body).toContain('aria-current="page"');
      expect(list.body).toContain("Ana Souza · visita");
      expect(list.body).toContain(house.title);
      expect(list.body).toContain("Sem responsável");
      expect(list.body).toMatch(/Novos<\/span><span class="n">1</);
      const detail = await browse(app, jar, { url: `/painel/contatos/${row?.id}` });
      expect(detail.statusCode).toBe(200);
      expect(detail.body).toContain("Visita · prefere manhã");
      expect(detail.body).toContain("+55 (11) 90000-0000");
      expect(detail.body).toContain("QR Code da placa");
      expect(detail.body).toContain("https://wa.me/5511900000000?text=");
      expect(detail.body).toContain("Apagar agora");
      // O menu do painel tem o item Contatos.
      expect(detail.body).toContain('href="/painel/contatos"');
    });

    it("muda a etapa e mostra o contato na aba certa", async () => {
      const { sale } = await seedListing();
      const contactId = await seedContact(sale.id);
      const jar = await loginWithLink(app, mailer, team.assistant.email);
      const page = await browse(app, jar, { url: `/painel/contatos/${contactId}` });
      expect(page.statusCode).toBe(200);
      const response = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${contactId}/etapa`,
        form: { _csrf: await csrfToken(app, jar, "/painel/seguranca"), etapa: "talking" },
      });
      expect(response.statusCode).toBe(303);
      const talking = await browse(app, jar, { url: "/painel/contatos?situacao=conversa" });
      expect(talking.body).toContain("Ana Souza · visita");
      const fresh = await browse(app, jar, { url: "/painel/contatos" });
      expect(fresh.body).toContain("Nenhum contato nesta etapa.");
      await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${contactId}/etapa`,
        form: { _csrf: await csrfToken(app, jar, "/painel/seguranca"), etapa: "closed" },
      });
      const [row] = await db.select().from(contacts).where(eq(contacts.id, contactId));
      expect(row?.status).toBe("closed");
      expect(row?.closedAt).toBeInstanceOf(Date);
    });

    it("o corretor vê só os contatos dos próprios imóveis", async () => {
      const own = await seedListing("Casa do corretor", broker.memberId);
      const other = await seedListing("Casa de outra pessoa");
      const ownContact = await seedContact(own.sale.id, { name: "Interessado Do Corretor" });
      const otherContact = await seedContact(other.sale.id, { name: "Interessado Alheio" });
      const jar = await loginWithLink(app, mailer, broker.email);
      const list = await browse(app, jar, { url: "/painel/contatos?situacao=todos" });
      expect(list.body).toContain("Interessado Do Corretor");
      expect(list.body).toContain("Corretora Exemplo");
      expect(list.body).not.toContain("Interessado Alheio");
      // O contador do menu (#249) conta só o que ele vê.
      expect(list.body).toContain("data-new-contacts>1<");
      expect((await browse(app, jar, { url: `/painel/contatos/${ownContact}` })).statusCode).toBe(
        200,
      );
      // Alheio, inexistente e malformado: o mesmo 404.
      const hidden = await browse(app, jar, { url: `/painel/contatos/${otherContact}` });
      const missing = await browse(app, jar, { url: `/painel/contatos/${randomUUID()}` });
      const malformed = await browse(app, jar, { url: "/painel/contatos/nao-e-um-id" });
      for (const response of [hidden, missing, malformed]) {
        expect(response.statusCode).toBe(404);
        expect(response.body).toContain("Este contato não existe");
        expect(response.body).not.toContain("Interessado Alheio");
      }
      // Nem a situação nem o "Apagar agora" de um contato alheio passam.
      const csrf = await csrfToken(app, jar, "/painel/seguranca");
      for (const url of [
        `/painel/contatos/${otherContact}/etapa`,
        `/painel/contatos/${otherContact}/apagar`,
      ]) {
        const response = await browse(app, jar, {
          method: "POST",
          url,
          form: { _csrf: csrf, etapa: "closed" },
        });
        expect(response.statusCode).toBe(404);
      }
      const [row] = await db.select().from(contacts).where(eq(contacts.id, otherContact));
      expect(row).toMatchObject({ status: "new", name: "Interessado Alheio" });
      // O início também só mostra os próprios.
      const home = await browse(app, jar, { url: "/painel" });
      expect(home.body).toContain("Contatos sem resposta");
      expect(home.body).toContain("Interessado Do Corretor");
      expect(home.body).not.toContain("Interessado Alheio");
    });

    it("a aba se divide em páginas, até o contato mais antigo", async () => {
      const { sale } = await seedListing();
      const base = Date.now() - 60 * 60 * 1000;
      for (let index = 0; index <= CONTACT_PAGE_SIZE; index++) {
        const at = new Date(base + index * 1000);
        await seedContact(sale.id, { name: `Pessoa N${index}.`, createdAt: at, updatedAt: at });
      }
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const first = await browse(app, jar, { url: "/painel/contatos" });
      expect(first.body).toContain(`Pessoa N${CONTACT_PAGE_SIZE}.`);
      expect(first.body).not.toContain("Pessoa N0.");
      expect(first.body).not.toContain("Feche ou marque");
      expect(first.body).toContain('href="/painel/contatos?pagina=2"');
      for (const url of ["/painel/contatos?pagina=2", "/painel/contatos?pagina=99"]) {
        const last = await browse(app, jar, { url });
        expect(last.body).toContain("Pessoa N0.");
        expect(last.body).not.toContain("Pessoa N1.");
        expect(last.body).toContain("2 de 2");
      }
      const all = await browse(app, jar, { url: "/painel/contatos?situacao=todos" });
      expect(all.body).toMatch(/href="\/painel\/contatos\?situacao=todos&(amp;|#38;)?pagina=2"/);
    });

    describe("busca", () => {
      async function search(jar: CookieJar, termo: string) {
        const page = await browse(app, jar, { url: "/painel/contatos" });
        const response = await browse(app, jar, {
          method: "POST",
          url: "/painel/contatos/busca",
          form: { _csrf: csrfFrom(page.body), termo },
        });
        expect(response.statusCode).toBe(303);
        const location = response.headers.location as string;
        return { location, body: (await browse(app, jar, { url: location })).body };
      }

      it("acha por nome, sem acento, e por telefone, em todas as etapas", async () => {
        const { sale } = await seedListing();
        await seedContact(sale.id, { name: "João Modelo Alves", phone: "5573999990011" });
        await seedContact(sale.id, {
          name: "Rita 100% Modelo",
          phone: "5573999990022",
          status: "closed",
          closedAt: new Date(),
        });
        const jar = await loginWithLink(app, mailer, team.assistant.email);
        for (const [termo, joao, rita] of [
          ["joao alves", true, false],
          ["modelo", true, true],
          ["(73) 99999-0022", false, true],
          ["073 99999-0011", true, false],
          ["0022", false, true],
          ["rita 100%", false, true],
          ["j%o", false, false],
          ["_", false, false],
          ["ninguém", false, false],
        ] as const) {
          const { body } = await search(jar, termo);
          expect(body.includes("João Modelo Alves"), termo).toBe(joao);
          expect(body.includes("Rita 100% Modelo"), termo).toBe(rita);
        }
        expect((await search(jar, "   ")).location).toBe("/painel/contatos");
      });

      it("o termo não aparece na URL e só abre para quem buscou", async () => {
        const { sale } = await seedListing();
        await seedContact(sale.id, { name: "Joana Modelo" });
        const jar = await loginWithLink(app, mailer, team.owner.email);
        const { location, body } = await search(jar, "joana");
        expect(location).toMatch(/^\/painel\/contatos\?busca=[\w-]+$/);
        expect(location).not.toContain("joana");
        expect(location).not.toContain(Buffer.from("joana").toString("base64url"));
        expect(body).toContain('value="joana"');
        const other = await loginWithLink(app, mailer, team.assistant.email);
        for (const url of [location, "/painel/contatos?busca=adulterado"]) {
          const page = await browse(app, other, { url });
          expect(page.statusCode).toBe(200);
          expect(page.body).not.toContain('value="joana"');
        }
      });

      it("o corretor não acha contato alheio; sem sessão ou sem CSRF, não há busca", async () => {
        const broker = await seedBroker(db, "Beto Corretor", "beto@exemplo.test", "5573999991009");
        const { sale } = await seedListing();
        await seedContact(sale.id, { name: "Interessado Alheio", phone: "5573999990033" });
        const jar = await loginWithLink(app, mailer, broker.email);
        for (const termo of ["interessado", "5573999990033"]) {
          const { body } = await search(jar, termo);
          expect(body).not.toContain("Interessado Alheio");
          expect(body).toContain("Nenhum contato encontrado");
        }
        const form = { termo: "interessado" };
        const url = "/painel/contatos/busca";
        expect((await browse(app, jar, { method: "POST", url, form })).statusCode).toBe(403);
        const anonymous = await app.inject({
          method: "POST",
          url,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          payload: "termo=interessado",
        });
        expect(anonymous.headers.location ?? "").not.toContain("busca=");
        expect(anonymous.statusCode).toBe(401);
      });
    });

    it("Apagar agora pede confirmação e anonimiza o contato", async () => {
      const { sale } = await seedListing();
      const contactId = await seedContact(sale.id, { message: "Mensagem a apagar" });
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const confirm = await browse(app, jar, { url: `/painel/contatos/${contactId}/apagar` });
      expect(confirm.statusCode).toBe(200);
      expect(confirm.body).toContain("Apagar este contato?");
      const response = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${contactId}/apagar`,
        form: { _csrf: csrfFrom(confirm.body) },
      });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe("/painel/contatos?aviso=apagado");
      const [row] = await db.select().from(contacts).where(eq(contacts.id, contactId));
      expect(row).toMatchObject({
        name: null,
        phone: null,
        message: null,
        status: "lost",
        lostReason: "no_reply",
        offerId: sale.id,
        kind: "visit",
        origin: "qr",
      });
      expect(row?.anonymizedAt).toBeInstanceOf(Date);
      // Só o dia fica: meia-noite de Brasília, sem hora.
      expect(row?.createdAt && dateToBrasilia(row.createdAt).time).toBe("00:00");
      const list = await browse(app, jar, { url: "/painel/contatos?situacao=todos" });
      expect(list.body).not.toContain("Ana Souza");
      expect((await browse(app, jar, { url: `/painel/contatos/${contactId}` })).statusCode).toBe(
        404,
      );
    });

    it("mostra os contatos novos nas pendências do início", async () => {
      const { sale } = await seedListing();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const empty = await browse(app, jar, { url: "/painel" });
      expect(empty.body).not.toContain("Contatos sem resposta");
      const contactId = await seedContact(sale.id, { name: "Carlos Pereira", kind: "info" });
      const home = await browse(app, jar, { url: "/painel" });
      expect(home.body).toContain("Contatos sem resposta");
      expect(home.body).toContain("Carlos Pereira · informação");
      expect(home.body).toContain(`href="/painel/contatos/${contactId}"`);
      await db.update(contacts).set({ status: "talking" }).where(eq(contacts.id, contactId));
      const answered = await browse(app, jar, { url: "/painel" });
      expect(answered.body).not.toContain("Contatos sem resposta");
    });
  });

  describe("prazo de guarda (relógio controlado)", () => {
    async function insert(overrides: Partial<typeof contacts.$inferInsert>) {
      const { sale } = await seedListing(`Casa ${randomUUID().slice(0, 6)}`);
      const id = randomUUID();
      await db.insert(contacts).values({
        id,
        offerId: sale.id,
        kind: "visit",
        period: "afternoon",
        name: "Pessoa Exemplo",
        phone: "5511900000000",
        message: "Texto livre",
        origin: "direct",
        status: "new",
        consentVersion: CONSENT_VERSION,
        consentAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides,
      });
      return id;
    }

    async function row(id: string) {
      const [found] = await db.select().from(contacts).where(eq(contacts.id, id));
      return found;
    }

    it("conta 6 meses no calendário, sem encurtar o prazo nos meses curtos", () => {
      const at = (iso: string) => retentionCutoff(new Date(iso)).toISOString();
      expect(at("2026-12-02T15:30:00.000Z")).toBe("2026-06-02T15:30:00.000Z");
      expect(at("2026-08-31T12:00:00.000Z")).toBe("2026-02-28T12:00:00.000Z");
      expect(at("2028-08-31T12:00:00.000Z")).toBe("2028-02-29T12:00:00.000Z");
      expect(at("2026-03-31T00:00:00.000Z")).toBe("2025-09-30T00:00:00.000Z");
      expect(at("2026-01-15T08:00:00.000Z")).toBe("2025-07-15T08:00:00.000Z");
    });

    it("apaga o encerrado há mais de 6 meses e o aberto sem alteração há 6 meses", async () => {
      const now = new Date();
      const oldClosed = await insert({
        status: "closed",
        createdAt: monthsAgo(8, now),
        updatedAt: monthsAgo(7, now),
        closedAt: monthsAgo(7, now),
      });
      const recentClosed = await insert({
        status: "closed",
        createdAt: monthsAgo(6, now),
        updatedAt: monthsAgo(5, now),
        closedAt: monthsAgo(5, now),
      });
      const forgotten = await insert({
        status: "talking",
        createdAt: monthsAgo(9, now),
        updatedAt: new Date(monthsAgo(6, now).getTime() - DAY),
      });
      const active = await insert({ status: "talking", createdAt: monthsAgo(9, now) });

      // Antes da limpeza, o painel já esconde o vencido.
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const list = await browse(app, jar, { url: "/painel/contatos?situacao=todos" });
      expect(list.body.match(/Pessoa Exemplo/g)).toHaveLength(2);
      expect((await browse(app, jar, { url: `/painel/contatos/${oldClosed}` })).statusCode).toBe(
        404,
      );

      expect(await purgeExpiredContacts(db, now)).toBe(2);
      expect(await row(oldClosed)).toMatchObject({ name: null, phone: null, message: null });
      expect(await row(forgotten)).toMatchObject({
        name: null,
        status: "lost",
        lostReason: "no_reply",
      });
      expect((await row(forgotten))?.closedAt).toBeInstanceOf(Date);
      expect(await row(recentClosed)).toMatchObject({ name: "Pessoa Exemplo" });
      expect(await row(active)).toMatchObject({ name: "Pessoa Exemplo" });
      // Idempotente.
      expect(await purgeExpiredContacts(db, now)).toBe(0);
      // Um mês depois, o encerrado há 5 meses vence.
      const later = new Date(now.getTime() + 32 * DAY);
      expect(await purgeExpiredContacts(db, later)).toBe(1);
      expect(await row(recentClosed)).toMatchObject({ name: null });
    });

    it("roda no máximo uma vez por hora quando disparada por requisição", async () => {
      let clock = new Date();
      const scheduler = createRetentionScheduler({ db, log: app.log, clock: () => clock });
      const first = await insert({ status: "closed", closedAt: monthsAgo(7, clock) });
      scheduler.maybeRun();
      await scheduler.run();
      expect(await row(first)).toMatchObject({ name: null });
      const second = await insert({ status: "closed", closedAt: monthsAgo(7, clock) });
      clock = new Date(clock.getTime() + 30 * 60 * 1000);
      scheduler.maybeRun();
      // Ainda dentro da hora: nada rodou.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(await row(second)).toMatchObject({ name: "Pessoa Exemplo" });
      clock = new Date(clock.getTime() + 31 * 60 * 1000);
      scheduler.maybeRun();
      await scheduler.run();
      expect(await row(second)).toMatchObject({ name: null });
    });

    it("a aplicação dispara a limpeza depois de uma requisição", async () => {
      const withRetention = await createTestApp({}, { retention: true });
      try {
        const id = await insert({ status: "closed", closedAt: monthsAgo(7) });
        await withRetention.app.inject({ url: "/saude" });
        // Espera a limpeza que a requisição disparou.
        for (let attempt = 0; attempt < 50 && (await row(id))?.name !== null; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(await row(id)).toMatchObject({ name: null });
      } finally {
        await withRetention.app.close();
      }
    });
  });

  describe("aviso de privacidade e teste-sentinela", () => {
    it("publica /privacidade com o controlador, o prazo e os canais", async () => {
      const response = await app.inject({ url: "/privacidade" });
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain("Como cuidamos dos seus dados");
      expect(response.body).toContain("Imobiliária Exemplo");
      expect(response.body).toContain("6 meses depois do encerramento");
      expect(response.body).toContain("art. 7º, I");
      expect(response.body).toContain("https://wa.me/5573999990000");
      const home = await app.inject({ url: "/" });
      expect(home.body).toContain('href="/privacidade"');
    });

    it("nenhuma resposta pública mostra os dados do interessado", async () => {
      const { id, sale } = await seedListing();
      const marker = "Sentinela166";
      await db.insert(contacts).values({
        id: randomUUID(),
        offerId: sale.id,
        kind: "visit",
        period: "morning",
        name: `Nome ${marker}`,
        phone: "5511987654321",
        message: `Mensagem ${marker}`,
        origin: "qr",
        status: "new",
        consentVersion: CONSENT_VERSION,
        consentAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const urls = [
        "/",
        "/?local=Centro",
        `/imoveis/${id}`,
        `/imoveis/${id}?pedido=enviado`,
        `/imoveis/${id}/fotos`,
        `/i/${id.slice(0, 8)}?o=wa`,
        "/privacidade",
        "/sobre",
        "/equipe",
        "/contato",
      ];
      for (const url of urls) {
        const response = await app.inject({ url });
        expect(response.body, url).not.toContain(marker);
        expect(response.body, url).not.toContain("987654321");
      }
    });
  });
});
