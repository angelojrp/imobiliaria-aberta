import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  attributeFieldName,
  parseAttributeValues,
  parseNewAttribute,
} from "../src/catalog/forms.js";
import { MAX_ATTRIBUTES_PER_TYPE } from "../src/catalog/model.js";
import { offers, propertyAttributes, propertyAttributeValues } from "../src/db/schema.js";
import { attributeValueText } from "../src/views/catalog.js";
import {
  browse,
  type CookieJar,
  createListingByPanel,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";

const MISSING_ID = "00000000-0000-4000-8000-000000000000";
const FIELDS_URL = "/painel/imoveis/campos";

const listing = {
  type: "house",
  title: "Casa a poucos passos do mar",
  description: "",
  bedrooms: "2",
  bathrooms: "1",
  parkingSpaces: "",
  builtArea: "",
  landArea: "",
  state: "BA",
  cityCode: "2925303",
  neighborhoodId: "",
  reference: "",
  latitude: "",
  longitude: "",
  locationPrecision: "city",
  purpose: "sale",
  price: "380.000",
};

describe("validação dos campos adicionais", () => {
  it("cria campo de número com unidade e recusa unidade em texto", () => {
    expect(
      parseNewAttribute({
        propertyType: "house",
        label: "  Distância   da praia ",
        valueType: "number",
        unit: "m",
        isPublic: "1",
      }),
    ).toEqual({
      ok: true,
      value: {
        propertyType: "house",
        label: "Distância da praia",
        valueType: "number",
        unit: "m",
        isPublic: true,
      },
    });
    const text = parseNewAttribute({
      propertyType: "land",
      label: "Topografia",
      valueType: "text",
      unit: "m",
    });
    expect(text).toEqual({
      ok: false,
      errors: {
        unit: "A unidade só vale para o formato Número. Apague a unidade ou escolha Número.",
      },
    });
    expect(
      parseNewAttribute({ propertyType: "land", label: "Topografia", valueType: "text" }),
    ).toMatchObject({
      ok: true,
      value: { unit: "", isPublic: false },
    });
  });

  it("recusa tipo, formato e nome inválidos", () => {
    const result = parseNewAttribute({ propertyType: "castle", label: "x", valueType: "date" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.errors).sort()).toEqual(["label", "propertyType", "valueType"]);
  });

  it("lê valores de texto e número, trata vazio como apagar e ignora ausentes", () => {
    const attrs = [
      { id: "a", valueType: "number" as const },
      { id: "b", valueType: "text" as const },
      { id: "c", valueType: "text" as const },
    ];
    const result = parseAttributeValues(
      {
        [attributeFieldName("a")]: "1.200",
        [attributeFieldName("b")]: " pé na areia ",
        outro: "x",
      },
      attrs,
    );
    expect(result).toEqual({
      ok: true,
      value: new Map([
        ["a", { number: 1200 }],
        ["b", { text: "pé na areia" }],
      ]),
    });
    const blank = parseAttributeValues({ [attributeFieldName("c")]: "  " }, attrs);
    expect(blank).toEqual({ ok: true, value: new Map([["c", null]]) });
    const bad = parseAttributeValues({ [attributeFieldName("a")]: "300m" }, attrs);
    expect(bad).toMatchObject({
      ok: false,
      errors: { [attributeFieldName("a")]: expect.any(String) },
    });
  });

  it("formata o valor com a unidade", () => {
    expect(attributeValueText({ valueType: "number", unit: "m", value: 1500 })).toBe("1.500 m");
    expect(attributeValueText({ valueType: "number", unit: "", value: 2 })).toBe("2");
    expect(attributeValueText({ valueType: "text", unit: "", value: "Plano" })).toBe("Plano");
  });
});

describe("campos adicionais no painel e no site", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });
  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
  });

  async function post(jar: CookieJar, url: string, form: Record<string, string> = {}) {
    const csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrf, ...form } });
  }

  async function createField(jar: CookieJar, form: Record<string, string>) {
    const response = await post(jar, FIELDS_URL, form);
    expect(response.statusCode).toBe(303);
    const rows = await db.select().from(propertyAttributes);
    const field = rows.find(
      (row) => row.label === form.label && row.propertyType === form.propertyType,
    );
    if (!field) throw new Error("campo não gravado");
    expect(response.headers.location).toBe(`${FIELDS_URL}?aviso=campo-criado&item=${field.id}`);
    return field;
  }

  const createListing = (jar: CookieJar, form: Record<string, string> = listing) =>
    createListingByPanel(app, jar, form);

  async function publish(jar: CookieJar, propertyId: string) {
    const [offer] = await db.select().from(offers).where(eq(offers.propertyId, propertyId));
    if (!offer) throw new Error("oferta não encontrada");
    await post(jar, `/painel/imoveis/${propertyId}/ofertas/${offer.id}/publicar`);
  }

  /**
   * O que o site mostra: a home e a página de cada imóvel listado nela (#21),
   * onde ficam a descrição, os campos adicionais e a localização.
   */
  const siteBody = async () => {
    const page = (await app.inject({ url: "/" })).body;
    const links = [...page.matchAll(/class="card-link" href="(\/imoveis\/[^"?]+)/g)].map(
      (m) => m[1] as string,
    );
    const pages = await Promise.all(links.map(async (url) => (await app.inject({ url })).body));
    return [page, ...pages].join("\n");
  };
  const home = async () => (await siteBody()).replace(/\s+/g, " ");

  it("POST sem sessão responde 401", async () => {
    for (const url of [
      FIELDS_URL,
      `${FIELDS_URL}/${MISSING_ID}`,
      `/painel/imoveis/${MISSING_ID}/dados`,
    ]) {
      const response = await app.inject({ method: "POST", url, payload: { label: "x" } });
      expect(response.statusCode).toBe(401);
    }
  });

  it("só o dono configura os campos; o assistente não vê o link nem cria", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const broker = await seedBroker(db);
    const brokerJar = await loginWithLink(app, mailer, broker.email);
    const item = `${FIELDS_URL}/${MISSING_ID}`;
    for (const url of [FIELDS_URL, `${FIELDS_URL}/novo`, item, `${item}/excluir`]) {
      expect((await browse(app, jar, { url })).statusCode, url).toBe(403);
      expect((await browse(app, brokerJar, { url })).statusCode, url).toBe(403);
      expect((await app.inject({ url })).headers.location, url).toContain("/entrar");
    }
    const list = await browse(app, jar, { url: "/painel/imoveis" });
    expect(list.body).not.toContain(`href="${FIELDS_URL}"`);
    const created = await post(jar, FIELDS_URL, {
      propertyType: "house",
      label: "Distância da praia",
      valueType: "number",
    });
    expect(created.statusCode).toBe(403);
    expect(await db.select().from(propertyAttributes)).toHaveLength(0);
  });

  it("dono cria o campo, assistente preenche e o site mostra só quando autorizado", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const settings = await browse(app, owner, { url: "/painel/configuracoes" });
    expect(settings.body).toContain(`href="${FIELDS_URL}"`);

    const beach = await createField(owner, {
      propertyType: "house",
      label: "Distância da praia",
      valueType: "number",
      unit: "m",
      isPublic: "1",
    });
    expect(beach).toMatchObject({ valueType: "number", unit: "m", isPublic: true });
    const keys = await createField(owner, {
      propertyType: "house",
      label: "Onde ficam as chaves",
      valueType: "text",
    });
    expect(keys.isPublic).toBe(false);
    await createField(owner, { propertyType: "land", label: "Topografia", valueType: "text" });

    const assistant = await loginWithLink(app, mailer, users.assistant.email);
    const id = await createListing(assistant);
    const page = await browse(app, assistant, { url: `/painel/imoveis/${id}/dados` });
    expect(page.body).toContain("Distância da praia (m)");
    expect(page.body).toContain("Onde ficam as chaves");
    expect(page.body).not.toContain("Topografia");

    const saved = await post(assistant, `/painel/imoveis/${id}/dados`, {
      ...listing,
      [attributeFieldName(beach.id)]: "300",
      [attributeFieldName(keys.id)]: "Com o porteiro",
    });
    expect(saved.statusCode).toBe(303);
    expect(saved.headers.location).toBe(`/painel/imoveis/${id}/dados?aviso=imovel-salvo`);
    const after = await browse(app, assistant, { url: `/painel/imoveis/${id}/dados` });
    expect(after.body).toContain('value="300"');
    expect(after.body).toContain('value="Com o porteiro"');

    // Rascunho: nada no site.
    expect(await home()).not.toContain("Distância da praia");

    await publish(assistant, id);
    let site = await home();
    expect(site).toContain("<dt>Distância da praia</dt><dd>300 m</dd>");
    expect(site).not.toContain("Com o porteiro");

    // Retirar a autorização tira o valor do site, sem apagá-lo.
    const hidden = await post(owner, `${FIELDS_URL}/${beach.id}`, {
      label: "Distância da praia",
      unit: "m",
    });
    expect(hidden.headers.location).toBe(`${FIELDS_URL}?item=${beach.id}#item-${beach.id}`);
    const marked = await browse(app, owner, { url: `${FIELDS_URL}?item=${beach.id}` });
    expect(marked.body).toContain(`id="item-${beach.id}" class="is-saved"`);
    expect(marked.body).toContain("só no painel · 1 imóvel");
    site = await home();
    expect(site).not.toContain("Distância da praia");
    expect(await db.select().from(propertyAttributeValues)).toHaveLength(2);

    // Apagar o valor remove a linha.
    await post(assistant, `/painel/imoveis/${id}/dados`, {
      ...listing,
      [attributeFieldName(beach.id)]: "",
      [attributeFieldName(keys.id)]: "Com o porteiro",
    });
    const values = await db.select().from(propertyAttributeValues);
    expect(values.map((row) => row.attributeId)).toEqual([keys.id]);
  });

  it("valor de outro tipo fica guardado, mas some do painel e do site", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const beach = await createField(owner, {
      propertyType: "house",
      label: "Distância da praia",
      valueType: "number",
      isPublic: "1",
    });
    const id = await createListing(owner);
    await post(owner, `/painel/imoveis/${id}/dados`, {
      ...listing,
      [attributeFieldName(beach.id)]: "50",
    });
    await publish(owner, id);
    expect(await home()).toContain("<dd>50</dd>");

    // O campo do tipo anterior vai no mesmo envio e é ignorado.
    const apartment = { ...listing, type: "apartment" };
    const changed = await post(owner, `/painel/imoveis/${id}/dados`, {
      ...apartment,
      [attributeFieldName(beach.id)]: "70",
    });
    expect(changed.headers.location).toBe(`/painel/imoveis/${id}/dados?aviso=imovel-salvo`);
    expect(await home()).not.toContain("Distância da praia");
    const page = await browse(app, owner, { url: `/painel/imoveis/${id}/dados` });
    expect(page.body).toContain("Nenhum campo adicional para Apartamento.");

    // Formulário antigo (do tipo anterior) não apaga valores do tipo atual.
    const floor = await createField(owner, {
      propertyType: "apartment",
      label: "Andar",
      valueType: "number",
    });
    await post(owner, `/painel/imoveis/${id}/dados`, {
      ...apartment,
      [attributeFieldName(floor.id)]: "7",
    });
    const stale = await post(owner, `/painel/imoveis/${id}/dados`, {
      ...apartment,
      [attributeFieldName(beach.id)]: "60",
    });
    expect(stale.statusCode).toBe(303);
    const kept = await db
      .select()
      .from(propertyAttributeValues)
      .where(eq(propertyAttributeValues.attributeId, floor.id));
    expect(kept[0]?.numberValue).toBe(7);

    // Um id de outro tipo enviado à mão é ignorado.
    await post(owner, `/painel/imoveis/${id}/dados`, {
      ...apartment,
      [attributeFieldName(beach.id)]: "999",
    });
    const [value] = await db
      .select()
      .from(propertyAttributeValues)
      .where(eq(propertyAttributeValues.attributeId, beach.id));
    expect(value?.numberValue).toBe(50);
  });

  it("recusa valor inválido, mantém o digitado e escapa o texto", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const beach = await createField(owner, {
      propertyType: "house",
      label: "Distância da praia",
      valueType: "number",
    });
    const note = await createField(owner, {
      propertyType: "house",
      label: "<b>Vista</b>",
      valueType: "text",
      isPublic: "1",
    });
    const id = await createListing(owner);
    const bad = await post(owner, `/painel/imoveis/${id}/dados`, {
      ...listing,
      [attributeFieldName(beach.id)]: "perto",
      [attributeFieldName(note.id)]: '<script>alert("x")</script>',
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("Use um número inteiro");
    expect(bad.body).toContain('value="perto"');
    // Dentro do atributo value, entre aspas, só as aspas precisam de escape.
    expect(bad.body).toContain('value="<script>alert(&#34;x&#34;)</script>"');
    expect(bad.body).not.toContain('<script>alert("x")');
    expect(bad.body).not.toContain("<b>Vista</b>");
    expect(await db.select().from(propertyAttributeValues)).toHaveLength(0);

    const unknown = await post(owner, `/painel/imoveis/${id}/dados`, { ...listing, status: "x" });
    // Campos fora do formulário são descartados, como no resto do painel.
    expect(unknown.statusCode).toBe(303);
    expect(await db.select().from(propertyAttributeValues)).toHaveLength(0);

    await post(owner, `/painel/imoveis/${id}/dados`, {
      ...listing,
      [attributeFieldName(note.id)]: '<script>alert("x")</script>',
    });
    await publish(owner, id);
    const site = await home();
    expect(site).toContain("&lt;b>Vista&lt;/b>");
    expect(site).toContain("&lt;script>");
    expect(site).not.toContain("<script>alert");
  });

  it("recusa nome repetido no mesmo tipo e aceita em outro tipo", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const form = { propertyType: "house", label: "Vista", valueType: "text" };
    await createField(owner, form);
    const duplicate = await post(owner, FIELDS_URL, { ...form, label: "vista" });
    expect(duplicate.statusCode).toBe(400);
    expect(duplicate.body).toContain("Já existe um campo com esse nome");
    await createField(owner, { ...form, propertyType: "apartment" });
    expect(await db.select().from(propertyAttributes)).toHaveLength(2);
  });

  it(`limita a ${MAX_ATTRIBUTES_PER_TYPE} campos por tipo`, async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const now = new Date();
    await db.insert(propertyAttributes).values(
      Array.from({ length: MAX_ATTRIBUTES_PER_TYPE }, (_, index) => ({
        id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        propertyType: "rural" as const,
        label: `Campo ${index}`,
        valueType: "text" as const,
        unit: "",
        isPublic: false,
        createdAt: now,
        updatedAt: now,
      })),
    );
    const response = await post(owner, FIELDS_URL, {
      propertyType: "rural",
      label: "Mais um",
      valueType: "text",
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain(`até ${MAX_ATTRIBUTES_PER_TYPE} campos adicionais`);
  });

  it("exclui só campo sem valores", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const used = await createField(owner, {
      propertyType: "house",
      label: "Vista",
      valueType: "text",
    });
    const unused = await createField(owner, {
      propertyType: "house",
      label: "Piso",
      valueType: "text",
    });
    const id = await createListing(owner);
    await post(owner, `/painel/imoveis/${id}/dados`, {
      ...listing,
      [attributeFieldName(used.id)]: "Mar",
    });

    const page = await browse(app, owner, { url: FIELDS_URL });
    expect(page.body).toContain(`href="${FIELDS_URL}/${unused.id}"`);
    const confirm = await browse(app, owner, { url: `${FIELDS_URL}/${unused.id}/excluir` });
    expect(confirm.body).toContain(`action="${FIELDS_URL}/${unused.id}/excluir"`);
    const explained = await browse(app, owner, { url: `${FIELDS_URL}/${used.id}/excluir` });
    expect(explained.body).toContain("Vista está preenchido em 1 imóvel");
    expect(explained.body).not.toContain(`action="${FIELDS_URL}/${used.id}/excluir"`);

    const blocked = await post(owner, `${FIELDS_URL}/${used.id}/excluir`);
    expect(blocked.headers.location).toBe(`${FIELDS_URL}/${used.id}/excluir`);
    const deleted = await post(owner, `${FIELDS_URL}/${unused.id}/excluir`);
    expect(deleted.headers.location).toBe(`${FIELDS_URL}?aviso=campo-excluido`);
    const missing = await post(owner, `${FIELDS_URL}/${MISSING_ID}/excluir`);
    expect(missing.headers.location).toBe(`${FIELDS_URL}?aviso=nao-encontrado`);
    expect((await db.select().from(propertyAttributes)).map((row) => row.id)).toEqual([used.id]);
  });
});
