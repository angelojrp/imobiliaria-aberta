import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  findPublicListing,
  publishOffer,
  setOfferAvailability,
  setResponsibleMember,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import type { OfferPurpose, PropertyType } from "../src/catalog/model.js";
import { findSimilarListings, SIMILAR_LIMIT } from "../src/catalog/similar.js";
import { createBackgroundTasks } from "../src/contacts/background.js";
import {
  claimConfirmation,
  eraseContact,
  purgeExpiredContacts,
  saveContactRequest,
} from "../src/contacts/contacts.js";
import { signFormStamp } from "../src/contacts/form-guard.js";
import { signLinkToken, verifyLinkToken } from "../src/contacts/link-token.js";
import { parseContactForm } from "../src/contacts/model.js";
import { appSettings, contacts } from "../src/db/schema.js";
import {
  DEFAULT_REPLY_DEADLINE,
  identityRows,
  parseSiteProfile,
  SITE_KEYS,
} from "../src/site/settings.js";
import {
  browse,
  CookieJar,
  csrfFrom,
  loginWithLink,
  nextAddress,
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

const EMAIL = "ana.souza@exemplo.test";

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

/** O texto do formulário, como sempre foi mostrado (contact-v2). */
const CONSENT_TEXT =
  "Autorizo o uso do meu nome, telefone e e-mail (se informado) só para o contato sobre este imóvel. Os dados são apagados 6 meses depois do atendimento.";

describe("confirmação do pedido por e-mail (#167)", async () => {
  const { app, db, mailer, config } = await createTestApp();
  const secret = config.AUTH_SECRET;
  let team: SeededUsers;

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
  });

  /** Imóvel publicado (venda e aluguel); com `memberId`, essa pessoa é a responsável. */
  async function seedListing(
    options: {
      title?: string;
      type?: PropertyType;
      purpose?: OfferPurpose;
      priceCents?: number;
      memberId?: string;
      publish?: boolean;
    } = {},
  ) {
    const purpose = options.purpose ?? "sale";
    const id = await createListing(
      db,
      { ...house, title: options.title ?? house.title, type: options.type ?? "house" },
      { purpose, priceCents: options.priceCents ?? 48_000_000 },
    );
    if (purpose === "sale") await addOffer(db, id, { purpose: "rent", priceCents: 250_000 });
    const offers = (await findProperty(db, id))?.offers ?? [];
    if (options.publish !== false) {
      for (const offer of offers) await publishOffer(db, id, offer.id);
    }
    if (options.memberId) await setResponsibleMember(db, id, options.memberId);
    const offer = offers.find((item) => item.purpose === purpose);
    if (!offer) throw new Error("Oferta não criada.");
    return { id, offer, offers };
  }

  async function submit(
    id: string,
    form: Record<string, string>,
    options: { remoteAddress?: string } = {},
  ) {
    const jar = new CookieJar();
    const page = await browse(app, jar, { url: `/imoveis/${id}?finalidade=sale` });
    const base = fields(page.body);
    const stamp = signFormStamp(secret, new Date(Date.now() - 10_000));
    return browse(app, jar, {
      method: "POST",
      url: `/imoveis/${id}/pedido`,
      form: { ...base, t: stamp, ...form },
      remoteAddress: options.remoteAddress ?? nextAddress(),
    });
  }

  const validForm = {
    tipo: "visita",
    nome: "Ana Souza",
    telefone: "(11) 90000-0000",
    email: EMAIL,
    periodo: "manha",
    mensagem: "",
    consentimento: "sim",
  };

  /** Mensagens ao interessado: sem o aviso de contato novo a quem atende (#232). */
  const confirmations = () =>
    mailer.messages.filter((message) => !message.subject.startsWith("Novo pedido"));

  async function allContacts() {
    return db.select().from(contacts);
  }

  /** Link "Apagar meus dados" do último e-mail, como caminho e querystring. */
  function eraseUrlOf(text: string): string {
    const match = text.match(/https?:\/\/\S*\/privacidade\/apagar\?\S+/);
    if (!match) throw new Error("E-mail sem o link de apagar.");
    const url = new URL(match[0]);
    return `${url.pathname}${url.search}`;
  }

  describe("formulário", () => {
    it("tem o campo de e-mail opcional e o consentimento com o e-mail", async () => {
      const { id } = await seedListing();
      const html = (await app.inject({ url: `/imoveis/${id}` })).body;
      expect(html).toContain('name="email"');
      expect(html).toContain("E-mail (opcional)");
      expect(html).toContain('type="email"');
      expect(html).not.toMatch(/name="email"[^>]*required/);
      expect(html).toContain(CONSENT_TEXT);
      expect(CONSENT_TEXT).toContain("e-mail");
      expect(CONSENT_VERSION).toBe("contact-v2");
    });

    it("confere o e-mail: inválido volta com a mensagem e nada é gravado", async () => {
      const { id } = await seedListing();
      const response = await submit(id, { ...validForm, email: "ana@" });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Informe um e-mail válido");
      expect(await allContacts()).toHaveLength(0);
      expect(confirmations()).toHaveLength(0);
      const parsed = parseContactForm({
        offerId: "x",
        kind: "visita",
        name: "Ana",
        phone: "11900000000",
        email: "  Ana@EXEMPLO.Test ",
        period: "tarde",
        message: "",
        consent: true,
        origin: "direct",
      });
      expect(parsed.ok && parsed.value.email).toBe("Ana@exemplo.test");
    });
  });

  describe("e-mail enviado", () => {
    it("confirma na hora com o corretor, o prazo, o período e a marca do site", async () => {
      const broker = await seedBroker(db, "Corretora Exemplo", "c@imobiliaria-exemplo.test");
      const { id, offer } = await seedListing({ memberId: broker.memberId });
      await db
        .insert(appSettings)
        .values({ key: SITE_KEYS.replyDeadline, value: "até amanhã às 12h" });
      const response = await submit(id, validForm);
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toContain("pedido=enviado-email");
      await app.backgroundTasks.settled();

      expect(confirmations()).toHaveLength(1);
      const message = confirmations()[0];
      if (!message?.html) throw new Error("E-mail sem HTML.");
      expect(message.to).toBe(EMAIL);
      expect(message.subject).toBe(`Recebemos seu pedido de visita · ${house.title}`);
      for (const body of [message.text, message.html]) {
        expect(body).toContain("Corretora Exemplo");
        expect(body).toContain("+55 (73) 99999-1001");
        expect(body).toContain("até amanhã às 12h");
        expect(body).toContain("Manhã");
        expect(body).toContain(house.title);
        expect(body).toContain("Centro, Porto Seguro – BA");
        expect(body).toContain("Apagar meus dados");
        expect(body).toContain("/privacidade");
      }
      expect(message.html).toContain("Falar agora no WhatsApp");
      expect(message.html).toContain("https://wa.me/5573999991001");
      expect(message.html).toContain("#1f5f8b");
      expect(message.html).toContain("Imobiliária Exemplo");
      expect(message.text).toContain("mensagem automática");
      expect(message.text).toContain("não foi escrita por uma pessoa");
      expect(message.text).toContain("Falar agora no WhatsApp: https://wa.me/");
      expect(message.html).toContain(
        `https://imobiliaria-exemplo.test/imoveis/${id}?finalidade=sale`,
      );

      const [row] = await allContacts();
      expect(row).toMatchObject({
        email: EMAIL,
        consentVersion: "contact-v2",
        offerId: offer.id,
      });
      expect(row?.confirmationSentAt).not.toBeNull();
    });

    it("sem corretor responsável, quem retorna é o site, com o prazo padrão", async () => {
      const { id } = await seedListing();
      await submit(id, { ...validForm, tipo: "informacao", periodo: "sabado" });
      await app.backgroundTasks.settled();
      const message = confirmations()[0];
      expect(message?.subject).toBe(`Recebemos seu pedido de informações · ${house.title}`);
      expect(message?.text).toContain("Quem retorna: Imobiliária Exemplo, pelo telefone +55 (73)");
      expect(message?.text).toContain(`Retorno previsto: ${DEFAULT_REPLY_DEADLINE}`);
      expect(message?.text).toContain("Melhor período para o retorno: Sábado");
    });

    it("mostra até três imóveis parecidos: mesma finalidade e tipo, preço próximo, disponíveis", async () => {
      const { id } = await seedListing({ priceCents: 48_000_000 });
      await seedListing({ title: "Casa parecida 1", priceCents: 47_000_000 });
      await seedListing({ title: "Casa parecida 2", priceCents: 50_000_000 });
      await seedListing({ title: "Casa parecida 3", priceCents: 44_000_000 });
      await seedListing({ title: "Casa parecida 4 (a mais distante)", priceCents: 62_000_000 });
      await seedListing({ title: "Casa cara demais", priceCents: 90_000_000 });
      await seedListing({ title: "Apartamento parecido", type: "apartment" });
      await seedListing({ title: "Casa em rascunho", publish: false });
      const retired = await seedListing({ title: "Casa retirada", priceCents: 48_100_000 });
      await withdrawOffer(db, retired.id, retired.offer.id);
      const taken = await seedListing({ title: "Casa indisponível", priceCents: 48_200_000 });
      await setOfferAvailability(db, taken.id, taken.offer.id, false);
      await seedListing({ title: "Casa só para alugar", purpose: "rent", priceCents: 48_000_000 });

      await submit(id, validForm);
      await app.backgroundTasks.settled();
      const message = confirmations()[0];
      const text = message?.text ?? "";
      expect(text).toContain("Imóveis parecidos");
      for (const title of ["Casa parecida 1", "Casa parecida 2", "Casa parecida 3"]) {
        expect(text, title).toContain(title);
        expect(message?.html, title).toContain(title);
      }
      for (const title of [
        "Casa parecida 4",
        "Casa cara demais",
        "Apartamento parecido",
        "Casa em rascunho",
        "Casa retirada",
        "Casa indisponível",
        "Casa só para alugar",
      ]) {
        expect(text, title).not.toContain(title);
      }
      // O imóvel do pedido aparece uma vez como cartão, não como parecido.
      expect(text.match(new RegExp(house.title, "g"))).toHaveLength(2);
    });

    it("sem parecidos, o e-mail sai sem a seção", async () => {
      const { id } = await seedListing();
      await submit(id, validForm);
      await app.backgroundTasks.settled();
      expect(confirmations()[0]?.text).not.toContain("Imóveis parecidos");
      expect(confirmations()[0]?.html).not.toContain("Imóveis parecidos");
    });

    it("escapa no HTML o que veio do formulário", async () => {
      const { id } = await seedListing();
      await submit(id, { ...validForm, nome: '<img src=x onerror="alert(1)">' });
      await app.backgroundTasks.settled();
      const html = confirmations()[0]?.html ?? "";
      expect(html).not.toContain("<img src=x");
      expect(html).toContain("&lt;img");
    });

    it("o mesmo endereço recebe uma confirmação a cada 24 horas", async () => {
      const { id } = await seedListing();
      await submit(id, validForm);
      await submit(id, { ...validForm, telefone: "(11) 91111-1111" });
      await submit(id, validForm);
      await app.backgroundTasks.settled();
      expect(await allContacts()).toHaveLength(2);
      expect(confirmations()).toHaveLength(1);
      // Outro endereço recebe a dele.
      await submit(id, { ...validForm, telefone: "(11) 92222-2222", email: "outra@exemplo.test" });
      await app.backgroundTasks.settled();
      expect(confirmations().map((message) => message.to)).toEqual([EMAIL, "outra@exemplo.test"]);
    });

    it("duas reservas ao mesmo tempo para o mesmo endereço: só uma passa", async () => {
      const { offer } = await seedListing();
      const request = (phone: string) => {
        const parsed = parseContactForm({
          offerId: offer.id,
          kind: "visita",
          name: "Ana Souza",
          phone,
          email: EMAIL,
          period: "manha",
          message: "",
          consent: true,
          origin: "direct",
        });
        if (!parsed.ok) throw new Error("Formulário inválido.");
        return parsed.value;
      };
      const first = await saveContactRequest(db, request("11900000001"), accepted());
      const second = await saveContactRequest(db, request("11900000002"), accepted());
      const claims = await Promise.all([
        claimConfirmation(db, first.id),
        claimConfirmation(db, second.id),
      ]);
      expect(claims.filter((email) => email !== null)).toEqual([EMAIL]);
    });

    it("o isca preenchido não grava nem envia", async () => {
      const { id } = await seedListing();
      await submit(id, { ...validForm, site: "http://spam.test" });
      await app.backgroundTasks.settled();
      expect(await allContacts()).toHaveLength(0);
      expect(confirmations()).toHaveLength(0);
    });
  });

  describe("sem e-mail ou sem envio configurado", () => {
    it("sem e-mail informado, o pedido é gravado e nada é enviado", async () => {
      const { id } = await seedListing();
      const response = await submit(id, { ...validForm, email: "" });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toContain("pedido=enviado");
      expect(response.headers.location).not.toContain("enviado-email");
      await app.backgroundTasks.settled();
      expect(confirmations()).toHaveLength(0);
      expect(await allContacts()).toMatchObject([{ email: null, confirmationSentAt: null }]);
      const page = await app.inject({ url: response.headers.location as string });
      expect(page.body).toContain("Recebemos seu pedido");
      expect(page.body).not.toContain("Enviamos uma confirmação");
    });

    it("sem e-mail de envio configurado, o pedido é gravado sem erro e nada é enviado", async () => {
      const unconfigured = await createTestApp({}, { emailConfigured: false });
      try {
        const { id } = await seedListing();
        const jar = new CookieJar();
        const page = await browse(unconfigured.app, jar, { url: `/imoveis/${id}` });
        const response = await browse(unconfigured.app, jar, {
          method: "POST",
          url: `/imoveis/${id}/pedido`,
          form: {
            ...fields(page.body),
            t: signFormStamp(secret, new Date(Date.now() - 10_000)),
            ...validForm,
          },
          remoteAddress: nextAddress(),
        });
        expect(response.statusCode).toBe(303);
        expect(response.headers.location).toMatch(/pedido=enviado(&|#)/);
        await unconfigured.app.backgroundTasks.settled();
        expect(unconfigured.mailer.messages).toHaveLength(0);
        const rows = await allContacts();
        expect(rows).toHaveLength(1);
        // O e-mail fica guardado (o consentimento foi dado), sem confirmação enviada.
        expect(rows[0]).toMatchObject({ email: EMAIL, confirmationSentAt: null });
      } finally {
        await unconfigured.app.close();
      }
    });

    it("falha no envio: o pedido fica gravado, a reserva volta e o log não traz dados", async () => {
      const lines: string[] = [];
      const stream = new Writable({
        write(chunk, _encoding, done) {
          lines.push(String(chunk));
          done();
        },
      });
      const failing = await createTestApp({ LOG_LEVEL: "warn" }, { logStream: stream });
      failing.mailer.send = async (message) => {
        throw Object.assign(new Error(`recusado para ${message.to}`), { code: "ECONNECTION" });
      };
      try {
        const { id } = await seedListing();
        const jar = new CookieJar();
        const page = await browse(failing.app, jar, { url: `/imoveis/${id}` });
        const response = await browse(failing.app, jar, {
          method: "POST",
          url: `/imoveis/${id}/pedido`,
          form: {
            ...fields(page.body),
            t: signFormStamp(secret, new Date(Date.now() - 10_000)),
            ...validForm,
          },
          remoteAddress: nextAddress(),
        });
        expect(response.statusCode).toBe(303);
        await failing.app.backgroundTasks.settled();
        const [row] = await allContacts();
        expect(row).toMatchObject({ email: EMAIL, confirmationSentAt: null });
        const log = lines.join("");
        expect(log).toContain("confirmação do pedido não enviada");
        expect(log).toContain("ECONNECTION");
        expect(log).not.toContain(EMAIL);
        expect(log).not.toContain("Ana");
        expect(log).not.toContain("apagar?");
      } finally {
        await failing.app.close();
      }
    });
  });

  describe("Apagar meus dados", () => {
    async function sendRequest() {
      const { id } = await seedListing();
      await submit(id, validForm);
      await app.backgroundTasks.settled();
      const message = confirmations().at(-1);
      if (!message) throw new Error("E-mail não enviado.");
      return { listingId: id, link: eraseUrlOf(message.text), htmlLink: message.html ?? "" };
    }

    it("o GET só mostra a confirmação, sem dado pessoal, com noindex e sem cache", async () => {
      const { link } = await sendRequest();
      const response = await app.inject({ url: link });
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain("Apagar meus dados");
      expect(response.body).not.toContain("Ana");
      expect(response.body).not.toContain(EMAIL);
      expect(response.body).not.toContain("(11) 90000");
      expect(response.body).not.toContain("5511900000000");
      expect(response.headers["x-robots-tag"]).toBe("noindex");
      expect(response.headers["cache-control"]).toBe("no-store");
      // Visitar o link (leitor automático de e-mail) não apaga nada.
      const [row] = await allContacts();
      expect(row?.name).toBe("Ana Souza");
      expect(row?.email).toBe(EMAIL);
    });

    it("o link do HTML é o mesmo do texto", async () => {
      const { link, htmlLink } = await sendRequest();
      expect(htmlLink.replaceAll("&amp;", "&")).toContain(link);
    });

    it("o POST apaga o contato sem login e o mesmo link não funciona uma segunda vez", async () => {
      const { link } = await sendRequest();
      const jar = new CookieJar();
      const page = await browse(app, jar, { url: link });
      const response = await browse(app, jar, {
        method: "POST",
        url: link,
        form: { _csrf: csrfFrom(page.body) },
        remoteAddress: nextAddress(),
      });
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain("Dados apagados");
      const [row] = await allContacts();
      expect(row).toMatchObject({
        name: null,
        phone: null,
        email: null,
        message: null,
        confirmationSentAt: null,
        status: "lost",
        lostReason: "no_reply",
      });
      expect(row?.anonymizedAt).not.toBeNull();
      // Segunda vez: GET e POST caem na página neutra, igual à de um link inválido.
      const again = await browse(app, jar, { url: link });
      expect(again.statusCode).toBe(404);
      expect(again.body).toContain("Não encontramos dados para este link");
      const second = await browse(app, jar, {
        method: "POST",
        url: link,
        form: { _csrf: csrfFrom(page.body) },
        remoteAddress: nextAddress(),
      });
      expect(second.statusCode).toBe(404);
      expect(second.body).toContain("Não encontramos dados para este link");
    });

    it("link adulterado, de outro contato ou sem token cai na página neutra", async () => {
      const first = await sendRequest();
      const { id } = await seedListing({ title: "Outro imóvel" });
      await submit(id, { ...validForm, telefone: "(11) 95555-5555", email: "outra@exemplo.test" });
      await app.backgroundTasks.settled();
      const second = eraseUrlOf(confirmations().at(-1)?.text ?? "");
      const [c1, t1] = [
        new URL(first.link, "https://x.test").searchParams.get("c") ?? "",
        new URL(first.link, "https://x.test").searchParams.get("t") ?? "",
      ];
      const t2 = new URL(second, "https://x.test").searchParams.get("t") ?? "";
      const neutral = "Não encontramos dados para este link";
      for (const url of [
        `/privacidade/apagar?c=${c1}&t=${t2}`,
        `/privacidade/apagar?c=${c1}&t=${t1.slice(0, -2)}xx`,
        `/privacidade/apagar?c=${c1}`,
        `/privacidade/apagar?t=${t1}`,
        "/privacidade/apagar",
        `/privacidade/apagar?c=${randomUUID()}&t=${t1}`,
      ]) {
        const response = await app.inject({ url });
        expect(response.statusCode, url).toBe(404);
        expect(response.body, url).toContain(neutral);
      }
      expect(await allContacts()).toHaveLength(2);
      expect((await allContacts()).every((row) => row.name !== null)).toBe(true);
    });

    it("o POST exige o CSRF", async () => {
      const { link } = await sendRequest();
      const response = await app.inject({
        method: "POST",
        url: link,
        remoteAddress: nextAddress(),
      });
      expect(response.statusCode).toBe(403);
      expect((await allContacts())[0]?.name).toBe("Ana Souza");
    });

    it("o token serve só para apagar contato", () => {
      const token = signLinkToken(secret, "contact-erase", "abc");
      expect(verifyLinkToken(secret, "contact-erase", "abc", token)).toBe(true);
      expect(verifyLinkToken(secret, "contact-erase", "abd", token)).toBe(false);
      expect(
        verifyLinkToken("outro-segredo-0123456789abcdef0123456789", "contact-erase", "abc", token),
      ).toBe(false);
      expect(verifyLinkToken(secret, "contact-erase", "abc", "")).toBe(false);
    });

    it("limita as tentativas por IP", async () => {
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 25; attempt++) {
        const response = await app.inject({
          url: "/privacidade/apagar?c=x&t=y",
          remoteAddress: "203.0.113.77",
        });
        statuses.push(response.statusCode);
      }
      expect(statuses).toContain(429);
    });
  });

  describe("dados guardados", () => {
    it("apagar pelo painel, pelo prazo ou pelo link tira o e-mail e a marca do envio", async () => {
      const { id, offer } = await seedListing();
      await submit(id, validForm);
      await app.backgroundTasks.settled();
      const [row] = await allContacts();
      if (!row) throw new Error("Contato não gravado.");
      await eraseContact(db, row.id);
      expect((await allContacts())[0]).toMatchObject({ email: null, confirmationSentAt: null });

      const old = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);
      const stale = randomUUID();
      await db.insert(contacts).values({
        id: stale,
        offerId: offer.id,
        kind: "visit",
        period: "morning",
        name: "Bia",
        phone: "5511911112222",
        email: "bia@exemplo.test",
        origin: "direct",
        status: "talking",
        consentVersion: CONSENT_VERSION,
        consentAt: old,
        createdAt: old,
        updatedAt: old,
        confirmationSentAt: old,
      });
      expect(await purgeExpiredContacts(db)).toBe(1);
      const [purged] = await db.select().from(contacts).where(eq(contacts.id, stale));
      expect(purged).toMatchObject({ email: null, name: null, confirmationSentAt: null });
    });

    it("o painel mostra o e-mail do interessado a quem vê o contato", async () => {
      const { id } = await seedListing();
      await submit(id, validForm);
      await app.backgroundTasks.settled();
      const [row] = await allContacts();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const detail = await browse(app, jar, { url: `/painel/contatos/${row?.id}` });
      expect(detail.statusCode).toBe(200);
      expect(detail.body).toContain(`mailto:${EMAIL}`);
    });
  });

  describe("parecidos, prazo e e-mail de envio", () => {
    it("findSimilarListings respeita o limite e ordena pelo preço mais próximo", async () => {
      const { id } = await seedListing({ priceCents: 100_000_00 });
      for (const [index, price] of [135, 70, 96, 105, 120].entries()) {
        await seedListing({ title: `Parecida ${index}`, priceCents: price * 100_000 });
      }
      const listing = await findPublicListing(db, id, "sale");
      if (!listing || listing === "gone") throw new Error("Imóvel não encontrado.");
      const similar = await findSimilarListings(db, listing);
      expect(similar).toHaveLength(SIMILAR_LIMIT);
      expect(similar.map((item) => item.property.title)).toEqual([
        "Parecida 2",
        "Parecida 3",
        "Parecida 4",
      ]);
      expect(similar.every((item) => item.id !== id)).toBe(true);
    });

    it("o dono configura o prazo de retorno, com limite de tamanho", () => {
      const base = {
        name: "Imobiliária Exemplo",
        cities: "Cidade Exemplo",
        color: "#1f5f8b",
        whatsapp: "",
        instagram: "",
        facebook: "",
        youtube: "",
      };
      const ok = parseSiteProfile({ ...base, replyDeadline: "  até amanhã   às 12h " });
      expect(ok.ok && ok.profile.replyDeadline).toBe("até amanhã às 12h");
      const empty = parseSiteProfile({ ...base, replyDeadline: "" });
      expect(empty.ok && empty.profile.replyDeadline).toBeUndefined();
      const long = parseSiteProfile({ ...base, replyDeadline: "a".repeat(81) });
      expect(long.ok).toBe(false);
    });

    it("as tarefas em segundo plano esperam e não propagam o erro", async () => {
      const tasks = createBackgroundTasks();
      let done = false;
      tasks.run(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        done = true;
      });
      tasks.run(async () => {
        throw new Error("falha");
      });
      await tasks.settled();
      expect(done).toBe(true);
    });
  });

  describe("teste-sentinela", () => {
    it("nenhuma resposta pública mostra o e-mail do interessado", async () => {
      const { id, offer } = await seedListing();
      const marker = "Sentinela167";
      const contactId = randomUUID();
      await db.insert(contacts).values({
        id: contactId,
        offerId: offer.id,
        kind: "visit",
        period: "morning",
        name: `Nome ${marker}`,
        phone: "5511987654321",
        email: `${marker.toLowerCase()}@exemplo.test`,
        message: `Mensagem ${marker}`,
        origin: "qr",
        status: "new",
        consentVersion: CONSENT_VERSION,
        consentAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const token = signLinkToken(secret, "contact-erase", contactId);
      const urls = [
        "/",
        `/imoveis/${id}`,
        `/imoveis/${id}?pedido=enviado-email`,
        "/privacidade",
        `/privacidade/apagar?c=${contactId}&t=${token}`,
        "/privacidade/apagar?c=x&t=y",
        "/contato",
        "/sitemap.xml",
      ];
      for (const url of urls) {
        const response = await app.inject({ url });
        expect(response.body, url).not.toContain(marker);
        expect(response.body, url).not.toContain(marker.toLowerCase());
        expect(response.body, url).not.toContain("987654321");
      }
    });
  });
});
