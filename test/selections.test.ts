import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  createListing,
  findProperty,
  publishOffer,
  setOfferAvailability,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import type { OfferPurpose } from "../src/catalog/model.js";
import {
  appSettings,
  propertySelectionItems,
  propertySelections,
  teamMembers,
} from "../src/db/schema.js";
import { createDemand } from "../src/demands/demands.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  CookieJar,
  csrfToken,
  loginWithLink,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import {
  createTestApp,
  expectNoThirdPartyData,
  resetAuthData,
  resetCatalogData,
  seedThirdPartyData,
  TEST_BASE_URL,
} from "./helpers.js";

const PORTO_SEGURO = 2925303;
const SITE_PHONE = "5573999990000";
const DAY = 24 * 60 * 60 * 1000;

const house: PropertyInput = {
  type: "house",
  title: "Casa do Quintal",
  description: "Casa térrea.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120,
  landArea: 300,
  cityCode: PORTO_SEGURO,
  city: "",
  neighborhoodId: null,
  reference: "Rua Escondida, 100",
  latitude: null,
  longitude: null,
  locationPrecision: "city",
};

describe("seleção de imóveis por link (#493)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  let bia: SeededBroker;
  let owner: CookieJar;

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
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: SITE_PHONE },
      ]);
    users = await seedUsers(db);
    bia = await seedBroker(db, "Bia Corretora", "bia@imobiliaria-exemplo.test", "5573999991001");
    owner = await loginWithLink(app, mailer, users.owner.email);
  });

  async function seedProperty(
    title: string,
    options: { author?: SeededBroker; purpose?: OfferPurpose; publish?: boolean } = {},
  ) {
    const { author, purpose = "sale", publish = true } = options;
    const id = await createListing(
      db,
      { ...house, title },
      { purpose, priceCents: purpose === "sale" ? 48_000_000 : 250_000 },
      author ? { userId: author.id, responsibleMemberId: author.memberId } : undefined,
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("Oferta não criada.");
    if (publish) await publishOffer(db, id, offer.id);
    return { id, offerId: offer.id };
  }

  async function post(jar: CookieJar, url: string, form: [string, string][] = []) {
    const csrf = await csrfToken(app, jar, "/painel/demandas/nova");
    return browse(app, jar, { method: "POST", url, form: [["_csrf", csrf], ...form] });
  }

  async function create(jar: CookieJar, ids: string[], extra: [string, string][] = []) {
    const fields: [string, string][] = extra.some(([name]) => name === "title")
      ? extra
      : [["title", "Casas com quintal"], ["intro", "Três opções para ver."], ...extra];
    const response = await post(jar, "/painel/selecoes", [
      ...fields,
      ...ids.map((id): [string, string] => ["propertyId", id]),
    ]);
    const location = String(response.headers.location ?? "");
    return { response, id: location.match(/selecoes\/([0-9a-f-]{36})/)?.[1] ?? "" };
  }

  /** O link público mostrado no painel, como caminho. */
  async function publicPath(jar: CookieJar, id: string): Promise<string> {
    const page = await browse(app, jar, { url: `/painel/selecoes/${id}` });
    const match = page.body.match(
      new RegExp(`value="${TEST_BASE_URL}(/selecao\\?chave=[A-Za-z0-9_-]{43})"`),
    );
    if (!match?.[1]) throw new Error("Sem link na página.");
    return match[1];
  }

  const visit = (url: string) => app.inject({ method: "GET", url });

  const items = async (id: string) =>
    (
      await db
        .select()
        .from(propertySelectionItems)
        .where(eq(propertySelectionItems.selectionId, id))
        .orderBy(propertySelectionItems.position)
    ).map((row) => row.propertyId);

  it("cria a seleção e mostra os imóveis em ordem na página pública, sem indexar", async () => {
    const first = await seedProperty("Casa Azul");
    const second = await seedProperty("Casa Verde");
    const { response, id } = await create(owner, [first.id, second.id]);
    expect(response.statusCode).toBe(303);

    const page = await visit(await publicPath(owner, id));
    expect(page.statusCode).toBe(200);
    expect(page.headers["x-robots-tag"]).toBe("noindex");
    expect(page.headers["cache-control"]).toBe("private, no-store");
    expect(page.headers["referrer-policy"]).toBe("no-referrer");
    expect(page.body).toContain("<h1>Casas com quintal</h1>");
    expect(page.body).toContain("Três opções para ver.");
    expect(page.body.indexOf("Casa Azul")).toBeLessThan(page.body.indexOf("Casa Verde"));
    expect(page.body).toContain(`href="/imoveis/${first.id}?o=wa"`);
    expect(page.body).toContain(`https://wa.me/${SITE_PHONE}?text=`);
    expect(page.body).toContain("data-selection-whatsapp");
  });

  it("não mostra além do anúncio nem entra no mapa do site", async () => {
    const property = await seedProperty("Casa Azul");
    await seedThirdPartyData(db, { propertyId: property.id, offerId: property.offerId }, "SIGILO");
    const { id } = await create(owner, [property.id]);
    const path = await publicPath(owner, id);
    const page = (await visit(path)).body;
    expectNoThirdPartyData(page, "SIGILO");
    expect(page).not.toContain("Rua Escondida");
    expect(page).not.toContain("Bia Corretora");

    const sitemap = (await visit("/sitemap.xml")).body;
    expect(sitemap).not.toContain("selecao");
    expect(sitemap).not.toContain(path.split("=")[1]);
  });

  it("some o que sai do ar e volta quando é publicado de novo", async () => {
    const stays = await seedProperty("Casa que fica");
    const leaves = await seedProperty("Casa que sai");
    const busy = await seedProperty("Casa ocupada");
    const draft = await seedProperty("Casa em rascunho", { publish: false });
    const { id } = await create(owner, [stays.id, leaves.id, busy.id, draft.id]);
    const path = await publicPath(owner, id);

    await withdrawOffer(db, leaves.id, leaves.offerId);
    await setOfferAvailability(db, busy.id, busy.offerId, false);
    let page = (await visit(path)).body;
    expect(page).toContain("Casa que fica");
    for (const title of ["Casa que sai", "Casa ocupada", "Casa em rascunho"]) {
      expect(page).not.toContain(title);
    }
    const panel = (await browse(app, owner, { url: `/painel/selecoes/${id}` })).body;
    expect(panel).toContain("Não aparece na página.");

    await publishOffer(db, leaves.id, leaves.offerId);
    page = (await visit(path)).body;
    expect(page).toContain("Casa que sai");

    await withdrawOffer(db, stays.id, stays.offerId);
    await withdrawOffer(db, leaves.id, leaves.offerId);
    const empty = await visit(path);
    expect(empty.statusCode).toBe(200);
    expect(empty.body).toContain("Nenhum imóvel desta seleção está disponível no momento.");
  });

  it("vencido, encerrado, excluído e inexistente dão a mesma resposta", async () => {
    const property = await seedProperty("Casa Azul");
    const expired = (await create(owner, [property.id])).id;
    const ended = (await create(owner, [property.id])).id;
    const removed = (await create(owner, [property.id])).id;
    const paths = {
      expired: await publicPath(owner, expired),
      ended: await publicPath(owner, ended),
      removed: await publicPath(owner, removed),
    };
    await db
      .update(propertySelections)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(propertySelections.id, expired));
    expect((await post(owner, `/painel/selecoes/${ended}/encerrar`)).statusCode).toBe(303);
    expect((await post(owner, `/painel/selecoes/${removed}/excluir`)).statusCode).toBe(303);

    const missing = await visit(`/selecao?chave=${"a".repeat(43)}`);
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toContain("Seleção indisponível");
    expect(missing.body).not.toContain("Casa Azul");
    for (const url of [
      paths.expired,
      paths.ended,
      paths.removed,
      "/selecao",
      "/selecao?chave=curta",
      `/selecao?chave=${"a".repeat(500)}`,
    ]) {
      const response = await visit(url);
      expect(response.statusCode, url).toBe(404);
      expect(response.body, url).toBe(missing.body);
      expect(response.headers["x-robots-tag"], url).toBe("noindex");
      expect(response.headers["cache-control"], url).toBe("private, no-store");
    }
    expect(await items(removed)).toEqual([]);
  });

  it("renova no mesmo endereço; encerrado, o link novo é outro", async () => {
    const property = await seedProperty("Casa Azul");
    const { id } = await create(owner, [property.id]);
    const path = await publicPath(owner, id);
    await db
      .update(propertySelections)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(propertySelections.id, id));
    const panel = (await browse(app, owner, { url: `/painel/selecoes/${id}` })).body;
    expect(panel).toContain("Vencida");
    expect(panel).not.toContain("/selecao?chave=");

    expect((await post(owner, `/painel/selecoes/${id}/renovar`)).statusCode).toBe(303);
    expect(await publicPath(owner, id)).toBe(path);
    expect((await visit(path)).statusCode).toBe(200);
    const [row] = await db.select().from(propertySelections).where(eq(propertySelections.id, id));
    expect(row?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * DAY);
    expect(row?.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 30 * DAY);

    // Sem JavaScript, encerrar passa pela página de confirmação.
    const confirm = await browse(app, owner, { url: `/painel/selecoes/${id}/encerrar` });
    expect(confirm.body).toContain("Encerrar o link?");
    await post(owner, `/painel/selecoes/${id}/encerrar`);
    expect((await visit(path)).statusCode).toBe(404);
    // Renovar um link encerrado não o traz de volta.
    await post(owner, `/painel/selecoes/${id}/renovar`);
    expect((await visit(path)).statusCode).toBe(404);

    await post(owner, `/painel/selecoes/${id}/link`);
    const next = await publicPath(owner, id);
    expect(next).not.toBe(path);
    expect((await visit(next)).statusCode).toBe(200);
    expect((await visit(path)).statusCode).toBe(404);
  });

  it("reordena, tira, acrescenta e edita", async () => {
    const a = await seedProperty("Casa A");
    const b = await seedProperty("Casa B");
    const c = await seedProperty("Casa C");
    const { id } = await create(owner, [a.id, b.id]);
    const base = `/painel/selecoes/${id}`;

    await post(owner, `${base}/imoveis/${b.id}/subir`);
    expect(await items(id)).toEqual([b.id, a.id]);
    await post(owner, `${base}/imoveis/${b.id}/descer`);
    expect(await items(id)).toEqual([a.id, b.id]);
    // Na ponta, nada muda.
    await post(owner, `${base}/imoveis/${a.id}/subir`);
    expect(await items(id)).toEqual([a.id, b.id]);

    await post(owner, `${base}/imoveis`, [["propertyId", c.id]]);
    expect(await items(id)).toEqual([a.id, b.id, c.id]);
    const repeated = await post(owner, `${base}/imoveis`, [["propertyId", c.id]]);
    expect(repeated.headers.location).toBe(`${base}?aviso=nada-marcado`);
    await post(owner, `${base}/imoveis/${a.id}/remover`);
    expect(await items(id)).toEqual([b.id, c.id]);

    await post(owner, base, [
      ["title", "Outro título"],
      ["intro", ""],
    ]);
    expect((await visit(await publicPath(owner, id))).body).toContain("<h1>Outro título</h1>");
  });

  it("recusa título vazio ou longo e seleção sem imóvel", async () => {
    const property = await seedProperty("Casa Azul");
    const noTitle = await create(
      owner,
      [property.id],
      [
        ["title", "   "],
        ["intro", ""],
      ],
    );
    expect(noTitle.response.statusCode).toBe(400);
    expect(noTitle.response.body).toContain("Informe o título.");
    const long = await create(
      owner,
      [property.id],
      [
        ["title", "a".repeat(81)],
        ["intro", ""],
      ],
    );
    expect(long.response.body).toContain("Use até 80 caracteres.");
    const none = await create(owner, []);
    expect(none.response.statusCode).toBe(400);
    expect(none.response.body).toContain("Marque ao menos um imóvel.");
    expect(await db.select().from(propertySelections)).toEqual([]);
  });

  it("o corretor inclui só o que mantém e vê só as próprias seleções", async () => {
    const mine = await seedProperty("Casa da Bia", { author: bia });
    const theirs = await seedProperty("Casa de outra pessoa");
    const ownerSelection = (await create(owner, [mine.id, theirs.id])).id;
    const broker = await loginWithLink(app, mailer, bia.email);

    const form = (await browse(app, broker, { url: "/painel/selecoes/nova" })).body;
    expect(form).toContain("Casa da Bia");
    expect(form).not.toContain("Casa de outra pessoa");

    const { id } = await create(broker, [theirs.id, mine.id]);
    expect(await items(id)).toEqual([mine.id]);
    expect((await create(broker, [theirs.id])).response.statusCode).toBe(400);
    await post(broker, `/painel/selecoes/${id}/imoveis`, [["propertyId", theirs.id]]);
    expect(await items(id)).toEqual([mine.id]);

    const list = (await browse(app, broker, { url: "/painel/selecoes" })).body;
    expect(list).toContain(`data-selection="${id}"`);
    expect(list).not.toContain(ownerSelection);

    const other = `/painel/selecoes/${ownerSelection}`;
    for (const url of [other, `${other}/encerrar`, `${other}/excluir`]) {
      expect((await browse(app, broker, { url })).statusCode, url).toBe(404);
    }
    for (const url of [
      `${other}/imoveis`,
      `${other}/imoveis/${mine.id}/remover`,
      `${other}/imoveis/${mine.id}/descer`,
      `${other}/renovar`,
      `${other}/link`,
      `${other}/encerrar`,
      `${other}/excluir`,
    ]) {
      expect((await post(broker, url)).statusCode, url).toBe(404);
    }
    const edit = await post(broker, other, [
      ["title", "Invadida"],
      ["intro", ""],
    ]);
    expect(edit.statusCode).toBe(404);
    expect((await visit(await publicPath(owner, ownerSelection))).body).toContain(
      "<h1>Casas com quintal</h1>",
    );
    expect(await items(ownerSelection)).toEqual([mine.id, theirs.id]);

    // O dono vê também a seleção do corretor.
    expect((await browse(app, owner, { url: "/painel/selecoes" })).body).toContain(id);
  });

  it("o WhatsApp é o de quem montou, se aparece no site", async () => {
    const property = await seedProperty("Casa da Bia", { author: bia });
    const broker = await loginWithLink(app, mailer, bia.email);
    const { id } = await create(broker, [property.id]);
    const path = await publicPath(broker, id);
    expect((await visit(path)).body).toContain("data-selection-whatsapp");
    const button = async () =>
      (await visit(path)).body.match(/href="([^"]+)"[^>]*data-selection-whatsapp/)?.[1] ?? "";
    expect(await button()).toContain("https://wa.me/5573999991001?text=");
    await db.update(teamMembers).set({ isPublic: false }).where(eq(teamMembers.id, bia.memberId));
    expect(await button()).toContain(`https://wa.me/${SITE_PHONE}?text=`);
  });

  it("parte de uma demanda sem levar o cliente", async () => {
    const rent = await seedProperty("Casa para alugar", { author: bia, purpose: "rent" });
    const colleague = await seedProperty("Casa de colega", { purpose: "rent" });
    await seedProperty("Casa à venda", { author: bia });
    const broker = await loginWithLink(app, mailer, bia.email);
    const demandId = await createDemand(
      db,
      { userId: bia.id, role: "broker", memberId: bia.memberId },
      {
        purpose: "rent",
        propertyType: null,
        cityCode: PORTO_SEGURO,
        neighborhoodId: null,
        minPriceCents: null,
        maxPriceCents: null,
        minBedrooms: null,
        minParkingSpaces: null,
        minArea: null,
        clientName: "Cliente Sigiloso",
        clientContact: "(73) 99999-0002",
        notes: "Observação interna",
        visibility: "private",
      },
    );
    const demandPage = (await browse(app, broker, { url: `/painel/demandas/${demandId}` })).body;
    expect(demandPage).toContain(`/painel/selecoes/nova?demanda=${demandId}`);

    const form = (await browse(app, broker, { url: `/painel/selecoes/nova?demanda=${demandId}` }))
      .body;
    expect(form).toContain("Combinam com a demanda");
    expect(form).toContain('value="Imóveis para alugar em Porto Seguro"');
    expect(form).toMatch(new RegExp(`value="${rent.id}" checked`));
    expect(form).not.toContain(colleague.id);
    expect(form).toContain("1 imóvel que combina é mantido por outra pessoa");
    expect(form).not.toContain("Sigiloso");

    const { id } = await create(broker, [rent.id], [["demanda", demandId]]);
    const [item] = await db
      .select()
      .from(propertySelectionItems)
      .where(eq(propertySelectionItems.selectionId, id));
    expect(item?.purpose).toBe("rent");
    const page = (await visit(await publicPath(broker, id))).body;
    expect(page).toContain(`href="/imoveis/${rent.id}?finalidade=rent&o=wa"`);
    for (const secret of ["Sigiloso", "99999-0002", "Observação interna", demandId]) {
      expect(page).not.toContain(secret);
    }

    // Sem o aluguel no ar, o painel diz qual oferta falta.
    await withdrawOffer(db, rent.id, rent.offerId);
    const detail = (await browse(app, broker, { url: `/painel/selecoes/${id}` })).body;
    expect(detail).toContain("Sem oferta para alugar no ar: não aparece na página.");

    // A demanda de outra pessoa não é revelada.
    const stranger = await seedBroker(db, "Caio", "caio@imobiliaria-exemplo.test", "5573999991002");
    const caio = await loginWithLink(app, mailer, stranger.email);
    const hidden = await browse(app, caio, { url: `/painel/selecoes/nova?demanda=${demandId}` });
    expect(hidden.statusCode).toBe(404);
  });

  it("o painel exige sessão e o token do formulário", async () => {
    const jar = new CookieJar();
    expect((await browse(app, jar, { url: "/painel/selecoes" })).statusCode).toBe(303);
    const refused = await browse(app, owner, {
      method: "POST",
      url: "/painel/selecoes",
      form: { title: "Sem token" },
    });
    expect(refused.statusCode).toBe(403);
    expect((await browse(app, owner, { url: "/painel/selecoes/nao-e-id" })).statusCode).toBe(400);
  });
});
