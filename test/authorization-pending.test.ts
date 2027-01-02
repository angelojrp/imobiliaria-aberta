import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, dateToBrasilia } from "../src/agenda/model.js";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { appSettings, offers, properties, propertyOwners, users } from "../src/db/schema.js";
import { saveOwner } from "../src/owners/owners.js";
import { sendWeeklyDigests, writeDigestPreference } from "../src/pending/digest.js";
import { createSiteSettings, identityRows } from "../src/site/settings.js";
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
  CapturingMailer,
  createTestApp,
  resetAuthData,
  resetCatalogData,
  TEST_BASE_URL,
} from "./helpers.js";

const base: PropertyInput = {
  type: "house",
  title: "Casa com quintal no Centro",
  description: "Casa térrea com quintal.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 2,
  builtArea: 120,
  landArea: 300,
  cityCode: 2925303,
  city: "",
  neighborhoodId: null,
  reference: "",
  latitude: null,
  longitude: null,
  locationPrecision: "neighborhood",
};

const GROUP = "Publicados sem autorização registrada";
const EXPIRING = "Autorizações perto de vencer";
const NOTICE = "data-authorization-missing";
const MARKED = "data-authorization-waiver";
const today = () => dateToBrasilia(new Date()).day;

describe("aviso de anúncio sem autorização do proprietário (#577)", async () => {
  const { app, db, mailer } = await createTestApp();
  let seeded: SeededUsers;
  let broker: SeededBroker;
  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    seeded = await seedUsers(db);
    broker = await seedBroker(db);
    await db.update(users).set({ createdAt: new Date("2026-01-05T12:00:00Z") });
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
        { key: "site.creci", value: "CRECI-BA 00000-F" },
      ]);
    mailer.messages.length = 0;
  });

  async function draft(title = base.title, own = false) {
    const id = await createListing(
      db,
      { ...base, title },
      { purpose: "rent", priceCents: 250_000 },
      own ? { userId: broker.id, responsibleMemberId: broker.memberId } : undefined,
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("sem oferta");
    return { id, offerId: offer.id };
  }

  async function onAir(title?: string, own?: boolean) {
    const property = await draft(title, own);
    await publishOffer(db, property.id, property.offerId);
    return property;
  }

  /** Autorização que vence em `days` dias; null: proprietário sem autorização. */
  async function authorize(propertyId: string, days: number | null) {
    const now = new Date();
    await db.insert(propertyOwners).values({
      propertyId,
      name: "Maria das Dores",
      authType: days === null ? null : "exclusive",
      startsOn: days === null ? null : addDays(today(), -60),
      expiresOn: days === null ? null : addDays(today(), days),
      createdAt: now,
      updatedAt: now,
    });
  }

  const login = (email: string) => loginWithLink(app, mailer, email);
  const body = async (jar: CookieJar, url: string) => (await browse(app, jar, { url })).body;

  async function mark(jar: CookieJar, id: string, marca: string, extra = {}) {
    const page = await body(jar, `/painel/imoveis/${id}`);
    return browse(app, jar, {
      method: "POST",
      url: `/painel/imoveis/${id}/autorizacao`,
      form: { _csrf: csrfFrom(page), marca, ...extra },
    });
  }

  it("aparece com a oferta no ar e some ao retirar a oferta ou registrar a autorização", async () => {
    const jar = await login(seeded.owner.email);
    const { id, offerId } = await draft();
    const summary = `/painel/imoveis/${id}`;
    expect(await body(jar, "/painel")).not.toContain(GROUP);
    expect(await body(jar, summary)).not.toContain(NOTICE);

    await publishOffer(db, id, offerId);
    const home = await body(jar, "/painel");
    expect(home).toContain(GROUP);
    expect(home).toContain("Nenhuma autorização registrada");
    expect(home).toContain("1 pendência hoje.");
    expect(await body(jar, summary)).toContain(NOTICE);

    await db.update(offers).set({ status: "withdrawn" }).where(eq(offers.id, offerId));
    expect(await body(jar, "/painel")).not.toContain(GROUP);
    await db.update(offers).set({ status: "published" }).where(eq(offers.id, offerId));

    // Só o proprietário, sem a autorização dele, não basta.
    await authorize(id, null);
    expect(await body(jar, "/painel")).toContain(GROUP);
    await db.delete(propertyOwners);
    await authorize(id, 90);
    expect(await body(jar, "/painel")).not.toContain(GROUP);
    expect(await body(jar, summary)).not.toContain(NOTICE);
  });

  it("a vencida entra no mesmo grupo, antes das outras e sem repetir no de vencimento", async () => {
    await onAir("Casa sem registro");
    const expired = await onAir("Casa vencida");
    const last = await onAir("Casa no último dia");
    const off = await draft("Casa fora do ar");
    await authorize(expired.id, -4);
    await authorize(last.id, 0);
    await authorize(off.id, -9);
    const jar = await login(seeded.owner.email);
    const home = await body(jar, "/painel");
    const group = home.slice(home.indexOf(GROUP), home.indexOf(EXPIRING));
    expect(group).toContain("Autorização vencida há 4 dias");
    expect(group.indexOf("Casa vencida")).toBeLessThan(group.indexOf("Casa sem registro"));
    expect(group).not.toContain("Casa no último dia");
    expect(group).not.toContain("Casa fora do ar");
    const expiring = home.slice(home.indexOf(EXPIRING));
    expect(expiring).toContain("Casa no último dia");
    expect(expiring).toContain("Casa fora do ar");
    expect(expiring).not.toContain("Vencida há 4 dias");
    expect(await body(jar, `/painel/imoveis/${expired.id}`)).toContain(
      "Publicado com a autorização vencida.",
    );
  });

  it("a marca tira o aviso, mesmo com a autorização vencida, e pode ser desfeita", async () => {
    const jar = await login(seeded.owner.email);
    const { id } = await onAir();
    await authorize(id, -4);
    const before = (await findProperty(db, id))?.updatedAt;
    for (const [marca, label] of [
      ["external", "Tenho a autorização fora do sistema"],
      ["own", "Imóvel próprio"],
    ] as const) {
      const marked = await mark(jar, id, marca, { voltar: "inicio" });
      expect(marked.headers.location).toBe("/painel?aviso=autorizacao-marcada#pendencias");
      const home = await body(jar, "/painel");
      expect(home).not.toContain(GROUP);
      expect(home).not.toContain(EXPIRING);
      const summary = await body(jar, `/painel/imoveis/${id}`);
      expect(summary).toContain(`${MARKED}="${marca}"`);
      expect(summary).toContain(label);
      expect(summary).not.toContain(NOTICE);

      const undone = await mark(jar, id, "");
      expect(undone.headers.location).toBe(`/painel/imoveis/${id}?aviso=autorizacao-desmarcada`);
      expect(await body(jar, "/painel")).toContain(GROUP);
    }
    expect((await findProperty(db, id))?.updatedAt).toEqual(before);
    expect((await mark(jar, id, "outra")).statusCode).toBe(400);
  });

  it("registrar uma autorização desfaz a marca, e o vencimento dela volta a avisar", async () => {
    const jar = await login(seeded.owner.email);
    const { id } = await onAir();
    const actor = { userId: seeded.owner.id, role: "owner", memberId: null } as const;
    const owner = {
      name: "Maria das Dores",
      phone: null,
      email: null,
      notes: null,
      authType: null,
      startsOn: null,
      expiresOn: null,
      commissionBp: null,
      notifyBeforeExpiry: true,
    };
    const waiver = async () => (await findProperty(db, id))?.authorizationWaiver;
    await mark(jar, id, "external");
    // Só os dados da pessoa não mexem na marca.
    await saveOwner(db, actor, id, owner);
    expect(await waiver()).toBe("external");

    const authorized = {
      ...owner,
      authType: "exclusive" as const,
      startsOn: addDays(today(), -60),
      expiresOn: addDays(today(), -1),
    };
    await saveOwner(db, actor, id, authorized);
    expect(await waiver()).toBeNull();
    expect(await body(jar, "/painel")).toContain(GROUP);

    // Marcada depois de vencer, corrigir o telefone não traz o aviso de volta.
    await mark(jar, id, "external");
    await saveOwner(db, actor, id, { ...authorized, phone: "5573999990000" });
    expect(await waiver()).toBe("external");
  });

  it("o corretor vê e marca só os imóveis que mantém", async () => {
    const own = await onAir("Casa do corretor", true);
    const alien = await onAir("Casa de outra pessoa");
    const jar = await login(broker.email);
    const home = await body(jar, "/painel");
    expect(home).toContain("Casa do corretor");
    expect(home).not.toContain("Casa de outra pessoa");

    const csrf = csrfFrom(await body(jar, `/painel/imoveis/${own.id}`));
    const denied = await browse(app, jar, {
      method: "POST",
      url: `/painel/imoveis/${alien.id}/autorizacao`,
      form: { _csrf: csrf, marca: "own" },
    });
    expect(denied.statusCode).toBe(404);
    expect((await findProperty(db, alien.id))?.authorizationWaiver).toBeNull();
    expect((await mark(jar, own.id, "own")).statusCode).toBe(303);
    expect((await findProperty(db, own.id))?.authorizationWaiver).toBe("own");

    const assistant = await body(await login(seeded.assistant.email), "/painel");
    expect(assistant).toContain("Casa de outra pessoa");
  });

  it("publicar sem autorização funciona igual", async () => {
    const jar = await login(seeded.owner.email);
    const { id, offerId } = await draft();
    const page = await body(jar, `/painel/imoveis/${id}`);
    const published = await browse(app, jar, {
      method: "POST",
      url: `/painel/imoveis/${id}/ofertas/${offerId}/publicar`,
      form: { _csrf: csrfFrom(page) },
    });
    expect(published.statusCode).toBe(303);
    const after = await body(jar, String(published.headers.location));
    expect(after).toContain("Oferta publicada. Ela já aparece no site.");
    expect(after).toContain(NOTICE);
    expect((await app.inject(`/imoveis/${id}`)).statusCode).toBe(200);
  });

  it("com muitos imóveis, mostra a contagem e os primeiros, e o resumo semanal traz uma linha", async () => {
    for (let index = 1; index <= 7; index++) await onAir(`Casa número ${index}`, index === 1);
    const jar = await login(seeded.owner.email);
    const groupOf = (html: string) =>
      /<section[^>]*data-pending="sem-autorizacao".*?<\/section>/s.exec(html)?.[0] ?? "";
    const home = groupOf(await body(jar, "/painel"));
    expect(home.match(/class="pending-item"/g)).toHaveLength(5);
    expect(home).toContain("e mais 2");
    const all = groupOf(await body(jar, "/painel?ver=sem-autorizacao"));
    expect(all.match(/class="pending-item"/g)).toHaveLength(7);

    await writeDigestPreference(db, broker.id, true);
    await db.update(offers).set({ availabilityCheckedAt: new Date("2026-12-06T12:00:00Z") });
    const capture = new CapturingMailer();
    await sendWeeklyDigests(
      {
        db,
        mailer: capture,
        site: createSiteSettings(db, "Imobiliária Exemplo"),
        baseUrl: TEST_BASE_URL,
        log: app.log,
      },
      new Date("2026-12-07T12:00:00Z"),
    );
    const textTo = (email: string) =>
      capture.messages.find((message) => message.to === email)?.text ?? "";
    expect(textTo(seeded.owner.email)).toContain(`${GROUP} (7): veja pelo painel`);
    expect(textTo(seeded.owner.email)).not.toContain("Casa número");
    expect(textTo(broker.email)).toContain(`${GROUP} (1): veja pelo painel`);
  });

  it("nenhuma resposta sem login muda com a autorização ou com a marca", async () => {
    const { id } = await onAir();
    // Sem os campos ocultos do formulário, que mudam a cada requisição.
    const pages = async () =>
      Promise.all(
        ["/", "/?finalidade=aluguel", `/imoveis/${id}`, `/imoveis/${id}/fotos`, "/sitemap.xml"].map(
          async (url) => (await app.inject(url)).body.replace(/<input type="hidden"[^>]*>/g, ""),
        ),
      );
    const before = await pages();
    await db
      .update(properties)
      .set({ authorizationWaiver: "external" })
      .where(eq(properties.id, id));
    expect(await pages()).toEqual(before);
    await authorize(id, -4);
    expect(await pages()).toEqual(before);
    const anonymous = await app.inject({
      method: "POST",
      url: `/painel/imoveis/${id}/autorizacao`,
      payload: { marca: "own" },
    });
    expect(anonymous.statusCode).toBe(401);
  });
});
