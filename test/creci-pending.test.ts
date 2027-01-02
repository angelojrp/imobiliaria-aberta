import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { appSettings, offers, properties, users } from "../src/db/schema.js";
import { sendWeeklyDigests, writeDigestPreference } from "../src/pending/digest.js";
import { createSiteSettings, identityRows } from "../src/site/settings.js";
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

const PENDING = "Seu site está sem CRECI";
const REMINDER = "data-creci-reminder";
const FIELD = 'href="/painel/site/sobre#campo-creci"';

describe("aviso de site no ar sem CRECI (#576)", async () => {
  const { app, db, mailer } = await createTestApp();
  let seeded: SeededUsers;
  let broker: SeededBroker;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    seeded = await seedUsers(db);
    broker = await seedBroker(db);
    await db.update(users).set({ createdAt: new Date("2026-01-05T12:00:00Z") });
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
    mailer.messages.length = 0;
  });

  async function draft() {
    const id = await createListing(
      db,
      base,
      { purpose: "sale", priceCents: 45_000_000 },
      { userId: broker.id, responsibleMemberId: broker.memberId },
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("sem oferta");
    // Com a marca, a pendência de autorização (#577) não entra nas contagens.
    await db.update(properties).set({ authorizationWaiver: "own" }).where(eq(properties.id, id));
    return { id, offerId: offer.id };
  }

  async function onAir() {
    const property = await draft();
    await publishOffer(db, property.id, property.offerId);
    return property;
  }

  const setCreci = (value: string) => db.insert(appSettings).values({ key: "site.creci", value });
  const owner = () => loginWithLink(app, mailer, seeded.owner.email);

  it("o dono vê a pendência só com oferta no ar e sem CRECI", async () => {
    const session = await owner();
    const home = async () => (await browse(app, session, { url: "/painel" })).body;
    const { id, offerId } = await draft();
    expect(await home()).not.toContain(PENDING);

    await publishOffer(db, id, offerId);
    const pending = await home();
    expect(pending).toContain(PENDING);
    expect(pending).toContain(FIELD);
    expect(pending).toContain("1 pendência hoje.");

    await db.update(offers).set({ available: false }).where(eq(offers.id, offerId));
    expect(await home()).not.toContain(PENDING);

    await db.update(offers).set({ available: true }).where(eq(offers.id, offerId));
    await setCreci("CRECI-BA 00000-F");
    expect(await home()).not.toContain(PENDING);
  });

  it("o corretor e o assistente não veem a pendência nem o link no Início", async () => {
    await onAir();
    for (const email of [broker.email, seeded.assistant.email]) {
      const session = await loginWithLink(app, mailer, email);
      const home = await browse(app, session, { url: "/painel" });
      expect(home.body, email).not.toContain(PENDING);
      expect(home.body, email).not.toContain(FIELD);
    }
  });

  it("publica com ou sem CRECI, e o aviso lembra conforme quem publica", async () => {
    for (const [email, isOwner] of [
      [seeded.owner.email, true],
      [broker.email, false],
      [seeded.assistant.email, false],
    ] as const) {
      const property = await draft();
      const session = await loginWithLink(app, mailer, email);
      const page = await browse(app, session, { url: `/painel/imoveis/${property.id}` });
      const published = await browse(app, session, {
        method: "POST",
        url: `/painel/imoveis/${property.id}/ofertas/${property.offerId}/publicar`,
        form: { _csrf: csrfFrom(page.body) },
      });
      expect(published.statusCode).toBe(303);
      const url = String(published.headers.location);
      expect(url).toContain("aviso=oferta-publicada");
      const after = (await browse(app, session, { url })).body;
      expect(after, email).toContain(REMINDER);
      expect(after.includes(FIELD), email).toBe(isOwner);
      expect(after.includes("Peça ao dono do site"), email).toBe(!isOwner);
    }

    await setCreci("CRECI-BA 00000-F");
    const property = await onAir();
    const url = `/painel/imoveis/${property.id}?aviso=oferta-publicada`;
    expect((await browse(app, await owner(), { url })).body).not.toContain(REMINDER);
  });

  it("o dono dispensa e volta atrás, sem mudar o site público", async () => {
    const property = await onAir();
    const session = await owner();
    // Sem os campos ocultos do formulário, que mudam a cada requisição.
    const publicPage = async () =>
      (await app.inject(`/imoveis/${property.id}`)).body.replace(/<input type="hidden"[^>]*>/g, "");
    const before = await publicPage();

    const home = await browse(app, session, { url: "/painel" });
    const dismissed = await browse(app, session, {
      method: "POST",
      url: "/painel/pendencias/creci/dispensar",
      form: { _csrf: csrfFrom(home.body) },
    });
    expect(dismissed.headers.location).toBe("/painel?aviso=creci-dispensado#pendencias");
    expect((await browse(app, session, { url: "/painel" })).body).not.toContain(PENDING);
    const published = `/painel/imoveis/${property.id}?aviso=oferta-publicada`;
    expect((await browse(app, session, { url: published })).body).not.toContain(REMINDER);
    expect(await publicPage()).toBe(before);

    const about = await browse(app, session, { url: "/painel/site/sobre" });
    expect(about.body).toContain('action="/painel/site/sobre/aviso-creci"');
    const undone = await browse(app, session, {
      method: "POST",
      url: "/painel/site/sobre/aviso-creci",
      form: { _csrf: csrfFrom(about.body) },
    });
    expect(undone.headers.location).toBe("/painel/site/sobre?aviso=aviso-creci-ligado");
    expect((await browse(app, session, { url: "/painel" })).body).toContain(PENDING);
  });

  it("só o dono dispensa o aviso", async () => {
    await onAir();
    const session = await loginWithLink(app, mailer, seeded.assistant.email);
    const page = await browse(app, session, { url: "/painel/seguranca" });
    const denied = await browse(app, session, {
      method: "POST",
      url: "/painel/pendencias/creci/dispensar",
      form: { _csrf: csrfFrom(page.body) },
    });
    expect(denied.statusCode).toBe(403);
    expect((await browse(app, await owner(), { url: "/painel" })).body).toContain(PENDING);
  });

  it("o resumo semanal traz a pendência numa linha, só para o dono", async () => {
    await onAir();
    await writeDigestPreference(db, broker.id, true);
    const capture = new CapturingMailer();
    const site = createSiteSettings(db, "Imobiliária Exemplo");
    await sendWeeklyDigests(
      { db, mailer: capture, site, baseUrl: TEST_BASE_URL, log: app.log },
      new Date("2026-12-07T12:00:00Z"),
    );
    const textTo = (email: string) =>
      capture.messages.find((message) => message.to === email)?.text ?? "";
    const line = `${PENDING}: preencha em ${TEST_BASE_URL}/painel/site/sobre#campo-creci`;
    expect(textTo(seeded.owner.email)).toContain(line);
    expect(textTo(broker.email)).not.toBe("");
    expect(textTo(broker.email)).not.toContain(PENDING);
  });
});
