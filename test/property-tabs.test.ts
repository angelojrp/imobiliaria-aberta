import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { Window } from "happy-dom";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { addOffer, createAttribute, createListing, findProperty } from "../src/catalog/catalog.js";
import { attributeFieldName, type PropertyInput } from "../src/catalog/forms.js";
import { noConditions } from "../src/catalog/model.js";
import { properties, propertyAttributeValues } from "../src/db/schema.js";
import { saveOwner } from "../src/owners/owners.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, seedNeighborhood } from "./helpers.js";

const OWNER_NAME = "Proprietária Sentinela";

/** Imóvel com todos os campos preenchidos, para provar que nada some. */
const full = (neighborhoodId: string): PropertyInput => ({
  type: "house",
  subtype: "village_house",
  title: "Casa com quintal",
  description: "Perto da praia.",
  seoTitle: "Casa à venda",
  seoDescription: "Casa com quintal à venda.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120.5,
  landArea: 360,
  cityCode: 2925303,
  city: "",
  neighborhoodId,
  reference: "Perto da praça",
  postalCode: "45810000",
  latitude: "-16.450000",
  longitude: "-39.060000",
  locationPrecision: "reference",
  videoUrl: "https://exemplo.test/video",
  tourUrl: "https://exemplo.test/tour",
});

describe("edição do imóvel em abas (#251)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  let jar: CookieJar;
  let id: string;
  let saleId: string;
  let attributeId: string;

  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });
  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
    jar = await loginWithLink(app, mailer, users.owner.email);
    const neighborhoodId = await seedNeighborhood(db, "Centro");
    id = await createListing(db, full(neighborhoodId), {
      purpose: "sale",
      priceCents: 45_000_000,
      terms: {
        condoFeeCents: 45_000,
        iptuCents: 120_000,
        iptuPeriod: "year",
        conditions: { ...noConditions(), acceptsFinancing: true },
      },
    });
    await addOffer(db, id, { purpose: "rent", priceCents: 250_000 });
    saleId = (await findProperty(db, id))?.offers.find((o) => o.purpose === "sale")?.id ?? "";
    attributeId = await createAttribute(db, {
      propertyType: "house",
      valueType: "number",
      label: "Distância da praia",
      unit: "m",
      isPublic: true,
    });
    await db
      .insert(propertyAttributeValues)
      .values({ propertyId: id, attributeId, numberValue: 300, updatedAt: new Date() });
    await saveOwner(db, { userId: users.owner.id, role: "owner", memberId: null }, id, {
      name: OWNER_NAME,
      phone: null,
      email: null,
      notes: null,
      authType: null,
      startsOn: null,
      expiresOn: null,
      commissionBp: null,
      notifyBeforeExpiry: false,
    });
  });

  const tab = (path = "") => browse(app, jar, { url: `/painel/imoveis/${id}${path}` });
  async function post(path: string, form: Record<string, string>) {
    const csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
    return browse(app, jar, {
      method: "POST",
      url: `/painel/imoveis/${id}${path}`,
      form: { _csrf: csrf, ...form },
    });
  }
  /** Tudo o que está gravado do imóvel, menos as datas de alteração. */
  async function state() {
    const [row] = await db.select().from(properties).where(eq(properties.id, id));
    const offers = (await findProperty(db, id))?.offers.map(({ updatedAt: _u, ...offer }) => offer);
    const values = await db.select().from(propertyAttributeValues);
    const { updatedAt: _u, ...property } = row ?? ({} as never);
    return { property, offers, values: values.map((value) => value.numberValue) };
  }
  /** Campos que o navegador enviaria do formulário da aba, como estão na tela. */
  function formOf(html: string, action: string): Record<string, string> {
    const { document } = new Window();
    document.body.innerHTML = html;
    const form = [...document.querySelectorAll("form")].find(
      (item) => item.getAttribute("action") === action,
    );
    if (!form) throw new Error(`sem formulário para ${action}`);
    const values: Record<string, string> = {};
    for (const field of form.querySelectorAll("input[name], select[name], textarea[name]")) {
      const name = field.getAttribute("name") ?? "";
      if (name === "_csrf") continue;
      if (field.tagName === "SELECT") {
        values[name] = field.querySelector("option[selected]")?.getAttribute("value") ?? "";
      } else if (field.tagName === "TEXTAREA") {
        values[name] = field.textContent ?? "";
      } else if (field.getAttribute("type") !== "checkbox" || field.hasAttribute("checked")) {
        values[name] = field.getAttribute("value") ?? "";
      }
    }
    return values;
  }

  it.each([
    ["", "Resumo"],
    ["/preco", "Preço e condições"],
    ["/dados", "Dados"],
    ["/fotos", "Fotos e vídeo"],
    ["/localizacao", "Localização"],
    ["/proprietario", "Proprietário"],
  ])("a aba %s tem endereço próprio e é montada no servidor", async (path, label) => {
    const page = await tab(path);
    expect(page.statusCode).toBe(200);
    const nav = page.body.match(/<nav class="tabs property-tabs"[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect(nav.match(/<a /g)).toHaveLength(6);
    expect(nav.match(/aria-current="page"[^>]*>([^<]+)</)?.[1]).toBe(label);
    // Só a aba Proprietário traz os dados dele (ADR-011).
    expect(page.body.includes(OWNER_NAME)).toBe(path === "/proprietario");
    expect(page.body).not.toMatch(/href="[^"]*#(fotos|dados|proprietario)"/);
  });

  it.each([
    ["/dados", "/dados"],
    ["/localizacao", "/localizacao"],
    ["/fotos", "/midia"],
  ])("salvar a aba %s sem mudar nada não altera nenhum campo", async (path, action) => {
    const before = await state();
    const form = formOf((await tab(path)).body, `/painel/imoveis/${id}${action}`);
    expect((await post(action, form)).statusCode).toBe(303);
    expect(await state()).toEqual(before);
  });

  it("salvar a oferta de venda não altera a de aluguel nem o imóvel", async () => {
    const before = await state();
    const action = `/ofertas/${saleId}`;
    const form = formOf(
      (await tab("/preco?finalidade=sale")).body,
      `/painel/imoveis/${id}${action}`,
    );
    expect((await post(action, form)).headers.location).toBe(
      `/painel/imoveis/${id}/preco?finalidade=sale&aviso=oferta-salva`,
    );
    expect(await state()).toEqual(before);
    await post(action, { ...form, price: "500.000", condoFee: "" });
    const after = await state();
    expect(after.property).toEqual(before.property);
    expect(after.offers?.find((o) => o.purpose === "rent")).toEqual(
      before.offers?.find((o) => o.purpose === "rent"),
    );
    expect(after.offers?.find((o) => o.purpose === "sale")).toMatchObject({
      priceCents: 50_000_000,
      condoFeeCents: null,
      acceptsFinancing: true,
    });
  });

  it("cada aba grava só os próprios campos, mesmo com os das outras no envio", async () => {
    const before = await state();
    const everything = {
      type: "house",
      title: "Título novo",
      state: "BA",
      cityCode: "2927705",
      neighborhoodId: "",
      locationPrecision: "city",
      videoUrl: "",
      tourUrl: "",
    };
    await post("/dados", everything);
    const details = await state();
    expect(details.property).toMatchObject({
      title: "Título novo",
      bedrooms: null,
      cityCode: 2925303,
      reference: "Perto da praça",
      locationPrecision: "reference",
      videoUrl: "https://exemplo.test/video",
    });
    // Campo adicional fora do envio mantém o valor.
    expect(details.values).toEqual([300]);

    await post("/localizacao", { ...everything, title: "Outro" });
    const location = await state();
    expect(location.property).toMatchObject({
      title: "Título novo",
      cityCode: 2927705,
      locationPrecision: "city",
      videoUrl: "https://exemplo.test/video",
    });

    await post("/midia", { ...everything, title: "Outro" });
    const media = await state();
    expect(media.property).toEqual({ ...location.property, videoUrl: null, tourUrl: null });
    expect(media.offers).toEqual(before.offers);
  });

  it("os passos seguem a ordem das abas e terminam no Resumo", async () => {
    const steps = async (path: string) =>
      [...(await tab(path)).body.matchAll(/data-step-to="(\w+)"/g)].map((match) => match[1]);
    expect(await steps("")).toEqual(["preco"]);
    expect(await steps("/dados")).toEqual(["preco", "fotos"]);
    expect(await steps("/proprietario")).toEqual(["localizacao", "resumo"]);
  });

  it("com ?ir=, salva e abre a aba pedida; um destino desconhecido fica na mesma", async () => {
    const url = `/painel/imoveis/${id}`;
    const save = async (action: string, path: string, ir: string) => {
      const form = formOf((await tab(path)).body, `${url}${action}`);
      return (await post(`${action}?ir=${ir}`, form)).headers.location;
    };
    expect(await save("/dados", "/dados", "fotos")).toBe(`${url}/fotos?aviso=imovel-salvo`);
    expect(await save("/midia", "/fotos", "localizacao")).toBe(
      `${url}/localizacao?aviso=links-salvos`,
    );
    expect(await save("/localizacao", "/localizacao", "proprietario")).toBe(
      `${url}/proprietario?aviso=localizacao-salva`,
    );
    expect(await save("/proprietario", "/proprietario", "resumo")).toBe(
      `${url}?aviso=proprietario-salvo`,
    );
    expect(await save(`/ofertas/${saleId}`, "/preco?finalidade=sale", "dados")).toBe(
      `${url}/dados?aviso=oferta-salva`,
    );
    for (const ir of ["outra", "constructor", "//exemplo.test"]) {
      expect(await save("/dados", "/dados", ir)).toBe(`${url}/dados?aviso=imovel-salvo`);
    }
    // Com o tipo trocado, fica em Dados para conferir os campos adicionais.
    const form = formOf((await tab("/dados")).body, `${url}/dados`);
    await createAttribute(db, {
      propertyType: "land",
      valueType: "number",
      label: "Frente",
      unit: "m",
      isPublic: true,
    });
    const changed = await post("/dados?ir=fotos", { ...form, type: "land", subtype: "" });
    expect(changed.headers.location).toBe(`${url}/dados?aviso=tipo-alterado`);
  });

  it("o erro reabre a mesma aba, com o digitado, e não grava", async () => {
    const before = await state();
    const cases: [string, Record<string, string>, string, string][] = [
      ["/dados", { type: "house", title: "ab", bedrooms: "7" }, "Dados", 'value="7"'],
      [
        "/localizacao",
        { state: "BA", cityCode: "2925303", reference: "Digitada", locationPrecision: "x" },
        "Localização",
        'value="Digitada"',
      ],
      ["/midia", { videoUrl: "http://sem-s.test" }, "Fotos e vídeo", 'value="http://sem-s.test"'],
      ["/proprietario", { name: "", notes: "Anotação" }, "Proprietário", ">Anotação</textarea>"],
      [`/ofertas/${saleId}`, { price: "caro" }, "Preço e condições", 'value="caro"'],
    ];
    for (const [path, form, label, typed] of cases) {
      const page = await post(path, form);
      expect(page.statusCode, path).toBe(400);
      expect(page.body).toMatch(new RegExp(`aria-current="page"[^>]*>${label}<`));
      expect(page.body).toContain(typed);
      expect(page.body).toContain("Confira os campos destacados.");
      expect(page.body).toContain('data-unsaved="1"');
    }
    expect(await state()).toEqual(before);
  });

  it("trocar o tipo confere o subtipo e mostra os campos adicionais do tipo novo", async () => {
    const floor = await createAttribute(db, {
      propertyType: "apartment",
      valueType: "number",
      label: "Andar",
      unit: "",
      isPublic: false,
    });
    const form = formOf((await tab("/dados")).body, `/painel/imoveis/${id}/dados`);
    const wrong = await post("/dados", { ...form, type: "apartment" });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.body).toContain("Escolha um subtipo do tipo escolhido");
    expect(wrong.body).toContain(attributeFieldName(floor));

    const changed = await post("/dados", { ...form, type: "apartment", subtype: "" });
    expect(changed.headers.location).toBe(`/painel/imoveis/${id}/dados?aviso=tipo-alterado`);
    // O valor do tipo anterior continua guardado.
    expect((await state()).values).toEqual([300]);
  });

  it("trocar o município confere o bairro", async () => {
    const form = formOf((await tab("/localizacao")).body, `/painel/imoveis/${id}/localizacao`);
    const response = await post("/localizacao", { ...form, cityCode: "2927705" });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Escolha um bairro do município escolhido.");
  });

  it("imóvel com município por confirmar salva os dados e confirma na Localização", async () => {
    await db
      .update(properties)
      .set({ cityCode: null, city: "P. Seguro", neighborhoodId: null, locationPrecision: "city" })
      .where(eq(properties.id, id));
    const page = await tab("/dados");
    expect(page.body).toContain("Confirme o município");
    expect(page.body).toContain(`href="/painel/imoveis/${id}/localizacao"`);
    expect((await post("/dados", { type: "house", title: "Casa nova" })).statusCode).toBe(303);
    expect((await state()).property).toMatchObject({ cityCode: null, city: "P. Seguro" });
  });

  it("o Resumo diz o que falta e deixa as ações raras em Mais ações", async () => {
    const page = (await tab()).body;
    expect(page).toContain("O que falta no anúncio");
    expect(page).toContain("nenhuma foto ainda");
    expect(page).toContain("Publicar no site");
    const more = page.match(/<details class="offer-more">[\s\S]*?<\/details>/)?.[0] ?? "";
    expect(more).toContain("Marcar como indisponível");
    expect(more).not.toContain("Publicar no site");
  });

  it("só o dono escreve um bairro fora da lista", async () => {
    expect((await tab("/localizacao")).body).toContain('name="newNeighborhood"');
    jar = await loginWithLink(app, mailer, users.assistant.email);
    expect((await tab("/localizacao")).body).not.toContain('name="newNeighborhood"');
  });
});

describe("aviso de alterações não salvas (assets/edicao.js)", () => {
  const SCRIPT = readFileSync(new URL("../assets/edicao.js", import.meta.url), "utf8");

  function setup(html: string) {
    const window = new Window();
    const { document } = window;
    document.body.innerHTML = html;
    new Function("document", "window", "FormData", SCRIPT)(document, window, window.FormData);
    const leave = () => {
      const event = new window.Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const submit = (selector: string) =>
      document
        .querySelector(selector)
        ?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    const type = (selector: string, value: string) => {
      (document.querySelector(selector) as unknown as { value: string }).value = value;
    };
    return { leave, submit, type };
  }
  const forms = `<form id="a" data-unsaved><input id="ia" name="a" value="1"></form>
    <form id="b" data-unsaved><input id="ib" name="b" value="1"></form>`;

  it("só pergunta com algo alterado, e o envio do próprio formulário passa", () => {
    const { leave, submit, type } = setup(forms);
    expect(leave()).toBe(false);
    type("#ia", "2");
    expect(leave()).toBe(true);
    submit("#a");
    expect(leave()).toBe(false);
    type("#ia", "1");
    expect(leave()).toBe(false);
  });

  it("enviar um formulário avisa do outro que ficou por salvar", () => {
    const { leave, submit, type } = setup(forms);
    type("#ib", "2");
    submit("#a");
    expect(leave()).toBe(true);
  });

  it("o formulário que voltou com erro conta como não salvo", () => {
    const { leave, submit } = setup(forms.replace("data-unsaved", 'data-unsaved="1"'));
    expect(leave()).toBe(true);
    submit("#a");
    expect(leave()).toBe(false);
  });
});
