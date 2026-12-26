import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { signFormStamp } from "../src/contacts/form-guard.js";
import {
  alertRecipients,
  readContactAlertPreference,
  writeContactAlertPreference,
} from "../src/contacts/new-contact-alert.js";
import { OWNER_LEAD_PATH } from "../src/contacts/owner-lead.js";
import { appSettings, contacts } from "../src/db/schema.js";
import { shortCode } from "../src/share/texts.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { createMember } from "../src/site/team.js";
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
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  termFrom,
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
  reference: "",
  latitude: null,
  longitude: null,
  locationPrecision: "neighborhood",
};

/** Dados do interessado marcados: nenhum deles pode aparecer no aviso. */
const LEAD = {
  name: "Sentinela Interessada",
  phone: "(11) 97654-3210",
  digits: "976543210",
  email: "sentinela.interessada@exemplo.test",
  message: "Mensagem-sentinela do interessado",
};

const validForm = {
  tipo: "visita",
  nome: LEAD.name,
  telefone: LEAD.phone,
  email: LEAD.email,
  periodo: "manha",
  mensagem: LEAD.message,
  consentimento: "sim",
};

describe("aviso de contato novo por e-mail (#232)", async () => {
  const { app, db, mailer, config } = await createTestApp();
  const secret = config.AUTH_SECRET;
  let team: SeededUsers;
  let broker: SeededBroker;

  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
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

  async function seedListing(memberId?: string) {
    const id = await createListing(db, house, { purpose: "sale", priceCents: 48_000_000 });
    await addOffer(db, id, { purpose: "rent", priceCents: 250_000 });
    const offers = (await findProperty(db, id))?.offers ?? [];
    for (const offer of offers) await publishOffer(db, id, offer.id);
    if (memberId) await setResponsibleMember(db, id, memberId);
    return id;
  }

  async function submit(id: string, form: Record<string, string> = validForm) {
    const jar = new CookieJar();
    const page = await browse(app, jar, { url: `/imoveis/${id}?finalidade=sale` });
    const value = (name: string) =>
      page.body.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] ?? "";
    const response = await browse(app, jar, {
      method: "POST",
      url: `/imoveis/${id}/pedido`,
      form: {
        _csrf: csrfFrom(page.body),
        termo: termFrom(page.body),
        oferta: value("oferta"),
        origem: value("origem"),
        t: signFormStamp(secret, new Date(Date.now() - 10_000)),
        ...form,
      },
      remoteAddress: nextAddress(),
    });
    await app.backgroundTasks.settled();
    return response;
  }

  /** Avisos enviados: tudo menos a confirmação ao interessado. */
  const alerts = () => mailer.messages.filter((message) => message.to !== LEAD.email);

  it("vai para os donos quando ninguém com acesso atende, sem dados do interessado", async () => {
    const id = await seedListing();
    const response = await submit(id);
    expect(response.statusCode).toBe(303);
    const [contact] = await db.select().from(contacts);
    if (!contact) throw new Error("Pedido não gravado.");

    expect(alerts().map((message) => message.to)).toEqual([team.owner.email]);
    const alert = alerts()[0];
    if (!alert?.html) throw new Error("Aviso sem HTML.");
    expect(alert.subject).toBe(`Novo pedido de visita · ${house.title}`);
    for (const body of [alert.text, alert.html]) {
      expect(body).toContain("Visita");
      expect(body).toContain(house.title);
      expect(body).toContain(shortCode(id));
      expect(body).toContain(`/painel/contatos/${contact.id}`);
      expect(body).toContain("Ver contato");
      expect(body).toContain("/painel/seguranca#avisos-de-contato");
    }
    // Teste-sentinela (ADR-011 §8): nada de quem pediu no aviso.
    const everything = JSON.stringify(alert);
    for (const secretText of [LEAD.name, "Sentinela", LEAD.digits, LEAD.email, LEAD.message]) {
      expect(everything).not.toContain(secretText);
    }
    // A confirmação ao interessado segue como antes.
    expect(mailer.messages.filter((message) => message.to === LEAD.email)).toHaveLength(1);
  });

  it("vai só para o corretor atribuído com acesso ao painel", async () => {
    const id = await seedListing(broker.memberId);
    await submit(id, { ...validForm, tipo: "informacao" });
    expect(alerts().map((message) => message.to)).toEqual([broker.email]);
    expect(alerts()[0]?.subject).toBe(`Novo pedido de informação · ${house.title}`);
  });

  it("vai para os donos quando a pessoa atribuída não tem acesso ao painel", async () => {
    const memberId = await createMember(db, {
      name: "Corretor Sem Acesso",
      role: "",
      creci: null,
      whatsapp: "5573999992002",
      instagram: null,
      isPublic: true,
    });
    if (!memberId) throw new Error("Pessoa não criada.");
    const id = await seedListing(memberId);
    await submit(id);
    expect(alerts().map((message) => message.to)).toEqual([team.owner.email]);
  });

  it("não vai para quem desligou, e o dono não recebe no lugar do corretor", async () => {
    await writeContactAlertPreference(db, broker.id, false);
    await submit(await seedListing(broker.memberId));
    expect(alerts()).toHaveLength(0);

    await writeContactAlertPreference(db, team.owner.id, false);
    await submit(await seedListing());
    expect(alerts()).toHaveLength(0);
    expect(await db.select().from(contacts)).toHaveLength(2);
  });

  it("o pedido repetido, que atualiza o aberto, não avisa de novo", async () => {
    const id = await seedListing();
    await submit(id);
    await submit(id, { ...validForm, mensagem: "Outra mensagem" });
    expect(await db.select().from(contacts)).toHaveLength(1);
    expect(alerts()).toHaveLength(1);
  });

  it("falha de envio não impede a gravação nem chega a quem pediu", async () => {
    const send = vi
      .spyOn(mailer, "send")
      .mockRejectedValue(Object.assign(new Error("falha simulada"), { code: "EAUTH" }));
    const response = await submit(await seedListing());
    expect(send).toHaveBeenCalled();
    expect(response.statusCode).toBe(303);
    expect(await db.select().from(contacts)).toHaveLength(1);
  });

  it("sem e-mail de envio, grava o pedido e não avisa", async () => {
    const offline = await createTestApp({}, { emailConfigured: false });
    try {
      await resetCatalogData(offline.db);
      house.neighborhoodId = await seedNeighborhood(offline.db, "Centro");
      const id = await seedListing();
      const jar = new CookieJar();
      const page = await browse(offline.app, jar, { url: `/imoveis/${id}` });
      const value = (name: string) =>
        page.body.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] ?? "";
      const response = await browse(offline.app, jar, {
        method: "POST",
        url: `/imoveis/${id}/pedido`,
        form: {
          _csrf: csrfFrom(page.body),
          termo: termFrom(page.body),
          oferta: value("oferta"),
          origem: value("origem"),
          t: signFormStamp(secret, new Date(Date.now() - 10_000)),
          ...validForm,
        },
        remoteAddress: nextAddress(),
      });
      await offline.app.backgroundTasks.settled();
      expect(response.statusCode).toBe(303);
      expect(await offline.db.select().from(contacts)).toHaveLength(1);
      expect(offline.mailer.messages).toHaveLength(0);
    } finally {
      await offline.app.close();
    }
  });

  it("o pedido do proprietário avisa com a finalidade e o tipo, sem bairro nem dados", async () => {
    const jar = new CookieJar();
    const page = await browse(app, jar, { url: OWNER_LEAD_PATH });
    await browse(app, jar, {
      method: "POST",
      url: OWNER_LEAD_PATH,
      form: {
        _csrf: csrfFrom(page.body),
        termo: termFrom(page.body),
        t: signFormStamp(secret, new Date(Date.now() - 10_000)),
        finalidade: "vender",
        tipo: "house",
        uf: "BA",
        municipio: "2925303",
        bairro: "Bairro-sentinela",
        area: "120",
        quartos: "3",
        nome: LEAD.name,
        telefone: LEAD.phone,
        email: "",
        mensagem: LEAD.message,
        consentimento: "sim",
      },
      remoteAddress: nextAddress(),
    });
    await app.backgroundTasks.settled();
    expect(alerts().map((message) => message.to)).toEqual([team.owner.email]);
    const alert = alerts()[0];
    expect(alert?.subject).toBe("Novo pedido de proprietário · Casa");
    expect(alert?.text).toContain("Proprietário quer vender o imóvel");
    const everything = JSON.stringify(alert);
    for (const secretText of ["Bairro-sentinela", "Sentinela", LEAD.digits, LEAD.message]) {
      expect(everything).not.toContain(secretText);
    }
  });

  it("cada pessoa liga ou desliga o próprio aviso em Minha conta", async () => {
    expect(await readContactAlertPreference(db, broker.id)).toBe(true);
    const jar = await loginWithLink(app, mailer, broker.email);
    const page = await browse(app, jar, { url: "/painel/seguranca" });
    expect(page.body).toContain("Avisos de contato novo");
    expect(page.body).toMatch(/name="email" value="1" checked/);
    const off = await browse(app, jar, {
      method: "POST",
      url: "/painel/avisos-de-contato",
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(off.headers.location).toBe(
      "/painel/seguranca?aviso=avisos-desligados#avisos-de-contato",
    );
    expect(await readContactAlertPreference(db, broker.id)).toBe(false);
    // A escolha do corretor não muda a do dono.
    expect(await readContactAlertPreference(db, team.owner.id)).toBe(true);

    const on = await browse(app, jar, {
      method: "POST",
      url: "/painel/avisos-de-contato",
      form: { _csrf: csrfFrom(page.body), email: "1" },
    });
    expect(on.headers.location).toContain("aviso=avisos-ligados");
    expect(await readContactAlertPreference(db, broker.id)).toBe(true);

    // O assistente não recebe o aviso, então não vê a opção.
    const assistant = await loginWithLink(app, mailer, team.assistant.email);
    expect((await browse(app, assistant, { url: "/painel/seguranca" })).body).not.toContain(
      'action="/painel/avisos-de-contato"',
    );
  });

  it("escolhe os destinatários pela pessoa atribuída", async () => {
    expect(await alertRecipients(db, null)).toEqual([
      { userId: team.owner.id, email: team.owner.email },
    ]);
    expect(await alertRecipients(db, broker.memberId)).toEqual([
      { userId: broker.id, email: broker.email },
    ]);
  });
});
