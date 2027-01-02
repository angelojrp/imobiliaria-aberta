import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, dateToBrasilia } from "../src/agenda/model.js";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { listNeighborhoods } from "../src/catalog/neighborhoods.js";
import { appSettings, properties, propertyOwners } from "../src/db/schema.js";
import {
  commissionText,
  daysUntil,
  expiryBadge,
  OWNER_NOTES_MAX,
  type OwnerFormInput,
  parseCommission,
  parseOwnerForm,
} from "../src/owners/model.js";
import { neighborhoodPath } from "../src/seo/sitemap.js";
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
import { createTestApp, resetAuthData, resetCatalogData, seedNeighborhood } from "./helpers.js";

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
  reference: "Rua Exemplo, 100",
  latitude: "-14.123456",
  longitude: "-39.123456",
  locationPrecision: "neighborhood",
};

const today = () => dateToBrasilia(new Date()).day;

const blank: OwnerFormInput = {
  name: "",
  phone: "",
  email: "",
  notes: "",
  authType: "",
  startsOn: "",
  expiresOn: "",
  commission: "",
  notify: true,
};

describe("proprietário e autorização: regras do formulário (#171)", () => {
  const authorization = {
    name: "  Maria   das Dores  ",
    authType: "exclusive",
    startsOn: "2026-10-01",
    expiresOn: "2026-12-30",
    commission: "5,5",
  };

  it("exige só o nome e normaliza telefone, e-mail e espaços", () => {
    const missing = parseOwnerForm(blank);
    expect(missing.ok).toBe(false);
    expect(!missing.ok && Object.keys(missing.errors)).toEqual(["name"]);
    const parsed = parseOwnerForm({
      ...blank,
      name: "  Maria   das Dores ",
      phone: "(73) 99999-0001",
      email: "Maria@Exemplo.Test",
      notes: " Prefere ligar à tarde. ",
    });
    expect(parsed.ok && parsed.value).toEqual({
      name: "Maria das Dores",
      phone: "5573999990001",
      email: "Maria@exemplo.test",
      notes: "Prefere ligar à tarde.",
      authType: null,
      startsOn: null,
      expiresOn: null,
      commissionBp: null,
      notifyBeforeExpiry: true,
    });
  });

  it("recusa telefone, e-mail e observações inválidos com mensagem fixa", () => {
    const parsed = parseOwnerForm({
      ...blank,
      name: "Maria",
      phone: "12345",
      email: "sem-arroba",
      notes: "x".repeat(OWNER_NOTES_MAX + 1),
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(Object.keys(parsed.errors).sort()).toEqual(["email", "notes", "phone"]);
    expect(JSON.stringify(parsed.errors)).not.toContain("sem-arroba");
  });

  it("com o tipo escolhido, pede início e validade e confere a ordem", () => {
    const noDates = parseOwnerForm({ ...blank, name: "Maria", authType: "exclusive" });
    expect(!noDates.ok && Object.keys(noDates.errors).sort()).toEqual(["expiresOn", "startsOn"]);
    const backwards = parseOwnerForm({
      ...blank,
      name: "Maria",
      authType: "non_exclusive",
      startsOn: "2026-12-10",
      expiresOn: "2026-12-09",
    });
    expect(!backwards.ok && backwards.errors.expiresOn).toContain("antes do início");
    const impossible = parseOwnerForm({
      ...blank,
      name: "Maria",
      authType: "exclusive",
      startsOn: "2026-02-30",
      expiresOn: "2026-12-09",
    });
    expect(!impossible.ok && Object.keys(impossible.errors)).toEqual(["startsOn"]);
    const unknown = parseOwnerForm({ ...blank, name: "Maria", authType: "qualquer" });
    expect(!unknown.ok && Object.keys(unknown.errors)).toEqual(["authType"]);
  });

  it("aceita início e validade no mesmo dia e guarda a comissão em pontos-base", () => {
    const parsed = parseOwnerForm({ ...blank, ...authorization, expiresOn: "2026-10-01" });
    expect(parsed.ok && parsed.value).toMatchObject({
      name: "Maria das Dores",
      authType: "exclusive",
      startsOn: "2026-10-01",
      expiresOn: "2026-10-01",
      commissionBp: 550,
    });
  });

  it("sem tipo, ignora início, validade e comissão digitados", () => {
    const parsed = parseOwnerForm({
      ...blank,
      name: "Maria",
      startsOn: "2026-10-01",
      expiresOn: "lixo",
      commission: "lixo",
    });
    expect(parsed.ok && parsed.value).toMatchObject({
      authType: null,
      startsOn: null,
      expiresOn: null,
      commissionBp: null,
    });
  });

  it("lê a comissão em porcentagem", () => {
    expect(parseCommission("6")).toBe(600);
    expect(parseCommission("5,5")).toBe(550);
    expect(parseCommission("5.25")).toBe(525);
    expect(parseCommission(" 6% ")).toBe(600);
    expect(parseCommission("100")).toBe(10_000);
    expect(parseCommission("100,01")).toBeNull();
    expect(parseCommission("0")).toBeNull();
    expect(parseCommission("-3")).toBeNull();
    expect(parseCommission("1,234")).toBeNull();
    expect(parseCommission("seis")).toBeNull();
    expect(commissionText(600)).toBe("6");
    expect(commissionText(550)).toBe("5,5");
    expect(commissionText(525)).toBe("5,25");
    expect(commissionText(5)).toBe("0,05");
  });

  it("conta os dias até a validade e monta o selo", () => {
    expect(daysUntil("2026-12-15", "2026-12-03")).toBe(12);
    expect(daysUntil("2026-12-03", "2026-12-03")).toBe(0);
    expect(daysUntil("2026-12-01", "2026-12-03")).toBe(-2);
    expect(daysUntil("2027-01-02", "2026-12-31")).toBe(2);
    expect(expiryBadge(12)).toEqual({ tone: "warn", text: "Vence em 12 dias" });
    expect(expiryBadge(15).tone).toBe("warn");
    expect(expiryBadge(16)).toEqual({ tone: "ok", text: "Vence em 16 dias" });
    expect(expiryBadge(1).text).toBe("Vence amanhã");
    expect(expiryBadge(0).text).toBe("Vence hoje");
    expect(expiryBadge(-1)).toEqual({ tone: "err", text: "Vencida há 1 dia" });
    expect(expiryBadge(-9).text).toBe("Vencida há 9 dias");
  });
});

describe("proprietário e autorização de venda no painel (#171)", async () => {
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

  /** Imóvel publicado; `author` o põe no escopo do corretor. */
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

  /** Proprietário gravado direto no banco. */
  async function seedOwner(
    propertyId: string,
    overrides: Partial<typeof propertyOwners.$inferInsert> = {},
  ) {
    const now = new Date();
    await db.insert(propertyOwners).values({
      propertyId,
      name: "Maria das Dores",
      phone: "5573999990001",
      email: "maria@exemplo.test",
      notes: null,
      authType: "exclusive",
      startsOn: addDays(today(), -60),
      expiresOn: addDays(today(), 12),
      commissionBp: 600,
      notifyBeforeExpiry: true,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });
  }

  const rows = () => db.select().from(propertyOwners);

  /** Envia o formulário do proprietário, como o navegador. */
  async function submit(jar: CookieJar, id: string, form: Record<string, string>) {
    const page = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario` });
    return browse(app, jar, {
      method: "POST",
      url: `/painel/imoveis/${id}/proprietario`,
      form: { _csrf: csrfFrom(page.body), ...form },
    });
  }

  const validForm = () => ({
    name: "Maria das Dores",
    phone: "(73) 99999-0001",
    email: "maria@exemplo.test",
    notes: "Prefere ligar à tarde.",
    authType: "exclusive",
    startsOn: addDays(today(), -60),
    expiresOn: addDays(today(), 12),
    commission: "6",
    notify: "1",
  });

  describe("a aba", () => {
    it("pede sessão", async () => {
      const { id } = await seedProperty();
      const get = await app.inject({ url: `/painel/imoveis/${id}/proprietario/apagar` });
      expect(get.statusCode).toBe(303);
      expect(get.headers.location).toMatch(/^\/entrar(\?|$)/);
      const post = await app.inject({ method: "POST", url: `/painel/imoveis/${id}/proprietario` });
      expect(post.statusCode).toBe(401);
      expect(await rows()).toHaveLength(0);
    });

    it("aparece no imóvel com o aviso de seção privada e o liga por padrão", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const page = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario` });
      expect(page.statusCode).toBe(200);
      expect(page.body).toMatch(/aria-current="page"[^>]*>Proprietário</);
      expect(page.body).toContain('id="proprietario"');
      expect(page.body).toContain("Seção privada.");
      expect(page.body).toContain("o dono, o assistente e os corretores que mantêm este imóvel");
      expect(page.body).toContain("Avisar 15 dias antes do vencimento");
      expect(page.body).toMatch(/name="notify"[^>]*checked/);
      expect(page.body).not.toContain("Apagar dados do proprietário");
      // O relatório ao proprietário (#177) não depende de haver proprietário gravado.
      expect(page.body).toContain("Gerar link do relatório");
    });

    it("dono, assistente e o corretor do imóvel veem a aba; o corretor alheio, não", async () => {
      const own = await seedProperty("Casa do corretor", broker);
      const alien = await seedProperty("Casa de outra pessoa");
      await seedOwner(own.id, { name: "Dono Do Corretor" });
      await seedOwner(alien.id, { name: "Dono Alheio" });
      for (const email of [team.owner.email, team.assistant.email, broker.email]) {
        const jar = await loginWithLink(app, mailer, email);
        const page = await browse(app, jar, { url: `/painel/imoveis/${own.id}/proprietario` });
        expect(page.statusCode, email).toBe(200);
        expect(page.body, email).toContain("Dono Do Corretor");
      }
      const jar = await loginWithLink(app, mailer, broker.email);
      const hidden = await browse(app, jar, { url: `/painel/imoveis/${alien.id}/proprietario` });
      expect(hidden.statusCode).toBe(404);
      expect(hidden.body).not.toContain("proprietario");
      expect(hidden.body).not.toContain("Dono Alheio");
      const shared = await loginWithLink(app, mailer, team.assistant.email);
      const seen = await browse(app, shared, { url: `/painel/imoveis/${alien.id}/proprietario` });
      expect(seen.body).toContain("Dono Alheio");
    });

    it("o corretor responsável pelo imóvel, mesmo sem tê-lo cadastrado, vê a aba", async () => {
      const { id } = await seedProperty("Casa da responsável");
      await db
        .update(properties)
        .set({ responsibleMemberId: broker.memberId })
        .where(eq(properties.id, id));
      await seedOwner(id, { name: "Dono Responsável" });
      const jar = await loginWithLink(app, mailer, broker.email);
      const page = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario` });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("Dono Responsável");
    });

    it("o corretor sem acesso recebe o mesmo 404 ao salvar, apagar ou abrir a confirmação", async () => {
      const own = await seedProperty("Casa do corretor", broker);
      const alien = await seedProperty("Casa de outra pessoa");
      await seedOwner(alien.id, { name: "Dono Alheio" });
      const jar = await loginWithLink(app, mailer, broker.email);
      const csrf = csrfFrom(
        (await browse(app, jar, { url: `/painel/imoveis/${own.id}/proprietario` })).body,
      );

      const save = await browse(app, jar, {
        method: "POST",
        url: `/painel/imoveis/${alien.id}/proprietario`,
        form: { _csrf: csrf, ...validForm(), name: "Intruso" },
      });
      const confirm = await browse(app, jar, {
        url: `/painel/imoveis/${alien.id}/proprietario/apagar`,
      });
      const erase = await browse(app, jar, {
        method: "POST",
        url: `/painel/imoveis/${alien.id}/proprietario/apagar`,
        form: { _csrf: csrf },
      });
      const missing = await browse(app, jar, {
        url: `/painel/imoveis/${randomUUID()}/proprietario/apagar`,
      });
      const malformed = await browse(app, jar, {
        url: "/painel/imoveis/nao-e-um-id/proprietario/apagar",
      });
      for (const response of [save, confirm, erase, missing, malformed]) {
        expect(response.statusCode).toBe(404);
        expect(response.body).toContain("Este imóvel não existe ou não está entre os seus.");
        expect(response.body).not.toContain("Dono Alheio");
      }
      const [row] = await rows();
      expect(row?.name).toBe("Dono Alheio");
      expect(await rows()).toHaveLength(1);
    });

    it("o corretor com acesso grava e apaga o proprietário do próprio imóvel", async () => {
      const own = await seedProperty("Casa do corretor", broker);
      const jar = await loginWithLink(app, mailer, broker.email);
      const saved = await submit(jar, own.id, validForm());
      expect(saved.statusCode).toBe(303);
      expect(await rows()).toHaveLength(1);
      const page = await browse(app, jar, { url: `/painel/imoveis/${own.id}/proprietario` });
      const erased = await browse(app, jar, {
        method: "POST",
        url: `/painel/imoveis/${own.id}/proprietario/apagar`,
        form: { _csrf: csrfFrom(page.body) },
      });
      expect(erased.statusCode).toBe(303);
      expect(await rows()).toHaveLength(0);
    });
  });

  describe("gravar", () => {
    it("guarda o proprietário e a autorização e mostra o selo dos dias que faltam", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const response = await submit(jar, id, validForm());
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe(
        `/painel/imoveis/${id}/proprietario?aviso=proprietario-salvo`,
      );
      const [row] = await rows();
      expect(row).toMatchObject({
        propertyId: id,
        name: "Maria das Dores",
        phone: "5573999990001",
        email: "maria@exemplo.test",
        notes: "Prefere ligar à tarde.",
        authType: "exclusive",
        startsOn: addDays(today(), -60),
        expiresOn: addDays(today(), 12),
        commissionBp: 600,
        notifyBeforeExpiry: true,
      });
      const page = await browse(app, jar, { url: response.headers.location as string });
      expect(page.body).toContain("Dados do proprietário salvos.");
      expect(page.body).toContain("Vence em 12 dias");
      expect(page.body).toContain("Exclusiva");
      expect(page.body).toContain('value="Maria das Dores"');
      expect(page.body).toContain("+55 (73) 99999-0001");
      expect(page.body).toContain('value="6"');
      expect(page.body).toContain("Apagar dados do proprietário");
    });

    it("grava de novo sobre a mesma linha e deixa o aviso desligado", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      await submit(jar, id, validForm());
      const { notify: _off, ...withoutNotify } = validForm();
      await submit(jar, id, {
        ...withoutNotify,
        name: "Maria Souza",
        authType: "non_exclusive",
        commission: "5,5",
      });
      const all = await rows();
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({
        name: "Maria Souza",
        authType: "non_exclusive",
        commissionBp: 550,
        notifyBeforeExpiry: false,
      });
      const page = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario` });
      expect(page.body).toContain("Sem exclusividade");
      expect(page.body).not.toMatch(/name="notify"[^>]*checked/);
    });

    it("guarda só o proprietário quando ainda não há autorização", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      await submit(jar, id, {
        name: "Maria das Dores",
        phone: "",
        email: "",
        notes: "",
        authType: "",
        startsOn: "2026-01-01",
        expiresOn: "",
        commission: "9",
        notify: "1",
      });
      const [row] = await rows();
      expect(row).toMatchObject({
        name: "Maria das Dores",
        phone: null,
        email: null,
        notes: null,
        authType: null,
        startsOn: null,
        expiresOn: null,
        commissionBp: null,
      });
      const page = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario` });
      expect(page.body).not.toContain("data-owner-expiry");
    });

    it("devolve a página com o que foi digitado e as mensagens, sem gravar", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const response = await submit(jar, id, {
        ...validForm(),
        name: "",
        phone: "123",
        email: "sem-arroba",
        expiresOn: addDays(today(), -90),
        commission: "muito",
        notes: "Observação <b>digitada</b>",
      });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Confira os campos destacados.");
      expect(response.body).toContain("Informe o nome do proprietário");
      expect(response.body).toContain("Informe um telefone com DDD");
      expect(response.body).toContain("Informe um e-mail válido");
      expect(response.body).toContain("A validade não pode ser antes do início.");
      expect(response.body).toContain("Informe a comissão em porcentagem");
      expect(response.body).toContain('value="123"');
      expect(response.body).toContain("Observação &lt;b>digitada&lt;/b>");
      expect(response.body).not.toContain("<b>digitada</b>");
      expect(await rows()).toHaveLength(0);
    });

    it("recusa o envio sem token CSRF e descarta campo desconhecido", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const page = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario` });
      const noToken = await browse(app, jar, {
        method: "POST",
        url: `/painel/imoveis/${id}/proprietario`,
        form: validForm(),
      });
      expect(noToken.statusCode).toBe(403);
      const extra = await browse(app, jar, {
        method: "POST",
        url: `/painel/imoveis/${id}/proprietario`,
        form: { _csrf: csrfFrom(page.body), ...validForm(), cpf: "00000000000" },
      });
      expect(extra.statusCode).toBe(303);
      expect(await rows()).toHaveLength(1);
      expect(Object.keys((await rows())[0] ?? {})).not.toContain("cpf");
    });

    it("não registra no log o nome, o telefone, o e-mail nem as observações", async () => {
      const lines: string[] = [];
      const stream = new Writable({
        write(chunk, _encoding, done) {
          lines.push(String(chunk));
          done();
        },
      });
      const logged = await createTestApp({ LOG_LEVEL: "info" }, { logStream: stream });
      try {
        const { id } = await seedProperty();
        const jar = await loginWithLink(logged.app, logged.mailer, team.owner.email);
        const page = await browse(logged.app, jar, { url: `/painel/imoveis/${id}/proprietario` });
        const response = await browse(logged.app, jar, {
          method: "POST",
          url: `/painel/imoveis/${id}/proprietario`,
          form: {
            _csrf: csrfFrom(page.body),
            ...validForm(),
            name: "Nome Sentinela Log",
            phone: "(31) 97531-8642",
            email: "sentinela-log@exemplo.test",
            notes: "Nota Sentinela Log",
          },
        });
        expect(response.statusCode).toBe(303);
      } finally {
        await logged.app.close();
      }
      const log = lines.join("");
      expect(log).toContain("/proprietario");
      expect(log).not.toContain("Sentinela");
      // O número inteiro: um trecho curto aparece por acaso em horários e tempos de resposta.
      expect(log).not.toMatch(/97531\D?8642/);
    });
  });

  describe("apagar", () => {
    it("pede confirmação e remove a linha inteira, sem mexer no imóvel", async () => {
      const { id } = await seedProperty();
      await seedOwner(id);
      const jar = await loginWithLink(app, mailer, team.assistant.email);
      const confirm = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario/apagar` });
      expect(confirm.statusCode).toBe(200);
      expect(confirm.body).toContain("Apagar os dados do proprietário?");
      expect(confirm.body).toContain("Apagar agora");
      expect(confirm.body).not.toContain("Maria das Dores");
      expect(await rows()).toHaveLength(1);
      const erased = await browse(app, jar, {
        method: "POST",
        url: `/painel/imoveis/${id}/proprietario/apagar`,
        form: { _csrf: csrfFrom(confirm.body) },
      });
      expect(erased.statusCode).toBe(303);
      expect(erased.headers.location).toBe(
        `/painel/imoveis/${id}/proprietario?aviso=proprietario-apagado`,
      );
      expect(await rows()).toHaveLength(0);
      const page = await browse(app, jar, { url: erased.headers.location as string });
      expect(page.body).toContain("Dados do proprietário apagados.");
      expect(page.body).not.toContain("Maria das Dores");
      expect(page.body).not.toContain("Apagar dados do proprietário");
      expect((await findProperty(db, id))?.title).toBe(house.title);
    });

    it("a confirmação sem dados volta para a aba, e apagar sem dados não falha", async () => {
      const { id } = await seedProperty();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const confirm = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario/apagar` });
      expect(confirm.statusCode).toBe(303);
      expect(confirm.headers.location).toContain("aviso=proprietario-sem-dados");
      const page = await browse(app, jar, { url: `/painel/imoveis/${id}/proprietario` });
      const erased = await browse(app, jar, {
        method: "POST",
        url: `/painel/imoveis/${id}/proprietario/apagar`,
        form: { _csrf: csrfFrom(page.body) },
      });
      expect(erased.statusCode).toBe(303);
    });

    it("a linha vai embora junto com o imóvel", async () => {
      const { id } = await seedProperty();
      await seedOwner(id);
      await db.delete(properties).where(eq(properties.id, id));
      expect(await rows()).toHaveLength(0);
    });
  });

  describe("pendências do início", () => {
    async function home(email: string) {
      const jar = await loginWithLink(app, mailer, email);
      return browse(app, jar, { url: "/painel" });
    }

    it("lista a autorização que vence em até 15 dias, com o selo e o link para a aba", async () => {
      const { id } = await seedProperty("Casa que vence logo");
      await seedOwner(id, { expiresOn: addDays(today(), 15) });
      const page = await home(team.owner.email);
      expect(page.body).toContain("Autorizações perto de vencer");
      expect(page.body).toContain("Casa que vence logo");
      expect(page.body).toContain("Vence em 15 dias");
      expect(page.body).toContain(`href="/painel/imoveis/${id}/proprietario"`);
      expect(page.body).not.toContain("Maria das Dores");
      expect(page.body).not.toContain("999990001");
    });

    it("não lista a autorização a 16 dias, sem autorização ou com o aviso desligado", async () => {
      const far = await seedProperty("Casa distante");
      const none = await seedProperty("Casa sem autorização");
      const off = await seedProperty("Casa sem aviso");
      await seedOwner(far.id, { expiresOn: addDays(today(), 16) });
      await seedOwner(none.id, { authType: null, startsOn: null, expiresOn: null });
      await seedOwner(off.id, { expiresOn: addDays(today(), 3), notifyBeforeExpiry: false });
      const page = await home(team.owner.email);
      expect(page.body).not.toContain("Autorizações perto de vencer");
    });

    it("mantém na lista a autorização vencida e conta o vencimento de hoje e de amanhã", async () => {
      const expired = await seedProperty("Casa vencida");
      const dueToday = await seedProperty("Casa que vence hoje");
      const tomorrow = await seedProperty("Casa que vence amanhã");
      await seedOwner(expired.id, { expiresOn: addDays(today(), -4) });
      await seedOwner(dueToday.id, { expiresOn: today() });
      await seedOwner(tomorrow.id, { expiresOn: addDays(today(), 1) });
      const page = await home(team.owner.email);
      expect(page.body).toContain("Autorização vencida há 4 dias");
      expect(page.body).toContain("Vence hoje");
      expect(page.body).toContain("Vence amanhã");
      const order = ["Casa vencida", "Casa que vence hoje", "Casa que vence amanhã"].map((title) =>
        page.body.indexOf(title),
      );
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(order.every((position) => position > 0)).toBe(true);
    });

    it("o aviso desligado tira a autorização da lista, e ligar de novo a traz de volta", async () => {
      const { id } = await seedProperty("Casa com aviso");
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const soon = { ...validForm(), expiresOn: addDays(today(), 5) };
      await submit(jar, id, soon);
      expect((await browse(app, jar, { url: "/painel" })).body).toContain("Casa com aviso");
      const { notify: _off, ...withoutNotify } = soon;
      await submit(jar, id, withoutNotify);
      expect((await browse(app, jar, { url: "/painel" })).body).not.toContain(
        "Autorizações perto de vencer",
      );
      await submit(jar, id, soon);
      expect((await browse(app, jar, { url: "/painel" })).body).toContain("Casa com aviso");
    });

    it("o corretor vê só as pendências dos imóveis que mantém", async () => {
      const own = await seedProperty("Casa do corretor", broker);
      const alien = await seedProperty("Casa de outra pessoa");
      await seedOwner(own.id, { expiresOn: addDays(today(), 2) });
      await seedOwner(alien.id, { expiresOn: addDays(today(), 2) });
      const brokerHome = await home(broker.email);
      expect(brokerHome.body).toContain("Casa do corretor");
      expect(brokerHome.body).not.toContain("Casa de outra pessoa");
      const assistantHome = await home(team.assistant.email);
      expect(assistantHome.body).toContain("Casa do corretor");
      expect(assistantHome.body).toContain("Casa de outra pessoa");
    });
  });

  describe("teste-sentinela", () => {
    it("nenhuma resposta pública mostra os dados do proprietário", async () => {
      const { id } = await seedProperty();
      const marker = "Sentinela171";
      await seedOwner(id, {
        name: `Nome ${marker}`,
        phone: "5511987654321",
        email: `${marker.toLowerCase()}@exemplo.test`,
        notes: `Observação ${marker}`,
        commissionBp: 777,
      });
      const urls = [
        "/",
        "/?local=Centro",
        "/?finalidade=venda",
        `/imoveis/${id}`,
        `/imoveis/${id}?pedido=enviado`,
        `/imoveis/${id}/fotos`,
        "/privacidade",
        "/sobre",
        "/equipe",
        "/contato",
        "/agenda.ics",
        "/sitemap.xml",
        "/robots.txt",
        "/feed",
        "/feed.json",
        // Páginas dos bairros (#176): o imóvel fica no "Centro".
        "/bairros",
        ...(await listNeighborhoods(db)).map((item) => neighborhoodPath(item.slug)),
      ];
      for (const url of urls) {
        const response = await app.inject({ url });
        expect(response.body, url).not.toContain(marker);
        expect(response.body, url).not.toContain(marker.toLowerCase());
        expect(response.body, url).not.toContain("987654321");
        expect(response.body, url).not.toContain("7,77");
      }
    });

    it("só o módulo do proprietário lê a tabela, e nenhum código público a importa", () => {
      const users: string[] = [];
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const path = join(dir, entry.name);
          if (entry.isDirectory()) walk(path);
          else if (/propertyOwners/.test(readFileSync(path, "utf8"))) users.push(path);
        }
      };
      walk("src");
      expect(users.sort()).toEqual([
        join("src", "db", "schema.ts"),
        join("src", "owners", "owners.ts"),
      ]);
    });
  });
});
