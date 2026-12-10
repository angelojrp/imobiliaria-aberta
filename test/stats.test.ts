import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  createListing,
  findProperty,
  publishOffer,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { appSettings, offerDailyStats, offerMonthlyStats, offers } from "../src/db/schema.js";
import { changeText } from "../src/routes/panel/stats.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import { countEvent, loadStatsReport, rollupDailyStats } from "../src/stats/counters.js";
import {
  addDays,
  dailyRetentionStart,
  isBot,
  localDay,
  periodRanges,
  shouldCount,
  trafficSource,
} from "../src/stats/model.js";
import {
  browse,
  loginWithLink,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, TEST_BASE_URL } from "./helpers.js";

/** Navegador comum de celular, fictício. */
const BROWSER =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const SITE_HOST = new URL(TEST_BASE_URL).host;

describe("regras das estatísticas", () => {
  it("classifica a origem pelo parâmetro o, depois pelo Referer", () => {
    const source = (param?: string, referer?: string) =>
      trafficSource({ param, referer, siteHost: SITE_HOST });
    expect(source("qr")).toBe("qr");
    expect(source("wa", "https://www.google.com/")).toBe("wa");
    expect(source("ig")).toBe("ig");
    // Valor fora da lista é ignorado, sem erro.
    expect(source("<script>", "https://www.google.com.br/")).toBe("google");
    expect(source(undefined, "https://google.com/")).toBe("google");
    expect(source(undefined, "https://l.instagram.com/")).toBe("ig");
    expect(source(undefined, `${TEST_BASE_URL}/?finalidade=sale`)).toBe("site");
    expect(source(undefined, "https://google.example.test/")).toBe("direct");
    expect(source(undefined, "https://outro.test/")).toBe("direct");
    expect(source(undefined, "não é endereço")).toBe("direct");
    expect(source()).toBe("direct");
  });

  it("reconhece robôs conhecidos e o leitor de prévia do WhatsApp", () => {
    for (const agent of [
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
      "WhatsApp/2.23.20.0",
      "facebookexternalhit/1.1",
      "curl/8.5.0",
      "python-requests/2.31",
      "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120.0",
      "",
      "   ",
      undefined,
    ]) {
      expect(isBot(agent), String(agent)).toBe(true);
    }
    expect(isBot(BROWSER)).toBe(false);
    expect(isBot("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Instagram 300.0")).toBe(false);
    // Um celular da marca Cubot não é robô.
    expect(isBot("Mozilla/5.0 (Linux; Android 10; CUBOT X30) Chrome/120.0 Mobile")).toBe(false);
  });

  it("não conta HEAD, pré-carregamento nem quem tem o cookie de sessão do painel", () => {
    const request = (method: string, headers: Record<string, string> = {}) =>
      shouldCount({ method, headers: { "user-agent": BROWSER, ...headers } });
    expect(request("GET")).toBe(true);
    expect(request("HEAD")).toBe(false);
    expect(request("GET", { "sec-purpose": "prefetch;prerender" })).toBe(false);
    expect(request("GET", { purpose: "prefetch" })).toBe(false);
    expect(request("GET", { cookie: "__Secure-imobiliaria-aberta.session_token=abc" })).toBe(false);
    expect(request("GET", { cookie: "a=1; imobiliaria-aberta.session_token=abc" })).toBe(false);
    expect(request("GET", { cookie: "imobiliaria-aberta.csrf=abc" })).toBe(true);
  });

  it("usa o dia de Brasília, guarda 180 dias e monta os períodos", () => {
    expect(localDay(new Date("2026-12-02T02:00:00Z"))).toBe("2026-12-01");
    expect(localDay(new Date("2026-12-02T03:00:00Z"))).toBe("2026-12-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(dailyRetentionStart("2026-12-02")).toBe("2026-06-01");
    expect(periodRanges("30", "2026-12-02")).toEqual({
      current: { start: "2026-11-03", end: "2026-12-02" },
      previous: { start: "2026-10-04", end: "2026-11-02" },
    });
    expect(periodRanges("7", "2026-12-02").previous).toEqual({
      start: "2026-11-19",
      end: "2026-11-25",
    });
    expect(periodRanges("12m", "2026-12-02")).toEqual({
      current: { start: "2026-01-01", end: "2026-12-02" },
      previous: { start: "2025-01-01", end: "2025-12-31" },
    });
    // O maior período em dias e o anterior cabem nos dias guardados.
    const longest = periodRanges("90", "2026-12-02");
    expect(longest.previous.start >= dailyRetentionStart("2026-12-02")).toBe(true);
  });

  it("descreve a variação em texto", () => {
    expect(changeText(10, 10)).toBe("Igual ao período anterior");
    expect(changeText(5, 0)).toBe("0 no período anterior");
    expect(changeText(118, 100)).toBe("+18% em relação ao período anterior");
    expect(changeText(50, 100)).toBe("−50% em relação ao período anterior");
    expect(changeText(1001, 1000)).toBe("Quase igual ao período anterior");
  });
});

const base: PropertyInput = {
  type: "house",
  title: "Casa com quintal no Centro",
  description: "Casa térrea com quintal.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 2,
  builtArea: 120,
  landArea: 300,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  neighborhoodId: null,
  reference: "",
  latitude: null,
  longitude: null,
  locationPrecision: "neighborhood",
};

describe("contagem de visualizações e cliques no WhatsApp", async () => {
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

  /** Imóvel com a oferta de venda publicada. */
  async function seed(title = base.title, author?: { userId: string; memberId: string }) {
    const id = await createListing(
      db,
      { ...base, title },
      { purpose: "sale", priceCents: 45_000_000 },
      author ? { userId: author.userId, responsibleMemberId: author.memberId } : undefined,
    );
    const offer = (await findProperty(db, id))?.offers[0];
    if (!offer) throw new Error("sem oferta");
    await publishOffer(db, id, offer.id);
    return { id, offerId: offer.id };
  }

  const visit = (url: string, headers: Record<string, string> = {}) =>
    app.inject({ url, headers: { "user-agent": BROWSER, ...headers } });

  async function counters() {
    const rows = await db.select().from(offerDailyStats);
    return Object.fromEntries(
      rows.map((row) => [row.source, { views: row.views, clicks: row.whatsappClicks }]),
    );
  }

  it("abrir o anúncio soma uma visualização no dia, na origem da visita", async () => {
    const { id } = await seed();
    expect((await visit(`/imoveis/${id}`)).statusCode).toBe(200);
    await visit(`/imoveis/${id}?o=qr`);
    await visit(`/imoveis/${id}?o=qr&finalidade=sale`);
    await visit(`/imoveis/${id}`, { referer: "https://www.google.com.br/" });
    await visit(`/imoveis/${id}`, { referer: `${TEST_BASE_URL}/?finalidade=sale` });
    // Origem desconhecida: a página abre normalmente e conta como direta.
    expect((await visit(`/imoveis/${id}?o=desconhecida`)).statusCode).toBe(200);
    // Mesmo um valor comprido: ignorado, sem 400.
    expect((await visit(`/imoveis/${id}?o=${"x".repeat(60)}`)).statusCode).toBe(200);
    expect(await counters()).toEqual({
      direct: { views: 3, clicks: 0 },
      qr: { views: 2, clicks: 0 },
      google: { views: 1, clicks: 0 },
      site: { views: 1, clicks: 0 },
    });
    const [row] = await db.select().from(offerDailyStats).limit(1);
    expect(row?.day).toBe(localDay(new Date()));
    // A página das fotos não é uma visualização do anúncio.
    await visit(`/imoveis/${id}/fotos`);
    expect((await counters()).direct?.views).toBe(3);
    // A volta do formulário de pedido (#166) é a mesma visita: não conta de novo.
    await visit(`/imoveis/${id}?pedido=enviado#pedido`);
    expect((await counters()).direct?.views).toBe(3);
  });

  it("robôs, HEAD, pré-carregamento e a equipe com sessão não contam", async () => {
    const { id } = await seed();
    const url = `/imoveis/${id}`;
    const googlebot = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
    expect((await visit(url, { "user-agent": googlebot })).statusCode).toBe(200);
    await visit(url, { "user-agent": "WhatsApp/2.23.20.0" });
    await visit(url, { "user-agent": "" });
    await visit(url, { "sec-purpose": "prefetch" });
    expect(
      (await app.inject({ method: "HEAD", url, headers: { "user-agent": BROWSER } })).statusCode,
    ).toBe(200);
    const owner = await loginWithLink(app, mailer, users.owner.email);
    expect((await browse(app, owner, { url, headers: { "user-agent": BROWSER } })).statusCode).toBe(
      200,
    );
    expect(await counters()).toEqual({});
  });

  it("o botão do WhatsApp passa pela rota que conta o clique e redireciona", async () => {
    const { id, offerId } = await seed();
    const page = (await visit(`/imoveis/${id}?o=qr`)).body;
    const href = `/whatsapp/${offerId}?o=qr`;
    expect(page).toContain(`href="${href}" rel="nofollow"`);
    // O anúncio não leva mais o link direto (o cabeçalho segue com o WhatsApp do site).
    expect(page).not.toContain("https://wa.me/5573999990000?text=");
    // O compartilhamento leva a marca de origem do WhatsApp.
    expect(page).toContain(encodeURIComponent(`${TEST_BASE_URL}/imoveis/${id}?o=wa`));

    const click = await visit(href);
    expect(click.statusCode).toBe(303);
    expect(click.headers.location).toMatch(/^https:\/\/wa\.me\/5573999990000\?text=/);
    expect(decodeURIComponent(String(click.headers.location))).toContain(
      `${TEST_BASE_URL}/imoveis/${id}`,
    );
    expect(click.headers["referrer-policy"]).toBe("no-referrer");
    expect(click.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(click.headers["cache-control"]).toBe("no-store");

    // Robô seguindo o link é redirecionado, mas não conta.
    const bot = await visit(href, { "user-agent": "facebookexternalhit/1.1" });
    expect(bot.statusCode).toBe(303);
    // Sem a marca de origem, vale o Referer (o próprio site).
    await visit(`/whatsapp/${offerId}`, { referer: `${TEST_BASE_URL}/imoveis/${id}` });
    expect(await counters()).toEqual({
      qr: { views: 1, clicks: 1 },
      site: { views: 0, clicks: 1 },
    });
  });

  it("oferta fora do ar volta ao anúncio sem contar; endereço desconhecido responde 404", async () => {
    const { id, offerId } = await seed();
    await withdrawOffer(db, id, offerId);
    const click = await visit(`/whatsapp/${offerId}?o=qr`);
    expect(click.statusCode).toBe(303);
    expect(click.headers.location).toBe(`/imoveis/${id}?finalidade=sale`);
    expect((await visit(String(click.headers.location))).statusCode).toBe(410);
    expect((await visit(`/whatsapp/${randomUUID()}`)).statusCode).toBe(404);
    expect((await visit("/whatsapp/nao-existe")).statusCode).toBe(404);
    expect(await counters()).toEqual({});
  });

  it("nenhuma tabela das estatísticas guarda IP, user-agent, referer ou identificador", async () => {
    const { id, offerId } = await seed();
    const agent = `${BROWSER} Marcador-Fictício/9.9`;
    const headers = {
      "user-agent": agent,
      referer: "https://outro-site.test/pagina?visitante=123",
      cookie: "rastreio=visitante-123",
    };
    await app.inject({ url: `/imoveis/${id}`, headers, remoteAddress: "203.0.113.77" });
    await app.inject({ url: `/whatsapp/${offerId}`, headers, remoteAddress: "203.0.113.77" });
    for (const table of ["offer_daily_stats", "offer_monthly_stats"]) {
      const [columns] = (await db.execute(
        sql`select column_name as name from information_schema.columns where table_schema = database() and table_name = ${table} order by ordinal_position`,
      )) as unknown as [{ name: string }[]];
      expect(columns.map((column) => column.name)).toEqual([
        "offer_id",
        table === "offer_daily_stats" ? "day" : "month",
        "source",
        "views",
        "whatsapp_clicks",
      ]);
    }
    const stored = JSON.stringify([
      await db.select().from(offerDailyStats),
      await db.select().from(offerMonthlyStats),
    ]);
    expect(stored).toContain('"views":1');
    for (const value of ["203.0.113.77", "Marcador", "outro-site", "visitante", "Mozilla"]) {
      expect(stored).not.toContain(value);
    }
  });

  it("consolida os dias antigos em totais mensais, sem somar duas vezes", async () => {
    const { offerId } = await seed();
    const row = (day: string, source: "qr" | "direct", views: number, clicks = 0) => ({
      offerId,
      day,
      source,
      views,
      whatsappClicks: clicks,
    });
    await db
      .insert(offerDailyStats)
      .values([
        row("2026-04-30", "direct", 1),
        row("2026-05-10", "qr", 2),
        row("2026-05-20", "qr", 3, 1),
        row("2026-06-01", "qr", 5),
        row("2026-12-02", "direct", 4, 2),
      ]);
    // Duas consolidações ao mesmo tempo: só uma encontra os dias antigos.
    const done = await Promise.all([
      rollupDailyStats(db, "2026-12-02"),
      rollupDailyStats(db, "2026-12-02"),
    ]);
    expect(done.sort()).toEqual([0, 3]);
    expect(await rollupDailyStats(db, "2026-12-02")).toBe(0);
    const monthly = await db.select().from(offerMonthlyStats);
    expect(
      monthly.map((total) => [total.month, total.source, total.views, total.whatsappClicks]).sort(),
    ).toEqual([
      ["2026-04-01", "direct", 1, 0],
      ["2026-05-01", "qr", 5, 1],
    ]);
    expect((await db.select().from(offerDailyStats)).map((left) => left.day).sort()).toEqual([
      "2026-06-01",
      "2026-12-02",
    ]);

    // Um dia de um mês já consolidado (contado depois) soma ao total do mês.
    await db.insert(offerDailyStats).values(row("2026-05-31", "qr", 1));
    await rollupDailyStats(db, "2026-12-02");
    const may = await db
      .select()
      .from(offerMonthlyStats)
      .where(eq(offerMonthlyStats.month, "2026-05-01"));
    expect(may[0]?.views).toBe(6);

    // Os 12 meses somam os totais mensais e os dias; os 30 dias, só os dias.
    const now = new Date("2026-12-02T15:00:00Z");
    const year = await loadStatsReport(db, { period: "12m", scope: undefined, now });
    expect(year.totals.views).toBe(1 + 6 + 5 + 4);
    expect(year.totals.whatsappClicks).toBe(3);
    expect(year.totals.viewsBySource).toMatchObject({ qr: 11, direct: 5, google: 0 });
    const month = await loadStatsReport(db, { period: "30", scope: undefined, now });
    expect(month.totals.views).toBe(4);
  });

  it("monta a tabela por anúncio com os alertas", async () => {
    const now = new Date();
    const today = localDay(now);
    const busy = await seed("Sobrado perto da praça");
    const fine = await seed("Apartamento térreo com varanda");
    const quiet = await seed("Terreno de esquina");
    const fresh = await seed("Casa recém-publicada");
    const old = new Date(now.getTime() - 60 * 24 * 3600 * 1000);
    for (const offerId of [busy.offerId, fine.offerId, quiet.offerId]) {
      await db.update(offers).set({ publishedAt: old }).where(eq(offers.id, offerId));
    }
    await db.insert(offerDailyStats).values([
      { offerId: busy.offerId, day: today, source: "google", views: 254, whatsappClicks: 2 },
      { offerId: fine.offerId, day: today, source: "qr", views: 100, whatsappClicks: 10 },
      { offerId: quiet.offerId, day: today, source: "direct", views: 3, whatsappClicks: 0 },
      {
        offerId: fine.offerId,
        day: addDays(today, -40),
        source: "qr",
        views: 50,
        whatsappClicks: 5,
      },
    ]);
    const report = await loadStatsReport(db, { period: "30", scope: undefined, now });
    expect(report.totals).toMatchObject({ views: 357, whatsappClicks: 12 });
    expect(report.previousTotals).toMatchObject({ views: 50, whatsappClicks: 5 });
    expect(report.rows.map((row) => [row.title, row.views, row.viewsPerClick, row.alert])).toEqual([
      ["Sobrado perto da praça", 254, 127, "few-contacts"],
      ["Apartamento térreo com varanda", 100, 10, null],
      ["Terreno de esquina", 3, null, "low-views"],
      // Publicada agora: não entra na comparação do "pouco visto".
      ["Casa recém-publicada", 0, null, null],
    ]);

    // Fora do ar e sem eventos no período, a oferta sai da tabela.
    await withdrawOffer(db, fresh.id, fresh.offerId);
    const after = await loadStatsReport(db, { period: "30", scope: undefined, now });
    expect(after.rows.map((row) => row.title)).not.toContain("Casa recém-publicada");
  });

  describe("tela Estatísticas", () => {
    let bia: SeededBroker;

    beforeEach(async () => {
      bia = await seedBroker(db, "Bia Corretora", "bia@imobiliaria-exemplo.test");
    });

    async function seedTwo() {
      const own = await seed("Casa da Bia", { userId: bia.id, memberId: bia.memberId });
      const other = await seed("Casa da Imobiliária");
      const now = new Date();
      await countEvent(db, { offerId: own.offerId, source: "qr", event: "view", at: now });
      await countEvent(db, { offerId: own.offerId, source: "qr", event: "whatsapp", at: now });
      for (let n = 0; n < 5; n++) {
        await countEvent(db, { offerId: other.offerId, source: "google", event: "view", at: now });
      }
      return { own, other };
    }

    it("sem sessão leva à entrada", async () => {
      const response = await app.inject({ url: "/painel/estatisticas" });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toMatch(/^\/entrar(\?|$)/);
    });

    it("o dono vê totais, origens e todos os anúncios", async () => {
      await seedTwo();
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const response = await browse(app, owner, { url: "/painel/estatisticas" });
      expect(response.statusCode).toBe(200);
      const page = response.body;
      expect(page).toContain('href="/painel/estatisticas" aria-current="page"');
      expect(page).toContain("Casa da Bia");
      expect(page).toContain("Casa da Imobiliária");
      expect(page).toContain("Busca no Google");
      expect(page).toContain("QR Code da placa");
      expect(page).toMatch(/Visualizações<\/span><b class="num">6<\/b>/);
      expect(page).toMatch(/Cliques no WhatsApp<\/span><b class="num">1<\/b>/);
      expect(page).toContain('<option value="30" selected>Últimos 30 dias</option>');
      expect(page).not.toContain("style=");

      const week = await browse(app, owner, { url: "/painel/estatisticas?periodo=7" });
      expect(week.body).toContain('<option value="7" selected>');
      const invalid = await browse(app, owner, { url: "/painel/estatisticas?periodo=999" });
      expect(invalid.statusCode).toBe(200);
      expect(invalid.body).toContain('<option value="30" selected>');
      const xss = await browse(app, owner, {
        url: `/painel/estatisticas?periodo=${encodeURIComponent("<i>xss")}`,
      });
      expect(xss.statusCode).toBe(200);
      expect(xss.body).not.toContain("xss");
    });

    it("o corretor vê e soma só os próprios anúncios", async () => {
      await seedTwo();
      const jar = await loginWithLink(app, mailer, bia.email);
      const response = await browse(app, jar, { url: "/painel/estatisticas" });
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain("Casa da Bia");
      expect(response.body).not.toContain("Casa da Imobiliária");
      expect(response.body).toContain("Só os anúncios que você mantém.");
      expect(response.body).toMatch(/Visualizações<\/span><b class="num">1<\/b>/);
      expect(response.body).toContain("Estatísticas");
    });

    it("o assistente vê todos os anúncios", async () => {
      await seedTwo();
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const response = await browse(app, jar, { url: "/painel/estatisticas" });
      expect(response.body).toContain("Casa da Bia");
      expect(response.body).toContain("Casa da Imobiliária");
    });

    it("sem anúncios, mostra o estado vazio", async () => {
      const owner = await loginWithLink(app, mailer, users.owner.email);
      const response = await browse(app, owner, { url: "/painel/estatisticas" });
      expect(response.body).toContain("Nenhum anúncio no ar nem visitado no período.");
      expect(response.body).toContain("Nenhuma visualização no período.");
    });
  });
});
