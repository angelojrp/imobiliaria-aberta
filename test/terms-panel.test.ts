import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import { appSettings, contacts, searchAlerts, terms } from "../src/db/schema.js";
import { digestMessage } from "../src/pending/digest.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { diffText } from "../src/terms/diff.js";
import {
  CONSENT_TEXT_MAX,
  cleanTermText,
  PAGE_TEXT_MAX,
  TERMS,
  type TermKind,
  termTextError,
} from "../src/terms/model.js";
import { loadTerms, termNotices } from "../src/terms/overview.js";
import { withNewSections } from "../src/terms/page.js";
import { readTerm, termInForce } from "../src/terms/terms.js";
import { DATA_INCIDENT_GUIDE_URL } from "../src/views/terms.js";
import {
  browse,
  type CookieJar,
  csrfFrom,
  loginWithLink,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, TEST_BASE_URL } from "./helpers.js";

/** Tela "Termos e privacidade" (#484). */

const PAGE = "/painel/configuracoes/termos";
const KINDS = Object.keys(TERMS) as TermKind[];

describe("texto digitado na tela", () => {
  it("fica limpo antes da conferência", () => {
    expect(cleanTermText("contact", "  Autorizo.\r\n Apagado\u0000 em\t{prazo}.\u202e ")).toBe(
      "Autorizo. Apagado em {prazo}.",
    );
    expect(cleanTermText("privacy", "\r\n## Um  \r\n\r\n\r\n\r\n- a\r- b\u0007\n")).toBe(
      "## Um\n\n- a\n- b",
    );
    const started = performance.now();
    expect(cleanTermText("privacy", `a${" ".repeat(150_000)}b`)).toHaveLength(150_002);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("não aceita HTML, campo mal escrito nem {contatos} no meio da frase", () => {
    for (const html of [
      "<script>alert(1)</script>",
      '<iframe src="https://a.test"></iframe>',
      "<style>*{}</style>",
      "<img src=x onerror=alert(1)>",
      "<!-- nota -->",
      "<BR/>",
    ]) {
      expect(termTextError("privacy", `{prazo} ${html}`), html).toContain("HTML");
      expect(termTextError("contact", `{prazo} ${html}`), html).toContain("HTML");
    }
    expect(termTextError("privacy", "{prazo}, 2 < 3 e 5 > 4")).toBeNull();
    expect(termTextError("contact", "Apagado em {Prazo}.")).toContain("falta o campo {prazo}");
    expect(termTextError("privacy", "{prazo} { nome }")).toContain("{ nome } não existe");
    expect(termTextError("privacy", "## Prazo {#prazo}\n\nTexto.")).toContain("falta o campo");
    expect(termTextError("privacy", "{prazo}\n\n{contatos}")).toBeNull();
    expect(termTextError("privacy", "{prazo}\n\nFale: {contatos}")).toContain("sozinho");
  });
});

describe("comparação e seções novas", () => {
  it("mostra só as palavras que mudaram", () => {
    expect(diffText("Autorizo o uso do nome.", "Autorizo o uso do telefone.")).toEqual([
      { kind: "same", text: "Autorizo o uso do " },
      { kind: "removed", text: "nome." },
      { kind: "added", text: "telefone." },
    ]);
    expect(diffText("igual", "igual")).toEqual([{ kind: "same", text: "igual" }]);
    expect(diffText("", "novo")).toEqual([{ kind: "added", text: "novo" }]);
  });

  it("junta de volta os dois textos, também no maior tamanho aceito", () => {
    const side = (parts: ReturnType<typeof diffText>, other: "removed" | "added") =>
      parts
        .filter((part) => part.kind !== other)
        .map((part) => part.text)
        .join("");
    const words = (seed: number, separator: string) =>
      Array.from({ length: PAGE_TEXT_MAX / 2 }, (_, i) => ((i * seed) % 7) % 10).join(separator);
    for (const [before, after] of [
      ["a b\n\nc d e", "b\n\nx d e f"],
      [words(3, " "), words(5, " ")],
      [words(3, "\n"), words(5, "\n")],
    ] as const) {
      const parts = diffText(before, after);
      expect(side(parts, "added")).toBe(before);
      expect(side(parts, "removed")).toBe(after);
    }
  });

  it("acrescenta no fim só a seção que o texto de base não tinha", () => {
    const base = "Olá.\n\n## Um {#um}\n\nA.\n\n## Dois {#dois}\n\nB.";
    const latest = `${base}\n\n## Três {#tres}\n\nC.\n\n- item`;
    expect(withNewSections("## Meu {#um}\n\nSó um.", base, latest)).toBe(
      "## Meu {#um}\n\nSó um.\n\n## Três {#tres}\n\nC.\n\n- item",
    );
    expect(withNewSections("## Meu {#tres}", base, latest)).toBe("## Meu {#tres}");
    expect(withNewSections("Meu.", latest, latest)).toBe("Meu.");
  });
});

describe("Termos e privacidade no painel (#484)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  let owner: CookieJar;

  const clean = async () => {
    await db.delete(terms).where(eq(terms.origin, "owner"));
    await db.delete(terms).where(inArray(terms.version, ["contact-v9", "privacy-v9"]));
    await resetCatalogData(db);
    await resetAuthData(db);
  };

  beforeEach(async () => {
    await clean();
    mailer.messages.length = 0;
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values(identityRows({ name: "Casa & Mar", city: "Cidade Exemplo", color: "#1f5f8b" }));
    owner = await loginWithLink(app, mailer, users.owner.email);
  });

  afterAll(async () => {
    await clean();
    await app.close();
  });

  const get = (url: string, jar = owner) => browse(app, jar, { url });

  /** Envia o formulário da tela do termo, como o navegador sem JavaScript. */
  async function submit(kind: TermKind, texto: string, action = "", from = `${PAGE}/${kind}`) {
    const page = await get(from);
    const base = page.body.match(/name="base" value="([^"]+)"/)?.[1] ?? "";
    return browse(app, owner, {
      method: "POST",
      url: `${PAGE}/${kind}${action}`,
      form: { _csrf: csrfFrom(page.body), base, texto },
    });
  }
  const press = async (kind: TermKind, action: string, fields: Record<string, string> = {}) =>
    browse(app, owner, {
      method: "POST",
      url: `${PAGE}/${kind}/${action}`,
      form: { _csrf: csrfFrom((await get(`${PAGE}/${kind}`)).body), ...fields },
    });

  const publish = async (kind: TermKind, text: string) => {
    const response = await submit(kind, text);
    expect(response.statusCode, response.body.match(/err-msg.*?<\/span>/s)?.[0]).toBe(303);
    expect(response.headers.location).toBe(`${PAGE}/${kind}?aviso=publicado`);
    return (await termInForce(db, kind)).version;
  };

  /** Uma versão nova do projeto, como a de uma atualização do sistema. */
  const projectUpdate = (kind: TermKind, version: string, body: string) =>
    db
      .insert(terms)
      .values({ kind, version, origin: "project", body, publishedAt: new Date("2027-01-10") });

  const field = (body: string) =>
    (body.match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/)?.[1] ?? "")
      .replaceAll("&#34;", '"')
      .replaceAll("&#39;", "'")
      .replaceAll("&lt;", "<")
      .replaceAll("&amp;", "&");
  const preview = (body: string) =>
    body.slice(body.indexOf("data-term-preview"), body.indexOf('id="versoes"'));

  async function seedListing() {
    const id = await createListing(
      db,
      {
        type: "house",
        title: "Casa com quintal",
        description: "Casa.",
        bedrooms: 3,
        bathrooms: 2,
        parkingSpaces: 1,
        builtArea: 120,
        landArea: 300,
        cityCode: 2925303,
        city: "",
        neighborhoodId: null,
        reference: "",
        latitude: null,
        longitude: null,
        locationPrecision: "neighborhood",
      },
      { purpose: "sale", priceCents: 48_000_000 },
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("Oferta não criada.");
    await publishOffer(db, id, offer.id);
    return { id, offerId: offer.id };
  }

  async function seedContact(offerId: string | null, consentVersion: string, months: number) {
    const id = randomUUID();
    const at = new Date();
    await db.insert(contacts).values({
      id,
      offerId,
      kind: "visit",
      name: "Pessoa Fictícia",
      phone: "5511900000000",
      origin: "direct",
      status: "new",
      consentVersion,
      consentAt: at,
      retentionMonths: months,
      createdAt: at,
      updatedAt: at,
    });
    return id;
  }

  describe("acesso", () => {
    it("a tela leva ao guia de vazamento e de pedidos sobre dados (#578)", async () => {
      expect((await get(PAGE)).body).toContain(`href="${DATA_INCIDENT_GUIDE_URL}"`);
      const path = DATA_INCIDENT_GUIDE_URL.split("/blob/main/")[1] ?? "";
      expect(await readFile(path, "utf8")).toContain("não substitui um advogado");
    });

    it("Configurações leva à tela, e todos os termos aparecem nela, com o aviso fixo", async () => {
      expect((await get("/painel/configuracoes")).body).toContain(`href="${PAGE}"`);
      const list = await get(PAGE);
      expect(list.statusCode).toBe(200);
      expect(list.body).toContain("data-terms-warning");
      for (const kind of KINDS) {
        expect(list.body).toContain(TERMS[kind].label);
        expect(list.body).toContain(`href="${PAGE}/${kind}"`);
        const page = await get(`${PAGE}/${kind}`);
        expect(page.statusCode, kind).toBe(200);
        expect(page.body, kind).toContain("data-terms-warning");
        expect(field(page.body), kind).toBe((await termInForce(db, kind)).text);
      }
      // A demonstração do prazo em vigor, e não o campo.
      expect(list.body).toContain("apagados 6 meses depois do atendimento");
    });

    it("assistente e corretor recebem a página inexistente em toda rota", async () => {
      const broker = await seedBroker(db);
      for (const email of [users.assistant.email, broker.email]) {
        const jar = await loginWithLink(app, mailer, email);
        const missing = await get("/painel/nao-existe", jar);
        const csrf = csrfFrom((await get("/painel/seguranca", jar)).body);
        for (const url of [
          PAGE,
          `${PAGE}/contact`,
          `${PAGE}/contact/voltar`,
          `${PAGE}/contact/versoes/contact-v2`,
        ]) {
          const page = await get(url, jar);
          expect(page.statusCode, url).toBe(404);
          expect(page.body.match(/<h1.*?<\/h1>/)?.[0]).toBe(
            missing.body.match(/<h1.*?<\/h1>/)?.[0],
          );
        }
        for (const action of ["", "/previa", "/voltar", "/manter"]) {
          const response = await browse(app, jar, {
            method: "POST",
            url: `${PAGE}/contact${action}`,
            form: { _csrf: csrf, base: "contact-v2", texto: "Invasão {prazo}" },
          });
          expect(response.statusCode, action).toBe(404);
        }
        expect((await get("/painel", jar)).body).not.toContain('data-pending="termos"');
      }
      expect((await termInForce(db, "contact")).version).toBe("contact-v2");
    });

    it("sem sessão, sem CSRF e com termo ou versão que não existe", async () => {
      expect((await app.inject({ url: PAGE })).statusCode).toBe(303);
      const forged = await browse(app, owner, {
        method: "POST",
        url: `${PAGE}/contact`,
        form: { base: "contact-v2", texto: "Sem token {prazo}" },
      });
      expect(forged.statusCode).toBe(403);
      for (const url of ["/outro", "/toString", "/contact/versoes/contact-v99", "/contact?de=x"]) {
        expect((await get(`${PAGE}${url}`)).statusCode, url).toBe(404);
      }
      expect((await termInForce(db, "contact")).version).toBe("contact-v2");
    });
  });

  describe("publicar", () => {
    it("o texto recusado volta no campo, com o motivo, e nada muda", async () => {
      for (const [kind, text, reason] of [
        ["contact", "   ", "o texto está vazio"],
        ["contact", "Autorizo o contato.", "falta o campo {prazo}"],
        ["privacy", "## Só um título", "falta o campo {prazo}"],
        ["contact", `{prazo} ${"a".repeat(CONSENT_TEXT_MAX)}`, "o texto passa de 500"],
        ["privacy", "{prazo} <script>alert(1)</script>", "o texto não aceita HTML"],
        ["privacy", "{prazo} [x](javascript:alert(1))", "um link do texto"],
      ] as const) {
        for (const action of ["", "/previa"]) {
          const response = await submit(kind, text, action);
          expect(response.statusCode, text).toBe(400);
          expect(response.body, text).toContain(`Não dá para publicar: ${reason}`);
          expect(response.body, text).toContain('aria-invalid="true"');
          expect(response.body, text).not.toContain("<script>alert");
          expect(field(response.body)).toBe(text.trim());
        }
      }
      expect(await db.select().from(terms).where(eq(terms.origin, "owner"))).toEqual([]);
    });

    it("a prévia mostra como fica e não grava nada", async () => {
      const consent = await submit("contact", "Pode me ligar & apagar em {prazo}.", "/previa");
      expect(consent.statusCode).toBe(200);
      expect(consent.body).toContain("Ainda não publicado");
      expect(preview(consent.body)).toContain('<input type="checkbox" disabled');
      expect(preview(consent.body)).toContain("Pode me ligar &amp; apagar em 6 meses.");
      const page = await submit(
        "privacy",
        "## Olá {#ola}\r\n\r\n{nome} guarda por {prazo}.\r\n\r\n- **um**\r\n- [Sobre](/sobre)",
        "/previa",
      );
      expect(preview(page.body)).toContain('<h2 id="ola">Olá</h2>');
      expect(preview(page.body)).toContain("<p>Casa &amp; Mar guarda por 6 meses.</p>");
      expect(preview(page.body)).toContain(
        '<ul><li><b>um</b></li><li><a href="/sobre">Sobre</a></li></ul>',
      );
      expect(await db.select().from(terms).where(eq(terms.origin, "owner"))).toEqual([]);
    });

    it("cria uma versão, com quem publicou e o texto de base, e o site a usa em seguida", async () => {
      const { id } = await seedListing();
      expect(await publish("contact", "Pode me ligar. Apagado em {prazo}.")).toBe(
        "contact-local-1",
      );
      const [row] = await db.select().from(terms).where(eq(terms.origin, "owner"));
      expect(row).toMatchObject({
        body: "Pode me ligar. Apagado em {prazo}.",
        baseVersion: "contact-v2",
        publishedByUserId: users.owner.id,
      });
      expect((await app.inject({ url: `/imoveis/${id}` })).body).toContain(
        "Pode me ligar. Apagado em 6 meses.",
      );

      await publish("owner-lead", "Ligue sobre o meu imóvel. Apagado em {prazo}.");
      expect((await app.inject({ url: "/anuncie-seu-imovel" })).body).toContain(
        "Ligue sobre o meu imóvel. Apagado em 6 meses.",
      );
      await publish("alert", "Quero os avisos por e-mail.");
      expect(
        (await app.inject({ url: "/?finalidade=rent&tipo=house&preco=450.000" })).body,
      ).toContain("Quero os avisos por e-mail.");
      await publish("privacy", "## Quem cuida {#quem}\n\n{nome}, por {prazo}.\n\n{contatos}");
      await db.insert(appSettings).values({ key: SITE_KEYS.email, value: "contato@exemplo.test" });
      const privacy = (await app.inject({ url: "/privacidade" })).body;
      expect(privacy).toContain("<p>Casa &amp; Mar, por 6 meses.</p>");
      expect(privacy).toContain("mailto:contato@exemplo.test");
      expect(privacy).not.toContain("Alerta de imóvel novo");
    });

    it("o texto igual ao em vigor não cria versão", async () => {
      const { text } = await termInForce(db, "contact");
      const response = await submit("contact", `  ${text}\r\n`);
      expect(response.headers.location).toBe(`${PAGE}/contact?aviso=igual`);
      await publish("contact", "Meu. {prazo}");
      expect((await submit("contact", "Meu. {prazo}")).headers.location).toContain("aviso=igual");
      expect(await db.select().from(terms).where(eq(terms.origin, "owner"))).toHaveLength(1);
    });
  });

  describe("versões", () => {
    it("os registros antigos mantêm a versão, e o painel mostra o texto exato de cada um", async () => {
      const { offerId } = await seedListing();
      const old = await seedContact(offerId, "contact-v1", 6);
      const own = await publish("contact", "Ligue & fale < 5 min. Apagado em {prazo}.");
      const recent = await seedContact(offerId, own, 12);
      const lead = await seedContact(null, "owner-lead-v1", 6);
      await publish("contact", "Outro texto. {prazo}");

      const accepted = async (id: string) =>
        (await get(`/painel/contatos/${id}`)).body.match(
          /data-accepted-term>([\s\S]*?)<\/blockquote>/,
        )?.[1];
      expect(await accepted(old)).toBe(
        "Autorizo o uso do meu nome e telefone só para o contato sobre este imóvel. Os dados são apagados 6 meses depois do atendimento.",
      );
      // O prazo que o texto prometeu, e não o menor que a limpeza aplica.
      expect(await accepted(recent)).toBe("Ligue &amp; fale &lt; 5 min. Apagado em 12 meses.");
      const rows = await db.select().from(contacts);
      expect(rows.map((row) => row.consentVersion).sort()).toEqual([
        "contact-local-1",
        "contact-v1",
        "owner-lead-v1",
      ]);
      expect(rows.find((row) => row.id === lead)?.consentVersion).toBe("owner-lead-v1");
    });

    it("cada versão mostra o texto e quantos registros a aceitaram, inclusive alertas", async () => {
      const at = new Date();
      await db.insert(searchAlerts).values({
        id: randomUUID(),
        email: "ana@exemplo.test",
        consentVersion: "alert-v1",
        consentAt: at,
        createdAt: at,
      });
      await publish("alert", "Quero os avisos.");
      const old = await get(`${PAGE}/alert/versoes/alert-v1`);
      expect(old.body).toContain("Posso cancelar a qualquer momento");
      expect(old.body).toContain("1 registro guardado aceitou esta versão.");
      expect(old.body).not.toContain("ana@exemplo.test");
      const own = await get(`${PAGE}/alert/versoes/alert-local-1`);
      expect(own.body).toContain("Nenhum registro guardado aceitou esta versão.");
      expect(own.body).not.toContain("data-term-diff");
    });

    it("compara a em vigor com a que valia antes, mesmo republicando um texto antigo", async () => {
      const previous = async () =>
        (await get(`${PAGE}/contact`)).body.match(
          /href="[^"]*versoes\/([^"]+)"[^>]*>\s*Comparar com a anterior/,
        )?.[1];
      expect(await previous()).toBe("contact-v1");
      await publish("contact", "Texto A. {prazo}");
      expect(await previous()).toBe("contact-v2");
      await publish("contact", "Texto B. {prazo}");
      expect(await previous()).toBe("contact-local-1");
      expect(await publish("contact", "Texto A. {prazo}")).toBe("contact-local-1");
      expect(await previous()).toBe("contact-local-2");
      const page = (await get(`${PAGE}/contact/versoes/contact-local-2`)).body;
      expect(page).toMatch(/<del>.*?B\. .*?<\/del><ins>.*?A\. .*?<\/ins>/s);
      expect(page).toContain(`href="${PAGE}/contact?de=contact-local-2"`);
      expect(field((await get(`${PAGE}/contact?de=contact-local-2`)).body)).toBe(
        "Texto B. {prazo}",
      );
    });

    it("voltar ao texto inicial pede confirmação, volta a seguir o projeto e não apaga nada", async () => {
      expect((await get(`${PAGE}/contact`)).body).not.toContain(`${PAGE}/contact/voltar`);
      await publish("contact", "Meu texto. {prazo}");
      expect((await get(`${PAGE}/contact`)).body).toContain(`href="${PAGE}/contact/voltar"`);
      const confirm = await get(`${PAGE}/contact/voltar`);
      expect(confirm.body).toContain("Voltar ao texto inicial?");
      expect((await termInForce(db, "contact")).version).toBe("contact-local-1");

      expect((await press("contact", "voltar")).headers.location).toContain("aviso=inicial");
      const state = await readTerm(db, "contact");
      expect(state.current.version).toBe("contact-v2");
      expect(state.previous?.version).toBe("contact-local-1");
      expect(state.versions).toHaveLength(3);
      await projectUpdate("contact", "contact-v9", "Novo do projeto. {prazo}");
      expect((await termInForce(db, "contact")).version).toBe("contact-v9");
      expect((await readTerm(db, "contact")).outdated).toBe(false);
    });
  });

  describe("texto inicial novo", () => {
    it("quem não editou só acompanha; quem editou compara, e o texto dele fica", async () => {
      await projectUpdate("contact", "contact-v9", "Novo do projeto. {prazo}");
      expect((await get("/painel")).body).not.toContain('data-pending="termos"');
      await db.delete(terms).where(eq(terms.version, "contact-v9"));

      await publish("contact", "Meu texto. {prazo}");
      expect((await get("/painel")).body).not.toContain('data-pending="termos"');
      await projectUpdate("contact", "contact-v9", "Novo do projeto. {prazo}");
      expect((await termInForce(db, "contact")).version).toBe("contact-local-1");
      const home = (await get("/painel")).body;
      expect(home).toContain('data-pending="termos"');
      expect(home).toContain("1 pendência hoje");
      expect(home).toContain(`href="${PAGE}/contact/versoes/contact-v9"`);

      const notices = termNotices(await loadTerms(db));
      const digest = digestMessage({
        name: "Dona Exemplo",
        siteName: "Casa & Mar",
        baseUrl: TEST_BASE_URL,
        range: { start: "2026-11-30", end: "2026-12-06" },
        totals: { views: 0, whatsappClicks: 0 },
        previous: { views: 0, whatsappClicks: 0 },
        groups: [],
        newContacts: 0,
        authorizations: [],
        terms: notices,
      });
      expect(digest.subject).toContain("1 pendência");
      expect(digest.text).toContain("Texto inicial novo: Autorização do pedido do anúncio");

      const compare = (await get(`${PAGE}/contact/versoes/contact-v9`)).body;
      expect(compare).toContain("O que mudou no texto inicial");
      expect(compare).toContain("Comparação com o texto em vigor");
      expect((await press("contact", "manter", { base: "contact-v9" })).headers.location).toContain(
        "aviso=mantido",
      );
      expect((await get("/painel")).body).not.toContain('data-pending="termos"');
      expect((await termInForce(db, "contact")).version).toBe("contact-local-1");
      expect((await readTerm(db, "contact")).previous?.version).toBe("contact-v2");
    });

    it("publicar com o texto inicial antigo à vista não tira a pendência do novo", async () => {
      await publish("contact", "Meu texto. {prazo}");
      const page = await get(`${PAGE}/contact`);
      await projectUpdate("contact", "contact-v9", "Novo do projeto. {prazo}");
      const send = (base: string, texto: string) =>
        browse(app, owner, {
          method: "POST",
          url: `${PAGE}/contact`,
          form: { _csrf: csrfFrom(page.body), base, texto },
        });
      await send("contact-v2", "Meu texto dois. {prazo}");
      expect((await readTerm(db, "contact")).outdated).toBe(true);
      await send("contact-inventada", "Meu texto três. {prazo}");
      expect((await readTerm(db, "contact")).outdated).toBe(true);
      await send("contact-v9", "Meu texto quatro. {prazo}");
      expect((await readTerm(db, "contact")).outdated).toBe(false);
    });

    it("a prévia e a recusa mantêm o texto inicial que estava à vista quando chega outro", async () => {
      const mine = "## Só isto {#quem}\n\nGuardo por {prazo}.";
      const page = await get(`${PAGE}/privacy`);
      const { version: seen, text: initial } = (await readTerm(db, "privacy")).latest;
      await projectUpdate(
        "privacy",
        "privacy-v9",
        `${initial}\n\n## Dado novo {#dado-novo}\n\nGuardamos por {prazo}.`,
      );
      const send = (action: string, base: string, texto: string) =>
        browse(app, owner, {
          method: "POST",
          url: `${PAGE}/privacy${action}`,
          form: { _csrf: csrfFrom(page.body), base, texto },
        });
      const baseOf = (body: string) => body.match(/name="base" value="([^"]+)"/)?.[1] ?? "";
      expect(baseOf((await send("", seen, "Sem o campo.")).body)).toBe(seen);
      expect(baseOf((await send("/previa", seen, "Sem o campo.")).body)).toBe(seen);
      const shown = await send("/previa", seen, mine);
      expect(baseOf(shown.body)).toBe(seen);
      // A prévia já mostra a seção que o site vai acrescentar; o campo, só o que ele digitou.
      expect(preview(shown.body)).toContain('<h2 id="dado-novo">Dado novo</h2>');
      expect(field(shown.body)).toBe(mine);

      expect((await send("", baseOf(shown.body), mine)).statusCode).toBe(303);
      expect((await readTerm(db, "privacy")).outdated).toBe(true);
      expect((await app.inject({ url: "/privacidade" })).body).toContain("Dado novo");
    });

    it("a seção nova entra no fim da página editada até o dono publicar a partir dela", async () => {
      const mine = "## Só isto {#quem}\n\nGuardo por {prazo}.";
      await publish("privacy", mine);
      const initial = (await readTerm(db, "privacy")).latest.text;
      await projectUpdate(
        "privacy",
        "privacy-v9",
        `${initial}\n\n## Dado novo {#dado-novo}\n\nGuardamos por {prazo}.`,
      );
      const site = async () => (await app.inject({ url: "/privacidade" })).body;
      const section = '<h2 id="dado-novo">Dado novo</h2><p>Guardamos por 6 meses.</p>';
      expect(await site()).toContain(section);
      expect(await site()).not.toContain('id="alerta"');
      expect((await get("/painel")).body).toContain("as seções novas já aparecem no fim dele");

      // Marcar como comparado tira a pendência, e a seção continua no site.
      await press("privacy", "manter", { base: "privacy-v9" });
      expect((await get("/painel")).body).not.toContain('data-pending="termos"');
      expect(await site()).toContain(section);

      // O campo já abre com a seção: corrigir outra frase não a tira do site.
      const editing = field((await get(`${PAGE}/privacy`)).body);
      expect(editing).toContain("## Dado novo {#dado-novo}");
      await publish("privacy", editing.replace("Guardo", "Eu guardo"));
      expect(await site()).toContain("Eu guardo por 6 meses.");
      expect(await site()).toContain(section);

      // Tirá-la do texto é decisão do dono, mesmo voltando a um texto já publicado.
      expect(await publish("privacy", mine)).toBe("privacy-local-1");
      expect(await site()).not.toContain("Dado novo");
    });

    it("editar a partir de uma versão antiga abre com as seções novas, que ficam no site", async () => {
      const mine = "## Só isto {#quem}\n\nGuardo por {prazo}.";
      await publish("privacy", mine);
      await press("privacy", "voltar");
      const initial = (await readTerm(db, "privacy")).latest;
      const added = "## Dado novo {#dado-novo}\n\nGuardamos por {prazo}.";
      await projectUpdate("privacy", "privacy-v9", `${initial.text}\n\n${added}`);

      for (const [version, text] of [
        ["privacy-local-1", mine],
        [initial.version, initial.text],
      ] as const) {
        const from = `${PAGE}/privacy?de=${version}`;
        const editing = field((await get(from)).body);
        expect(editing, version).toBe(`${text}\n\n${added}`);
        const response = await submit("privacy", `${editing}\n\nFim.`, "", from);
        expect(response.headers.location, version).toContain("aviso=publicado");
        const site = (await app.inject({ url: "/privacidade" })).body;
        expect(site, version).toContain('<h2 id="dado-novo">Dado novo</h2>');
      }
    });
  });

  it("nada da tela fica na chave de prazo nem em outra configuração", async () => {
    await publish("contact", "Meu texto. {prazo}");
    const keys = await db
      .select({ key: appSettings.key })
      .from(appSettings)
      .where(like(appSettings.key, "terms%"));
    expect(keys.map((row) => row.key).sort()).toEqual([
      "terms.contact",
      "terms.contact.change",
      "terms_lock",
    ]);
  });
});
