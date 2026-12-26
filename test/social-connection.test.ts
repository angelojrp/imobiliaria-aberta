import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "../src/auth/email-settings.js";
import { appSettings } from "../src/db/schema.js";
import { createStorage } from "../src/media/storage.js";
import { SafeFetchError, type SafeFetchOptions } from "../src/net/safe-fetch.js";
import { exportEntries } from "../src/portability/export.js";
import { CHECK_DAILY_MS, SOCIAL_CONNECTION_KEY } from "../src/social/connection.js";
import { createIntegrators } from "../src/social/integrators/index.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

/**
 * Ligação ao integrador de redes sociais (ADR-028, #464), com um integrador
 * simulado no lugar de safeFetchJson. Chaves, contas e projetos são fictícios.
 */

const PAGE = "/painel/redes-sociais";
const CONNECT = `${PAGE}/ligar/reportei-flux`;
const ACCOUNT = `${PAGE}/conta`;
const API = "https://flux.reportei.com/api/v1/";
const KEY = "flux_ChaveFicticiaDeTeste0123456789";
const OTHER_KEY = "flux_OutraChaveFicticia9876543210";
const SECRET = "test-secret-0123456789abcdef0123456789";

interface FakeAccount {
  id: number;
  name: string;
  status?: string;
  group?: string;
}

/** Integrador simulado: responde como a API v1 e guarda os pedidos. */
function fakeIntegrator() {
  const state = {
    calls: [] as { url: URL; options: SafeFetchOptions }[],
    keys: new Set([KEY]),
    accounts: [] as FakeAccount[],
    /** Status de erro por caminho (`/posts`), ou "*" para todos. */
    errors: {} as Record<string, number>,
    down: false,
    lastPage: 1,
    /** Roda antes da resposta, para simular uma mudança no meio da chamada. */
    onCall: null as (() => Promise<void>) | null,
  };
  const safeFetch = async (address: string, options: SafeFetchOptions): Promise<unknown> => {
    const url = new URL(address);
    state.calls.push({ url, options });
    await state.onCall?.();
    if (state.down) throw new SafeFetchError("timeout");
    const path = url.pathname.replace("/api/v1", "");
    const key = options.headers?.authorization?.replace("Bearer ", "") ?? "";
    if (!state.keys.has(key)) throw new SafeFetchError("http-error", 401);
    const status = state.errors[path] ?? state.errors["*"];
    if (status) throw new SafeFetchError("http-error", status);
    if (path === "/media/0") throw new SafeFetchError("http-error", 404);
    const page = Number(url.searchParams.get("page") ?? "1");
    const meta = { last_page: path === "/integrations" ? state.lastPage : 1 };
    if (path !== "/integrations" || page !== state.lastPage) return { data: [], meta };
    return {
      data: state.accounts.map(({ id, name, status = "active", group = "instagram" }) => ({
        id,
        project: { id: 3312, name: "Imobiliária Exemplo" },
        network: group === "instagram" ? "instagram_business" : group,
        network_group: group,
        account: { id: "17840000000000000", name },
        status,
        supported_types: ["feed", "story", "reels"],
      })),
      meta,
    };
  };
  return {
    state,
    safeFetch,
    reset() {
      Object.assign(state, {
        calls: [],
        keys: new Set([KEY]),
        accounts: [{ id: 88104, name: "imobiliariaexemplo" }],
        errors: {},
        down: false,
        lastPage: 1,
        onCall: null,
      });
    },
  };
}

describe("tela Redes sociais", async () => {
  const integrator = fakeIntegrator();
  const { state } = integrator;
  let log = "";
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      log += String(chunk);
      done();
    },
  });
  const { app, db, mailer, config } = await createTestApp(
    { LOG_LEVEL: "info", AUTH_SECRET: SECRET },
    { safeFetch: integrator.safeFetch as never, logStream },
  );
  let users: SeededUsers;
  let owner: CookieJar;
  afterAll(() => app.close());

  beforeEach(async () => {
    await app.backgroundTasks.settled();
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
    owner = await loginWithLink(app, mailer, users.owner.email);
    await app.backgroundTasks.settled();
    integrator.reset();
    log = "";
  });

  /** Conferências completas: cada uma lê a lista de contas uma vez. */
  const checks = () => state.calls.filter(({ url }) => url.searchParams.has("page"));
  const get = (url: string, jar = owner) => browse(app, jar, { url });
  let address = 0;
  async function post(url: string, form: Record<string, string> = {}, jar = owner) {
    const _csrf = await csrfToken(app, jar, "/painel/seguranca");
    // Um IP por envio, para não esbarrar no limite de tentativas.
    const remoteAddress = `203.0.113.${++address % 250}`;
    return browse(app, jar, { method: "POST", url, form: { _csrf, ...form }, remoteAddress });
  }
  async function stored() {
    const [row] = await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, SOCIAL_CONNECTION_KEY));
    return row ? JSON.parse(row.value) : null;
  }
  async function connect() {
    expect((await post(CONNECT, { chave: KEY })).statusCode).toBe(303);
    expect((await post(ACCOUNT, { conta: "88104" })).statusCode).toBe(303);
    state.calls = [];
  }
  /** Recua a última conferência, para a próxima abertura da tela conferir de novo. */
  async function ageCheck(ms: number) {
    const at = new Date(Date.now() - ms).toISOString();
    const value = JSON.stringify({ ...(await stored()), checkedAt: at, attemptAt: at });
    await db.update(appSettings).set({ value }).where(eq(appSettings.key, SOCIAL_CONNECTION_KEY));
  }

  describe("acesso", () => {
    const READS = [PAGE, CONNECT, ACCOUNT, `${PAGE}/desligar`];
    const WRITES = [CONNECT, ACCOUNT, `${PAGE}/verificar`, `${PAGE}/desligar`];

    it("sem sessão, leva à entrada e recusa a gravação", async () => {
      for (const url of READS) {
        const response = await app.inject({ url });
        expect(response.statusCode, url).toBe(303);
        expect(response.headers.location).toMatch(/^\/entrar/);
      }
      for (const url of WRITES) {
        const response = await app.inject({ method: "POST", url, payload: {} });
        expect(response.statusCode, url).toBe(401);
      }
    });

    it.each(["assistant", "broker"] as const)(
      "%s não vê nem usa, pelo endereço direto",
      async (role) => {
        await connect();
        const email = role === "broker" ? (await seedBroker(db)).email : users.assistant.email;
        const jar = await loginWithLink(app, mailer, email);
        state.calls = [];
        for (const url of READS) expect((await get(url, jar)).statusCode, url).toBe(403);
        for (const url of WRITES) {
          const response = await post(url, { chave: OTHER_KEY, conta: "88104" }, jar);
          expect(response.statusCode, url).toBe(403);
        }
        expect(state.calls).toHaveLength(0);
        expect((await stored()).account.id).toBe("88104");
      },
    );

    it("recusa o envio sem o token do formulário", async () => {
      const response = await browse(app, owner, {
        method: "POST",
        url: CONNECT,
        form: { chave: KEY },
      });
      expect(response.statusCode).toBe(403);
      expect(state.calls).toHaveLength(0);
      expect(await stored()).toBeNull();
    });
  });

  describe("sem ligação", () => {
    it("Configurações leva à tela, que explica e lista os integradores sem chamá-los", async () => {
      expect((await get("/painel/configuracoes")).body).toContain(`href="${PAGE}"`);
      const { body } = await get(PAGE);
      expect(body).toContain("Nada é postado sem a sua");
      expect(body).toContain("conta comercial ou de criador de conteúdo");
      expect(body).toContain("A conta nele é sua, com preço e termos próprios");
      expect(body).toContain(`href="${CONNECT}"`);
      expect(body).not.toContain("data-social-state");
      expect(state.calls).toHaveLength(0);
    });

    it("o passo a passo diz as permissões, as restrições e leva aos termos", async () => {
      const { body } = await get(CONNECT);
      const keep = body.match(/data-social-keep.*?<\/ul>/s)?.[0] ?? "";
      const uncheck = body.match(/data-social-uncheck.*?<\/ul>/s)?.[0] ?? "";
      for (const name of [
        "Ver os projetos da conta",
        "Ver os posts e o calendário",
        "Ver as contas conectadas",
        "Criar posts",
        "Enviar mídias",
      ]) {
        expect(keep).toContain(name);
      }
      for (const name of ["Criar aprovações", "Alterar posts", "Excluir posts"]) {
        expect(uncheck).toContain(name);
        expect(keep).not.toContain(name);
      }
      expect(body).toContain("fora do Brasil");
      expect(body).toContain('href="https://reportei.com/termos-de-servico/"');
      expect(body).toContain('href="https://reportei.com/politica-de-privacidade/"');
      expect(state.calls).toHaveLength(0);
    });

    it("integrador desconhecido responde 404, e as telas da ligação voltam ao começo", async () => {
      expect((await get(`${PAGE}/ligar/outro`)).statusCode).toBe(404);
      expect((await post(`${PAGE}/ligar/outro`, { chave: KEY })).statusCode).toBe(404);
      for (const url of [ACCOUNT, `${PAGE}/desligar`]) {
        expect((await get(url)).headers.location).toBe(PAGE);
      }
    });

    it("o painel não muda nem chama ninguém", async () => {
      expect((await get("/painel")).body).not.toContain("data-social-problem");
      await app.backgroundTasks.settled();
      expect(state.calls).toHaveLength(0);
    });
  });

  describe("ligar", () => {
    it("confere a chave, guarda-a cifrada e pede o Instagram", async () => {
      const response = await post(CONNECT, { chave: `  ${KEY}\n` });
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe(`${ACCOUNT}?aviso=chave-salva`);
      const saved = await stored();
      expect(saved).toMatchObject({ integrator: "reportei-flux", account: null, problem: null });
      expect(JSON.stringify(saved)).not.toContain(KEY);
      expect(decryptSecret(saved.key, config.AUTH_SECRET)).toBe(KEY);
      // Só leituras, no endereço fixo da API, com a chave no cabeçalho e nunca na URL.
      expect(state.calls.length).toBeGreaterThan(0);
      for (const { url, options } of state.calls) {
        expect(url.href.startsWith(API)).toBe(true);
        expect(url.href).not.toContain(KEY);
        expect(options.headers).toEqual({
          authorization: `Bearer ${KEY}`,
          "user-agent": "imobiliaria-aberta",
        });
      }
    });

    it("lista só as contas do Instagram e grava a escolhida", async () => {
      state.accounts = [
        { id: 1, name: "Página Exemplo", group: "facebook" },
        { id: 88104, name: "imobiliariaexemplo" },
        { id: 88105, name: "antigo.exemplo", status: "expired" },
        { id: 88106, name: "outra.exemplo" },
      ];
      await post(CONNECT, { chave: KEY });
      const { body } = await get(ACCOUNT);
      expect(body).toContain("@imobiliariaexemplo");
      expect(body).toContain("@outra.exemplo");
      expect(body).not.toContain("Página Exemplo");
      expect(body).toMatch(/value="88105"[^>]*disabled/);

      const expired = await post(ACCOUNT, { conta: "88105" });
      expect(expired.statusCode).toBe(400);
      expect(expired.body).toContain("perdeu a autorização");
      expect((await post(ACCOUNT, { conta: "1" })).statusCode).toBe(400);
      expect((await post(ACCOUNT)).statusCode).toBe(400);
      expect((await stored()).account).toBeNull();

      const response = await post(ACCOUNT, { conta: "88106" });
      expect(response.headers.location).toBe(`${PAGE}?aviso=ligado`);
      expect((await stored()).account).toEqual({
        id: "88106",
        name: "outra.exemplo",
        project: { id: "3312", name: "Imobiliária Exemplo" },
      });
      const page = await get(PAGE);
      expect(page.body).toContain('data-social-state="on"');
      expect(page.body).toContain("@outra.exemplo");
    });

    it("lê todas as páginas da lista", async () => {
      state.lastPage = 3;
      await post(CONNECT, { chave: KEY });
      expect((await get(ACCOUNT)).body).toContain("@imobiliariaexemplo");
    });

    it("sem Instagram no integrador, diz o que fazer", async () => {
      state.accounts = [];
      await post(CONNECT, { chave: KEY });
      const { body } = await get(ACCOUNT);
      expect(body).toContain("Nenhum Instagram está ligado");
      expect(body).not.toContain('name="conta"');
    });

    it("recusa o que não tem formato de chave sem chamar o integrador", async () => {
      for (const chave of [
        "",
        "senha-qualquer",
        "flux_com espaço dentro",
        "flux_a\r\nx-outro: 1",
      ]) {
        const response = await post(CONNECT, { chave });
        expect(response.statusCode).toBe(400);
        expect(response.body).toContain('aria-invalid="true"');
      }
      expect(state.calls).toHaveLength(0);
      expect(await stored()).toBeNull();
    });

    it("chave recusada, sem permissão, sem plano ou sem resposta: nada é salvo", async () => {
      const refused = async (chave = KEY) => {
        const response = await post(CONNECT, { chave });
        expect(response.statusCode).toBe(422);
        expect(response.body).not.toContain(chave);
        expect(await stored()).toBeNull();
        return response.body;
      };
      expect(await refused(OTHER_KEY)).toContain("recusou a chave");
      state.errors = { "/posts": 403, "/media/0": 403 };
      expect(await refused()).toContain("Ver os posts e o calendário, Enviar mídias");
      state.errors = { "*": 402 };
      expect(await refused()).toContain("sem plano ativo");
      state.errors = { "*": 429 };
      expect(await refused()).toContain("não respondeu");
      state.errors = {};
      state.down = true;
      expect(await refused()).toContain("não respondeu");
    });
  });

  it("a chave não aparece em nenhuma tela, no log nem na exportação", async () => {
    await connect();
    state.keys.clear();
    await post(CONNECT, { chave: OTHER_KEY });
    await post(`${PAGE}/verificar`);
    const cipher = (await stored()).key;
    for (const url of [PAGE, CONNECT, ACCOUNT, `${PAGE}/desligar`, "/painel", "/painel/dados"]) {
      const { body } = await get(url);
      for (const secret of [KEY, OTHER_KEY, cipher]) expect(body, url).not.toContain(secret);
    }
    let exported = "";
    const storage = createStorage(config);
    for await (const { data } of exportEntries(db, storage)) {
      exported += Buffer.from(data as Buffer).toString("utf8");
    }
    expect(exported).toContain("imobiliaria-aberta/site-export");
    expect(log).toContain("redes sociais");
    for (const secret of [KEY, OTHER_KEY, cipher, SOCIAL_CONNECTION_KEY]) {
      expect(log).not.toContain(secret);
      expect(exported).not.toContain(secret);
    }
  });

  describe("situação", () => {
    beforeEach(connect);

    it("confere ao abrir a tela, no máximo a cada 5 minutos", async () => {
      await get(PAGE);
      expect(state.calls).toHaveLength(0);
      await ageCheck(6 * 60 * 1000);
      await get(PAGE);
      expect(checks()).toHaveLength(1);
      await get(PAGE);
      expect(checks()).toHaveLength(1);
    });

    it.each([
      ["invalid-key", () => state.keys.clear(), "https://flux.reportei.com/company/edit/api"],
      [
        "missing-permission",
        () => Object.assign(state.errors, { "*": 403 }),
        "https://flux.reportei.com/company/edit/api",
      ],
      [
        "plan-required",
        () => Object.assign(state.errors, { "*": 402 }),
        "https://flux.reportei.com",
      ],
      [
        "account-expired",
        () => Object.assign(state.accounts[0] ?? {}, { status: "expired" }),
        "https://flux.reportei.com",
      ],
      ["account-missing", () => state.accounts.splice(0), "https://flux.reportei.com"],
    ] as const)(
      "%s: avisa na tela e no Início do dono, com o link do integrador",
      async (problem, breakIt, link) => {
        breakIt();
        await ageCheck(6 * 60 * 1000);
        for (const url of [PAGE, "/painel"]) {
          const { body } = await get(url);
          const alert = body.match(/data-social-problem="([^"]+)".*?<\/div>/s);
          expect(alert?.[1], url).toBe(problem);
          expect(alert?.[0]).toContain(`href="${link}"`);
        }
        const assistant = await loginWithLink(app, mailer, users.assistant.email);
        expect((await get("/painel", assistant)).body).not.toContain("data-social-problem");

        // Resolvido no integrador, o aviso some na conferência seguinte.
        integrator.reset();
        await post(`${PAGE}/verificar`);
        expect((await get(PAGE)).body).not.toContain("data-social-problem");
      },
    );

    it.each(["/projects", "/posts", "/media/0"])(
      "permissão perdida em %s vira aviso, mesmo com a lista de contas no ar",
      async (path) => {
        state.errors = { [path]: 403 };
        await post(`${PAGE}/verificar`);
        expect((await stored()).problem).toBe("missing-permission");
        // Escolher a conta de novo não apaga o aviso.
        await post(ACCOUNT, { conta: "88104" });
        expect((await stored()).problem).toBe("missing-permission");
        expect((await get("/painel")).body).toContain('data-social-problem="missing-permission"');
      },
    );

    it("integrador fora do ar não muda a situação", async () => {
      state.down = true;
      const response = await post(`${PAGE}/verificar`);
      expect(response.headers.location).toBe(`${PAGE}?aviso=sem-resposta`);
      const { body } = await get(PAGE);
      expect(body).toContain('data-social-state="on"');
      expect(body).toContain("data-social-unavailable");
      expect(body).not.toContain("data-social-problem");
    });

    it("desligar no meio de uma conferência não recria a ligação", async () => {
      state.onCall = async () => {
        await db.delete(appSettings).where(eq(appSettings.key, SOCIAL_CONNECTION_KEY));
      };
      await post(`${PAGE}/verificar`);
      expect(checks()).toHaveLength(1);
      expect(await stored()).toBeNull();
    });

    it("AUTH_SECRET trocado: pede a chave de novo, sem chamar o integrador", async () => {
      const value = JSON.stringify({ ...(await stored()), key: "v2.AAAA.AAAA.AAAA" });
      await db.update(appSettings).set({ value }).where(eq(appSettings.key, SOCIAL_CONNECTION_KEY));
      await ageCheck(CHECK_DAILY_MS);
      expect((await get(PAGE)).body).toContain('data-social-problem="unreadable-key"');
      expect((await get(ACCOUNT)).statusCode).toBe(200);
      expect(state.calls).toHaveLength(0);
    });
  });

  describe("trocar e desligar", () => {
    beforeEach(connect);

    it("a chave nova substitui a anterior e mantém o Instagram que ela alcança", async () => {
      state.keys.add(OTHER_KEY);
      const response = await post(CONNECT, { chave: OTHER_KEY });
      expect(response.headers.location).toBe(`${PAGE}?aviso=chave-trocada`);
      const saved = await stored();
      expect(decryptSecret(saved.key, config.AUTH_SECRET)).toBe(OTHER_KEY);
      expect(saved.account.id).toBe("88104");
    });

    it("se a chave nova não alcança o Instagram, pede outra escolha", async () => {
      state.accounts = [{ id: 99, name: "novo.exemplo" }];
      const response = await post(CONNECT, { chave: KEY });
      expect(response.headers.location).toBe(`${ACCOUNT}?aviso=chave-trocada`);
      expect((await stored()).account).toBeNull();
    });

    it("chave nova recusada mantém a ligação atual", async () => {
      const before = await stored();
      expect((await post(CONNECT, { chave: OTHER_KEY })).statusCode).toBe(422);
      expect(await stored()).toEqual(before);
    });

    it("desligar apaga a chave da instalação", async () => {
      const page = await get(`${PAGE}/desligar`);
      expect(page.body).toContain("A chave é apagada deste site");
      const response = await post(`${PAGE}/desligar`);
      expect(response.headers.location).toBe(`${PAGE}?aviso=desligado`);
      expect(await stored()).toBeNull();
      expect((await get(`${PAGE}?aviso=desligado`)).body).toContain("Revogue-a também");
      expect(state.calls).toHaveLength(0);
    });
  });
});

describe("conferência diária", async () => {
  const integrator = fakeIntegrator();
  const { app, db, mailer } = await createTestApp(
    { AUTH_SECRET: SECRET },
    { safeFetch: integrator.safeFetch as never },
  );
  afterAll(() => app.close());

  it("um acesso ao painel confere a ligação depois da resposta", async () => {
    integrator.reset();
    await resetAuthData(db);
    const at = new Date(Date.now() - CHECK_DAILY_MS).toISOString();
    await db.insert(appSettings).values({
      key: SOCIAL_CONNECTION_KEY,
      value: JSON.stringify({
        integrator: "reportei-flux",
        key: encryptSecret(KEY, SECRET),
        connectedAt: at,
        account: { id: "88104", name: "imobiliariaexemplo", project: { id: "1", name: "" } },
        checkedAt: at,
        attemptAt: at,
        problem: null,
      }),
    });
    integrator.state.accounts = [];
    const users = await seedUsers(db);
    const jar = await loginWithLink(app, mailer, users.owner.email);
    await browse(app, jar, { url: "/painel" });
    await app.backgroundTasks.settled();
    const lists = integrator.state.calls.filter(({ url }) => url.searchParams.has("page"));
    expect(lists).toHaveLength(1);
    expect((await browse(app, jar, { url: "/painel" })).body).toContain("account-missing");
  });
});

describe("lista de integradores (ADR-028 §2)", () => {
  const integrators = createIntegrators({
    safeFetch: async () => null,
    safePost: async () => ({ status: 500, document: null }),
    production: false,
  });

  it("está em ordem alfabética, com id único e links https sem parâmetros de afiliado", () => {
    const names = integrators.map(({ name }) => name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "pt-BR")));
    expect(new Set(integrators.map(({ id }) => id)).size).toBe(integrators.length);
    for (const { links, steps } of integrators) {
      const urls = [...Object.values(links), ...steps.flatMap(({ link }) => link?.href ?? [])];
      for (const href of urls) {
        const url = new URL(href);
        expect(url.protocol).toBe("https:");
        expect(url.search).toBe("");
      }
    }
  });
});
