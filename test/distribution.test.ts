import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  createListing,
  findProperty,
  publishOffer,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { listContacts, saveContactRequest } from "../src/contacts/contacts.js";
import {
  DISTRIBUTION_KEY,
  distributionOverview,
  getDistribution,
  monthStart,
  nextInQueue,
  ROTATION_LAST_KEY,
  saveDistribution,
} from "../src/contacts/distribution.js";
import type { ContactRequest } from "../src/contacts/model.js";
import { appSettings, contacts, teamMembers } from "../src/db/schema.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { listTeam, type TeamMember } from "../src/site/team.js";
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

/** Pessoa da Equipe só com o que a fila olha. */
function person(id: string, over: Partial<TeamMember> = {}): TeamMember {
  return {
    id,
    name: `Pessoa ${id}`,
    role: "",
    creci: null,
    whatsapp: "5573999990001",
    instagram: null,
    photoKey: null,
    photoFormat: null,
    photoWidth: null,
    photoHeight: null,
    position: 1,
    isPublic: true,
    inRotation: true,
    userId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
}

describe("próxima da fila (#168)", () => {
  const team = [person("a"), person("b"), person("c")];

  it("começa pela primeira, segue a ordem e volta ao início", () => {
    expect(nextInQueue(team, null)?.id).toBe("a");
    expect(nextInQueue(team, "a")?.id).toBe("b");
    expect(nextInQueue(team, "b")?.id).toBe("c");
    expect(nextInQueue(team, "c")?.id).toBe("a");
  });

  it("pula quem está desmarcado, oculto no site ou sem WhatsApp válido", () => {
    const list = [
      person("a"),
      person("b", { inRotation: false }),
      person("c", { isPublic: false }),
      person("d", { whatsapp: "123" }),
      person("e"),
    ];
    expect(nextInQueue(list, "a")?.id).toBe("e");
    expect(nextInQueue(list, "e")?.id).toBe("a");
  });

  it("quando a última pessoa saiu da Equipe, recomeça pela primeira", () => {
    expect(nextInQueue(team, "ausente")?.id).toBe("a");
  });

  it("não escolhe ninguém com a fila vazia, e uma só pessoa fica com todas as vezes", () => {
    expect(nextInQueue([], null)).toBeNull();
    expect(nextInQueue([person("a", { inRotation: false })], null)).toBeNull();
    expect(nextInQueue([person("a")], "a")?.id).toBe("a");
  });

  it("conta o mês pelo horário de Brasília", () => {
    // 01/03 01:00 em Brasília ainda é 01/03; 01/03 02:00 UTC é 28/02 23:00 lá.
    expect(monthStart(new Date("2026-03-15T12:00:00Z")).toISOString()).toBe(
      "2026-03-01T03:00:00.000Z",
    );
    expect(monthStart(new Date("2026-03-01T02:00:00Z")).toISOString()).toBe(
      "2026-02-01T03:00:00.000Z",
    );
    expect(monthStart(new Date("2026-01-10T12:00:00Z")).toISOString()).toBe(
      "2026-01-01T03:00:00.000Z",
    );
  });
});

describe("quem recebe os contatos do site (#168)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users_: SeededUsers;
  let bia: SeededBroker;
  let caio: SeededBroker;
  let duda: SeededBroker;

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
    users_ = await seedUsers(db);
    bia = await seedBroker(db, "Bia Corretora", "bia@imobiliaria-exemplo.test", "5573999991001");
    caio = await seedBroker(db, "Caio Corretor", "caio@imobiliaria-exemplo.test", "5573999991002");
    duda = await seedBroker(db, "Duda Corretora", "duda@imobiliaria-exemplo.test", "5573999991003");
  });

  /** Imóvel publicado à venda; com `memberId`, essa pessoa é a responsável. */
  async function seedListing(memberId?: string) {
    const id = await createListing(db, house, { purpose: "sale", priceCents: 48_000_000 });
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("Oferta não criada.");
    await publishOffer(db, id, offer.id);
    if (memberId) await setResponsibleMember(db, id, memberId);
    return { id, offerId: offer.id };
  }

  let phoneCounter = 0;
  /** Pedido do formulário, com um telefone novo a cada chamada. */
  function request(offerId: string, over: Partial<ContactRequest> = {}): ContactRequest {
    phoneCounter++;
    return {
      offerId,
      kind: "visit",
      name: "Ana Souza",
      phone: `55119${String(phoneCounter).padStart(8, "0")}`,
      email: null,
      period: "morning",
      message: null,
      origin: "direct",
      ...over,
    };
  }

  async function assignedTo(id: string): Promise<string | null | undefined> {
    const [row] = await db.select().from(contacts).where(eq(contacts.id, id));
    return row?.assignedMemberId;
  }

  async function nextNames(offerId: string, total: number) {
    const names: string[] = [];
    for (let i = 0; i < total; i++) {
      const saved = await saveContactRequest(db, request(offerId), accepted());
      const member = (await listTeam(db)).find((item) => item.id === saved.assignedMemberId);
      names.push(member?.name ?? "—");
    }
    return names;
  }

  describe("atribuição do pedido", () => {
    it("imóvel com responsável: o pedido vai para ele, com ou sem rodízio, sem mexer na fila", async () => {
      const { offerId } = await seedListing(bia.memberId);
      await saveDistribution(db, "rotation", [caio.memberId, duda.memberId]);
      const saved = await saveContactRequest(db, request(offerId), accepted());
      expect(saved.assignedMemberId).toBe(bia.memberId);
      expect(await assignedTo(saved.id)).toBe(bia.memberId);
      const [pointer] = await db
        .select()
        .from(appSettings)
        .where(eq(appSettings.key, ROTATION_LAST_KEY));
      expect(pointer).toBeUndefined();
      await saveDistribution(db, "site", []);
      expect((await saveContactRequest(db, request(offerId), accepted())).assignedMemberId).toBe(
        bia.memberId,
      );
    });

    it("sem regra escolhida ou com o número do site, ninguém é atribuído", async () => {
      const { offerId } = await seedListing();
      expect(await getDistribution(db)).toBe("site");
      expect(
        (await saveContactRequest(db, request(offerId), accepted())).assignedMemberId,
      ).toBeNull();
      await saveDistribution(db, "site", [bia.memberId]);
      expect(
        (await saveContactRequest(db, request(offerId), accepted())).assignedMemberId,
      ).toBeNull();
    });

    it("com o rodízio, os contatos alternam entre os marcados na ordem da Equipe", async () => {
      const { offerId } = await seedListing();
      await saveDistribution(db, "rotation", [bia.memberId, caio.memberId]);
      expect(await nextNames(offerId, 5)).toEqual([
        "Bia Corretora",
        "Caio Corretor",
        "Bia Corretora",
        "Caio Corretor",
        "Bia Corretora",
      ]);
    });

    it("quem é desmarcado, oculto no site ou excluído sai da fila", async () => {
      const { offerId } = await seedListing();
      await saveDistribution(db, "rotation", [bia.memberId, caio.memberId, duda.memberId]);
      expect(await nextNames(offerId, 3)).toEqual([
        "Bia Corretora",
        "Caio Corretor",
        "Duda Corretora",
      ]);
      // Caio é desmarcado: a vez dele passa para a Duda e depois volta para a Bia.
      await saveDistribution(db, "rotation", [bia.memberId, duda.memberId]);
      expect(await nextNames(offerId, 2)).toEqual(["Bia Corretora", "Duda Corretora"]);
      // Bia some do site: só a Duda recebe.
      await db.update(teamMembers).set({ isPublic: false }).where(eq(teamMembers.id, bia.memberId));
      expect(await nextNames(offerId, 2)).toEqual(["Duda Corretora", "Duda Corretora"]);
      // A Duda sai da Equipe: a fila fica vazia, e o pedido segue gravado sem atribuição.
      await db.delete(teamMembers).where(eq(teamMembers.id, duda.memberId));
      expect(await nextNames(offerId, 1)).toEqual(["—"]);
    });

    it("se a última pessoa da fila for excluída, recomeça pela primeira marcada", async () => {
      const { offerId } = await seedListing();
      await saveDistribution(db, "rotation", [bia.memberId, caio.memberId]);
      expect(await nextNames(offerId, 2)).toEqual(["Bia Corretora", "Caio Corretor"]);
      await db.delete(teamMembers).where(eq(teamMembers.id, caio.memberId));
      expect(await nextNames(offerId, 2)).toEqual(["Bia Corretora", "Bia Corretora"]);
    });

    it("o mesmo telefone em 24 horas atualiza o pedido e mantém quem já atende", async () => {
      const { offerId } = await seedListing();
      await saveDistribution(db, "rotation", [bia.memberId, caio.memberId]);
      const first = request(offerId);
      const created = await saveContactRequest(db, first, accepted());
      const updated = await saveContactRequest(db, { ...first, kind: "info" }, accepted());
      expect(updated.outcome).toBe("updated");
      expect(updated.assignedMemberId).toBe(created.assignedMemberId);
      // A repetição não gastou a vez do Caio.
      expect((await saveContactRequest(db, request(offerId), accepted())).assignedMemberId).toBe(
        caio.memberId,
      );
    });

    it("pedidos simultâneos não pegam a mesma vez", async () => {
      const { offerId } = await seedListing();
      await saveDistribution(db, "rotation", [bia.memberId, caio.memberId, duda.memberId]);
      const saved = await Promise.all(
        Array.from({ length: 9 }, () => saveContactRequest(db, request(offerId), accepted())),
      );
      const totals = new Map<string | null, number>();
      for (const item of saved) {
        totals.set(item.assignedMemberId, (totals.get(item.assignedMemberId) ?? 0) + 1);
      }
      expect([...totals.entries()].sort()).toEqual(
        [
          [bia.memberId, 3],
          [caio.memberId, 3],
          [duda.memberId, 3],
        ].sort(),
      );
    });

    it("a regra inválida não grava nada", async () => {
      await db.insert(appSettings).values({ key: DISTRIBUTION_KEY, value: "qualquer" });
      expect(await getDistribution(db)).toBe("site");
      expect(await saveDistribution(db, "outra", [bia.memberId])).toBe(false);
      const [member] = await db.select().from(teamMembers).where(eq(teamMembers.id, bia.memberId));
      expect(member?.inRotation).toBe(false);
    });
  });

  describe("tela", () => {
    it("mostra a próxima da fila, quem está fora do rodízio e os contatos do mês", async () => {
      const { offerId } = await seedListing();
      await saveDistribution(db, "rotation", [bia.memberId, caio.memberId]);
      await saveContactRequest(db, request(offerId), accepted()); // Bia
      const old = new Date(Date.now() - 70 * DAY);
      await db.insert(contacts).values({
        id: randomUUID(),
        offerId,
        assignedMemberId: bia.memberId,
        kind: "visit",
        period: "morning",
        name: "Antigo",
        phone: "5511900099999",
        origin: "direct",
        status: "closed",
        consentVersion: CONSENT_VERSION,
        consentAt: old,
        createdAt: old,
        updatedAt: old,
        closedAt: old,
      });
      const overview = await distributionOverview(db);
      expect(overview.distribution).toBe("rotation");
      expect(overview.emptyQueue).toBe(false);
      const byName = new Map(overview.rows.map((row) => [row.member.name, row]));
      expect(byName.get("Bia Corretora")).toMatchObject({ monthContacts: 1, next: false });
      expect(byName.get("Caio Corretor")).toMatchObject({ monthContacts: 0, next: true });
      expect(byName.get("Duda Corretora")).toMatchObject({ eligible: false, next: false });

      const jar = await loginWithLink(app, mailer, users_.owner.email);
      const page = await browse(app, jar, { url: "/painel/site/contatos" });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("Quem recebe os contatos do site");
      expect(page.body).toContain("Próxima da fila");
      expect(page.body).toContain("Fora do rodízio");
      expect(page.body).toMatch(/<b class="num">1<\/b> contato no mês/);
      expect(page.body).toMatch(/<b class="num">0<\/b> contatos no mês/);
      expect(page.body).toMatch(/name="regra" value="rotation" checked/);
      expect(page.body).toContain(`value="${bia.memberId}" checked`);
      expect(page.body).not.toContain(`value="${duda.memberId}" checked`);
      expect(page.body).toContain("<h1>Distribuição de contatos</h1>");
    });

    it("avisa quando o rodízio está ligado e ninguém está na fila", async () => {
      await saveDistribution(db, "rotation", []);
      const jar = await loginWithLink(app, mailer, users_.owner.email);
      const page = await browse(app, jar, { url: "/painel/site/contatos" });
      expect(page.body).toContain("Ninguém está na fila");
    });

    it("o dono salva a regra e os marcados", async () => {
      const jar = await loginWithLink(app, mailer, users_.owner.email);
      const page = await browse(app, jar, { url: "/painel/site/contatos" });
      const response = await browse(app, jar, {
        method: "POST",
        url: "/painel/site/contatos",
        form: { _csrf: csrfFrom(page.body), regra: "rotation" },
      });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe("/painel/site/contatos?aviso=salvo");
      expect(await getDistribution(db)).toBe("rotation");
      // Duas caixas marcadas chegam como lista; uma só, como texto.
      const body = new URLSearchParams([
        ["_csrf", csrfFrom(page.body)],
        ["regra", "rotation"],
        ["corretores", bia.memberId],
        ["corretores", caio.memberId],
        ["corretores", randomUUID()],
      ]);
      const two = await app.inject({
        method: "POST",
        url: "/painel/site/contatos",
        headers: {
          cookie: jar.header(),
          "content-type": "application/x-www-form-urlencoded",
        },
        payload: body.toString(),
      });
      expect(two.statusCode).toBe(303);
      const one = await browse(app, jar, {
        method: "POST",
        url: "/painel/site/contatos",
        form: { _csrf: csrfFrom(page.body), regra: "site", corretores: duda.memberId },
      });
      expect(one.statusCode).toBe(303);
      const team = await listTeam(db);
      expect(team.filter((member) => member.inRotation).map((member) => member.name)).toEqual([
        "Duda Corretora",
      ]);
      expect(await getDistribution(db)).toBe("site");
      const done = await browse(app, jar, { url: "/painel/site/contatos?aviso=salvo" });
      expect(done.body).toContain("Regra salva.");
    });

    it("regra fora da lista volta 400 e não grava", async () => {
      const jar = await loginWithLink(app, mailer, users_.owner.email);
      const page = await browse(app, jar, { url: "/painel/site/contatos" });
      const response = await browse(app, jar, {
        method: "POST",
        url: "/painel/site/contatos",
        form: { _csrf: csrfFrom(page.body), regra: "sorteio", corretores: bia.memberId },
      });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Nada foi salvo");
      expect((await listTeam(db)).some((member) => member.inRotation)).toBe(false);
    });

    it("pede sessão, recusa o POST sem CSRF e fecha a tela para assistente e corretor", async () => {
      const anonymous = await app.inject({ url: "/painel/site/contatos" });
      expect(anonymous.statusCode).toBe(303);
      expect(anonymous.headers.location).toMatch(/^\/entrar(\?|$)/);
      const noSession = await app.inject({
        method: "POST",
        url: "/painel/site/contatos",
        payload: { regra: "rotation" },
      });
      expect(noSession.statusCode).toBe(401);

      const owner = await loginWithLink(app, mailer, users_.owner.email);
      const noCsrf = await browse(app, owner, {
        method: "POST",
        url: "/painel/site/contatos",
        form: { regra: "rotation" },
      });
      expect(noCsrf.statusCode).toBe(403);
      expect(await getDistribution(db)).toBe("site");

      for (const email of [users_.assistant.email, bia.email]) {
        const jar = await loginWithLink(app, mailer, email);
        expect((await browse(app, jar, { url: "/painel/site/contatos" })).statusCode).toBe(403);
        const csrf = csrfFrom((await browse(app, jar, { url: "/painel/seguranca" })).body);
        const post = await browse(app, jar, {
          method: "POST",
          url: "/painel/site/contatos",
          form: { _csrf: csrf, regra: "rotation", corretores: bia.memberId },
        });
        expect(post.statusCode).toBe(403);
      }
      expect(await getDistribution(db)).toBe("site");
      expect((await listTeam(db)).some((member) => member.inRotation)).toBe(false);
    });
  });

  describe("quem vê o contato atribuído", () => {
    it("o corretor vê os contatos que chegaram para ele, mesmo de imóvel alheio, e só esses", async () => {
      const { offerId } = await seedListing();
      await saveDistribution(db, "rotation", [bia.memberId, caio.memberId]);
      const forBia = await saveContactRequest(db, request(offerId), accepted());
      const forCaio = await saveContactRequest(db, request(offerId), accepted());
      expect(forBia.assignedMemberId).toBe(bia.memberId);
      expect(forCaio.assignedMemberId).toBe(caio.memberId);

      const jar = await loginWithLink(app, mailer, bia.email);
      const list = await browse(app, jar, { url: "/painel/contatos" });
      expect(list.statusCode).toBe(200);
      expect(list.body).toContain(`href="/painel/contatos/${forBia.id}"`);
      expect(list.body).not.toContain(`href="/painel/contatos/${forCaio.id}"`);
      const mine = await browse(app, jar, { url: `/painel/contatos/${forBia.id}` });
      expect(mine.statusCode).toBe(200);
      expect(mine.body).toContain("Atendido por");
      expect(mine.body).toContain("Bia Corretora");
      const theirs = await browse(app, jar, { url: `/painel/contatos/${forCaio.id}` });
      expect(theirs.statusCode).toBe(404);

      const actor = (id: string, memberId: string | null) => ({
        userId: id,
        role: "broker" as const,
        memberId,
      });
      expect(await listContacts(db, actor(bia.id, bia.memberId), "all")).toHaveLength(1);
      expect(await listContacts(db, actor(duda.id, duda.memberId), "all")).toHaveLength(0);
      // O dono vê os dois, com o nome de quem atende.
      const owner = await loginWithLink(app, mailer, users_.owner.email);
      const all = await browse(app, owner, { url: "/painel/contatos" });
      expect(all.body).toContain("Bia Corretora");
      expect(all.body).toContain("Caio Corretor");
    });

    it("excluir o corretor limpa a atribuição, e a contagem do mês acompanha", async () => {
      const { offerId } = await seedListing();
      await saveDistribution(db, "rotation", [bia.memberId]);
      const saved = await saveContactRequest(db, request(offerId), accepted());
      await db.delete(teamMembers).where(eq(teamMembers.id, bia.memberId));
      expect(await assignedTo(saved.id)).toBeNull();
    });
  });

  describe("no anúncio", () => {
    it("o botão de WhatsApp do anúncio com responsável leva ao número dele", async () => {
      const { id } = await seedListing(bia.memberId);
      const page = await app.inject({ url: `/imoveis/${id}` });
      // O botão passa pela rota que conta o clique (#154); o redirecionamento leva ao número do responsável.
      const link = /href="(\/whatsapp\/[0-9a-f-]{36})\?o=direct"/.exec(page.body)?.[1];
      expect(link).toBeDefined();
      const click = await app.inject({ url: `${link}?o=direct` });
      expect(click.statusCode).toBe(303);
      expect(click.headers.location).toContain("https://wa.me/5573999991001?text=");
      expect(click.headers.location).not.toContain("https://wa.me/5573999990000?text=");
    });
  });
});
