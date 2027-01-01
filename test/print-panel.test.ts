import pngjs from "pngjs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  publishOffer,
  setOfferAvailability,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { appSettings } from "../src/db/schema.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  loginWithLink,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import {
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  TEST_BASE_URL,
} from "./helpers.js";

const property: PropertyInput = {
  type: "house",
  title: "Casa de exemplo para a placa",
  description: "Casa ampla, perto de tudo.\n\n  Quintal   grande.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120,
  landArea: null,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  neighborhoodId: null,
  reference: "Perto da escola Exemplo",
  latitude: "-16.450123",
  longitude: "-39.064321",
  locationPrecision: "city",
};

describe("ficha para imprimir e QR Code da placa (#155)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values([
        ...identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
      ]);
  });

  async function listing(input: PropertyInput = property, author?: { userId: string }) {
    // O bairro fica guardado, mas a precisão "só o município" o esconde (#176).
    const neighborhoodId = input.neighborhoodId ?? (await seedNeighborhood(db, "Bairro Secreto"));
    const id = await createListing(
      db,
      { ...input, neighborhoodId },
      { purpose: "sale", priceCents: 45_000_000 },
      author,
    );
    const offerId = (await findProperty(db, id))?.offers[0]?.id as string;
    return { id, offerId };
  }

  const fichaUrl = (id: string, offerId: string, file = "ficha") =>
    `/painel/imoveis/${id}/ofertas/${offerId}/${file}`;

  it("a ficha traz marca, título, preço, dados, descrição, QR e contato, sem endereço exato", async () => {
    const { id, offerId } = await listing();
    await publishOffer(db, id, offerId);
    const owner = await loginWithLink(app, mailer, users.owner.email);

    const response = await browse(app, owner, { url: fichaUrl(id, offerId) });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.headers["cache-control"]).toBe("no-store");
    const html = response.body;
    expect(html).toContain("Imobiliária Exemplo");
    expect(html).toContain("Casa de exemplo para a placa");
    expect(html).toContain("R$");
    expect(html).toContain("450.000");
    expect(html).not.toContain("450.000,00");
    expect(html).toContain("3 quartos");
    expect(html).toContain("Casa ampla, perto de tudo. Quintal grande.");
    expect(html).toContain(`Cód. ${id.slice(0, 8).toUpperCase()}`);
    expect(html).toContain("+55 (73) 99999-0000");
    expect(html).toContain("<svg");
    expect(html).toContain("assets/ficha.css");
    expect(html).toContain('name="robots" content="noindex, nofollow"');
    // Precisão "só o município": nada além dele.
    expect(html).toContain("Porto Seguro");
    expect(html).not.toContain("Bairro Secreto");
    expect(html).not.toContain("Perto da escola");
    expect(html).not.toContain("-16.45");
    expect(html).not.toContain("-39.06");
    // O endereço por extenso não leva a marca da origem; o QR, sim (conferido abaixo).
    expect(html).toContain(`${TEST_BASE_URL}/imoveis/${id}`);
    expect(html).not.toContain("o=qr");
  });

  it("o QR aponta para o anúncio com a origem qr, e o acesso conta como qr", async () => {
    const { id, offerId } = await listing();
    await publishOffer(db, id, offerId);
    const owner = await loginWithLink(app, mailer, users.owner.email);

    const svg = await browse(app, owner, { url: fichaUrl(id, offerId, "qr.svg") });
    expect(svg.statusCode).toBe(200);
    expect(svg.headers["content-type"]).toContain("image/svg+xml");
    expect(svg.headers["content-disposition"]).toContain(
      `attachment; filename="qr-${id.slice(0, 8)}.svg"`,
    );
    expect(svg.body).toMatch(/^<svg /);

    const png = await browse(app, owner, { url: fichaUrl(id, offerId, "qr.png") });
    expect(png.statusCode).toBe(200);
    expect(png.headers["content-type"]).toBe("image/png");
    const image = pngjs.PNG.sync.read(png.rawPayload);
    expect(image.width).toBe(image.height);

    // O endereço que o QR codifica abre o anúncio e conta a visita como "qr".
    const { encodeQr } = await import("../src/print/qr.js");
    const { qrTarget } = await import("../src/print/flyer.js");
    const { findPublicListing } = await import("../src/catalog/catalog.js");
    const found = await findPublicListing(db, id);
    if (!found || found === "gone") throw new Error("sem anúncio");
    const target = qrTarget(TEST_BASE_URL, found);
    expect(target).toBe(`${TEST_BASE_URL}/imoveis/${id}?o=qr`);
    expect(encodeQr(target).version).toBeLessThanOrEqual(10);
    const visit = await app.inject({ url: `/imoveis/${id}?o=qr` });
    expect(visit.statusCode).toBe(200);
  });

  it("com venda e aluguel no ar, o QR abre a oferta da ficha", async () => {
    const { id, offerId } = await listing();
    await publishOffer(db, id, offerId);
    await addOffer(db, id, { purpose: "rent", priceCents: 300_000 });
    const rent = (await findProperty(db, id))?.offers.find((o) => o.purpose === "rent");
    if (!rent) throw new Error("sem aluguel");
    await publishOffer(db, id, rent.id);
    const { qrTarget } = await import("../src/print/flyer.js");
    const { findPublicListing } = await import("../src/catalog/catalog.js");
    const found = await findPublicListing(db, id, "rent");
    if (!found || found === "gone") throw new Error("sem anúncio");
    expect(qrTarget(TEST_BASE_URL, found)).toBe(
      `${TEST_BASE_URL}/imoveis/${id}?finalidade=rent&o=qr`,
    );
  });

  it("oferta fora do ar não gera ficha nem QR: volta ao imóvel com o aviso", async () => {
    const { id, offerId } = await listing();
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const location = `/painel/imoveis/${id}?aviso=ficha-indisponivel`;

    for (const file of ["ficha", "qr.png", "qr.svg"]) {
      const draft = await browse(app, owner, { url: fichaUrl(id, offerId, file) });
      expect(draft.statusCode).toBe(303);
      expect(draft.headers.location).toBe(location);
    }
    await publishOffer(db, id, offerId);
    expect((await browse(app, owner, { url: fichaUrl(id, offerId) })).statusCode).toBe(200);
    await setOfferAvailability(db, id, offerId, false);
    expect((await browse(app, owner, { url: fichaUrl(id, offerId) })).statusCode).toBe(303);
    await setOfferAvailability(db, id, offerId, true);
    await withdrawOffer(db, id, offerId);
    expect((await browse(app, owner, { url: fichaUrl(id, offerId, "qr.png") })).statusCode).toBe(
      303,
    );

    const page = await browse(app, owner, { url: location });
    expect(page.body).toContain("Publique a oferta");
  });

  it("oferta que não é do imóvel e sessão ausente não passam", async () => {
    const one = await listing();
    const other = await listing();
    await publishOffer(db, one.id, one.offerId);
    await publishOffer(db, other.id, other.offerId);
    const owner = await loginWithLink(app, mailer, users.owner.email);

    const mismatch = await browse(app, owner, { url: fichaUrl(one.id, other.offerId) });
    expect(mismatch.statusCode).toBe(303);
    expect(mismatch.headers.location).toBe("/painel/imoveis?aviso=nao-encontrado");

    const anonymous = await app.inject({ url: fichaUrl(one.id, one.offerId) });
    expect(anonymous.statusCode).not.toBe(200);
    expect(anonymous.body).not.toContain("Casa de exemplo");
  });

  it("a tela Divulgar tem a ficha e os downloads; a página do imóvel não (#251)", async () => {
    const { id, offerId } = await listing();
    const owner = await loginWithLink(app, mailer, users.owner.email);
    await publishOffer(db, id, offerId);
    const edit = await browse(app, owner, { url: `/painel/imoveis/${id}` });
    expect(edit.body).not.toContain("Imprimir ficha");
    const page = await browse(app, owner, { url: `/painel/imoveis/${id}/divulgar` });
    expect(page.body).toContain("Imprimir ficha");
    expect(page.body).toContain(`href="${fichaUrl(id, offerId, "qr.png")}"`);
    expect(page.body).toContain(`href="${fichaUrl(id, offerId, "qr.svg")}"`);
  });

  it("o corretor imprime a ficha do que mantém e não vê a dos outros", async () => {
    const broker: SeededBroker = await seedBroker(db);
    const own = await listing(property, { userId: broker.id });
    const others = await listing(property, { userId: users.owner.id });
    await publishOffer(db, own.id, own.offerId);
    await publishOffer(db, others.id, others.offerId);
    const jar = await loginWithLink(app, mailer, broker.email);

    expect((await browse(app, jar, { url: fichaUrl(own.id, own.offerId) })).statusCode).toBe(200);
    const hidden = await browse(app, jar, { url: fichaUrl(others.id, others.offerId) });
    expect(hidden.statusCode).toBe(404);
    expect(hidden.body).not.toContain("ficha-qr");
    expect(hidden.body).not.toContain(property.title);
    expect(
      (await browse(app, jar, { url: fichaUrl(others.id, others.offerId, "qr.png") })).statusCode,
    ).toBe(404);
  });
});
