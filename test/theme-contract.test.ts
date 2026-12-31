// Contrato 1 do tema (ADR-030 §5): config/theme-contract.json lista as variáveis
// e as classes das páginas públicas em que um tema pode se apoiar.
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appSettings, cities, properties, propertyPhotos, states } from "../src/db/schema.js";
import { DEMO_CITY, DEMO_STATE } from "../src/demo/restore.js";
import { SITE_KEYS } from "../src/site/settings.js";
import { type CssRule, classesOf, cssRules, SITE_CSS } from "./css-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";

interface Contract {
  version: number;
  variables: { name: string; use: "define" | "read"; description: string }[];
  classes: { name: string; group: string; description: string }[];
}

const contract = JSON.parse(
  readFileSync(new URL("../config/theme-contract.json", import.meta.url), "utf8"),
) as Contract;

/**
 * Cópia dos nomes do contrato 1. Um item novo entra aqui e no JSON. Tirar ou
 * renomear um item quebra os temas de terceiros: exige a versão 2 do contrato e
 * o aviso nas notas da versão, e não só apagar a linha.
 */
const CONTRACT_1 = {
  variables: `
    --bg --surface --surface-2 --line --line-strong --field --text --text-2 --muted --r-sm
    --r-md --r-lg --r-xl --r-pill --sh-1 --sh-2 --font --font-title --ink --soft --focus
    --brand-fill --brand-hover --brand-contrast --ok --ok-soft --err
    --err-soft`,
  classes: `
    wrap sec sec-h page-hero eyebrow lead box box-soft alert empty avatar btn btn-primary
    btn-secondary btn-sm btn-lg icon-btn chip chip-brand chip-solid field label input select
    textarea seg hdr-band hdr-bar brand logo-tile brand-name hdr-nav hdr-cta menu menu-panel
    hero hero-grid hero-copy hero-media hero-tag search search-fields type-pills type-pill
    results-bar filter-chips pages agent-band cards card card-media card-badges card-count
    card-body card-title price loc feats crumbs gal gal-track gal-slide gal-count gal-nav
    gal-thumbs gal-thumb media-stage pp pp-head pp-main pp-aside price-lg facts contact-req
    agent-card cta-bar about-grid about-photo about-story team member contact-grid contact-main
    contact-line nb-list nb-item ftr ftr-about ftr-contact ftr-h soc ftr-bottom`,
};
const names = (list: string) => list.trim().split(/\s+/).sort();

/** Classes que só os scripts das páginas públicas criam (assets/municipios.js). */
const SCRIPT_CLASSES = ["combo", "combo-list", "combo-empty"];

/** Cantos fixos de propósito nas páginas públicas. */
const FIXED_CORNERS: Record<string, string> = {
  ".avatar": "50%",
  ".avatar-frame": "50%",
  // A linha de cima separa o item do menu e o bloco da coluna de preço.
  ".menu-panel .nav-staff": "0",
  ".pp-aside .box": "0",
};

describe("contrato do tema", () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  /** Classes do HTML das páginas públicas. */
  const rendered = new Set<string>();
  let publicRules: CssRule[] = [];

  beforeAll(async () => {
    // O pacote da demonstração tem imóveis, bairros e equipe para todas as páginas.
    ctx = await createTestApp({ DEMO_MODE: "true" });
    const { app, db } = ctx;
    await resetAuthData(db);
    await resetCatalogData(db);
    await app.demo?.start();
    const [photo] = await db.select().from(propertyPhotos).limit(1);
    if (!photo) throw new Error("A demonstração não tem fotos.");
    const { storageKey: key, format, width, height, propertyId } = photo;
    // O que a demonstração não preenche: redes, logotipo, fotos da identidade e vídeo.
    const image = JSON.stringify({ key, format, width, height });
    await db.insert(appSettings).values([
      { key: SITE_KEYS.instagram, value: "https://instagram.com/exemplo" },
      { key: SITE_KEYS.logo, value: image },
      { key: SITE_KEYS.portrait, value: image },
      { key: SITE_KEYS.about, value: image },
    ]);
    await db
      .update(properties)
      .set({ videoUrl: "https://www.youtube.com/watch?v=aaaaaaaaaaa" })
      .where(eq(properties.id, propertyId));

    const listing = `/imoveis/${propertyId}`;
    for (const url of [
      "/",
      "/?finalidade=rent",
      "/?local=lugar-que-nao-existe",
      "/?preco=abc",
      listing,
      `${listing}?pedido=enviado`,
      "/bairros",
      "/bairros/centro",
      "/sobre",
      "/equipe",
      "/contato",
      "/anuncie-seu-imovel",
      "/privacidade",
      "/demonstracao",
    ]) {
      const page = await app.inject(url);
      expect(page.statusCode, url).toBe(url === "/?preco=abc" ? 400 : 200);
      for (const [, list = ""] of page.body.matchAll(/\sclass="([^"]*)"/g)) {
        for (const name of list.split(/\s+/)) rendered.add(name);
      }
    }
    const known = new Set([...rendered, ...SCRIPT_CLASSES]);
    publicRules = cssRules(SITE_CSS)
      .map((rule) => ({
        ...rule,
        selectors: rule.selectors.filter((item) => classesOf(item).every((c) => known.has(c))),
      }))
      .filter((rule) => rule.selectors.length > 0);
  });

  afterAll(async () => {
    const { app, db } = ctx;
    await app.demo?.idle();
    await resetAuthData(db);
    await resetCatalogData(db);
    // As outras suítes contam só as UFs e os municípios do IBGE.
    await db.delete(cities).where(eq(cities.ibgeCode, DEMO_CITY.ibgeCode));
    await db.delete(states).where(eq(states.code, DEMO_STATE.code));
    await app.close();
  });

  it("não perde nem renomeia item dentro da versão 1", () => {
    expect(contract.version).toBe(1);
    expect(contract.variables.map((item) => item.name).sort()).toEqual(names(CONTRACT_1.variables));
    expect(contract.classes.map((item) => item.name).sort()).toEqual(names(CONTRACT_1.classes));
  });

  it("explica cada item numa frase", () => {
    for (const item of [...contract.variables, ...contract.classes]) {
      expect(item.description, item.name).toMatch(/^\S.*[^.]\.$/);
    }
    for (const item of contract.variables) expect(["define", "read"]).toContain(item.use);
    for (const item of contract.classes) expect(item.group, item.name).toBeTruthy();
  });

  it("toda classe existe nas páginas públicas e no CSS", () => {
    const styled = new Set(publicRules.flatMap((rule) => rule.selectors.flatMap(classesOf)));
    const classes = contract.classes.map((item) => item.name);
    expect(classes.filter((name) => !rendered.has(name))).toEqual([]);
    expect(classes.filter((name) => !styled.has(name))).toEqual([]);
  });

  it("toda variável tem valor e é usada nas páginas públicas", async () => {
    const theme = (await ctx.app.inject("/tema.css")).body;
    const declared = new Set(
      cssRules(SITE_CSS + theme)
        .filter((rule) => rule.selectors.includes(":root"))
        .flatMap((rule) => [...rule.declarations.keys()]),
    );
    // As declarações do próprio :root não contam como uso.
    const used = new Set(
      publicRules
        .filter((rule) => !rule.selectors.every((item) => item.startsWith(":root")))
        .flatMap((rule) => [...rule.declarations.values()])
        .flatMap((value) => [...value.matchAll(/var\((--[\w-]+)/g)].map(([, name = ""]) => name)),
    );
    const variables = contract.variables.map((item) => item.name);
    expect(variables.filter((name) => !declared.has(name))).toEqual([]);
    expect(variables.filter((name) => !used.has(name))).toEqual([]);
  });

  it("nenhum componente público fixa o canto", () => {
    const fixed: Record<string, string> = {};
    for (const { selectors, declarations } of publicRules) {
      const radius = declarations.get("border-radius");
      if (radius === undefined || radius === "inherit" || radius.includes("var(--r-")) continue;
      for (const selector of selectors) fixed[selector] = radius;
    }
    expect(fixed).toEqual(FIXED_CORNERS);
  });

  it("todo componente público com borda em volta tem canto do tema", () => {
    /** O componente, sem o estado: .card:hover e .input[aria-invalid] são .card e .input. */
    const base = (selector: string) => selector.replace(/:[\w-]+(\([^)]*\))?|\[[^\]]*\]/g, "");
    const cornered = new Set(
      publicRules
        .filter((rule) => rule.declarations.has("border-radius"))
        .flatMap((rule) => rule.selectors.map(base)),
    );
    const straight = publicRules
      .filter((rule) => /^[1-9]/.test(rule.declarations.get("border") ?? ""))
      .flatMap((rule) => rule.selectors.map(base))
      .filter((selector) => !cornered.has(selector));
    expect(straight).toEqual([]);
  });
});
