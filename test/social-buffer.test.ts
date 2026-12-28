import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { decryptSecret } from "../src/auth/email-settings.js";
import { appSettings } from "../src/db/schema.js";
import { createStorage } from "../src/media/storage.js";
import { exportEntries } from "../src/portability/export.js";
import { SOCIAL_CONNECTION_KEY } from "../src/social/connection.js";
import {
  BUFFER_API,
  BUFFER_UPLOADS,
  createBuffer,
} from "../src/social/integrators/buffer/index.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { BUFFER_KEY, fakeBuffer } from "./buffer-helpers.js";
import { listedIntegrators } from "./cited-integrators.js";
import { createTestApp, resetAuthData } from "./helpers.js";

/** Ligação ao Buffer (#469), com o serviço simulado no lugar de safePostJson. */

const PAGE = "/painel/redes-sociais";
const CONNECT = `${PAGE}/ligar/buffer`;
const ACCOUNT = `${PAGE}/conta`;
const OTHER_KEY = "OutraChaveFicticiaDoBuffer_9876543210";
const SECRET = "test-secret-0123456789abcdef0123456789";

describe("Buffer na tela Redes sociais", async () => {
  const buffer = fakeBuffer();
  const { state } = buffer;
  let log = "";
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      log += String(chunk);
      done();
    },
  });
  const { app, db, mailer, config } = await createTestApp(
    { LOG_LEVEL: "info", AUTH_SECRET: SECRET },
    { safePostJson: buffer.safePostJson, logStream },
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
    buffer.reset();
    log = "";
  });

  const get = (url: string, jar = owner) => browse(app, jar, { url });
  let address = 0;
  async function post(url: string, form: Record<string, string> = {}, jar = owner) {
    const _csrf = await csrfToken(app, jar, "/painel/seguranca");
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
    expect((await post(CONNECT, { chave: BUFFER_KEY })).statusCode).toBe(303);
    expect((await post(ACCOUNT, { conta: "canal-exemplo" })).statusCode).toBe(303);
  }

  it("aparece na lista em ordem alfabética, sem nenhum pré-selecionado", async () => {
    const { body } = await get(PAGE);
    const list = body.match(/data-integrators.*?<\/ul>/s)?.[0] ?? "";
    expect(list.indexOf(CONNECT)).toBeGreaterThan(-1);
    expect(list.indexOf(CONNECT)).toBeLessThan(list.indexOf(`${PAGE}/ligar/reportei-flux`));
    expect(body).not.toContain("checked");
    expect(state.calls).toHaveLength(0);
  });

  it("o passo a passo diz as permissões, as restrições e leva aos termos", async () => {
    const { body } = await get(CONNECT);
    const keep = body.match(/data-social-keep.*?<\/ul>/s)?.[0] ?? "";
    for (const name of ["account:read", "posts:read", "posts:write", "assets:write"]) {
      expect(keep).toContain(name);
    }
    expect(body).toContain("comercial ou de criador de conteúdo");
    expect(body).toContain("fora do Brasil");
    expect(body).toContain("no máximo em um ano");
    expect(body).toContain("24 horas");
    expect(body).toContain('href="https://buffer.com/legal"');
    expect(body).toContain('href="https://buffer.com/legal#privacy-policy"');
    // O link do guia acompanha a citação do serviço (ADR-029).
    const guide = listedIntegrators.find(({ id }) => id === "buffer")?.guide;
    expect(body.match(/data-social-guide.*?href="([^"]+)"/s)?.[1]).toBe(guide);
    // Sem outro integrador ligado, não há o que trocar.
    expect(body).not.toContain("data-social-switch");
    expect(state.calls).toHaveLength(0);
  });

  it.each(["assistant", "broker"] as const)("%s não vê nem usa a ligação", async (role) => {
    const email = role === "broker" ? (await seedBroker(db)).email : users.assistant.email;
    const jar = await loginWithLink(app, mailer, email);
    expect((await get(CONNECT, jar)).statusCode).toBe(403);
    expect((await post(CONNECT, { chave: BUFFER_KEY }, jar)).statusCode).toBe(403);
    expect(state.calls).toHaveLength(0);
    expect(await stored()).toBeNull();
  });

  it("confere a chave só com consultas, no endereço fixo, e a guarda cifrada", async () => {
    const response = await post(CONNECT, { chave: `  ${BUFFER_KEY}\n` });
    expect(response.headers.location).toBe(`${ACCOUNT}?aviso=chave-salva`);
    const saved = await stored();
    expect(saved).toMatchObject({ integrator: "buffer", account: null, problem: null });
    expect(JSON.stringify(saved)).not.toContain(BUFFER_KEY);
    expect(decryptSecret(saved.key, config.AUTH_SECRET)).toBe(BUFFER_KEY);
    expect(state.calls.length).toBeGreaterThan(0);
    for (const call of state.calls) {
      expect(call.address).toBe(BUFFER_API);
      expect(call.query).toMatch(/^query/);
      expect(call.query).not.toContain(BUFFER_KEY);
      expect(call.options.headers?.authorization).toBe(`Bearer ${BUFFER_KEY}`);
    }
  });

  it.each([
    ["chave recusada", () => state.keys.clear(), "recusou a chave"],
    [
      "sem ler as postagens",
      () => Object.assign(state.errors, { posts: { status: 200, code: "FORBIDDEN" } }),
      "posts:read",
    ],
    [
      "sem ler a conta",
      () => Object.assign(state.errors, { account: { status: 403, code: "FORBIDDEN" } }),
      "account:read",
    ],
    [
      "limite de pedidos",
      () => Object.assign(state.errors, { account: { status: 429, code: "RATE_LIMIT_EXCEEDED" } }),
      "O limite de pedidos do seu plano",
    ],
    ["serviço fora do ar", () => Object.assign(state, { down: true }), "não respondeu"],
  ] as const)("%s: nada é salvo", async (_name, breakIt, message) => {
    breakIt();
    const response = await post(CONNECT, { chave: BUFFER_KEY });
    expect(response.statusCode).toBe(422);
    expect(response.body).toContain(message);
    expect(response.body).not.toContain(BUFFER_KEY);
    expect(await stored()).toBeNull();
  });

  it("avisa que a conta pessoal não serve e não deixa escolhê-la", async () => {
    state.channels = [
      { id: "canal-pessoal", name: "pessoa.exemplo", type: "profile" },
      { id: "canal-bloqueado", name: "bloqueado.exemplo", isLocked: true },
      { id: "canal-desligado", name: "antigo.exemplo", isDisconnected: true },
      { id: "canal-criador", name: "criador.exemplo", type: "creator" },
      { id: "canal-outro", name: "Página Exemplo", service: "facebook" },
    ];
    await post(CONNECT, { chave: BUFFER_KEY });
    const { body } = await get(ACCOUNT);
    expect(body).not.toContain("Página Exemplo");
    for (const id of ["canal-pessoal", "canal-bloqueado", "canal-desligado"]) {
      expect(body, id).toMatch(new RegExp(`value="${id}"[^>]*disabled`));
    }
    expect(body).toContain('data-account-unusable="personal"');
    expect(body).toContain("só a conta profissional posta sozinha");
    expect(body).toContain('data-account-unusable="locked"');
    // A única que serve já vem marcada.
    expect(body).toMatch(/value="canal-criador"[^>]*checked/);

    for (const [conta, message] of [
      ["canal-pessoal", "conta pessoal"],
      ["canal-bloqueado", "bloqueado"],
      ["canal-desligado", "perdeu a autorização"],
    ] as const) {
      const response = await post(ACCOUNT, { conta });
      expect(response.statusCode, conta).toBe(400);
      expect(response.body).toContain(message);
    }
    expect((await stored()).account).toBeNull();

    await post(ACCOUNT, { conta: "canal-criador" });
    expect((await stored()).account).toEqual({
      id: "canal-criador",
      name: "criador.exemplo",
      project: { id: "org-exemplo", name: "" },
    });
  });

  it.each([
    ["account-personal", { type: "profile" }, "conta pessoal"],
    ["account-locked", { isLocked: true }, "bloqueado"],
    ["account-expired", { isDisconnected: true }, "perdeu a autorização"],
  ] as const)("%s: o Instagram escolhido vira aviso", async (problem, change, message) => {
    await connect();
    Object.assign(state.channels[0] ?? {}, change);
    await post(`${PAGE}/verificar`);
    for (const url of [PAGE, "/painel"]) {
      const { body } = await get(url);
      expect(body, url).toContain(`data-social-problem="${problem}"`);
      expect(body).toContain(message);
    }
  });

  it("a chave não aparece em nenhuma tela, no log nem na exportação", async () => {
    await connect();
    state.keys.clear();
    await post(CONNECT, { chave: OTHER_KEY });
    await post(`${PAGE}/verificar`);
    const cipher = (await stored()).key;
    const secrets = [BUFFER_KEY, OTHER_KEY, cipher];
    for (const url of [PAGE, CONNECT, ACCOUNT, `${PAGE}/desligar`, "/painel", "/painel/dados"]) {
      const { body } = await get(url);
      for (const secret of secrets) expect(body, url).not.toContain(secret);
    }
    let exported = "";
    for await (const { data } of exportEntries(db, createStorage(config))) {
      exported += Buffer.from(data as Buffer).toString("utf8");
    }
    expect(log).toContain("redes sociais");
    for (const secret of secrets) {
      expect(log).not.toContain(secret);
      expect(exported).not.toContain(secret);
    }
  });
});

describe("adaptador do Buffer", () => {
  const buffer = fakeBuffer();
  const adapter = createBuffer({
    safeFetch: async () => null,
    safePost: buffer.safePostJson,
    production: false,
  });
  beforeEach(() => {
    buffer.reset();
  });

  it("lê as contas de cada organização e só então diz de qual é cada uma", async () => {
    buffer.state.organizations.push({ id: "org-outra", name: "Outra Exemplo" });
    const accounts = await adapter.listAccounts(BUFFER_KEY);
    expect(accounts.map(({ project }) => project)).toEqual([
      { id: "org-exemplo", name: "Imobiliária Exemplo" },
    ]);
    const asked = buffer.state.calls.flatMap(({ variables }) => variables.organization ?? []);
    expect(asked).toEqual(["org-exemplo", "org-outra"]);
  });

  it("conta a legenda como o serviço: UTF-16, com cada quebra de linha valendo 2", () => {
    const length = (text: string) => adapter.captionLength?.(text);
    expect(length("Casa à venda")).toBe(12);
    expect(length("a\nb\n\nc")).toBe(9);
    expect(length("🏡")).toBe(2);
  });

  it("envia a foto no endereço de arquivos, com a organização, e só aceita a que ficou pronta", async () => {
    const photo = {
      projectId: "org-exemplo",
      name: "foto-1.jpg",
      file: Buffer.from("foto fictícia"),
      idempotencyKey: "a",
    };
    expect(await adapter.uploadPhoto(BUFFER_KEY, photo)).toEqual({ id: "foto-1", state: "ready" });
    const [call] = buffer.state.calls;
    expect(call?.address).toBe(BUFFER_UPLOADS);
    expect(call?.body.equals(photo.file)).toBe(true);
    const metadata = call?.options.headers?.["upload-metadata"] ?? "";
    const values = metadata
      .split(",")
      .map((pair) => Buffer.from(pair.split(" ")[1] ?? "", "base64").toString());
    expect(values).toEqual(["foto-1.jpg", "org-exemplo"]);

    for (const [status, expected] of [
      [401, "invalid-key"],
      [403, "missing-permission"],
      [429, "limit-reached"],
      [500, "unavailable"],
    ] as const) {
      buffer.state.fail = () => status;
      await expect(adapter.uploadPhoto(BUFFER_KEY, photo)).rejects.toMatchObject({
        code: expected,
      });
    }
    buffer.state.fail = () => 422;
    expect((await adapter.uploadPhoto(BUFFER_KEY, photo)).state).toBe("failed");
  });
});
