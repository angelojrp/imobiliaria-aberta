import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, brasiliaToDate, dateToBrasilia } from "../src/agenda/model.js";
import {
  addOffer,
  createListing,
  findProperty,
  publishOffer,
  setOfferAvailability,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import {
  countContacts,
  eraseContact,
  listContacts,
  monthSummary,
  purgeExpiredContacts,
  setContactStage,
} from "../src/contacts/contacts.js";
import {
  CONTACT_STATUS_LABELS,
  CONTACT_STATUSES,
  LOST_REASON_LABELS,
  LOST_REASONS,
} from "../src/contacts/model.js";
import { appSettings, contacts, visits } from "../src/db/schema.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { nextStep, visitDayText } from "../src/views/contacts.js";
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

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

describe("etapas dos contatos (#170)", async () => {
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
    if (!sale) throw new Error("Oferta não criada.");
    return { id, sale };
  }

  async function seedContact(
    offerId: string,
    overrides: Partial<typeof contacts.$inferInsert> = {},
  ): Promise<string> {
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

  async function row(id: string) {
    const [found] = await db.select().from(contacts).where(eq(contacts.id, id));
    return found;
  }

  describe("vocabulário", () => {
    it("tem as seis etapas e os cinco motivos de perda, com rótulo", () => {
      expect(CONTACT_STATUSES).toEqual([
        "new",
        "talking",
        "visit_scheduled",
        "proposal",
        "closed",
        "lost",
      ]);
      expect(CONTACT_STATUSES.map((status) => CONTACT_STATUS_LABELS[status])).toEqual([
        "Novo",
        "Em conversa",
        "Visita marcada",
        "Proposta",
        "Fechado",
        "Perdido",
      ]);
      expect(LOST_REASONS.map((reason) => LOST_REASON_LABELS[reason])).toEqual([
        "Preço",
        "Imóvel vendido",
        "Desistiu",
        "Comprou com outro",
        "Sem retorno",
      ]);
    });
  });

  describe("próximo passo sugerido", () => {
    const now = new Date("2026-12-03T15:00:00.000Z"); // quinta-feira
    const base = {
      kind: "visit" as const,
      createdAt: new Date(now.getTime() - 25 * MINUTE),
      offerAvailable: true,
    };

    it("sugere um passo por etapa", () => {
      expect(nextStep({ ...base, status: "new", nextVisit: null }, now)).toBe(
        "Responder (chegou há 25 min)",
      );
      expect(nextStep({ ...base, status: "talking", nextVisit: null }, now)).toBe("Propor visita");
      expect(nextStep({ ...base, status: "proposal", nextVisit: null }, now)).toBe(
        "Levar proposta ao proprietário",
      );
      expect(nextStep({ ...base, status: "closed", nextVisit: null }, now)).toBe(
        "Marcar a oferta como indisponível",
      );
      expect(nextStep({ ...base, status: "lost", nextVisit: null }, now)).toBeNull();
    });

    it("fechado com a oferta já indisponível não sugere mais nada", () => {
      expect(
        nextStep({ ...base, offerAvailable: false, status: "closed", nextVisit: null }, now),
      ).toBeNull();
    });

    it("cita o dia da visita marcada, no horário de Brasília", () => {
      const at = (iso: string, confirmed = false) =>
        nextStep(
          {
            ...base,
            status: "visit_scheduled",
            nextVisit: { startsAt: new Date(iso), confirmed },
          },
          now,
        );
      expect(at("2026-12-03T18:00:00.000Z")).toBe("Confirmar visita de hoje");
      expect(at("2026-12-04T18:00:00.000Z")).toBe("Confirmar visita de amanhã");
      expect(at("2026-12-07T18:00:00.000Z")).toBe("Confirmar visita de segunda");
      expect(at("2026-12-09T18:00:00.000Z")).toBe("Confirmar visita de quarta");
      expect(at("2026-12-10T18:00:00.000Z")).toBe("Confirmar visita do dia 10/12");
      expect(at("2026-12-20T18:00:00.000Z")).toBe("Confirmar visita do dia 20/12");
      expect(at("2026-12-09T18:00:00.000Z", true)).toBe("Fazer a visita de quarta");
      expect(nextStep({ ...base, status: "visit_scheduled", nextVisit: null }, now)).toBe(
        "Registrar o retorno da visita",
      );
      // 23h de Brasília ainda é o mesmo dia, mesmo já sendo o dia seguinte em UTC.
      expect(visitDayText(new Date("2026-12-04T01:30:00.000Z"), now)).toBe("hoje");
    });
  });

  describe("mudança de etapa", () => {
    it("perdido exige um dos cinco motivos e não muda nada sem ele", async () => {
      const { sale } = await seedListing();
      const id = await seedContact(sale.id);
      expect(await setContactStage(db, id, "lost", null)).toBe("reason-required");
      expect(await setContactStage(db, id, "lost", "")).toBe("reason-required");
      expect(await setContactStage(db, id, "lost", "outro-motivo")).toBe("reason-required");
      expect(await row(id)).toMatchObject({ status: "new", lostReason: null, closedAt: null });
      for (const reason of LOST_REASONS) {
        expect(await setContactStage(db, id, "lost", reason)).toBe("changed");
        expect(await row(id)).toMatchObject({ status: "lost", lostReason: reason });
      }
    });

    it("encerrar marca o início do prazo, e reabrir limpa o prazo e o motivo", async () => {
      const { sale } = await seedListing();
      const id = await seedContact(sale.id);
      const now = new Date("2026-12-03T15:00:00.000Z");
      expect(await setContactStage(db, id, "closed", null, now)).toBe("changed");
      expect(await row(id)).toMatchObject({ status: "closed", lostReason: null, closedAt: now });
      expect(await setContactStage(db, id, "closed", null, now)).toBe("unchanged");
      // O motivo enviado numa etapa que não é a de perda é descartado.
      const later = new Date(now.getTime() + DAY);
      expect(await setContactStage(db, id, "lost", "price", later)).toBe("changed");
      expect(await row(id)).toMatchObject({ status: "lost", lostReason: "price", closedAt: later });
      // Trocar só o motivo mantém o dia do encerramento.
      const afterThat = new Date(later.getTime() + DAY);
      expect(await setContactStage(db, id, "lost", "sold", afterThat)).toBe("changed");
      expect(await row(id)).toMatchObject({ lostReason: "sold", closedAt: later });
      expect(await setContactStage(db, id, "proposal", "price", afterThat)).toBe("changed");
      expect(await row(id)).toMatchObject({ status: "proposal", lostReason: null, closedAt: null });
    });

    it("não muda o contato apagado nem o inexistente", async () => {
      const { sale } = await seedListing();
      const id = await seedContact(sale.id);
      await eraseContact(db, id);
      expect(await setContactStage(db, id, "talking", null)).toBe("not-found");
      expect(await setContactStage(db, randomUUID(), "talking", null)).toBe("not-found");
    });

    it("conta os contatos de cada etapa", async () => {
      const { sale } = await seedListing();
      await seedContact(sale.id);
      await seedContact(sale.id, { status: "proposal" });
      await seedContact(sale.id, { status: "proposal" });
      await seedContact(sale.id, { status: "lost", lostReason: "price", closedAt: new Date() });
      const owner = { userId: team.owner.id, role: "owner" as const, memberId: null };
      expect(await countContacts(db, owner)).toEqual({
        new: 1,
        talking: 0,
        visit_scheduled: 0,
        proposal: 2,
        closed: 0,
        lost: 1,
      });
    });
  });

  describe("no painel", () => {
    it("o corretor move um contato pelo botão, sem JavaScript", async () => {
      const { sale } = await seedListing();
      const id = await seedContact(sale.id);
      const jar = await loginWithLink(app, mailer, team.assistant.email);
      const detail = await browse(app, jar, { url: `/painel/contatos/${id}` });
      expect(detail.body).toContain("Próximo passo:");
      expect(detail.body).toContain("Responder (chegou agora)");
      // Os botões estão no próprio contato e na página aberta pelo quadro; a etapa atual não é botão.
      const form = await browse(app, jar, { url: `/painel/contatos/${id}/etapa` });
      expect(form.statusCode).toBe(200);
      for (const body of [detail.body, form.body]) {
        expect(body).toContain('<span class="stage" aria-current="step">Novo</span>');
        expect(body).toContain('name="etapa" value="visit_scheduled">Visita marcada</button>');
        expect(body).toContain(`href="/painel/contatos/${id}/etapa?etapa=lost"`);
        // O motivo só aparece em Perdido.
        expect(body).not.toContain('name="motivo"');
      }
      const response = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${id}/etapa`,
        form: { _csrf: csrfFrom(form.body), etapa: "proposal" },
      });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe(`/painel/contatos/${id}?aviso=etapa`);
      expect(await row(id)).toMatchObject({ status: "proposal" });
      const after = await browse(app, jar, { url: response.headers.location as string });
      expect(after.body).toContain("Etapa atualizada.");
      expect(after.body).toContain("Levar proposta ao proprietário");
    });

    it("Perdido abre a página com um botão por motivo", async () => {
      const { sale } = await seedListing();
      const id = await seedContact(sale.id);
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const page = await browse(app, jar, {
        url: `/painel/contatos/${id}/etapa?etapa=lost&voltar=etapas`,
      });
      expect(page.body).toContain('name="etapa" value="lost"');
      for (const reason of LOST_REASONS) {
        expect(page.body).toContain(
          `name="motivo" value="${reason}">${LOST_REASON_LABELS[reason]}</button>`,
        );
      }
      expect(page.body).toContain('name="voltar" value="etapas"');
    });

    it("perdido sem motivo volta ao formulário com o aviso e não grava", async () => {
      const { sale } = await seedListing();
      const id = await seedContact(sale.id);
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const form = await browse(app, jar, { url: `/painel/contatos/${id}/etapa` });
      const response = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${id}/etapa`,
        form: { _csrf: csrfFrom(form.body), etapa: "lost", motivo: "" },
      });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Escolha o motivo da perda.");
      expect(response.body).toContain('name="motivo" value="price"');
      expect(await row(id)).toMatchObject({ status: "new", lostReason: null });
      // Um motivo fora da lista também não vale.
      const invented = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${id}/etapa`,
        form: { _csrf: csrfFrom(form.body), etapa: "lost", motivo: "<b>x</b>" },
      });
      expect(invented.statusCode).toBe(400);
      expect(invented.body).not.toContain("<b>x</b>");
      expect(await row(id)).toMatchObject({ status: "new" });
    });

    it("perdido com um dos cinco motivos grava e aparece na lista", async () => {
      const { sale } = await seedListing();
      const id = await seedContact(sale.id);
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const form = await browse(app, jar, { url: `/painel/contatos/${id}/etapa?voltar=etapas` });
      const response = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${id}/etapa`,
        form: {
          _csrf: csrfFrom(form.body),
          etapa: "lost",
          motivo: "other_broker",
          voltar: "etapas",
        },
      });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe("/painel/contatos?vista=etapas&aviso=etapa");
      expect(await row(id)).toMatchObject({ status: "lost", lostReason: "other_broker" });
      const list = await browse(app, jar, { url: "/painel/contatos?situacao=perdidos" });
      expect(list.body).toContain("Ana Souza · visita");
      expect(list.body).toContain("Motivo: comprou com outro");
      const detail = await browse(app, jar, { url: `/painel/contatos/${id}` });
      expect(detail.body).toContain("Motivo: comprou com outro");
    });

    it("etapa fora da lista não muda nada", async () => {
      const { sale } = await seedListing();
      const id = await seedContact(sale.id);
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const form = await browse(app, jar, { url: `/painel/contatos/${id}/etapa` });
      const response = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${id}/etapa`,
        form: { _csrf: csrfFrom(form.body), etapa: "arquivado" },
      });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Escolha uma das etapas.");
      expect(await row(id)).toMatchObject({ status: "new" });
    });

    it("exige sessão e o token CSRF", async () => {
      const { sale } = await seedListing();
      const id = await seedContact(sale.id);
      const anonymous = await app.inject({ url: `/painel/contatos/${id}/etapa` });
      expect(anonymous.statusCode).toBe(303);
      expect(anonymous.headers.location).toMatch(/^\/entrar(\?|$)/);
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const noToken = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${id}/etapa`,
        form: { etapa: "talking" },
      });
      expect(noToken.statusCode).toBe(403);
      // O arrastar do quadro envia o token no cabeçalho.
      const board = await browse(app, jar, { url: "/painel/contatos?vista=etapas" });
      const viaHeader = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${id}/etapa`,
        form: { etapa: "talking", voltar: "etapas" },
        headers: { "x-csrf-token": board.body.match(/data-csrf="([^"]+)"/)?.[1] ?? "" },
      });
      expect(viaHeader.statusCode).toBe(303);
      expect(await row(id)).toMatchObject({ status: "talking" });
    });

    it("o corretor muda só a etapa dos contatos que vê", async () => {
      const own = await seedListing("Casa do corretor", broker.memberId);
      const other = await seedListing("Casa de outra pessoa");
      const ownContact = await seedContact(own.sale.id);
      const otherContact = await seedContact(other.sale.id, { name: "Interessado Alheio" });
      const jar = await loginWithLink(app, mailer, broker.email);
      const page = await browse(app, jar, { url: `/painel/contatos/${ownContact}/etapa` });
      expect(page.statusCode).toBe(200);
      const csrf = csrfFrom(page.body);
      expect(
        (
          await browse(app, jar, {
            method: "POST",
            url: `/painel/contatos/${ownContact}/etapa`,
            form: { _csrf: csrf, etapa: "proposal" },
          })
        ).statusCode,
      ).toBe(303);
      for (const url of [
        `/painel/contatos/${otherContact}/etapa`,
        `/painel/contatos/${randomUUID()}/etapa`,
        "/painel/contatos/nao-e-um-id/etapa",
      ]) {
        expect((await browse(app, jar, { url })).statusCode).toBe(404);
        const response = await browse(app, jar, {
          method: "POST",
          url,
          form: { _csrf: csrf, etapa: "closed" },
        });
        expect(response.statusCode).toBe(404);
        expect(response.body).not.toContain("Interessado Alheio");
      }
      expect(await row(otherContact)).toMatchObject({ status: "new" });
    });

    it("a lista tem uma aba por etapa, com a contagem", async () => {
      const { sale } = await seedListing();
      await seedContact(sale.id, { status: "visit_scheduled" });
      await seedContact(sale.id, { status: "proposal" });
      await seedContact(sale.id, { status: "closed", closedAt: new Date() });
      await seedContact(sale.id, { status: "lost", lostReason: "price", closedAt: new Date() });
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const list = await browse(app, jar, { url: "/painel/contatos?situacao=proposta" });
      for (const label of ["Novos", "Em conversa", "Visita marcada", "Proposta", "Fechados"]) {
        expect(list.body).toMatch(new RegExp(`${label}</span><span class="n">\\d+<`));
      }
      expect(list.body).toMatch(/Perdidos<\/span><span class="n">1</);
      expect(list.body).toMatch(/Todos<\/span><span class="n">4</);
      expect(list.body).toContain('aria-current="page"');
    });
  });

  describe("Responder no WhatsApp (#274)", () => {
    it("registra a resposta, passa pela página do WhatsApp e deixa desfazer", async () => {
      const { sale } = await seedListing();
      const id = await seedContact(sale.id);
      const jar = await loginWithLink(app, mailer, team.assistant.email);
      const url = `/painel/contatos/${id}`;
      const page = await browse(app, jar, { url });
      expect(page.body).toContain(`action="${url}/responder"`);
      expect(page.body).toContain("/assets/responder.js");
      expect(page.body).toContain('href="tel:+5511900000000"');
      expect(page.body).not.toContain("Desfazer");
      const csrf = csrfFrom(page.body);
      const noToken = await browse(app, jar, { method: "POST", url: `${url}/responder`, form: {} });
      expect(noToken.statusCode).toBe(403);
      expect(await row(id)).toMatchObject({ status: "new" });

      const response = await browse(app, jar, {
        method: "POST",
        url: `${url}/responder`,
        form: { _csrf: csrf },
      });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe(`${url}/whatsapp`);
      expect(await row(id)).toMatchObject({ status: "talking" });
      const passage = await browse(app, jar, { url: `${url}/whatsapp` });
      expect(passage.statusCode).toBe(200);
      expect(passage.headers.refresh).toMatch(/^0;url=https:\/\/wa\.me\/5511900000000\?text=/);
      expect(passage.headers["content-security-policy"]).toContain("form-action 'self'");
      expect(passage.headers["cache-control"]).toBe("no-store");

      // Na volta, o contato oferece desfazer; já respondido, o WhatsApp é um link comum.
      const back = await browse(app, jar, { url });
      expect(back.body).toContain("Resposta registrada.");
      expect(back.body).toContain(`action="${url}/desfazer"`);
      expect(back.body).not.toContain(`action="${url}/responder"`);
      const undone = await browse(app, jar, {
        method: "POST",
        url: `${url}/desfazer`,
        form: { _csrf: csrf },
      });
      expect(undone.headers.location).toBe(`${url}?aviso=desfeito`);
      expect(await row(id)).toMatchObject({ status: "new" });
    });

    it("responder e desfazer não mexem no contato que já avançou", async () => {
      const { sale } = await seedListing();
      const id = await seedContact(sale.id, { status: "proposal" });
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const url = `/painel/contatos/${id}`;
      const csrf = csrfFrom((await browse(app, jar, { url })).body);
      for (const action of ["responder", "desfazer"]) {
        const response = await browse(app, jar, {
          method: "POST",
          url: `${url}/${action}`,
          form: { _csrf: csrf },
        });
        expect(response.statusCode).toBe(303);
        expect(await row(id)).toMatchObject({ status: "proposal" });
      }
      expect((await browse(app, jar, { url })).body).not.toContain("Desfazer");
    });

    it("exige sessão, e o corretor responde só os contatos que vê", async () => {
      const own = await seedListing("Casa do corretor", broker.memberId);
      const other = await seedListing("Casa de outra pessoa");
      const ownId = await seedContact(own.sale.id);
      const otherId = await seedContact(other.sale.id, { name: "Interessado Alheio" });
      const anonymous = await app.inject({ url: `/painel/contatos/${ownId}/whatsapp` });
      expect(anonymous.statusCode).toBe(303);
      expect(anonymous.headers.location).toMatch(/^\/entrar(\?|$)/);
      const jar = await loginWithLink(app, mailer, broker.email);
      const csrf = csrfFrom((await browse(app, jar, { url: `/painel/contatos/${ownId}` })).body);
      for (const id of [otherId, randomUUID(), "nao-e-um-id"]) {
        const passage = await browse(app, jar, { url: `/painel/contatos/${id}/whatsapp` });
        expect(passage.statusCode).toBe(404);
        expect(passage.headers.refresh).toBeUndefined();
        for (const action of ["responder", "desfazer"]) {
          const response = await browse(app, jar, {
            method: "POST",
            url: `/painel/contatos/${id}/${action}`,
            form: { _csrf: csrf },
          });
          expect(response.statusCode).toBe(404);
          expect(response.body).not.toContain("Interessado Alheio");
        }
      }
      expect(await row(otherId)).toMatchObject({ status: "new" });
      const mine = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${ownId}/responder`,
        form: { _csrf: csrf },
      });
      expect(mine.statusCode).toBe(303);
      expect(await row(ownId)).toMatchObject({ status: "talking" });
    });
  });

  describe("quadro por etapa", () => {
    it("tem uma coluna por etapa, com a contagem e o próximo passo de cada cartão", async () => {
      const { sale } = await seedListing();
      const now = Date.now();
      await seedContact(sale.id, {
        name: "Pessoa Nova",
        createdAt: new Date(now - 25 * MINUTE),
      });
      await seedContact(sale.id, { name: "Pessoa Conversa", status: "talking" });
      await seedContact(sale.id, { name: "Pessoa Proposta", status: "proposal" });
      await seedContact(sale.id, {
        name: "Pessoa Fechada",
        status: "closed",
        closedAt: new Date(),
      });
      await seedContact(sale.id, {
        name: "Pessoa Perdida",
        status: "lost",
        lostReason: "price",
        closedAt: new Date(),
      });
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const page = await browse(app, jar, { url: "/painel/contatos?vista=etapas" });
      expect(page.statusCode).toBe(200);
      for (const status of CONTACT_STATUSES) {
        expect(page.body).toContain(`data-stage="${status}"`);
        expect(page.body).toContain(`>${CONTACT_STATUS_LABELS[status]}</span>`);
      }
      expect(page.body).toContain("Responder (chegou há 25 min)");
      expect(page.body).toContain("Propor visita");
      expect(page.body).toContain("Levar proposta ao proprietário");
      expect(page.body).toContain("Marcar a oferta como indisponível");
      expect(page.body).toContain("Motivo: preço");
      expect(page.body).toContain(">Mudar etapa</a>");
      expect(page.body).toContain('aria-current="page"');
      // O arrastar é só melhoria: o script entra, mas o botão já funciona sem ele.
      expect(page.body).toMatch(/<script src="\/assets\/etapas\.js\?v=[0-9a-f]+" defer><\/script>/);
      const script = await app.inject({
        url: "/assets/etapas.js",
      });
      expect(script.statusCode).toBe(200);
      expect(script.headers["content-type"]).toContain("javascript");
      // Cada cartão leva à página do formulário.
      expect(page.body).toMatch(/href="\/painel\/contatos\/[0-9a-f-]+\/etapa\?voltar=etapas"/);
      // A lista não carrega o script.
      const list = await browse(app, jar, { url: "/painel/contatos" });
      expect(list.body).not.toContain("etapas.js");
    });

    it("o contato fechado deixa de sugerir marcar a oferta depois que ela fica indisponível", async () => {
      const { id, sale } = await seedListing();
      await seedContact(sale.id, { status: "closed", closedAt: new Date() });
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const before = await browse(app, jar, { url: "/painel/contatos?vista=etapas" });
      expect(before.body).toContain("Marcar a oferta como indisponível");
      expect(await setOfferAvailability(db, id, sale.id, false)).toBe(true);
      const after = await browse(app, jar, { url: "/painel/contatos?vista=etapas" });
      expect(after.body).not.toContain("Marcar a oferta como indisponível");
    });

    it("ao fechar, oferece tirar o imóvel do site só a quem o mantém", async () => {
      const own = await seedListing("Casa do corretor", broker.memberId);
      const other = await seedListing("Casa de outra pessoa");
      const ownId = await seedContact(own.sale.id, { status: "closed", closedAt: new Date() });
      // O contato foi atribuído ao corretor, mas o imóvel não é dele.
      const assigned = await seedContact(other.sale.id, {
        status: "closed",
        closedAt: new Date(),
        assignedMemberId: broker.memberId,
      });
      const jar = await loginWithLink(app, mailer, broker.email);
      const mine = await browse(app, jar, { url: `/painel/contatos/${ownId}` });
      expect(mine.body).toContain("A oferta de venda continua no site.");
      const action = `/painel/imoveis/${own.id}/ofertas/${own.sale.id}/indisponivel`;
      expect(mine.body).toContain(`action="${action}"`);
      const foreign = await browse(app, jar, { url: `/painel/contatos/${assigned}` });
      expect(foreign.statusCode).toBe(200);
      expect(foreign.body).toContain("Marcar a oferta como indisponível");
      expect(foreign.body).not.toContain("Tirar do site");
      expect(foreign.body).not.toContain(`href="/painel/imoveis/${other.id}"`);
      const removed = await browse(app, jar, {
        method: "POST",
        url: action,
        form: { _csrf: csrfFrom(mine.body) },
      });
      expect(removed.statusCode).toBe(303);
      expect(
        (await findProperty(db, own.id))?.offers.find((o) => o.id === own.sale.id),
      ).toMatchObject({ available: false });
      const after = await browse(app, jar, { url: `/painel/contatos/${ownId}` });
      expect(after.body).not.toContain("Tirar do site");
    });

    it("a coluna avisa quando há mais cartões do que cabem", async () => {
      const { sale } = await seedListing();
      for (let index = 0; index < 31; index++)
        await seedContact(sale.id, { name: `Pessoa ${index}` });
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const page = await browse(app, jar, { url: "/painel/contatos?vista=etapas" });
      expect(page.body).toMatch(/href="\/painel\/contatos\?situacao=novos">Ver os 31 na lista</);
    });

    it("a etapa Visita marcada cita o dia da próxima visita", async () => {
      const { id, sale } = await seedListing();
      const contactId = await seedContact(sale.id, { status: "visit_scheduled" });
      const tomorrow = addDays(dateToBrasilia(new Date()).day, 1);
      const startsAt = brasiliaToDate(tomorrow, "10:00");
      if (!startsAt) throw new Error("Dia inválido.");
      await db.insert(visits).values({
        id: randomUUID(),
        propertyId: id,
        contactId,
        guestName: null,
        agentUserId: team.owner.id,
        startsAt,
        status: "pending",
        createdByUserId: team.owner.id,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const jar = await loginWithLink(app, mailer, team.owner.email);
      const page = await browse(app, jar, { url: "/painel/contatos?vista=etapas" });
      expect(page.body).toContain("Confirmar visita de amanhã");
      const owner = { userId: team.owner.id, role: "owner" as const, memberId: null };
      const [card] = await listContacts(db, owner, "visit_scheduled");
      expect(card?.nextVisit).toEqual({ startsAt, confirmed: false });
    });
  });

  describe("resumo do mês", () => {
    const now = new Date("2026-12-15T15:00:00.000Z");
    const owner = () => ({ userId: team.owner.id, role: "owner" as const, memberId: null });

    it("conta os contatos do mês, os fechados, os perdidos e o motivo mais comum", async () => {
      const { sale } = await seedListing();
      const thisMonth = new Date("2026-12-10T15:00:00.000Z");
      const lastMonth = new Date("2026-11-20T15:00:00.000Z");
      for (const reason of ["price", "price", "price", "price", "sold", "gave_up"] as const) {
        await seedContact(sale.id, {
          status: "lost",
          lostReason: reason,
          createdAt: thisMonth,
          closedAt: thisMonth,
        });
      }
      await seedContact(sale.id, { status: "closed", createdAt: thisMonth, closedAt: thisMonth });
      await seedContact(sale.id, { status: "closed", createdAt: lastMonth, closedAt: thisMonth });
      // Do mês passado, encerrado no mês passado: fora de fechados e perdidos.
      await seedContact(sale.id, { status: "closed", createdAt: lastMonth, closedAt: lastMonth });
      await seedContact(sale.id, {
        status: "lost",
        lostReason: "sold",
        createdAt: lastMonth,
        closedAt: lastMonth,
      });
      await seedContact(sale.id, { status: "talking", createdAt: thisMonth });
      expect(await monthSummary(db, owner(), now)).toEqual({
        total: 8,
        closed: 2,
        lost: 6,
        topReason: { reason: "price", count: 4 },
        byChannel: [{ channel: "site", count: 8 }],
      });
    });

    it("sem perdidos, não há motivo mais comum; empate fica com o primeiro da lista", async () => {
      const { sale } = await seedListing();
      expect(await monthSummary(db, owner(), now)).toEqual({
        total: 0,
        closed: 0,
        lost: 0,
        topReason: null,
        byChannel: [],
      });
      const day = new Date("2026-12-10T15:00:00.000Z");
      for (const reason of ["sold", "price"] as const) {
        await seedContact(sale.id, {
          status: "lost",
          lostReason: reason,
          createdAt: day,
          closedAt: day,
        });
      }
      expect((await monthSummary(db, owner(), now)).topReason).toEqual({
        reason: "price",
        count: 1,
      });
    });

    it("o mês é o de Brasília, não o de UTC", async () => {
      const { sale } = await seedListing();
      // 01/12 00:30 em Brasília é 01/12 03:30 em UTC: já é dezembro.
      await seedContact(sale.id, { createdAt: new Date("2026-12-01T03:30:00.000Z") });
      // 30/11 23:30 em Brasília é 01/12 02:30 em UTC: ainda é novembro.
      await seedContact(sale.id, { createdAt: new Date("2026-12-01T02:30:00.000Z") });
      expect((await monthSummary(db, owner(), now)).total).toBe(1);
      // Dezembro vira janeiro: o mês de 31/12 inclui o fim do ano.
      const newYear = new Date("2026-12-31T20:00:00.000Z");
      expect((await monthSummary(db, owner(), newYear)).total).toBe(1);
    });

    it("conta o contato apagado, que fica sem identificação", async () => {
      const { sale } = await seedListing();
      const id = await seedContact(sale.id);
      await setContactStage(db, id, "lost", "gave_up");
      await eraseContact(db, id);
      expect(await row(id)).toMatchObject({ name: null, status: "lost", lostReason: "gave_up" });
      const summary = await monthSummary(db, owner());
      expect(summary).toMatchObject({ total: 1, lost: 1, topReason: { reason: "gave_up" } });
    });

    it("o contato do dia 1º apagado continua no mês em que chegou", async () => {
      const { sale } = await seedListing();
      // 01/12 09:00 em Brasília; apagado no mesmo dia.
      const arrived = new Date("2026-12-01T12:00:00.000Z");
      const id = await seedContact(sale.id, { createdAt: arrived });
      await eraseContact(db, id, arrived);
      expect((await row(id))?.createdAt.toISOString()).toBe("2026-12-01T03:00:00.000Z");
      expect(await monthSummary(db, owner(), now)).toMatchObject({
        total: 1,
        lost: 1,
        topReason: { reason: "no_reply" },
      });
    });

    it("o corretor vê só o resumo dos contatos que enxerga", async () => {
      const own = await seedListing("Casa do corretor", broker.memberId);
      const other = await seedListing("Casa de outra pessoa");
      const day = new Date("2026-12-10T15:00:00.000Z");
      await seedContact(own.sale.id, { status: "closed", createdAt: day, closedAt: day });
      await seedContact(other.sale.id, {
        status: "lost",
        lostReason: "price",
        createdAt: day,
        closedAt: day,
      });
      const actor = { userId: broker.id, role: "broker" as const, memberId: broker.memberId };
      expect(await monthSummary(db, actor, now)).toEqual({
        total: 1,
        closed: 1,
        lost: 0,
        topReason: null,
        byChannel: [{ channel: "site", count: 1 }],
      });
    });

    it("aparece no topo da lista e do quadro", async () => {
      const { sale } = await seedListing();
      await seedContact(sale.id, { status: "closed", closedAt: new Date() });
      for (const reason of ["price", "price", "sold"] as const) {
        await seedContact(sale.id, { status: "lost", lostReason: reason, closedAt: new Date() });
      }
      const jar = await loginWithLink(app, mailer, team.owner.email);
      for (const url of ["/painel/contatos", "/painel/contatos?vista=etapas"]) {
        const page = await browse(app, jar, { url });
        expect(page.body).toContain("Resumo do mês");
        expect(page.body).toMatch(/Contatos<\/dt>\s*<dd class="num">4</);
        expect(page.body).toMatch(/Fechados<\/dt>\s*<dd class="num">1</);
        expect(page.body).toMatch(/Perdidos<\/dt>\s*<dd class="num">3</);
        expect(page.body).toContain("2 por preço");
      }
    });
  });

  describe("prazo de guarda", () => {
    it("o perdido segue o prazo do encerrado e o apagado mantém a etapa e o motivo", async () => {
      const now = new Date();
      const old = new Date(now.getTime() - 200 * DAY);
      const { sale } = await seedListing();
      const lost = await seedContact(sale.id, {
        status: "lost",
        lostReason: "price",
        createdAt: old,
        updatedAt: old,
        closedAt: old,
      });
      const won = await seedContact(sale.id, {
        status: "closed",
        createdAt: old,
        updatedAt: old,
        closedAt: old,
      });
      const open = await seedContact(sale.id, {
        status: "proposal",
        createdAt: old,
        updatedAt: old,
      });
      const owner = { userId: team.owner.id, role: "owner" as const, memberId: null };
      expect(await listContacts(db, owner, "all", now)).toHaveLength(0);
      expect(await purgeExpiredContacts(db, now)).toBe(3);
      expect(await row(lost)).toMatchObject({ name: null, status: "lost", lostReason: "price" });
      expect(await row(won)).toMatchObject({ name: null, status: "closed", lostReason: null });
      // O aberto esquecido vira perdido "sem retorno".
      expect(await row(open)).toMatchObject({ name: null, status: "lost", lostReason: "no_reply" });
    });
  });
});
