import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  createListing,
  findProperty,
  listPublishedOffers,
  offerWhatsapp,
  publishOffer,
  setResponsibleMember,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { appSettings, properties } from "../src/db/schema.js";
import { identityRows } from "../src/site/settings.js";
import { createMember, deleteMember, type MemberData, updateMember } from "../src/site/team.js";
import { browse, csrfToken, loginWithLink, type SeededUsers, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";

const property: PropertyInput = {
  type: "house",
  title: "Casa com responsável",
  description: "Casa de exemplo.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120,
  landArea: null,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  neighborhoodId: null,
  reference: "",
  latitude: null,
  longitude: null,
  locationPrecision: "neighborhood",
};

const ana: MemberData = {
  name: "Ana Exemplo",
  role: "Vendas",
  creci: null,
  whatsapp: "5573999990001",
  instagram: null,
  isPublic: true,
};

const SITE_WHATSAPP = "5573999990000";

describe("corretor responsável pelo imóvel", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
  });

  async function publishedListing() {
    const id = await createListing(db, property, { purpose: "sale", priceCents: 45_000_000 });
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("sem oferta");
    await publishOffer(db, id, offer.id);
    return id;
  }

  const firstOffer = async () => (await listPublishedOffers(db))[0];

  it("sem responsável, o anúncio usa o WhatsApp do site", async () => {
    await publishedListing();
    const offer = await firstOffer();
    expect(offer?.responsible).toBeUndefined();
    expect(offerWhatsapp(offer as never, SITE_WHATSAPP)).toBe(SITE_WHATSAPP);
  });

  it("com responsável visível, o anúncio usa o WhatsApp dele", async () => {
    const id = await publishedListing();
    const memberId = (await createMember(db, ana)) as string;
    expect(await setResponsibleMember(db, id, memberId)).toBe("saved");
    const offer = await firstOffer();
    expect(offer?.responsible?.name).toBe("Ana Exemplo");
    expect(offerWhatsapp(offer as never, SITE_WHATSAPP)).toBe("5573999990001");
  });

  it("ocultar ou excluir a pessoa devolve o anúncio ao WhatsApp do site", async () => {
    const id = await publishedListing();
    const memberId = (await createMember(db, ana)) as string;
    await setResponsibleMember(db, id, memberId);

    await updateMember(db, memberId, { ...ana, isPublic: false });
    let offer = await firstOffer();
    expect(offer?.responsible).toBeUndefined();
    expect(offerWhatsapp(offer as never, SITE_WHATSAPP)).toBe(SITE_WHATSAPP);

    await updateMember(db, memberId, ana);
    expect((await firstOffer())?.responsible?.id).toBe(memberId);

    // Excluir limpa a coluna (ON DELETE SET NULL).
    await deleteMember(
      db,
      {
        delete: async () => {},
        get: async () => null,
        has: async () => false,
        put: async () => {},
        keys: async () => [],
      },
      memberId,
    );
    const [row] = await db.select().from(properties).where(eq(properties.id, id));
    expect(row?.responsibleMemberId).toBeNull();
    offer = await firstOffer();
    expect(offerWhatsapp(offer as never, SITE_WHATSAPP)).toBe(SITE_WHATSAPP);
  });

  it("o assistente escolhe o responsável no painel; pessoa de fora da equipe é recusada", async () => {
    const id = await publishedListing();
    const memberId = (await createMember(db, ana)) as string;
    const assistant = await loginWithLink(app, mailer, users.assistant.email);

    const page = await browse(app, assistant, { url: `/painel/imoveis/${id}` });
    expect(page.body).toContain("Corretor responsável");
    expect(page.body).toContain(`<option value="${memberId}">Ana Exemplo</option>`);

    const csrf = await csrfToken(app, assistant, `/painel/imoveis/${id}`);
    const saved = await browse(app, assistant, {
      method: "POST",
      url: `/painel/imoveis/${id}/responsavel`,
      form: { _csrf: csrf, memberId },
    });
    expect(saved.headers.location).toBe(`/painel/imoveis/${id}?aviso=responsavel-salvo`);
    expect((await findProperty(db, id))?.responsibleMemberId).toBe(memberId);

    const unknown = await browse(app, assistant, {
      method: "POST",
      url: `/painel/imoveis/${id}/responsavel`,
      form: { _csrf: csrf, memberId: "00000000-0000-4000-8000-000000000000" },
    });
    expect(unknown.statusCode).toBe(303);
    expect((await findProperty(db, id))?.responsibleMemberId).toBe(memberId);

    // Vazio tira o responsável.
    await browse(app, assistant, {
      method: "POST",
      url: `/painel/imoveis/${id}/responsavel`,
      form: { _csrf: csrf, memberId: "" },
    });
    expect((await findProperty(db, id))?.responsibleMemberId).toBeNull();
  });
});
