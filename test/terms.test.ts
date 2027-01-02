import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createListing, findProperty, publishOffer } from "../src/catalog/catalog.js";
import { signFormStamp } from "../src/contacts/form-guard.js";
import { OWNER_LEAD_PATH } from "../src/contacts/owner-lead.js";
import { appSettings, contacts, searchAlerts, terms } from "../src/db/schema.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  CONSENT_TEXT_MAX,
  fillConsent,
  TERMS,
  type TermKind,
  termTextError,
  versionNumber,
} from "../src/terms/model.js";
import { renderTermPage, safePageLink } from "../src/terms/page.js";
import {
  acceptConsent,
  addOwnerTerm,
  consentInForce,
  putTermInForce,
  TermVersionsFull,
  termInForce,
  termSettingKey,
} from "../src/terms/terms.js";
import { browse, CookieJar, csrfFrom, nextAddress, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, termFrom } from "./helpers.js";

/**
 * Termos em versões no banco (#482). Os arquivos de test/fixtures/terms/ foram
 * gerados com o código anterior à mudança: são o que o site mostrava com os
 * textos ainda no código. Os da página levam também as frases da privacy-v2 (#495),
 * da privacy-v3 (#488), da privacy-v4 (#487), da privacy-v5 (#498),
 * da privacy-v6 (#528), da privacy-v7 (#574) e da privacy-v8 (#575).
 */
const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/terms/${name}`, import.meta.url), "utf8").trim();

/** O mesmo caractere, escrito com ou sem entidade, é o mesmo texto na tela. */
const shown = (html: string) =>
  html.replaceAll("&#34;", '"').replaceAll("&quot;", '"').replaceAll("&#39;", "'").trim();

const MIGRATION = readFileSync(
  new URL("../drizzle/0051_termos_em_versoes.sql", import.meta.url),
  "utf8",
);

const PROJECT_VERSIONS = [
  "alert-v1",
  "contact-v1",
  "contact-v2",
  "customer-v1",
  "owner-lead-v1",
  "privacy-v1",
  "privacy-v2",
  "privacy-v3",
  "privacy-v4",
  "privacy-v5",
  "privacy-v6",
  "privacy-v7",
  "privacy-v8",
];

describe("texto dos termos", () => {
  it("preenche o prazo e reconhece o número da versão de cada origem", () => {
    expect(fillConsent("Apagados {prazo} depois.", 6)).toBe("Apagados 6 meses depois.");
    expect(fillConsent("Apagados {prazo} depois.", 1)).toBe("Apagados 1 mês depois.");
    expect(fillConsent("Sem prazo.", null)).toBe("Sem prazo.");
    expect(versionNumber("contact", "project", "contact-v12")).toBe(12);
    expect(versionNumber("contact", "owner", "contact-local-3")).toBe(3);
    expect(versionNumber("contact", "project", "contact-local-3")).toBe(0);
    expect(versionNumber("alert", "project", "contact-v2")).toBe(0);
    expect(versionNumber("contact", "owner", "contact-local-0")).toBe(0);
    // 20 caracteres cabem na coluna; 21, não.
    expect(versionNumber("owner-lead", "owner", "owner-lead-local-999")).toBe(999);
    expect(versionNumber("owner-lead", "owner", "owner-lead-local-1000")).toBe(0);
  });

  it("recusa texto vazio, longo, sem o prazo, com campo ou link indevido", () => {
    expect(termTextError("contact", "Autorizo. Apagado em {prazo}.")).toBeNull();
    expect(termTextError("alert", "Quero receber os imóveis novos.")).toBeNull();
    expect(termTextError("contact", "  ")).toContain("vazio");
    expect(termTextError("contact", "Autorizo.")).toContain("{prazo}");
    expect(termTextError("alert", "Apagado em {prazo}.")).toContain("{prazo} não existe");
    expect(termTextError("contact", "{nome}: {prazo}")).toContain("{nome} não existe");
    expect(termTextError("contact", "a\n{prazo}")).toContain("linha");
    expect(termTextError("contact", `{prazo}${"a".repeat(CONSENT_TEXT_MAX)}`)).toContain("passa");
    expect(
      termTextError("privacy", "{nome} guarda por {prazo}. [Site](https://a.test)"),
    ).toBeNull();
    for (const href of ["javascript:alert(1)", "http://a.test", "//a.test", "https://u:p@a.test"]) {
      expect(termTextError("privacy", `{prazo} [x](${href})`), href).toContain("link");
      expect(safePageLink(href), href).toBeNull();
    }
  });

  it("a página não aceita HTML, e o valor de um campo nunca vira marcação", () => {
    const html = renderTermPage(
      '<script>alert(1)</script> {nome} [x](javascript:alert(1)) [y](/a"b)\n\n- **um**\n- dois',
      {
        text: { nome: "**Casa** <img src=x> [z](https://a.test) $& {prazo}", prazo: "6 meses" },
        contacts: "",
      },
    );
    expect(html).not.toMatch(/<(script|img|a)\b/);
    expect(html).toContain("&lt;script>");
    expect(html).toContain("**Casa** &lt;img src=x>");
    expect(html).toContain("$&amp; {prazo}");
    expect(html).toContain("<ul><li><b>um</b></li><li>dois</li></ul>");
  });
});

describe("termos em versões no banco (#482)", async () => {
  const { app, db, config } = await createTestApp();

  const clean = async () => {
    await db.delete(terms).where(eq(terms.origin, "owner"));
    await resetCatalogData(db);
    await resetAuthData(db);
  };

  beforeEach(async () => {
    await clean();
    await db.insert(appSettings).values(
      identityRows({
        name: 'Casas & Praias "Exemplo"',
        city: "Cidade Exemplo",
        color: "#1f5f8b",
      }),
    );
  });

  afterAll(async () => {
    await clean();
    await app.close();
  });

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

  const ALERT_SEARCH = "/?finalidade=rent&tipo=house&preco=450.000";
  const alertSearch = { finalidade: "rent", tipo: "house", preco: "450.000" };

  /** Os três formulários: a página, o endereço do envio e os dados válidos. */
  async function forms() {
    const { id, offerId } = await seedListing();
    return [
      {
        kind: "contact",
        page: `/imoveis/${id}`,
        action: `/imoveis/${id}/pedido`,
        form: {
          oferta: offerId,
          tipo: "visita",
          nome: "Ana Souza",
          telefone: "(11) 90000-0000",
          periodo: "manha",
        },
        typed: 'value="Ana Souza"',
      },
      {
        kind: "owner-lead",
        page: OWNER_LEAD_PATH,
        action: OWNER_LEAD_PATH,
        form: {
          finalidade: "vender",
          tipo: "house",
          uf: "BA",
          municipio: "2925303",
          bairro: "Centro",
          nome: "Olga Prado",
          telefone: "(73) 98888-7777",
        },
        typed: 'value="Olga Prado"',
      },
      {
        kind: "alert",
        page: ALERT_SEARCH,
        action: "/alertas",
        form: { ...alertSearch, email: "ana@exemplo.test" },
        typed: 'value="ana@exemplo.test"',
      },
    ] as const;
  }

  const saved = async () =>
    [
      ...(await db.select({ version: contacts.consentVersion }).from(contacts)),
      ...(await db.select({ version: searchAlerts.consentVersion }).from(searchAlerts)),
    ].map(({ version }) => ({ version: version ?? "" }));

  /** Publica e põe em vigor uma versão do dono. */
  const publish = (kind: TermKind, text: string) =>
    db.transaction(async (tx) => {
      const { version } = await addOwnerTerm(tx, kind, {
        text,
        baseVersion: null,
        publishedAt: new Date(),
        publishedByUserId: null,
      });
      await putTermInForce(tx, kind, version);
      return version;
    });

  const checkbox = (html: string) =>
    html.match(/<label class="check small t2">.*?<\/label>/s)?.[0] ?? "";

  describe("o site mostra o mesmo de antes", () => {
    it("cada formulário tem o mesmo texto ao lado da caixa", async () => {
      const boxes: string[] = [];
      for (const { page } of await forms()) {
        boxes.push(checkbox((await app.inject({ url: page })).body));
      }
      expect(boxes.join("\n")).toBe(fixture("forms.html"));
    });

    const main = (html: string) =>
      html.slice(html.indexOf('<div class="wrap page-body">'), html.indexOf("</main>"));

    it("a página /privacidade é a mesma, sem CRECI nem canais e com todos eles", async () => {
      const minimal = await app.inject({ url: "/privacidade" });
      expect(shown(main(minimal.body))).toBe(shown(fixture("privacy-minimal.html")));
      await db.insert(appSettings).values([
        { key: SITE_KEYS.whatsapp, value: "5573999990000" },
        { key: SITE_KEYS.creci, value: "CRECI-BA 12345-F" },
        { key: SITE_KEYS.email, value: "contato@exemplo.test" },
        { key: SITE_KEYS.phone, value: "557333330000" },
        { key: SITE_KEYS.address, value: "Rua Exemplo, 10 <sala 2>" },
      ]);
      const full = await app.inject({ url: "/privacidade" });
      expect(shown(main(full.body))).toBe(shown(fixture("privacy-full.html")));
    });
  });

  describe("migração", () => {
    const run = async () => {
      for (const statement of MIGRATION.split("--> statement-breakpoint")) {
        await db.execute(sql.raw(statement));
      }
    };
    const all = () => db.select().from(terms).orderBy(terms.version);

    it("grava as versões do projeto, e repetir não duplica nem altera nenhuma", async () => {
      const before = await all();
      expect(before.map((row) => row.version)).toEqual(PROJECT_VERSIONS);
      await run();
      expect(await all()).toEqual(before);
      // Falha no meio: a repetição só completa o que faltou.
      await db.delete(terms).where(eq(terms.version, "privacy-v1"));
      await run();
      expect(await all()).toEqual(before);
    });

    it("os registros antigos não mudam, e toda versão aceita tem o texto", async () => {
      const { offerId } = await seedListing();
      const at = new Date("2026-12-03T12:00:00.000Z");
      const row = (consentVersion: string) => ({
        id: randomUUID(),
        offerId: consentVersion.startsWith("owner") ? null : offerId,
        kind: consentVersion.startsWith("owner") ? ("owner" as const) : ("visit" as const),
        name: "Pessoa Fictícia",
        phone: "5511900000000",
        origin: "direct" as const,
        status: "new" as const,
        consentVersion,
        consentAt: at,
        createdAt: at,
        updatedAt: at,
      });
      await db
        .insert(contacts)
        .values([row("contact-v1"), row("contact-v2"), row("owner-lead-v1")]);
      await db.insert(searchAlerts).values({
        id: randomUUID(),
        email: "ana@exemplo.test",
        consentVersion: "alert-v1",
        consentAt: at,
        createdAt: at,
      });
      const rows = async () => [
        await db.select().from(contacts).orderBy(contacts.id),
        await db.select().from(searchAlerts),
      ];
      const before = await rows();
      await run();
      expect(await rows()).toEqual(before);
      for (const { version } of await saved()) {
        const [term] = await db.select().from(terms).where(eq(terms.version, version));
        expect(term?.body, version).toBeTruthy();
      }
    });

    it("todo tipo do código tem uma versão do projeto que passa na conferência", async () => {
      for (const kind of Object.keys(TERMS) as TermKind[]) {
        const term = await termInForce(db, kind);
        expect(term.origin).toBe("project");
        expect(termTextError(kind, term.text), kind).toBeNull();
      }
    });
  });

  describe("cobertura do ADR-011 no aviso (#575)", () => {
    const adr = readFileSync(
      new URL("../docs/adr/adr-011-dados-pessoais-de-terceiros.md", import.meta.url),
      "utf8",
    );
    const table = adr.slice(adr.indexOf("| Caso | Dados guardados |")).split("\n\n")[0] ?? "";
    /** Cada caso da tabela do §1 com a âncora da última coluna; null sem ela. */
    const cases = table
      .split("\n")
      .slice(2)
      .map((row) => {
        const cells = row.split("|").map((cell) => cell.trim());
        return {
          name: cells[1],
          anchor: /^`#([a-z0-9-]+)`$/.exec(cells.at(-2) ?? "")?.[1] ?? null,
        };
      });

    it("todo caso da tabela tem a própria seção em /privacidade", async () => {
      expect(cases.length).toBeGreaterThanOrEqual(9);
      const { body } = await app.inject({ url: "/privacidade" });
      for (const { name, anchor } of cases) {
        expect(anchor, `${name}: sem a âncora na tabela do ADR-011`).not.toBeNull();
        expect(body, `${name}: sem a seção #${anchor}`).toContain(`<h2 id="${anchor}">`);
      }
      const anchors = cases.map(({ anchor }) => anchor);
      expect(new Set(anchors).size, "dois casos na mesma seção").toBe(anchors.length);
    });

    it("não afirma onde ficam os dados e cita a ANPD", async () => {
      const { text } = await termInForce(db, "privacy");
      expect(text).toContain("podem guardar os dados, ou fazer com que passem");
      expect(text).toContain("reclamar à Autoridade Nacional de Proteção de Dados (ANPD)");
      expect(text).toContain("saber se guardamos dados seus");
    });

    it("quem editou a página mantém a sua e recebe as seções novas no fim", async () => {
      const [previous] = await db.select().from(terms).where(eq(terms.version, "privacy-v7"));
      await db.transaction(async (tx) => {
        const { version } = await addOwnerTerm(tx, "privacy", {
          text: `${previous?.body}\n\nFrase do dono.`,
          baseVersion: "privacy-v7",
          publishedAt: new Date(),
          publishedByUserId: null,
        });
        await putTermInForce(tx, "privacy", version);
      });
      const { body } = await app.inject({ url: "/privacidade" });
      const at = (part: string) => body.indexOf(part);
      expect(at("Frase do dono.")).toBeGreaterThan(0);
      for (const anchor of ["fora-do-brasil", "proprietario-cadastrado"]) {
        expect(at(`<h2 id="${anchor}">`), anchor).toBeGreaterThan(at("Frase do dono."));
      }
    });
  });

  describe("versão em vigor", () => {
    it("é a mais nova do projeto até o dono publicar, e volta a ser sem a escolha dele", async () => {
      expect((await termInForce(db, "contact")).version).toBe("contact-v2");
      const version = await publish("contact", "Meu texto. Apagado em {prazo}.");
      expect(version).toBe("contact-local-1");
      expect((await consentInForce(db, "contact")).text).toBe("Meu texto. Apagado em 6 meses.");
      // Uma versão nova do projeto não troca a do dono.
      await db.insert(terms).values({
        kind: "contact",
        version: "contact-v10",
        origin: "project",
        body: "Dez. {prazo}",
        publishedAt: new Date(),
      });
      try {
        expect((await termInForce(db, "contact")).version).toBe("contact-local-1");
        await db.delete(appSettings).where(eq(appSettings.key, termSettingKey("contact")));
        // Pelo número, e não pela ordem das letras: a 10 vem depois da 2.
        expect((await termInForce(db, "contact")).version).toBe("contact-v10");
      } finally {
        await db.delete(terms).where(eq(terms.version, "contact-v10"));
      }
    });

    it("publicações ao mesmo tempo recebem números diferentes; o texto igual é reaproveitado", async () => {
      const versions = await Promise.all(
        ["A", "B", "C"].map((name) => publish("contact", `${name} {prazo}`)),
      );
      expect([...versions].sort()).toEqual([
        "contact-local-1",
        "contact-local-2",
        "contact-local-3",
      ]);
      expect(versions).toContain(await publish("contact", "B {prazo}"));
      expect(await db.select().from(terms).where(eq(terms.origin, "owner"))).toHaveLength(3);
    });

    it("o identificador sempre cabe na coluna, mesmo com um número alto importado", async () => {
      const add = (text: string, preferred?: string) =>
        db.transaction((tx) =>
          addOwnerTerm(
            tx,
            "owner-lead",
            { text, baseVersion: null, publishedAt: new Date(), publishedByUserId: null },
            preferred,
          ),
        );
      const tooLong = await add("A {prazo}", "owner-lead-local-1000");
      expect(tooLong.version).toBe("owner-lead-local-1");
      expect((await add("B {prazo}", "owner-lead-local-999")).version).toBe("owner-lead-local-999");
      // O número seguinte não cabe: vale o menor livre.
      expect((await add("C {prazo}")).version).toBe("owner-lead-local-2");

      const taken = Array.from({ length: 999 }, (_, index) => `owner-lead-local-${index + 1}`);
      await db.delete(terms).where(eq(terms.origin, "owner"));
      await db.insert(terms).values(
        taken.map((version) => ({
          kind: "owner-lead" as const,
          version,
          origin: "owner" as const,
          body: `${version} {prazo}`,
          publishedAt: new Date(),
        })),
      );
      await expect(add("D {prazo}")).rejects.toThrow(TermVersionsFull);
    });

    it("excluir a pessoa que publicou mantém a versão", async () => {
      const { owner } = await seedUsers(db);
      await db.transaction((tx) =>
        addOwnerTerm(tx, "alert", {
          text: "Quero os avisos.",
          baseVersion: "alert-v1",
          publishedAt: new Date(),
          publishedByUserId: owner.id,
        }),
      );
      await resetAuthData(db);
      const [row] = await db.select().from(terms).where(eq(terms.origin, "owner"));
      expect(row).toMatchObject({ version: "alert-local-1", publishedByUserId: null });
    });

    it("só uma versão do dono que existe entra em vigor", async () => {
      await expect(putTermInForce(db, "contact", "contact-local-9")).rejects.toThrow();
      await expect(putTermInForce(db, "contact", "contact-v1")).rejects.toThrow();
    });
  });

  describe("aceite", () => {
    it("só vale com a caixa marcada e o texto mostrado ainda em vigor", async () => {
      const now = new Date();
      const consent = await consentInForce(db, "contact");
      expect(consent.token).toBe("contact-v2:6");
      expect((await consentInForce(db, "alert")).token).toBe("alert-v1");
      expect(acceptConsent(consent, { checked: true, shown: consent.token }, now)).toEqual({
        acceptance: { consentVersion: "contact-v2", consentAt: now, retentionMonths: 6 },
        errors: {},
      });
      expect(acceptConsent(consent, { checked: false, shown: consent.token }, now)).toEqual({
        acceptance: null,
        errors: {},
      });
      // Outra versão, outro prazo ou nenhum dos dois: não se sabe o que a pessoa leu.
      for (const old of ["contact-v1:6", "contact-v2:12", "contact-v2", "", undefined]) {
        const answer = acceptConsent(consent, { checked: true, shown: old }, now);
        expect(answer.acceptance, String(old)).toBeNull();
        expect(answer.errors.consent, String(old)).toContain("mudou");
      }
    });

    it("em cada formulário, grava a versão mostrada, e o texto trocado antes do envio não grava nada", async () => {
      for (const item of await forms()) {
        const send = async (change: Record<string, string>, before?: () => Promise<unknown>) => {
          const jar = new CookieJar();
          const page = await browse(app, jar, { url: item.page });
          await before?.();
          return browse(app, jar, {
            method: "POST",
            url: item.action,
            form: {
              _csrf: csrfFrom(page.body),
              t: signFormStamp(config.AUTH_SECRET, new Date(Date.now() - 10_000)),
              termo: termFrom(page.body),
              consentimento: "sim",
              ...item.form,
              ...change,
            },
            remoteAddress: nextAddress(),
          });
        };
        const count = (await saved()).length;
        // Sem a caixa.
        const unchecked = await send({ consentimento: "" });
        expect(unchecked.statusCode, item.kind).toBe(400);
        expect(await saved(), item.kind).toHaveLength(count);

        const text = `Texto do dono para ${item.kind}.${item.kind === "alert" ? "" : " Apagado em {prazo}."}`;
        const changed = await send({}, () => publish(item.kind, text));
        expect(changed.statusCode, item.kind).toBe(400);
        expect(changed.body).toContain("O texto da autorização mudou.");
        expect(changed.body).toContain(item.typed);
        expect(checkbox(changed.body)).toContain(text.replace("{prazo}", "6 meses"));
        expect(checkbox(changed.body)).not.toMatch(/ checked/);
        expect(await saved(), item.kind).toHaveLength(count);

        expect((await send({})).statusCode, item.kind).toBe(303);
        const versions = (await saved()).map((row) => row.version);
        expect(versions, item.kind).toHaveLength(count + 1);
        expect(versions).toContain(`${item.kind}-local-1`);
      }
    });

    it("o texto do dono sai escapado", async () => {
      await publish("owner-lead", "<b>Autorizo</b> {prazo}");
      const page = await app.inject({ url: OWNER_LEAD_PATH });
      expect(checkbox(page.body)).toContain("&lt;b>Autorizo&lt;/b> 6 meses");
    });
  });
});
