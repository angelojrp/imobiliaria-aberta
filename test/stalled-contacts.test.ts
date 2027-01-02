import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import {
  eraseContact,
  findContact,
  listStalledContacts,
  reassignContact,
  saveContactRequest,
  setContactStage,
} from "../src/contacts/contacts.js";
import { ROTATION_LAST_KEY, saveDistribution } from "../src/contacts/distribution.js";
import type { ContactStatus } from "../src/contacts/model.js";
import { parseStalledDays, readStalledDays, stalledFor } from "../src/contacts/stalled.js";
import { appSettings, contacts, properties, teamMembers } from "../src/db/schema.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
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

const DAY = 24 * 60 * 60 * 1000;

describe("prazo do contato parado (#490)", () => {
  const now = new Date("2026-03-10T12:00:00Z");
  const since = (days: number) => new Date(now.getTime() - days * DAY);

  it("marca o contato aberto a partir do prazo, em dias inteiros", () => {
    expect(
      stalledFor({ status: "talking", updatedAt: since(1.9), lastReturnAt: null }, now, 2),
    ).toBeNull();
    expect(stalledFor({ status: "talking", updatedAt: since(2), lastReturnAt: null }, now, 2)).toBe(
      2,
    );
    expect(stalledFor({ status: "new", updatedAt: since(5.5), lastReturnAt: null }, now, 2)).toBe(
      5,
    );
  });

  it("nunca marca o contato fechado ou perdido", () => {
    for (const status of ["closed", "lost"] as ContactStatus[]) {
      expect(stalledFor({ status, updatedAt: since(30), lastReturnAt: null }, now, 2)).toBeNull();
    }
  });

  it("aceita só prazos de 1 a 365 dias", () => {
    expect(parseStalledDays("1")).toBe(1);
    expect(parseStalledDays("365")).toBe(365);
    for (const value of ["0", "366", "-2", "1.5", "", "dois", undefined]) {
      expect(parseStalledDays(value)).toBeUndefined();
    }
  });
});

describe("troca de responsável e contatos parados (#490)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users_: SeededUsers;
  let bia: SeededBroker;
  let caio: SeededBroker;

  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    await app.backgroundTasks.settled();
    await resetCatalogData(db);
    house.neighborhoodId = await seedNeighborhood(db, "Centro");
    await resetAuthData(db);
    mailer.messages.length = 0;
    await db.insert(appSettings).values([
      ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      { key: SITE_KEYS.whatsapp, value: "5573999990000" },
      // Com CRECI, a pendência dele não entra nas contagens.
      { key: SITE_KEYS.creci, value: "CRECI-BA 00000-F" },
    ]);
    users_ = await seedUsers(db);
    bia = await seedBroker(db, "Bia Corretora", "bia@imobiliaria-exemplo.test", "5573999991001");
    caio = await seedBroker(db, "Caio Corretor", "caio@imobiliaria-exemplo.test", "5573999991002");
  });

  let phone = 0;
  /** Contato de um anúncio novo; `memberId` é a pessoa responsável pelo imóvel. */
  async function seedContact(
    name: string,
    {
      assigned = null,
      responsible,
      status = "new",
      idleDays = 0,
    }: {
      assigned?: string | null;
      responsible?: string;
      status?: ContactStatus;
      idleDays?: number;
    } = {},
  ) {
    const propertyId = await createListing(db, house, {
      purpose: "sale",
      priceCents: 48_000_000,
    });
    const offer = (await findProperty(db, propertyId))?.offers[0];
    if (!offer) throw new Error("Oferta não criada.");
    await publishOffer(db, propertyId, offer.id);
    // Com a marca, a pendência de autorização (#577) não entra nas contagens.
    await db
      .update(properties)
      .set({ authorizationWaiver: "own" })
      .where(eq(properties.id, propertyId));
    phone++;
    const { id } = await saveContactRequest(
      db,
      {
        offerId: offer.id,
        kind: "visit",
        name,
        phone: `55119${String(phone).padStart(8, "0")}`,
        email: null,
        period: "morning",
        message: null,
        origin: "direct",
      },
      accepted(),
    );
    // O responsável entra depois, para a atribuição ficar a escolhida pelo teste.
    if (responsible) await setResponsibleMember(db, propertyId, responsible);
    if (status !== "new") {
      await setContactStage(db, id, status, status === "lost" ? "price" : null);
    }
    const then = new Date(Date.now() - idleDays * DAY - 60_000);
    await db
      .update(contacts)
      .set({ assignedMemberId: assigned, updatedAt: then })
      .where(eq(contacts.id, id));
    return id;
  }

  const owner = () => loginWithLink(app, mailer, users_.owner.email);
  const assistant = () => loginWithLink(app, mailer, users_.assistant.email);
  const brokerJar = (person: SeededBroker) => loginWithLink(app, mailer, person.email);

  async function post(
    jar: Awaited<ReturnType<typeof owner>>,
    url: string,
    form: Record<string, string>,
    from = "/painel/seguranca",
  ) {
    const page = await browse(app, jar, { url: from });
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrfFrom(page.body), ...form } });
  }

  const row = async (id: string) =>
    (await db.select().from(contacts).where(eq(contacts.id, id)))[0];

  const actorOf = (person: SeededBroker) => ({
    userId: person.id,
    role: "broker" as const,
    memberId: person.memberId,
  });
  const staff = () => ({ userId: users_.owner.id, role: "owner" as const, memberId: null });

  describe("trocar responsável", () => {
    it("dono e assistente passam o contato; o novo vê, o anterior deixa de ver", async () => {
      const id = await seedContact("Ana Souza", { assigned: bia.memberId, idleDays: 5 });
      for (const [login, target] of [
        [owner, caio],
        [assistant, bia],
      ] as const) {
        const jar = await login();
        const response = await post(jar, `/painel/contatos/${id}/responsavel`, {
          responsavel: target.memberId,
        });
        expect(response.statusCode).toBe(303);
        expect(response.headers.location).toBe(`/painel/contatos/${id}?aviso=responsavel`);
        expect((await row(id))?.assignedMemberId).toBe(target.memberId);
        const previous = target === caio ? bia : caio;
        expect(await findContact(db, actorOf(target), id)).not.toBeNull();
        expect(await findContact(db, actorOf(previous), id)).toBeNull();
      }
    });

    it("quem mantém o imóvel continua vendo depois da troca", async () => {
      const id = await seedContact("Ana Souza", {
        assigned: bia.memberId,
        responsible: bia.memberId,
      });
      expect(await reassignContact(db, id, caio.memberId)).toBe("changed");
      expect(await findContact(db, actorOf(bia), id)).not.toBeNull();
      expect(await findContact(db, actorOf(caio), id)).not.toBeNull();
    });

    it("avisa o novo responsável, sem dado do interessado", async () => {
      const id = await seedContact("Ana Souza", { assigned: bia.memberId });
      const jar = await owner();
      await app.backgroundTasks.settled();
      mailer.messages.length = 0;
      const before = await browse(app, jar, { url: `/painel/contatos/${id}` });
      const response = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${id}/responsavel`,
        form: { _csrf: csrfFrom(before.body), responsavel: caio.memberId },
      });
      expect(response.statusCode).toBe(303);
      await app.backgroundTasks.settled();
      expect(mailer.messages.map((message) => message.to)).toEqual([caio.email]);
      const [message] = mailer.messages;
      expect(message?.subject).toContain("Novo pedido de visita");
      expect(`${message?.subject}${message?.text}${message?.html}`).not.toContain("Ana Souza");

      // Escolher de novo a mesma pessoa não muda nada nem avisa.
      mailer.messages.length = 0;
      await post(jar, `/painel/contatos/${id}/responsavel`, { responsavel: caio.memberId });
      await app.backgroundTasks.settled();
      expect(mailer.messages).toHaveLength(0);
    });

    it("não mexe na vez do rodízio", async () => {
      await saveDistribution(db, "rotation", [bia.memberId, caio.memberId]);
      const id = await seedContact("Ana Souza");
      const pointer = async () =>
        (await db.select().from(appSettings).where(eq(appSettings.key, ROTATION_LAST_KEY)))[0]
          ?.value;
      const before = await pointer();
      expect(before).toBe(bia.memberId);
      expect(await reassignContact(db, id, caio.memberId)).toBe("changed");
      expect(await pointer()).toBe(before);
    });

    it("o corretor não troca o responsável, nem do contato que é dele", async () => {
      const id = await seedContact("Ana Souza", {
        assigned: bia.memberId,
        responsible: bia.memberId,
      });
      const jar = await brokerJar(bia);
      const page = await browse(app, jar, { url: `/painel/contatos/${id}` });
      expect(page.statusCode).toBe(200);
      expect(page.body).not.toContain("Trocar responsável");
      const response = await browse(app, jar, {
        method: "POST",
        url: `/painel/contatos/${id}/responsavel`,
        form: { _csrf: csrfFrom(page.body), responsavel: caio.memberId },
      });
      expect(response.statusCode).toBe(403);
      expect((await row(id))?.assignedMemberId).toBe(bia.memberId);
    });

    it("não troca o de contato encerrado, apagado nem para quem não é da Equipe", async () => {
      const closed = await seedContact("Ana Souza", { status: "closed", assigned: bia.memberId });
      expect(await reassignContact(db, closed, caio.memberId)).toBe("closed");
      const jar = await owner();
      const page = await browse(app, jar, { url: `/painel/contatos/${closed}` });
      expect(page.body).not.toContain("Trocar responsável");

      const open = await seedContact("Beto Lima", { assigned: bia.memberId });
      expect(await reassignContact(db, open, "ausente")).toBe("invalid-member");
      await eraseContact(db, open);
      expect(await reassignContact(db, open, caio.memberId)).toBe("not-found");
      expect((await row(closed))?.assignedMemberId).toBe(bia.memberId);
      expect((await row(open))?.assignedMemberId).toBe(bia.memberId);
    });

    it("mostra no contato quem não tem acesso ao painel", async () => {
      await db.update(teamMembers).set({ userId: null }).where(eq(teamMembers.id, caio.memberId));
      const id = await seedContact("Ana Souza", { assigned: bia.memberId });
      const page = await browse(app, await owner(), { url: `/painel/contatos/${id}` });
      expect(page.body).toContain("Trocar responsável");
      expect(page.body).toContain("Caio Corretor (sem acesso ao painel)");
    });
  });

  describe("contatos parados", () => {
    it("marca na lista, nas etapas e no contato; a troca zera a contagem", async () => {
      const id = await seedContact("Ana Souza", { status: "talking", idleDays: 3 });
      const jar = await owner();
      for (const url of [
        "/painel/contatos?situacao=conversa",
        "/painel/contatos?vista=etapas",
        `/painel/contatos/${id}`,
      ]) {
        expect((await browse(app, jar, { url })).body).toContain("Parado há 3 dias");
      }
      await reassignContact(db, id, caio.memberId);
      expect((await browse(app, jar, { url: `/painel/contatos/${id}` })).body).not.toContain(
        "Parado há",
      );
    });

    it("entra nas pendências do início, sem repetir o contato novo", async () => {
      await seedContact("Ana Parada", { status: "talking", idleDays: 4 });
      await seedContact("Nina Nova", { idleDays: 3 });
      await seedContact("Rui Recente", { status: "talking" });
      const html = (await browse(app, await owner(), { url: "/painel" })).body;
      const block = html.match(/aria-labelledby="pendencia-parados"[\s\S]*?<\/section>/)?.[0] ?? "";
      expect(block).toContain("Ana Parada");
      expect(block).toContain("Parado há 4 dias");
      expect(block).not.toContain("Nina Nova");
      expect(block).not.toContain("Rui Recente");
      // O novo fica em "Contatos sem resposta", com a marca.
      expect(html).toContain("Parado há 3 dias");
      expect(html).toContain("2 pendências hoje");
    });

    it("não conta fechado, perdido nem apagado", async () => {
      await seedContact("Ana Fechada", { status: "closed", idleDays: 10 });
      await seedContact("Beto Perdido", { status: "lost", idleDays: 10 });
      const erased = await seedContact("Caco Apagado", { status: "talking", idleDays: 10 });
      await eraseContact(db, erased);
      expect(await listStalledContacts(db, staff(), new Date(), 2)).toEqual([]);
      const jar = await owner();
      for (const url of ["/painel", "/painel/contatos?situacao=todos"]) {
        expect((await browse(app, jar, { url })).body).not.toContain("Parado há");
      }
    });

    it("o corretor vê nas pendências só os contatos que enxerga", async () => {
      await seedContact("Ana da Bia", {
        status: "proposal",
        idleDays: 3,
        assigned: bia.memberId,
      });
      await seedContact("Beto do Caio", {
        status: "talking",
        idleDays: 3,
        assigned: caio.memberId,
      });
      const html = (await browse(app, await brokerJar(bia), { url: "/painel" })).body;
      expect(html).toContain("Ana da Bia");
      expect(html).not.toContain("Beto do Caio");
    });

    it("o dono ajusta o prazo; o assistente e o corretor não", async () => {
      await seedContact("Ana Souza", { status: "talking", idleDays: 3 });
      expect(await readStalledDays(db)).toBe(2);
      for (const jar of [await assistant(), await brokerJar(bia)]) {
        const response = await post(jar, "/painel/pendencias/contatos-parados", { dias: "9" });
        expect(response.statusCode).toBe(403);
      }
      const jar = await owner();
      const screen = await browse(app, jar, { url: "/painel/email" });
      expect(screen.body).toContain("Marcar como parado depois de quantos dias");
      const invalid = await post(jar, "/painel/pendencias/contatos-parados", { dias: "0" });
      expect(invalid.headers.location).toBe(
        "/painel/email?aviso=parados-invalido#contatos-parados",
      );
      expect(await readStalledDays(db)).toBe(2);
      const saved = await post(jar, "/painel/pendencias/contatos-parados", { dias: "5" });
      expect(saved.headers.location).toBe("/painel/email?aviso=parados-salvo");
      expect(await readStalledDays(db)).toBe(5);
      expect((await browse(app, jar, { url: "/painel" })).body).not.toContain("Parado há");
    });
  });
});
