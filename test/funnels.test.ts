import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, brasiliaToDate, dateToBrasilia } from "../src/agenda/model.js";
import { checkVisitDraft, createVisit } from "../src/agenda/visits.js";
import { addOffer, createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import {
  countByFunnel,
  countContacts,
  listContacts,
  monthSummary,
  purgeExpiredContacts,
  setContactStage,
} from "../src/contacts/contacts.js";
import {
  type ContactConfig,
  type ContactList,
  DEFAULT_CONFIG,
  editContactList,
  funnelOf,
  importContactList,
  inSentence,
  type ListItem,
  listError,
  listItems,
  listStoredContactLists,
  lostReasonLabel,
  MAX_REASONS,
  MAX_STAGES,
  readContactConfig,
  repliedStage,
  stageGroups,
  visitAdvances,
} from "../src/contacts/funnels.js";
import type { ContactStatus } from "../src/contacts/model.js";
import { saveOwnerLead } from "../src/contacts/owner-leads.js";
import { appSettings, contacts } from "../src/db/schema.js";
import { identityRows } from "../src/site/settings.js";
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
  accepted,
  CONSENT_VERSION,
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
} from "./helpers.js";

const DAY = 24 * 60 * 60 * 1000;
const SETTINGS = "/painel/configuracoes/etapas";

/** Configuração com mudanças pontuais nas listas. */
const configWith = (changes: Partial<ContactConfig["stages"]>): ContactConfig => ({
  ...DEFAULT_CONFIG,
  stages: { ...DEFAULT_CONFIG.stages, ...changes },
});
const stage = (code: ContactStatus, label: string, active = true) => ({ code, label, active });

describe("funis: regras puras (#491)", () => {
  it("cada pedido entra no funil da finalidade; o do proprietário, em captação", () => {
    expect(funnelOf("visit", "sale")).toBe("sale");
    expect(funnelOf("info", "rent")).toBe("rent");
    expect(funnelOf("visit", "seasonal")).toBe("rent");
    expect(funnelOf("owner", null)).toBe("owner");
  });

  it("sem mudanças, os três funis dão as seis abas de sempre", () => {
    const groups = stageGroups(DEFAULT_CONFIG);
    expect(groups.map(({ key, label }) => [key, label])).toEqual([
      ["novos", "Novo"],
      ["conversa", "Em conversa"],
      ["visita", "Visita marcada"],
      ["proposta", "Proposta"],
      ["fechados", "Fechado"],
      ["perdidos", "Perdido"],
    ]);
    for (const group of groups) {
      expect(group.stages.map(({ funnel }) => funnel)).toEqual(["sale", "rent", "owner"]);
    }
  });

  it("junta por nome entre os funis e não repete a chave da aba", () => {
    const config = configWith({
      sale: [stage("talking", "Triagem"), stage("s_00000001", "Documentação")],
      rent: [stage("talking", "Em conversa"), stage("s_00000002", "documentacao")],
      owner: [stage("talking", "Em conversa")],
    });
    const groups = stageGroups(config);
    expect(groups.map((group) => group.label)).toEqual([
      "Novo",
      "Em conversa",
      "Triagem",
      "Documentação",
      "Fechado",
      "Perdido",
    ]);
    expect(new Set(groups.map((group) => group.key)).size).toBe(groups.length);
    const documents = groups.find((group) => group.label === "Documentação");
    expect(documents?.stages.map(({ code }) => code)).toEqual(["s_00000001", "s_00000002"]);
  });

  it("a visita só adianta o contato, e só com a etapa ativa", () => {
    expect(visitAdvances(DEFAULT_CONFIG, "sale", "new")).toBe(true);
    expect(visitAdvances(DEFAULT_CONFIG, "sale", "talking")).toBe(true);
    for (const status of ["visit_scheduled", "proposal", "closed", "lost"] as const) {
      expect(visitAdvances(DEFAULT_CONFIG, "sale", status), status).toBe(false);
    }
    const off = configWith({
      sale: [stage("talking", "Em conversa"), stage("visit_scheduled", "Visita marcada", false)],
    });
    expect(visitAdvances(off, "sale", "new")).toBe(false);
  });

  it("a resposta leva à primeira etapa ativa depois da chegada", () => {
    expect(repliedStage(DEFAULT_CONFIG, "sale")).toBe("talking");
    const config = configWith({
      sale: [stage("talking", "Em conversa", false), stage("s_00000001", "Triagem")],
    });
    expect(repliedStage(config, "sale")).toBe("s_00000001");
  });

  it("recusa nome curto, longo ou repetido, a lista vazia e o excesso", () => {
    const base = listItems(DEFAULT_CONFIG, "sale");
    const check = (list: ContactList, items: ListItem[]) => listError(list, items);
    const extra = (index: number) => stage(`s_0000000${index}`, `Etapa ${index}`);
    expect(check("sale", base)).toBeNull();
    expect(check("sale", [...base, stage("s_00000001", "A")])).toContain("de 2 a 30");
    expect(check("sale", [...base, stage("s_00000001", "A".repeat(31))])).toContain("de 2 a 30");
    // O nome não repete outro do funil, nem o das fixas, nem com outra caixa ou acento.
    expect(check("sale", [...base, stage("s_00000001", "PROPOSTA")])).toContain("esse nome");
    expect(check("sale", [...base, stage("s_00000001", "Fechado")])).toContain("esse nome");
    expect(check("lost_reason", [stage("s_00000001", "Fechado")])).toBeNull();
    expect(check("sale", [...base, extra(1), extra(2)])).toBeNull();
    expect(check("sale", [...base, extra(1), extra(2), extra(3)])).toContain(`até ${MAX_STAGES}`);
    expect(check("sale", [...base, extra(1), extra(2), { ...extra(3), active: false }])).toBeNull();
    expect(
      check(
        "sale",
        base.map((item) => ({ ...item, active: false })),
      ),
    ).toContain("pelo menos");
    const reasons = Array.from({ length: MAX_REASONS + 1 }, (_, index) =>
      stage("s_00000001", `Motivo ${index}`),
    );
    expect(check("lost_reason", reasons)).toContain(`até ${MAX_REASONS}`);
  });

  it("o motivo do proprietário só tem nome próprio enquanto o dono não o muda", () => {
    expect(lostReasonLabel(DEFAULT_CONFIG, "other_broker", "owner")).toBe(
      "Fechou com outro corretor",
    );
    expect(lostReasonLabel(DEFAULT_CONFIG, "other_broker", "visit")).toBe("Comprou com outro");
    const renamed: ContactConfig = {
      ...DEFAULT_CONFIG,
      reasons: [{ code: "other_broker", label: "Concorrência", active: true }],
    };
    expect(lostReasonLabel(renamed, "other_broker", "owner")).toBe("Concorrência");
    expect(inSentence("Preço")).toBe("preço");
    expect(inSentence("FGTS negado")).toBe("FGTS negado");
  });
});

describe("funis no banco e no painel (#491)", async () => {
  const { app, db, mailer } = await createTestApp();
  let team: SeededUsers;
  let broker: SeededBroker;
  let property: { id: string; sale: string; rent: string };
  const owner = () => ({ userId: team.owner.id, role: "owner" as const, memberId: null });

  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    await app.backgroundTasks.settled();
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
    const house: PropertyInput = {
      type: "house",
      title: "Casa com quintal",
      description: "Casa térrea.",
      bedrooms: 3,
      bathrooms: 2,
      parkingSpaces: 1,
      builtArea: 120,
      landArea: 300,
      cityCode: 2925303,
      city: "",
      neighborhoodId: await seedNeighborhood(db, "Centro"),
      reference: "",
      latitude: null,
      longitude: null,
      locationPrecision: "neighborhood",
    };
    const id = await createListing(db, house, { purpose: "sale", priceCents: 48_000_000 });
    await addOffer(db, id, { purpose: "rent", priceCents: 250_000 });
    const offers = (await findProperty(db, id))?.offers ?? [];
    for (const offer of offers) await publishOffer(db, id, offer.id);
    const offerId = (purpose: string) =>
      offers.find((offer) => offer.purpose === purpose)?.id ?? "";
    property = { id, sale: offerId("sale"), rent: offerId("rent") };
  });

  async function seedContact(overrides: Partial<typeof contacts.$inferInsert> = {}) {
    const id = randomUUID();
    const now = new Date();
    await db.insert(contacts).values({
      id,
      offerId: property.sale,
      kind: "visit",
      period: "morning",
      name: "Ana Souza",
      phone: "5511900000000",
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

  const row = async (id: string) =>
    (await db.select().from(contacts).where(eq(contacts.id, id)))[0];

  async function edit(list: ContactList, change: Parameters<typeof editContactList>[2]) {
    expect(await editContactList(db, list, change)).toEqual({ ok: true });
  }

  /** Acrescenta um item e devolve o código dele. */
  async function add(list: ContactList, label: string) {
    await edit(list, { action: "add", label });
    const item = listItems(await readContactConfig(db), list).find(
      (entry) => entry.label === label,
    );
    if (!item) throw new Error("Item não criado.");
    return item.code as ContactStatus;
  }

  const seedLead = () =>
    saveOwnerLead(
      db,
      {
        name: "Olga Prado",
        phone: "5511911112222",
        email: null,
        message: null,
        origin: "direct",
        purpose: "sale",
        propertyType: "house",
        city: { ibgeCode: 2925303, name: "Porto Seguro", stateCode: "BA" },
        neighborhood: "Centro",
        area: 120,
        bedrooms: 3,
      },
      accepted("owner-lead-v1"),
    );

  describe("configuração", () => {
    it("sem mudança nada é gravado, e desfazer a mudança tira a cópia", async () => {
      const stored = () =>
        db.select().from(appSettings).where(like(appSettings.key, "contacts.list.%"));
      expect(await readContactConfig(db)).toEqual(DEFAULT_CONFIG);
      await edit("sale", { action: "rename", code: "talking", label: "  Em   atendimento " });
      expect((await readContactConfig(db)).stages.sale[0]?.label).toBe("Em atendimento");
      expect((await readContactConfig(db)).stages.rent).toEqual(DEFAULT_CONFIG.stages.rent);
      expect(await stored()).toHaveLength(1);
      await edit("sale", { action: "rename", code: "talking", label: "Em conversa" });
      expect(await stored()).toHaveLength(0);
    });

    it("duas mudanças ao mesmo tempo ficam as duas", async () => {
      await Promise.all([add("sale", "Documentação"), add("sale", "Financiamento")]);
      const labels = (await readContactConfig(db)).stages.sale.map((item) => item.label);
      expect(labels).toEqual(expect.arrayContaining(["Documentação", "Financiamento"]));
      expect(await editContactList(db, "sale", { action: "add", label: "Mais uma" })).toMatchObject(
        {
          ok: false,
        },
      );
    });

    it("um valor ilegível vale a lista inicial", async () => {
      await db.insert(appSettings).values({ key: "contacts.list.sale", value: "{quebrado" });
      expect(await readContactConfig(db)).toEqual(DEFAULT_CONFIG);
    });
  });

  describe("contatos", () => {
    it("só aceita etapa ativa do funil do contato", async () => {
      const code = await add("rent", "Análise de crédito");
      const sale = await seedContact();
      const rent = await seedContact({ offerId: property.rent });
      expect(await setContactStage(db, sale, code, null)).toBe("unknown-stage");
      expect(await setContactStage(db, rent, code, null)).toBe("changed");
      expect(await row(rent)).toMatchObject({ status: code, closedAt: null });
      await edit("rent", { action: "disable", code });
      expect(await setContactStage(db, rent, code, null)).toBe("unchanged");
      expect(await setContactStage(db, rent, "new", null)).toBe("changed");
      expect(await setContactStage(db, rent, code, null)).toBe("unknown-stage");
    });

    it("separa as contagens por funil, e a soma é a de antes", async () => {
      await seedContact();
      await seedContact({ offerId: property.rent, status: "proposal" });
      await seedLead();
      const totals = await countByFunnel(db, owner());
      expect([totals.sale.new, totals.rent.new, totals.owner.new]).toEqual([1, 0, 1]);
      expect(totals.rent.proposal).toBe(1);
      expect(await countContacts(db, owner())).toMatchObject({ new: 2, proposal: 1 });
      const names = async (funnel: "sale" | "rent" | "owner") =>
        (await listContacts(db, owner(), "all", new Date(), 30, { funnel })).map(
          (contact) => contact.funnel,
        );
      for (const funnel of ["sale", "rent", "owner"] as const) {
        expect(await names(funnel)).toEqual([funnel]);
      }
    });

    it("o resumo do mês é o mesmo depois de renomear e desativar", async () => {
      const now = new Date();
      await seedContact({ status: "closed", closedAt: now });
      await seedContact({ status: "lost", lostReason: "price", closedAt: now });
      await seedContact({ offerId: property.rent, status: "talking" });
      const before = await monthSummary(db, owner(), now);
      await edit("sale", { action: "rename", code: "talking", label: "Triagem" });
      await edit("rent", { action: "disable", code: "talking" });
      await edit("lost_reason", { action: "rename", code: "price", label: "Achou caro" });
      await edit("lost_reason", { action: "disable", code: "price" });
      expect(await monthSummary(db, owner(), now)).toEqual(before);
      expect(before.topReason).toEqual({ reason: "price", count: 1 });
      expect(await monthSummary(db, owner(), now, "rent")).toMatchObject({ total: 1, lost: 0 });
    });

    it("o prazo de guarda vale para a etapa criada, a desativada e o fechamento", async () => {
      const code = await add("sale", "Documentação");
      const now = new Date();
      const old = new Date(now.getTime() - 200 * DAY);
      const idle = { createdAt: old, updatedAt: old };
      const forgotten = await seedContact({ ...idle, status: code });
      const recent = await seedContact({ createdAt: old, status: code });
      const won = await seedContact({ ...idle, status: "closed", closedAt: old });
      const lost = await seedContact({
        createdAt: old,
        status: "lost",
        lostReason: "sold",
        closedAt: now,
      });
      await edit("sale", { action: "disable", code });
      expect(await purgeExpiredContacts(db, now)).toBe(2);
      expect(await row(forgotten)).toMatchObject({
        name: null,
        status: "lost",
        lostReason: "no_reply",
      });
      expect(await row(won)).toMatchObject({ name: null, status: "closed" });
      expect(await row(recent)).toMatchObject({ name: "Ana Souza", status: code });
      expect(await row(lost)).toMatchObject({ name: "Ana Souza" });
    });

    it("fechar a partir de uma etapa criada marca o início do prazo", async () => {
      const code = await add("sale", "Documentação");
      const id = await seedContact({ status: code });
      const now = new Date("2026-12-03T15:00:00.000Z");
      expect(await setContactStage(db, id, "closed", null, now)).toBe("changed");
      expect(await row(id)).toMatchObject({ status: "closed", closedAt: now });
      expect(await setContactStage(db, id, code, null, now)).toBe("changed");
      expect(await row(id)).toMatchObject({ status: code, closedAt: null });
    });

    it("só aceita motivo ativo, e o já gravado continua com nome", async () => {
      const code = await add("lost_reason", "Financiamento negado");
      const id = await seedContact();
      expect(await setContactStage(db, id, "lost", code)).toBe("changed");
      await edit("lost_reason", { action: "disable", code });
      expect(await setContactStage(db, id, "lost", code)).toBe("unchanged");
      const other = await seedContact();
      expect(await setContactStage(db, other, "lost", code)).toBe("reason-required");
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const detail = await browse(app, jar, { url: `/painel/contatos/${id}` });
      expect(detail.body).toContain("Motivo: financiamento negado");
      const reasons = await browse(app, jar, { url: `/painel/contatos/${other}/etapa?etapa=lost` });
      expect(reasons.body).not.toContain("Financiamento negado");
    });

    it("marcar visita adianta a etapa criada antes dela e respeita a desativada", async () => {
      const code = await add("sale", "Triagem");
      for (let step = 0; step < 3; step++) await edit("sale", { action: "up", code });
      const schedule = async (contactId: string) => {
        const checked = await checkVisitDraft(db, owner(), {
          propertyId: property.id,
          contactId,
          guestName: null,
          agentUserId: team.owner.id,
          startsAt: brasiliaToDate(addDays(dateToBrasilia(new Date()).day, 3), "10:00") as Date,
          sendInvite: false,
        });
        if (!checked.ok) throw new Error(checked.reason);
        await createVisit(db, owner(), checked.value, new Date(), { allowConflict: true });
      };
      const first = await seedContact({ status: code });
      await schedule(first);
      expect(await row(first)).toMatchObject({ status: "visit_scheduled" });
      await edit("sale", { action: "disable", code: "visit_scheduled" });
      const second = await seedContact({ status: code });
      await schedule(second);
      expect(await row(second)).toMatchObject({ status: code });
    });
  });

  describe("telas", () => {
    it("a etapa desativada continua na lista e no quadro enquanto há contato", async () => {
      const code = await add("sale", "Documentação");
      const id = await seedContact({ status: code });
      await edit("sale", { action: "disable", code });
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const list = await browse(app, jar, { url: `/painel/contatos?funil=venda&situacao=${code}` });
      expect(list.body).toMatch(/Documentação \(desativada\)<\/span><span class="n">1</);
      expect(list.body).toContain("Ana Souza · visita");
      const board = await browse(app, jar, { url: "/painel/contatos?vista=etapas" });
      expect(board.body).toContain("Documentação (desativada)");
      expect(board.body).toContain(`data-contact="${id}"`);
      const detail = await browse(app, jar, { url: `/painel/contatos/${id}` });
      expect(detail.body).toContain('aria-current="step">Documentação (desativada)</span>');
      expect(await setContactStage(db, id, "talking", null)).toBe("changed");
      const after = await browse(app, jar, { url: "/painel/contatos?funil=venda" });
      expect(after.body).not.toContain("Documentação");
    });

    it("filtra por funil e volta ao quadro do mesmo funil", async () => {
      const sale = await seedContact({ name: "Pessoa Compradora" });
      await seedContact({ name: "Pessoa Inquilina", offerId: property.rent });
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const all = await browse(app, jar, { url: "/painel/contatos" });
      expect(all.body).toContain("Pessoa Compradora");
      expect(all.body).toContain("Pessoa Inquilina");
      const board = await browse(app, jar, { url: "/painel/contatos?vista=etapas&funil=venda" });
      expect(board.body).toContain("Pessoa Compradora");
      expect(board.body).not.toContain("Pessoa Inquilina");
      expect(board.body).toContain("Resumo do mês · Venda");
      expect(board.body).toContain(`/painel/contatos/${sale}/etapa?voltar=etapas-venda`);
      const form = await browse(app, jar, {
        url: `/painel/contatos/${sale}/etapa?voltar=etapas-venda`,
      });
      const moved = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${sale}/etapa`,
        form: { _csrf: csrfFrom(form.body), etapa: "proposal", voltar: "etapas-venda" },
      });
      expect(moved.headers.location).toBe("/painel/contatos?vista=etapas&funil=venda&aviso=etapa");
      // Um valor qualquer em `voltar` não vira endereço.
      const odd = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${sale}/etapa`,
        form: { _csrf: csrfFrom(form.body), etapa: "talking", voltar: "etapas-outro" },
      });
      expect(odd.headers.location).toBe(`/painel/contatos/${sale}?aviso=etapa`);
    });

    it("responder e desfazer usam a primeira etapa do funil", async () => {
      await edit("sale", { action: "disable", code: "talking" });
      const id = await seedContact();
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const url = `/painel/contatos/${id}`;
      const csrf = csrfFrom((await browse(app, jar, { url })).body);
      const post = (action: string) =>
        browse(app, jar, { method: "POST", url: `${url}/${action}`, form: { _csrf: csrf } });
      await post("responder");
      expect(await row(id)).toMatchObject({ status: "visit_scheduled" });
      expect((await browse(app, jar, { url })).body).toContain("Desfazer");
      await post("desfazer");
      expect(await row(id)).toMatchObject({ status: "new" });
    });

    it("o dono acrescenta, renomeia, reordena, desativa e reativa por formulário", async () => {
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const url = `${SETTINGS}/venda`;
      const first = await browse(app, jar, { url });
      expect(first.statusCode).toBe(200);
      expect(first.body).not.toContain("<script>");
      const csrf = csrfFrom(first.body);
      const post = (path: string, form: Record<string, string> = {}) =>
        browse(app, jar, { method: "POST", url: `${url}${path}`, form: { _csrf: csrf, ...form } });
      const sale = async () => (await readContactConfig(db)).stages.sale;

      const added = await post("", { nome: "Documentação" });
      expect(added.statusCode).toBe(303);
      expect(added.headers.location).toBe(`${url}?aviso=acrescentado`);
      const code = (await sale()).at(-1)?.code;
      expect(code).toMatch(/^s_[0-9a-f]{8}$/);
      await post(`/${code}`, { nome: "Papelada" });
      await post(`/${code}/subir`);
      await post("/proposal/desativar");
      expect((await sale()).map(({ label, active }) => [label, active])).toEqual([
        ["Em conversa", true],
        ["Visita marcada", true],
        ["Papelada", true],
        ["Proposta", false],
      ]);
      await post(`/${code}/descer`);
      await post("/proposal/ativar");
      expect((await sale()).map(({ label }) => label).slice(2)).toEqual(["Proposta", "Papelada"]);

      const repeated = await post("", { nome: "<b>proposta</b>" });
      expect(repeated.statusCode).toBe(303);
      const board = await browse(app, jar, { url: "/painel/contatos?vista=etapas" });
      expect(board.body).toContain("&lt;b>proposta&lt;/b>");
      expect(board.body).not.toContain("<b>proposta");
      const clash = await post(`/${code}`, { nome: "Fechado" });
      expect(clash.statusCode).toBe(400);
      expect(clash.body).toContain("já tem uma etapa com esse nome");
      expect(clash.body).toContain('aria-invalid="true"');
      expect((await post("", { nome: "Sobrando" })).statusCode).toBe(400);
      // As etapas fixas e as que não existem não são alteradas.
      for (const path of [
        "/new/desativar",
        "/closed/subir",
        "/lost/desativar",
        "/s_ffffffff/subir",
      ]) {
        expect((await post(path)).statusCode, path).toBe(404);
      }
      expect((await post("/new", { nome: "Chegou" })).statusCode).toBe(404);
      expect((await browse(app, jar, { url: `${SETTINGS}/outro` })).statusCode).toBe(404);
    });

    it("só o dono vê e altera; sem o token, nada muda", async () => {
      const url = `${SETTINGS}/venda`;
      for (const email of [team.assistant.email, broker.email]) {
        const jar = await loginWithLink(app, mailer, email);
        expect((await browse(app, jar, { url })).statusCode).toBe(403);
        const csrf = csrfFrom((await browse(app, jar, { url: "/painel/seguranca" })).body);
        for (const path of ["", "/talking", "/talking/desativar"]) {
          const response = await browse(app, jar, {
            method: "POST",
            url: `${url}${path}`,
            form: { _csrf: csrf, ...(path.endsWith("desativar") ? {} : { nome: "Invasão" }) },
          });
          expect(response.statusCode, `${email} ${path}`).toBe(403);
        }
        const list = await browse(app, jar, { url: "/painel/contatos" });
        expect(list.body).not.toContain(SETTINGS);
      }
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const noToken = await browse(app, jar, { method: "POST", url, form: { nome: "Sem token" } });
      expect(noToken.statusCode).toBe(403);
      expect(await readContactConfig(db)).toEqual(DEFAULT_CONFIG);
      expect((await app.inject({ url })).statusCode).toBe(303);
    });
  });

  describe("exportação e importação", () => {
    it("leva só a lista mudada, e a importação não troca a que o dono já mudou", async () => {
      expect(await listStoredContactLists(db)).toEqual([]);
      const code = await add("rent", "Análise de crédito");
      const [exported] = await listStoredContactLists(db);
      expect(exported).toMatchObject({ list: "rent" });
      expect(await importContactList(db, "rent", exported?.items)).toBe("existing");
      await db.delete(appSettings).where(like(appSettings.key, "contacts.list.%"));
      expect(await importContactList(db, "rent", exported?.items)).toBe("added");
      expect((await readContactConfig(db)).stages.rent.at(-1)?.code).toBe(code);
    });

    it("recusa código estranho e devolve desativado o item inicial que falta", async () => {
      const bad = [{ code: "closed", label: "Outra coisa", active: true }];
      expect(await importContactList(db, "sale", bad)).toEqual({ error: "dados fora do formato." });
      const only = [{ code: "talking", label: "Triagem", active: true }];
      expect(await importContactList(db, "sale", only)).toBe("added");
      expect((await readContactConfig(db)).stages.sale).toEqual([
        { code: "talking", label: "Triagem", active: true },
        { code: "visit_scheduled", label: "Visita marcada", active: false },
        { code: "proposal", label: "Proposta", active: false },
      ]);
    });
  });
});
