import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { dateToBrasilia } from "../src/agenda/model.js";
import {
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { eraseContact, purgeExpiredContacts } from "../src/contacts/contacts.js";
import {
  eraseContactPerson,
  eraseCustomer,
  purgeExpiredCustomers,
} from "../src/customers/customers.js";
import {
  appSettings,
  contacts,
  customers,
  offers,
  partnerships,
  properties,
} from "../src/db/schema.js";
import { eraseOwner } from "../src/owners/owners.js";
import {
  BLANK_PARTNER,
  PARTNER_NOTES_MAX,
  type PartnerData,
  type PartnerTarget,
  parsePartner,
} from "../src/partners/model.js";
import { findPartner, savePartner } from "../src/partners/partners.js";
import { identityRows } from "../src/site/settings.js";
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
  CONSENT_VERSION,
  CUSTOMER_CONSENT_VERSION,
  createTestApp,
  resetAuthData,
  resetCatalogData,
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

const PARTNER: PartnerData = {
  name: "Paulo Parceiro",
  creci: "12345-F",
  phone: "5573999990003",
  shareBp: 5000,
  notes: "Ele traz o cliente.",
};

const FORM = {
  nome: "  Paulo   Parceiro ",
  creci: "12345-F",
  telefone: "(73) 99999-0003",
  percentual: "50%",
  observacao: "Ele traz o cliente.",
};

function monthsAhead(months: number): Date {
  const date = new Date();
  date.setUTCMonth(date.getUTCMonth() + months);
  return date;
}

describe("parceria: regras do formulário (#528)", () => {
  it("exige só o nome e normaliza o resto", () => {
    expect(parsePartner({ ...BLANK_PARTNER, name: "Paulo" })).toEqual({
      ok: true,
      value: { name: "Paulo", creci: null, phone: null, shareBp: null, notes: null },
    });
    const parsed = parsePartner({
      name: FORM.nome,
      creci: " 12345-F ",
      phone: FORM.telefone,
      share: "33,5",
      notes: "a\r\nb",
    });
    expect(parsed).toEqual({
      ok: true,
      value: { ...PARTNER, shareBp: 3350, notes: "a\nb" },
    });
  });

  it("recusa cada campo inválido com mensagem fixa", () => {
    const parsed = parsePartner({
      name: "P",
      creci: "<b>1</b>",
      phone: "123",
      share: "101",
      notes: "x".repeat(PARTNER_NOTES_MAX + 1),
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(Object.keys(parsed.errors).sort()).toEqual(["creci", "name", "notes", "phone", "share"]);
    expect(JSON.stringify(parsed.errors)).not.toContain("<b>");
  });
});

describe("parceria no painel (#528)", async () => {
  const { app, db, mailer } = await createTestApp();
  let team: SeededUsers;
  let broker: SeededBroker;

  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    mailer.messages.length = 0;
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
    team = await seedUsers(db);
    broker = await seedBroker(db);
  });

  async function seedListing(memberId: string | null = broker.memberId) {
    const id = await createListing(db, house, { purpose: "sale", priceCents: 48_000_000 });
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("Oferta não criada.");
    await publishOffer(db, id, offer.id);
    if (memberId) await setResponsibleMember(db, id, memberId);
    return { id, offerId: offer.id };
  }

  async function seedContact(offerId: string, more: Partial<typeof contacts.$inferInsert> = {}) {
    const id = randomUUID();
    const now = new Date();
    await db.insert(contacts).values({
      id,
      offerId,
      kind: "visit",
      name: "Ana Souza",
      phone: "5511900000000",
      status: "new",
      consentVersion: CONSENT_VERSION,
      consentAt: now,
      createdAt: now,
      updatedAt: now,
      ...more,
    });
    return id;
  }

  async function seedCustomer(assignedMemberId: string | null = broker.memberId) {
    const id = randomUUID();
    const now = new Date();
    await db.insert(customers).values({
      id,
      name: "Ana Souza",
      phone: "5511900000000",
      notes: "",
      assignedMemberId,
      consentVersion: CUSTOMER_CONSENT_VERSION,
      consentOn: dateToBrasilia(now).day,
      retentionMonths: 24,
      interactedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  }

  /** Um registro de cada tipo, com o endereço da tela que mostra o bloco. */
  async function seedRecords(memberId: string | null = broker.memberId) {
    const listing = await seedListing(memberId);
    const contactId = await seedContact(listing.offerId);
    const customerId = await seedCustomer(memberId);
    const records: { target: PartnerTarget; screen: string }[] = [
      {
        target: { kind: "property", id: listing.id },
        screen: `/painel/imoveis/${listing.id}/proprietario`,
      },
      { target: { kind: "contact", id: contactId }, screen: `/painel/contatos/${contactId}` },
      { target: { kind: "customer", id: customerId }, screen: `/painel/clientes/${customerId}` },
    ];
    return { listing, contactId, customerId, records };
  }

  const rows = () => db.select().from(partnerships);
  const login = (user: { email: string }) => loginWithLink(app, mailer, user.email);

  async function post(jar: CookieJar, url: string, form: Record<string, string> = {}) {
    const page = await browse(app, jar, { url: "/painel/clientes/nova" });
    return browse(app, jar, {
      method: "POST",
      url,
      form: { _csrf: csrfFrom(page.body), ...form },
    });
  }

  it("anota, mostra, corrige e apaga no imóvel, no contato e na ficha", async () => {
    const { records } = await seedRecords();
    const jar = await login(broker);
    for (const { target, screen } of records) {
      const url = `${screen}/parceria`;
      const empty = await browse(app, jar, { url: screen });
      expect(empty.body, target.kind).toContain(`href="${url}"`);
      expect(empty.body).toContain("Anotar parceria");

      const saved = await post(jar, url, FORM);
      expect(saved.statusCode, target.kind).toBe(303);
      expect(saved.headers.location).toBe(`${screen}?aviso=parceria-salva#parceria`);
      expect(await findPartner(db, target)).toEqual(PARTNER);

      const shown = await browse(app, jar, { url: `${screen}?aviso=parceria-salva` });
      for (const text of ["Parceria salva.", "Paulo Parceiro", "12345-F", "50%", "Ele traz o"]) {
        expect(shown.body, `${target.kind}: ${text}`).toContain(text);
      }

      const form = await browse(app, jar, { url });
      expect(form.body).toContain('value="Paulo Parceiro"');
      expect(form.body).toContain('value="50"');
      expect(form.body).toContain("Não anote documentos");
      await post(jar, url, { nome: "Outra Pessoa" });
      expect(await findPartner(db, target)).toEqual({
        name: "Outra Pessoa",
        creci: null,
        phone: null,
        shareBp: null,
        notes: null,
      });

      const confirm = await browse(app, jar, { url: `${url}/apagar` });
      expect(confirm.body).toContain("Apagar a parceria?");
      expect(confirm.body).not.toContain("Outra Pessoa");
      const erased = await post(jar, `${url}/apagar`);
      expect(erased.headers.location).toBe(`${screen}?aviso=parceria-apagada#parceria`);
      expect(await findPartner(db, target)).toBeNull();
    }
    expect(await rows()).toHaveLength(0);
  });

  it("devolve o formulário recusado com o que foi digitado, escapado", async () => {
    const { records } = await seedRecords();
    const jar = await login(team.owner);
    for (const { screen } of records) {
      const refused = await post(jar, `${screen}/parceria`, {
        ...FORM,
        percentual: "120",
        observacao: "<script>alert(1)</script>",
      });
      expect(refused.statusCode).toBe(400);
      expect(refused.body).toContain("Informe o percentual");
      expect(refused.body).toContain('value="120"');
      expect(refused.body).not.toContain("<script>alert(1)");
      const extra = await post(jar, `${screen}/parceria`, { ...FORM, propertyId: "x" });
      expect(extra.statusCode).toBeLessThan(500);
    }
  });

  it("o corretor não vê, não grava e não apaga a de um registro alheio", async () => {
    const { records } = await seedRecords(null);
    for (const { target } of records) await savePartner(db, target, PARTNER);
    const jar = await login(broker);
    for (const { target, screen } of records) {
      const url = `${screen}/parceria`;
      for (const response of [
        await browse(app, jar, { url }),
        await browse(app, jar, { url: `${url}/apagar` }),
        await post(jar, url, { nome: "Invasor" }),
        await post(jar, `${url}/apagar`),
      ]) {
        expect(response.statusCode, target.kind).toBe(404);
        expect(response.body).not.toContain("Paulo Parceiro");
      }
      expect(await findPartner(db, target)).toEqual(PARTNER);
    }
    // Sem sessão, nada abre.
    for (const { screen } of records) {
      const response = await app.inject({ url: `${screen}/parceria` });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toMatch(/^\/entrar/);
    }
    const assistant = await login(team.assistant);
    for (const { screen } of records) {
      const page = await browse(app, assistant, { url: screen });
      expect(page.body).toContain("Paulo Parceiro");
    }
  });

  it("o inexistente e o id malformado dão 404 no contato e na ficha", async () => {
    const jar = await login(team.owner);
    for (const base of ["/painel/contatos", "/painel/clientes"]) {
      for (const id of [randomUUID(), "nao-e-id"]) {
        expect((await browse(app, jar, { url: `${base}/${id}/parceria` })).statusCode).toBe(404);
        expect((await post(jar, `${base}/${id}/parceria`, FORM)).statusCode).toBe(404);
      }
    }
    expect(await rows()).toHaveLength(0);
  });

  it("o pedido do proprietário não tem parceria", async () => {
    const { offerId } = await seedListing();
    const id = await seedContact(offerId, { kind: "owner" });
    const jar = await login(team.owner);
    const response = await post(jar, `/painel/contatos/${id}/parceria`, FORM);
    expect(response.statusCode).toBe(404);
    expect(await rows()).toHaveLength(0);
  });

  describe("exclusão", () => {
    it("apagar o imóvel leva a parceria dele e a dos contatos", async () => {
      const { listing, records } = await seedRecords();
      for (const { target } of records) await savePartner(db, target, PARTNER);
      await db.delete(properties).where(eq(properties.id, listing.id));
      expect((await rows()).map((row) => row.customerId !== null)).toEqual([true]);
    });

    it("apagar o contato, no painel ou pelo titular, leva a parceria", async () => {
      const { offerId } = await seedListing();
      for (const erase of [eraseContact, eraseContactPerson]) {
        const id = await seedContact(offerId);
        const target = { kind: "contact", id } as const;
        expect(await savePartner(db, target, PARTNER)).toBe(true);
        await erase(db, id);
        expect(await rows()).toHaveLength(0);
        // Contato já apagado: um envio atrasado não a traz de volta.
        expect(await savePartner(db, target, PARTNER)).toBe(false);
        expect(await rows()).toHaveLength(0);
      }
    });

    it("apagar a ficha leva a parceria dela e a dos contatos ligados", async () => {
      const { offerId } = await seedListing();
      const customerId = await seedCustomer();
      const contactId = await seedContact(offerId, { customerId });
      await savePartner(db, { kind: "customer", id: customerId }, PARTNER);
      await savePartner(db, { kind: "contact", id: contactId }, PARTNER);
      await eraseCustomer(db, customerId, new Date());
      expect(await rows()).toHaveLength(0);
    });

    it("a limpeza por prazo leva a parceria do contato e a da ficha", async () => {
      const { records, customerId } = await seedRecords();
      for (const { target } of records) await savePartner(db, target, PARTNER);
      expect(await purgeExpiredContacts(db, monthsAhead(7))).toBe(1);
      expect((await rows()).filter((row) => row.contactId !== null)).toHaveLength(0);

      // Vencida e ainda não limpa: não recebe parceria nova.
      const late = monthsAhead(25);
      expect(await savePartner(db, { kind: "customer", id: customerId }, PARTNER, late)).toBe(
        false,
      );
      expect(await purgeExpiredCustomers(db, late)).toBe(1);
      expect((await rows()).map((row) => row.propertyId !== null)).toEqual([true]);
    });

    it("anotar a parceria não adia o prazo do contato", async () => {
      const { offerId } = await seedListing();
      const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const id = await seedContact(offerId, { createdAt: old, updatedAt: old });
      await savePartner(db, { kind: "contact", id }, PARTNER);
      const [row] = await db.select().from(contacts).where(eq(contacts.id, id));
      expect(row?.updatedAt).toEqual(old);
    });

    it("apagar os dados do proprietário mantém a parceria do imóvel", async () => {
      const { id } = await seedListing();
      await savePartner(db, { kind: "property", id }, PARTNER);
      const actor = { userId: team.owner.id, role: "owner" as const, memberId: null };
      expect(await eraseOwner(db, actor, id)).toBe(true);
      expect(await rows()).toHaveLength(1);
    });
  });

  it("/privacidade descreve a parceria, e o anúncio não a mostra", async () => {
    const { records, listing } = await seedRecords();
    for (const { target } of records) await savePartner(db, target, PARTNER);
    const privacy = await app.inject({ url: "/privacidade" });
    expect(privacy.body).toContain('id="parceiro"');
    const [offer] = await db.select().from(offers).where(eq(offers.id, listing.offerId));
    expect(offer?.status).toBe("published");
    const page = await app.inject({ url: `/imoveis/${listing.id}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).not.toContain("Paulo Parceiro");
    expect(page.body).not.toContain("999990003");
  });
});
