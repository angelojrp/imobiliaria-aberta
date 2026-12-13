import { readFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DIRECTORY_CONSENT_KEY,
  DIRECTORY_CONSENT_TEXT,
  readDirectoryConsent,
  saveDirectoryConsent,
} from "../src/agency-directory/consent.js";
import { AGENCY_PROFILE_PATH } from "../src/agency-directory/contract.js";
import {
  DIRECTORY_DAY_MS,
  DIRECTORY_NOTICE_KEY,
  DIRECTORY_RETRY_MS,
  DIRECTORY_SENT_KEY,
  DIRECTORY_STATUS_KEY,
} from "../src/agency-directory/sync.js";
import { appSettings, cities, states } from "../src/db/schema.js";
import { DEMO_CITY, DEMO_STATE } from "../src/demo/restore.js";
import { saveConsent as saveStatsConsent } from "../src/install-stats/consent.js";
import { claimOutbound, OUTBOUND_GAP_KEY, OUTBOUND_GAP_MS } from "../src/net/outbound-gap.js";
import { identityRows, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, TEST_BASE_URL } from "./helpers.js";

/**
 * Opção, aviso e situação da lista pública de imobiliárias (ADR-025, #418).
 * O serviço é falso e os dados são fictícios.
 */

const SERVICE_URL = "https://lista.exemplo.test/v1/agencias";
const STATS_URL = "https://lista.exemplo.test/v1/install-stats";
const ORIGINS = { site: TEST_BASE_URL, service: "https://lista.exemplo.test" };
const PAGE = "/painel/lista-de-imobiliarias";
const STATUS_URL = `${SERVICE_URL}?site=${encodeURIComponent(TEST_BASE_URL)}`;
const NOW = new Date("2026-12-12T12:00:00Z");
const MINUTE = 60_000;

type TestApp = Awaited<ReturnType<typeof createTestApp>>;
type Answer = Response | Error | Promise<Response>;

/** Serviço falso: guarda as chamadas; o aviso e a situação respondem à parte. */
function fakeService() {
  const calls: { url: string; init: RequestInit }[] = [];
  const answers = {
    notice: (): Answer => new Response(null, { status: 202 }),
    status: (): Answer => statusAnswer("under_review"),
    stats: (): Answer => new Response(null, { status: 204 }),
  };
  const initial = { ...answers };
  const fn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const kind = url === STATS_URL ? "stats" : init.method === "POST" ? "notice" : "status";
    const answer = await answers[kind]();
    if (answer instanceof Error) throw answer;
    return answer;
  }) as typeof fetch;
  const of = (kind: "notice" | "status" | "stats") =>
    calls.filter(({ url, init }) =>
      kind === "stats"
        ? url === STATS_URL
        : url !== STATS_URL && (init.method === "POST") === (kind === "notice"),
    );
  return {
    fn,
    calls,
    answers,
    of,
    reset() {
      calls.length = 0;
      Object.assign(answers, initial);
    },
  };
}

const statusAnswer = (status: string, extra: Record<string, unknown> = {}) =>
  Response.json({ version: "1", site: TEST_BASE_URL, status, ...extra });

async function setSetting(db: TestApp["db"], key: string, value: string) {
  await db.insert(appSettings).values({ key, value }).onDuplicateKeyUpdate({ set: { value } });
}

async function seedIdentity(db: TestApp["db"]) {
  await db.insert(appSettings).values(
    identityRows({
      name: "Imobiliária Exemplo",
      city: "Porto Seguro\nSanta Cruz Cabralia - BA",
      color: "#1f5f8b",
    }),
  );
  await setSetting(db, SITE_KEYS.creci, "J-00000/BA");
  await setSetting(db, SITE_KEYS.state, "BA");
}

const decode = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

const digestOf = (body: string) => body.match(/name="previa" value="([0-9a-f]{64})"/)?.[1] ?? "";

describe("opção Aparecer na lista de imobiliárias", async () => {
  let clock = NOW;
  const service = fakeService();
  const { app, db, mailer } = await createTestApp(
    { AGENCY_DIRECTORY_URL: SERVICE_URL, STATS_URL },
    {
      fetch: service.fn,
      agencyDirectory: { clock: () => clock },
      installStats: { clock: () => clock },
    },
  );
  let users: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await settle();
    await resetAuthData(db);
    await resetCatalogData(db);
    users = await seedUsers(db);
    await seedIdentity(db);
    clock = NOW;
    service.reset();
    mailer.messages.length = 0;
    app.installStats.invalidate();
  });

  async function settle() {
    await app.installStats.idle();
    await app.agencyDirectory?.idle();
  }

  /** Avança o relógio; o intervalo em memória do despacho também passa. */
  const advance = (ms: number) => {
    clock = new Date(clock.getTime() + ms);
  };

  async function open(jar: CookieJar, url = PAGE) {
    const page = await browse(app, jar, { url });
    await settle();
    return page;
  }

  async function visit() {
    const response = await app.inject({ url: "/" });
    await settle();
    return response;
  }

  async function post(jar: CookieJar, action: string, form: Record<string, string> = {}) {
    const response = await browse(app, jar, {
      method: "POST",
      url: `${PAGE}/${action}`,
      form: { _csrf: await csrfToken(app, jar, "/painel/seguranca"), ...form },
    });
    await settle();
    return response;
  }

  const owner = () => loginWithLink(app, mailer, users.owner.email);

  /** Aceita pela tela: lê a prévia e envia o formulário com a caixa marcada. */
  async function accept(jar: CookieJar) {
    const previa = digestOf((await open(jar)).body);
    return post(jar, "ligar", { previa, aceite: "agency-directory-v1" });
  }

  const publicStatus = async () => (await app.inject({ url: AGENCY_PROFILE_PATH })).statusCode;

  describe("antes do aceite", () => {
    it("nada sai nem é publicado, com o site, o painel e a tela abertos", async () => {
      const jar = await owner();
      await visit();
      await open(jar, "/painel");
      const page = await open(jar);
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('data-directory-status="not_listed"');
      advance(3 * DIRECTORY_DAY_MS);
      await visit();
      await app.agencyDirectory?.run();
      expect(service.calls).toEqual([]);
      expect(await publicStatus()).toBe(404);
    });

    it("a opção vem desligada, com o texto do aceite numa caixa desmarcada", async () => {
      const page = await open(await owner());
      expect(decode(page.body)).toContain(DIRECTORY_CONSENT_TEXT);
      expect(page.body).toMatch(/<input type="checkbox" name="aceite" value="[^"]+" required/);
      expect(page.body).not.toContain("checked");
      expect(page.body).not.toContain("data-directory-disable");
      for (const text of ["Onde aparece", "Quem responde pela lista", "Como sair"]) {
        expect(page.body).toContain(text);
      }
    });

    it("sem marcar a caixa, ou sem o token CSRF, nada é gravado", async () => {
      const jar = await owner();
      const previa = digestOf((await open(jar)).body);
      const unchecked = await post(jar, "ligar", { previa });
      expect(unchecked.statusCode).toBe(400);
      expect(unchecked.body).toContain("Marque a caixa");
      const forged = await browse(app, jar, {
        method: "POST",
        url: `${PAGE}/ligar`,
        form: { previa, aceite: "agency-directory-v1" },
      });
      expect(forged.statusCode).toBe(403);
      await settle();
      expect(await readDirectoryConsent(db)).toBeNull();
      expect(service.calls).toEqual([]);
    });

    it("se os dados mudarem depois da prévia, mostra a prévia nova e não grava", async () => {
      const jar = await owner();
      const previa = digestOf((await open(jar)).body);
      await setSetting(db, SITE_KEYS.name, "Imobiliária Exemplo Nova");
      const response = await post(jar, "ligar", { previa, aceite: "agency-directory-v1" });
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Os dados mudaram");
      expect(response.body).toContain("Imobiliária Exemplo Nova");
      expect(digestOf(response.body)).not.toBe(previa);
      expect(await readDirectoryConsent(db)).toBeNull();
      expect(service.calls).toEqual([]);
    });

    it("desligar o que nunca foi ligado não avisa ninguém", async () => {
      const response = await post(await owner(), "desligar");
      expect(response.statusCode).toBe(303);
      expect(service.calls).toEqual([]);
    });
  });

  describe("papéis", () => {
    it("o dono vê o atalho nas Configurações e abre a tela", async () => {
      const jar = await owner();
      expect((await open(jar, "/painel/configuracoes")).body).toContain(`href="${PAGE}"`);
      const page = await open(jar);
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('<a class="back" href="/painel/configuracoes">');
    });

    it.each(["assistant", "broker"] as const)("%s não vê nem muda a opção", async (role) => {
      const email = role === "broker" ? (await seedBroker(db)).email : users.assistant.email;
      const jar = await loginWithLink(app, mailer, email);
      const previa = digestOf((await open(await owner())).body);
      const page = await open(jar);
      expect(page.statusCode).toBe(403);
      expect(page.body).not.toContain("data-directory-preview");
      expect((await open(jar, "/painel/mais")).body).not.toContain(PAGE);

      const on = await post(jar, "ligar", { previa, aceite: "agency-directory-v1" });
      expect(on.statusCode).toBe(403);
      expect(await readDirectoryConsent(db)).toBeNull();

      await saveDirectoryConsent(db, ORIGINS, users.owner.id, NOW);
      expect((await post(jar, "desligar")).statusCode).toBe(403);
      expect(await readDirectoryConsent(db)).not.toBeNull();
      expect(service.calls).toEqual([]);
    });

    it("sem sessão, vai para a entrada", async () => {
      const page = await app.inject({ url: PAGE });
      expect(page.statusCode).toBe(303);
      const change = await app.inject({ method: "POST", url: `${PAGE}/ligar`, payload: {} });
      expect(change.statusCode).toBe(401);
    });
  });

  describe("prévia", () => {
    it("mostra exatamente o documento que o site publica depois do aceite", async () => {
      const jar = await owner();
      const page = await open(jar);
      const json = page.body.match(/data-directory-json[^>]*>([\s\S]*?)<\/pre>/)?.[1] ?? "";
      const previewed = JSON.parse(decode(json));
      for (const text of ["Imobiliária Exemplo", "J-00000/BA", "Porto Seguro – BA"]) {
        expect(page.body).toContain(text);
      }
      await accept(jar);
      const published = await app.inject({ url: AGENCY_PROFILE_PATH });
      expect(published.statusCode).toBe(200);
      expect(previewed).toEqual(published.json());
    });

    it("mostra as cidades que ficam de fora", async () => {
      await setSetting(db, SITE_KEYS.city, "Porto Seguro\nArraial Inventado");
      const page = await open(await owner());
      expect(page.body).toMatch(/data-directory-unmatched[\s\S]*Arraial Inventado/);
    });

    it("escapa os textos da identidade", async () => {
      await setSetting(db, SITE_KEYS.name, "<script>alert(1)</script>");
      const page = await open(await owner());
      const main = page.body.slice(page.body.indexOf("<main"));
      expect(main).toContain("&lt;script>alert(1)");
      expect(main).not.toContain("<script>alert(1)");
    });

    it.each([
      ["o nome", "name", SITE_KEYS.name, "/painel/site"],
      ["o CRECI", "creci", SITE_KEYS.creci, "/painel/site/sobre"],
      ["a cidade", "cities", SITE_KEYS.city, "/painel/site/inicio"],
    ])("faltando %s, diz o que completar e não oferece o aceite", async (_l, item, key, href) => {
      const jar = await owner();
      const previa = digestOf((await open(jar)).body);
      await db.delete(appSettings).where(eq(appSettings.key, key));
      const page = await open(jar);
      const missing = [...page.body.matchAll(/data-missing="([a-z]+)"/g)].map(([, name]) => name);
      expect(missing).toEqual([item]);
      expect(page.body).toMatch(new RegExp(`data-missing="${item}"[\\s\\S]*?href="${href}"`));
      expect(page.body).not.toContain("data-directory-enable");

      const response = await post(jar, "ligar", { previa, aceite: "agency-directory-v1" });
      expect(response.headers.location).toBe(`${PAGE}?aviso=incompleta`);
      expect(await readDirectoryConsent(db)).toBeNull();
      expect(service.calls).toEqual([]);
    });
  });

  describe("aviso", () => {
    it("ao ligar, sai um só, com a versão e o endereço do site e nada mais", async () => {
      const jar = await owner();
      const response = await accept(jar);
      expect(response.headers.location).toBe(`${PAGE}?aviso=ligada`);
      expect(await readDirectoryConsent(db)).toMatchObject({
        ...ORIGINS,
        acceptedBy: users.owner.id,
        acceptedAt: NOW.toISOString(),
      });
      expect(service.calls).toHaveLength(1);
      const [call] = service.calls;
      expect(call?.url).toBe(SERVICE_URL);
      expect(call?.init).toMatchObject({
        method: "POST",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
      });
      expect(call?.init.signal).toBeInstanceOf(AbortSignal);
      expect(call?.init.headers).toEqual({
        "content-type": "application/json",
        "user-agent": "imobiliaria-aberta",
      });
      expect(JSON.parse(String(call?.init.body))).toEqual({ version: "1", site: TEST_BASE_URL });

      // Entregue: outros acessos e um segundo envio do formulário não repetem o aviso.
      advance(2 * DIRECTORY_RETRY_MS);
      await visit();
      await post(jar, "ligar", { previa: "0".repeat(64), aceite: "agency-directory-v1" });
      expect(service.of("notice")).toHaveLength(1);
    });

    it("ao desligar, leva o mesmo corpo", async () => {
      const jar = await owner();
      await accept(jar);
      await post(jar, "desligar");
      const bodies = service.of("notice").map(({ init }) => String(init.body));
      expect(bodies).toHaveLength(2);
      expect(bodies[0]).toBe(bodies[1]);
      const page = await open(jar);
      expect(page.body).toContain('data-directory-status="not_listed"');
      expect(page.body).toContain("data-directory-enable");
    });

    it("ao desligar, o endereço público responde 404 na hora, mesmo com o aviso falhando", async () => {
      const jar = await owner();
      await accept(jar);
      expect(await publicStatus()).toBe(200);
      service.answers.notice = () => new Error("fora do ar");
      const response = await post(jar, "desligar");
      expect(response.statusCode).toBe(303);
      expect(await publicStatus()).toBe(404);
      expect((await open(jar)).body).toContain('data-directory-notice="pending"');
    });

    it.each([
      ["sem resposta", () => new Error("fora do ar")],
      ["com recusa", () => new Response("não", { status: 503 })],
    ])("%s, tenta de novo uma hora depois, sem travar o painel", async (_label, answer) => {
      service.answers.notice = answer;
      const jar = await owner();
      expect((await accept(jar)).statusCode).toBe(303);
      expect(service.of("notice")).toHaveLength(1);
      const page = await open(jar);
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('data-directory-notice="pending"');

      advance(DIRECTORY_RETRY_MS - MINUTE);
      await visit();
      expect(service.of("notice")).toHaveLength(1);
      service.answers.notice = () => new Response(null, { status: 202 });
      advance(MINUTE + 10 * MINUTE);
      await visit();
      expect(service.of("notice")).toHaveLength(2);
      advance(2 * DIRECTORY_RETRY_MS);
      await visit();
      expect(service.of("notice")).toHaveLength(2);
      expect(service.of("status")).toHaveLength(0);
    });

    it("depois de desligar, as tentativas param em 24 horas", async () => {
      const jar = await owner();
      await accept(jar);
      service.answers.notice = () => new Error("fora do ar");
      await post(jar, "desligar");
      for (let hour = 0; hour < 30; hour++) {
        advance(DIRECTORY_RETRY_MS);
        await visit();
      }
      // O aviso de entrada, o primeiro de saída e uma tentativa por hora antes das 24.
      expect(service.of("notice")).toHaveLength(2 + 23);
      const rows = await db
        .select()
        .from(appSettings)
        .where(eq(appSettings.key, DIRECTORY_NOTICE_KEY));
      expect(rows).toEqual([]);
    });

    it("desligar durante o aviso de entrada ainda entrega o de saída", async () => {
      const jar = await owner();
      let release: (response: Response) => void = () => undefined;
      service.answers.notice = () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        });
      const previa = digestOf((await open(jar)).body);
      const csrf = await csrfToken(app, jar, "/painel/seguranca");
      const send = (action: string, form: Record<string, string>) =>
        browse(app, jar, {
          method: "POST",
          url: `${PAGE}/${action}`,
          form: { _csrf: csrf, ...form },
        });
      await send("ligar", { previa, aceite: "agency-directory-v1" });
      await expect.poll(() => service.of("notice").length).toBe(1);
      const releaseFirst = release;
      service.answers.notice = () => new Response(null, { status: 202 });
      await send("desligar", {});
      releaseFirst(new Response(null, { status: 202 }));
      await settle();
      expect(service.of("notice")).toHaveLength(2);
    });

    it("várias entregas ao mesmo tempo mandam um aviso só", async () => {
      const jar = await owner();
      service.answers.notice = () => new Error("fora do ar");
      await accept(jar);
      service.reset();
      advance(DIRECTORY_RETRY_MS);
      await Promise.all([1, 2, 3].map(() => app.agencyDirectory?.run()));
      expect(service.of("notice")).toHaveLength(1);
    });

    it.each([
      ["do site", { ...ORIGINS, site: "https://outro-dominio.exemplo.test" }],
      ["do serviço", { ...ORIGINS, service: "https://outro-servico.exemplo.test" }],
    ])(
      "o aceite para outra origem %s não avisa nem consulta, e a tela pergunta de novo",
      async (_l, origins) => {
        await saveDirectoryConsent(db, origins, users.owner.id, NOW);
        await setSetting(
          db,
          DIRECTORY_NOTICE_KEY,
          JSON.stringify({
            option: "on",
            ...origins,
            requestedAt: NOW.toISOString(),
            attemptAt: null,
            delivered: false,
          }),
        );
        const page = await open(await owner());
        expect(page.body).toContain("o aceite anterior deixou de valer");
        expect(page.body).toContain("data-directory-enable");
        await visit();
        expect(service.calls).toEqual([]);
      },
    );
  });

  describe("situação", () => {
    it.each([
      ["under_review", "Em análise"],
      ["listed", "Na lista"],
      ["refused", "Recusado"],
      ["not_listed", "Fora da lista"],
    ])("mostra %s como %s", async (status, label) => {
      const jar = await owner();
      await accept(jar);
      service.answers.status = () => statusAnswer(status);
      expect((await open(jar)).body).toContain('data-directory-status="unknown"');
      expect(service.of("status")).toHaveLength(0);

      advance(DIRECTORY_RETRY_MS);
      const page = await open(jar);
      expect(page.body).toContain(`data-directory-status="${status}"`);
      expect(page.body).toContain(label);
      expect(page.body).toContain("Situação lida em");
      const [call] = service.of("status");
      expect(call?.url).toBe(STATUS_URL);
      expect(call?.init).toMatchObject({
        method: "GET",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        headers: { "user-agent": "imobiliaria-aberta" },
      });
      expect(call?.init.body).toBeUndefined();

      // No máximo uma consulta por hora, e só pela tela do dono.
      await open(jar);
      advance(2 * DIRECTORY_RETRY_MS);
      await visit();
      expect(service.of("status")).toHaveLength(1);
    });

    it.each([
      ["sem resposta", () => new Error("fora do ar")],
      ["com erro", () => new Response("{}", { status: 500 })],
      ["de outro site", () => statusAnswer("refused", { site: "https://outro.exemplo.test" })],
      ["com campo a mais", () => statusAnswer("refused", { motivo: "x" })],
      ["desconhecida", () => statusAnswer("paused")],
      ["grande demais", () => new Response("x".repeat(10_000))],
    ])("%s, mantém a última lida", async (_label, answer) => {
      const jar = await owner();
      await accept(jar);
      service.answers.status = () => statusAnswer("listed");
      advance(DIRECTORY_RETRY_MS);
      await open(jar);
      service.answers.status = answer;
      advance(DIRECTORY_RETRY_MS);
      const page = await open(jar);
      expect(service.of("status")).toHaveLength(2);
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('data-directory-status="listed"');
      expect(page.body).toContain("data-directory-status-failed");
    });

    it("fora da lista com a opção ligada, avisa de novo, no máximo uma vez por dia", async () => {
      const jar = await owner();
      await accept(jar);
      service.answers.status = () => statusAnswer("not_listed");
      advance(DIRECTORY_RETRY_MS);
      await open(jar);
      expect(service.of("notice")).toHaveLength(1);
      advance(DIRECTORY_DAY_MS);
      await open(jar);
      expect(service.of("notice")).toHaveLength(2);
      for (let hour = 0; hour < 20; hour++) {
        advance(DIRECTORY_RETRY_MS);
        await open(jar);
      }
      expect(service.of("notice")).toHaveLength(2);
    });

    it("desligada, é local: nenhuma consulta sai", async () => {
      const jar = await owner();
      await accept(jar);
      service.answers.status = () => statusAnswer("listed");
      advance(DIRECTORY_RETRY_MS);
      await open(jar);
      await post(jar, "desligar");
      service.calls.length = 0;
      advance(DIRECTORY_DAY_MS);
      const page = await open(jar);
      expect(page.body).toContain('data-directory-status="not_listed"');
      expect(service.calls).toEqual([]);
      const left = await db
        .select()
        .from(appSettings)
        .where(inArray(appSettings.key, [DIRECTORY_CONSENT_KEY, DIRECTORY_STATUS_KEY]));
      expect(left).toEqual([]);
    });

    it("faltando um dado depois do aceite, mostra fora da lista e o que completar", async () => {
      const jar = await owner();
      await accept(jar);
      service.answers.status = () => statusAnswer("listed");
      advance(DIRECTORY_RETRY_MS);
      await open(jar);
      await setSetting(db, SITE_KEYS.creci, "");
      advance(DIRECTORY_RETRY_MS);
      const page = await open(jar);
      expect(page.body).toContain('data-directory-status="not_listed"');
      expect(page.body).toContain('data-missing="creci"');
      expect(page.body).toContain("data-directory-disable");
      expect(service.of("status")).toHaveLength(1);
      expect(await publicStatus()).toBe(404);
    });
  });

  describe("separação das estatísticas anônimas", () => {
    const shareStats = async () => {
      const consent = await saveStatsConsent(db, { share: true, uf: null }, clock);
      app.installStats.invalidate();
      return consent;
    };

    it("depois do aviso, as estatísticas esperam uma hora e saem na mesma semana", async () => {
      const jar = await owner();
      await accept(jar);
      await shareStats();
      await visit();
      expect(service.of("stats")).toHaveLength(0);
      advance(OUTBOUND_GAP_MS - MINUTE);
      app.installStats.invalidate();
      await visit();
      expect(service.of("stats")).toHaveLength(0);
      advance(MINUTE);
      app.installStats.invalidate();
      await visit();
      expect(service.of("stats")).toHaveLength(1);
    });

    it("depois das estatísticas, o aviso e a consulta esperam uma hora", async () => {
      const jar = await owner();
      await shareStats();
      await visit();
      expect(service.of("stats")).toHaveLength(1);
      await accept(jar);
      expect(service.of("notice")).toHaveLength(0);
      expect(await publicStatus()).toBe(200);
      expect((await open(jar)).body).toContain('data-directory-notice="pending"');
      advance(OUTBOUND_GAP_MS);
      await visit();
      expect(service.of("notice")).toHaveLength(1);

      // Semana seguinte: as estatísticas saem, e a consulta da situação espera.
      advance(7 * DIRECTORY_DAY_MS);
      await visit();
      expect(service.of("stats")).toHaveLength(2);
      advance(30 * MINUTE);
      await open(jar);
      expect(service.of("status")).toHaveLength(0);
      advance(30 * MINUTE);
      await open(jar);
      expect(service.of("status")).toHaveLength(1);
    });

    it("no mesmo acesso, só uma das duas sai", async () => {
      await shareStats();
      await saveDirectoryConsent(db, ORIGINS, users.owner.id, NOW);
      await setSetting(
        db,
        DIRECTORY_NOTICE_KEY,
        JSON.stringify({
          option: "on",
          ...ORIGINS,
          requestedAt: NOW.toISOString(),
          attemptAt: null,
          delivered: false,
        }),
      );
      advance(DIRECTORY_DAY_MS);
      await visit();
      expect(service.calls).toHaveLength(1);
    });

    it("o id das estatísticas não aparece em nada que a lista envia ou guarda", async () => {
      const stats = await shareStats();
      const id = stats.choice === "share" ? stats.installationId : "";
      expect(id).not.toBe("");
      const jar = await owner();
      advance(OUTBOUND_GAP_MS);
      await accept(jar);
      advance(OUTBOUND_GAP_MS);
      await open(jar);
      const sent = [...service.of("notice"), ...service.of("status")];
      expect(sent.length).toBeGreaterThan(0);
      expect(JSON.stringify(sent)).not.toContain(id);
      for (const { init } of service.of("stats")) {
        expect(String(init.body)).not.toContain(new URL(TEST_BASE_URL).hostname);
      }
      const rows = await db
        .select()
        .from(appSettings)
        .where(
          inArray(appSettings.key, [
            DIRECTORY_CONSENT_KEY,
            DIRECTORY_NOTICE_KEY,
            DIRECTORY_STATUS_KEY,
            DIRECTORY_SENT_KEY,
            OUTBOUND_GAP_KEY,
          ]),
        );
      expect(JSON.stringify(rows)).not.toContain(id);
    });

    it("a peça neutra guarda só uma hora e não conhece quem a usa", async () => {
      const at = new Date("2026-12-12T12:00:00Z");
      const later = (ms: number) => new Date(at.getTime() + ms);
      const first = await claimOutbound(db, at);
      expect(first).toBe(at.toISOString());
      const [row] = await db
        .select()
        .from(appSettings)
        .where(eq(appSettings.key, OUTBOUND_GAP_KEY));
      expect(row?.value).toBe(at.toISOString());
      expect(await claimOutbound(db, later(MINUTE))).toBeNull();
      expect(await claimOutbound(db, later(-MINUTE))).toBeNull();
      expect(await claimOutbound(db, later(MINUTE), "outra hora")).toBeNull();
      // Quem fez a última saída pode sair de novo; o intervalo recomeça para os outros.
      expect(await claimOutbound(db, later(MINUTE), first)).not.toBeNull();
      expect(await claimOutbound(db, later(OUTBOUND_GAP_MS))).toBeNull();
      const next = later(MINUTE + OUTBOUND_GAP_MS);
      const claims = await Promise.all([1, 2, 3].map(() => claimOutbound(db, next)));
      expect(claims.filter(Boolean)).toHaveLength(1);

      const source = readFileSync(new URL("../src/net/outbound-gap.ts", import.meta.url), "utf8");
      expect(source).not.toMatch(/from "[^"]*(agency-directory|install-stats)/);
    });
  });
});

describe("lista de imobiliárias sem o serviço", () => {
  let ctx: TestApp | undefined;
  afterEach(async () => {
    if (!ctx) return;
    await ctx.app.demo?.idle();
    await resetAuthData(ctx.db);
    await resetCatalogData(ctx.db);
    await ctx.app.close();
    ctx = undefined;
  });

  // A demonstração cria uma UF e uma cidade fictícias; as outras suítes contam só as do IBGE.
  afterAll(async () => {
    const { app, db } = await createTestApp();
    await db.delete(cities).where(eq(cities.ibgeCode, DEMO_CITY.ibgeCode));
    await db.delete(states).where(eq(states.code, DEMO_STATE.code));
    await app.close();
  });

  it("com AGENCY_DIRECTORY_URL vazia, a opção não aparece e nada sai, mesmo com o aceite", async () => {
    const service = fakeService();
    ctx = await createTestApp({}, { fetch: service.fn, agencyDirectory: true });
    await resetAuthData(ctx.db);
    const users = await seedUsers(ctx.db);
    await seedIdentity(ctx.db);
    await saveDirectoryConsent(ctx.db, ORIGINS, users.owner.id, NOW);
    const jar = await loginWithLink(ctx.app, ctx.mailer, users.owner.email);
    const settings = await browse(ctx.app, jar, { url: "/painel/configuracoes" });
    expect(settings.body).not.toContain(PAGE);
    expect((await browse(ctx.app, jar, { url: PAGE })).statusCode).toBe(404);
    expect(ctx.app.agencyDirectory).toBeNull();
    expect(service.calls).toEqual([]);
  });

  it("na demonstração, a opção não existe", async () => {
    const service = fakeService();
    ctx = await createTestApp(
      { DEMO_MODE: "true", AGENCY_DIRECTORY_URL: SERVICE_URL },
      { fetch: service.fn, agencyDirectory: true },
    );
    await resetAuthData(ctx.db);
    await resetCatalogData(ctx.db);
    expect((await ctx.app.inject({ url: "/" })).statusCode).toBe(200);
    expect(ctx.app.agencyDirectory).toBeNull();
    expect(ctx.app.demoWriteRoutes.filter((route) => route.includes(PAGE))).toEqual([]);
    expect(service.calls).toEqual([]);
  });
});
