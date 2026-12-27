import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { eq, like } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../src/db/client.js";
import { appSettings, users as usersTable } from "../src/db/schema.js";
import { ZipReader } from "../src/portability/zip.js";
import { TASKS_REFUSALS_PER_MINUTE } from "../src/routes/tasks.js";
import { callTasks } from "../src/tasks/caller.js";
import { TASK_STATE_KEYS, TASKS, TASKS_LAST_CALL_SETTING } from "../src/tasks/model.js";
import { TaskRegistry } from "../src/tasks/registry.js";
import {
  createTaskGuard,
  failureCode,
  readTaskStates,
  TASK_BUSY_RETRY_MS,
  TASK_LEASE_MS,
} from "../src/tasks/runs.js";
import { generateTriggerKey, readTrigger, TASKS_KEY_SETTING } from "../src/tasks/trigger-key.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  nextAddress,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, TEST_BASE_URL } from "./helpers.js";

/** Disparo externo das tarefas periódicas (#502). */

const RUN = "/tarefas/executar";
const PAGE = "/painel/tarefas";
/** Segunda-feira às 9h de Brasília: o resumo semanal está na hora. */
const MONDAY = new Date("2026-12-07T12:00:00Z");
const MINUTE = 60_000;
const KEY_IN_PAGE = /imobiliaria_aberta_tarefas_[A-Za-z0-9_-]{43}/;

type App = Awaited<ReturnType<typeof createTestApp>>["app"];

function call(app: App, key?: string, options: { ip?: string; headers?: object } = {}) {
  return app.inject({
    method: "POST",
    url: RUN,
    remoteAddress: options.ip ?? nextAddress(),
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...options.headers },
  });
}

async function newKey(db: Database, replaces: string | null = null): Promise<string> {
  const key = await generateTriggerKey(db, replaces);
  if (!key) throw new Error("A chave não foi gerada.");
  return key;
}

const settingKeys = async (db: Database, pattern: string) =>
  (await db.select().from(appSettings).where(like(appSettings.key, pattern))).map((row) => row.key);

describe("endereço do disparo externo", async () => {
  let now = MONDAY;
  let log = "";
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      log += String(chunk);
      done();
    },
  });
  const deps = { weeklyDigest: { clock: () => now }, alertDispatch: { clock: () => now } };
  const { app, db, mailer } = await createTestApp({ LOG_LEVEL: "trace" }, { ...deps, logStream });
  // Segundo processo do mesmo site, com o mesmo banco.
  const other = await createTestApp({}, deps);
  let seeded: SeededUsers;
  afterAll(async () => {
    await app.close();
    await other.app.close();
  });

  const digests = () =>
    [...mailer.messages, ...other.mailer.messages].filter(({ subject }) =>
      subject.startsWith("Sua semana"),
    );

  beforeEach(async () => {
    for (const site of [app, other.app]) {
      await Promise.all([site.weeklyDigest?.idle(), site.alertDispatcher?.idle()]);
    }
    await resetCatalogData(db);
    await resetAuthData(db);
    seeded = await seedUsers(db);
    await db.update(usersTable).set({ createdAt: new Date("2026-01-05T12:00:00Z") });
    mailer.messages.length = 0;
    other.mailer.messages.length = 0;
    log = "";
    // Cada teste numa semana nova, para os portões em memória não segurarem a rodada.
    now = new Date(now.getTime() + 7 * 24 * 60 * MINUTE);
  });

  it("sem chave gerada, responde 404 e o site funciona como hoje", async () => {
    const response = await call(app, `imobiliaria_aberta_tarefas_${"a".repeat(43)}`);
    expect(response.statusCode).toBe(404);
    expect(response.body).toBe("");
    expect(await settingKeys(db, "tasks.last_call")).toEqual([]);
    // A tarefa ainda roda pelo acesso.
    await app.weeklyDigest?.idle();
    expect((await app.inject({ url: "/robots.txt" })).statusCode).toBe(200);
    await app.weeklyDigest?.idle();
    expect(digests()).toHaveLength(1);
  });

  it("chave errada, malformada ou ausente responde igual a chave inexistente", async () => {
    const wrong = `imobiliaria_aberta_tarefas_${"a".repeat(43)}`;
    const shape = ({ statusCode, body, headers }: Awaited<ReturnType<typeof call>>) => {
      const { date: _, ...rest } = headers;
      return { statusCode, body, headers: rest };
    };
    const without = shape(await call(app, wrong));
    const key = await newKey(db);
    for (const given of [wrong, undefined, "x", `${key}a`, key.slice(0, -1)]) {
      expect(shape(await call(app, given))).toEqual(without);
    }
    // Fora do Authorization, a chave não vale.
    expect((await app.inject({ method: "POST", url: `${RUN}?chave=${key}` })).statusCode).toBe(404);
    expect((await app.inject({ url: RUN })).statusCode).toBe(404);
    expect(await settingKeys(db, "tasks.last_call")).toEqual([]);
  });

  it("com a chave, executa o que está na hora e só diz se rodou", async () => {
    const key = await newKey(db);
    const response = await call(app, key);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ran: true });
    expect(response.headers["cache-control"]).toBe("no-store");
    // A resposta esperou as tarefas.
    expect(digests()).toHaveLength(1);
    const states = await readTaskStates(db, app.tasks.ids);
    expect(states.get("weekly-digest")).toMatchObject({ ok: true, claim: null, failedAt: null });
    expect(states.get("alerts")).toMatchObject({ ok: true });
    expect((await readTrigger(db))?.lastCallAt).toBeInstanceOf(Date);
  });

  it("aceita o corpo que o agendador mandar, inclusive JSON vazio", async () => {
    const key = await newKey(db);
    for (const type of ["application/json", "application/x-www-form-urlencoded", "text/plain"]) {
      const response = await call(app, key, { headers: { "content-type": type } });
      expect(response.statusCode, type).toBe(200);
    }
  });

  it("disparos e acessos ao mesmo tempo, em dois processos, não repetem a tarefa", async () => {
    const key = await newKey(db);
    const responses = await Promise.all([
      call(app, key),
      call(app, key),
      call(other.app, key),
      call(other.app, key),
      app.inject({ url: "/robots.txt" }),
      other.app.inject({ url: "/robots.txt" }),
    ]);
    expect(responses.map(({ statusCode }) => statusCode)).toEqual([200, 200, 200, 200, 200, 200]);
    await Promise.all([app.weeklyDigest?.idle(), other.app.weeklyDigest?.idle()]);
    expect(digests()).toHaveLength(1);
  });

  it("limita as recusas por IP sem gastar o limite de quem tem a chave", async () => {
    const key = await newKey(db);
    const ip = "203.0.113.77";
    const statuses: number[] = [];
    for (let i = 0; i <= TASKS_REFUSALS_PER_MINUTE; i++) {
      const wrong = `imobiliaria_aberta_tarefas_${String(i).padStart(43, "0")}`;
      statuses.push((await call(app, wrong, { ip })).statusCode);
    }
    expect(statuses.slice(0, -1).every((status) => status === 404)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    expect((await call(app, key, { ip })).statusCode).toBe(200);
  });

  it("uma tarefa que falha não impede as outras, e a resposta não conta", async () => {
    const key = await newKey(db);
    const send = vi
      .spyOn(mailer, "send")
      .mockRejectedValue(Object.assign(new Error("para dona@exemplo.test"), { code: "EAUTH" }));
    try {
      const response = await call(app, key);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ ran: true });
    } finally {
      send.mockRestore();
    }
    const states = await readTaskStates(db, app.tasks.ids);
    expect(states.get("weekly-digest")).toMatchObject({ ok: false, failure: "EAUTH" });
    expect(states.get("alerts")).toMatchObject({ ok: true });

    const owner = await loginWithLink(app, mailer, seeded.owner.email);
    const page = (await browse(app, owner, { url: PAGE })).body;
    expect(page).toMatch(/data-task="weekly-digest" data-ok="false"/);
    expect(page).toContain("código EAUTH");
    expect(page).toMatch(/data-task="alerts" data-ok="true"/);
    expect(page).not.toContain("para dona@exemplo.test");
  });

  it("a chave não aparece no log, no banco nem na exportação", async () => {
    const key = await newKey(db);
    await call(app, key);
    await app.inject({ method: "POST", url: `${RUN}?chave=${key}` });
    expect(log).toContain(RUN);
    expect(log).not.toContain(key);
    const rows = await db.select().from(appSettings).where(like(appSettings.key, "tasks.%"));
    const hash = JSON.parse(rows.find((row) => row.key === TASKS_KEY_SETTING)?.value ?? "{}").hash;
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(key);

    const owner = await loginWithLink(app, mailer, seeded.owner.email);
    const response = await browse(app, owner, { url: "/painel/dados/exportar" });
    expect(response.statusCode).toBe(200);
    const file = join(mkdtempSync(join(tmpdir(), "tarefas-")), "dados.zip");
    writeFileSync(file, response.rawPayload);
    const zip = await ZipReader.open(file);
    try {
      let text = "";
      for (const name of zip.entries.keys()) text += String(await zip.read(name, 1e7));
      expect(text).toContain("imobiliaria-aberta/site-export");
      for (const secret of [key, hash, "tasks."]) expect(text).not.toContain(secret);
    } finally {
      await zip.close();
    }
  });
});

describe("tela Tarefas agendadas", async () => {
  // Sem o resumo semanal: o e-mail dele também tem link, e o teste lê o último link enviado.
  const { app, db, mailer } = await createTestApp({}, { alertDispatch: { clock: () => MONDAY } });
  let seeded: SeededUsers;
  let owner: CookieJar;
  afterAll(() => app.close());
  beforeEach(async () => {
    await app.alertDispatcher?.idle();
    await resetAuthData(db);
    seeded = await seedUsers(db);
    owner = await loginWithLink(app, mailer, seeded.owner.email);
    await app.alertDispatcher?.idle();
  });
  const get = async (url = PAGE) => browse(app, owner, { url });
  const post = async (url: string, jar = owner) =>
    browse(app, jar, {
      method: "POST",
      url,
      form: { _csrf: await csrfToken(app, jar, "/painel/seguranca") },
    });

  it("é só do dono", async () => {
    const broker = await seedBroker(db);
    const jar = await loginWithLink(app, mailer, broker.email);
    const assistant = await loginWithLink(app, mailer, seeded.assistant.email);
    for (const session of [jar, assistant]) {
      expect((await browse(app, session, { url: PAGE })).statusCode).toBe(403);
      for (const url of [`${PAGE}/chave`, `${PAGE}/desligar`]) {
        expect((await post(url, session)).statusCode, url).toBe(403);
      }
    }
    expect(await readTrigger(db)).toBeNull();
  });

  it("mostra a chave uma única vez, e reenviar o formulário não a troca", async () => {
    expect((await get()).body).toContain('data-trigger="off"');
    const created = await post(`${PAGE}/chave`);
    expect(created.statusCode).toBe(200);
    const key = KEY_IN_PAGE.exec(created.body)?.[0] ?? "";
    expect(created.body).toContain(`${TEST_BASE_URL}${RUN}`);
    expect(created.body).not.toContain("SUA-CHAVE");
    expect((await get()).body).toContain("SUA-CHAVE");
    expect((await call(app, key)).statusCode).toBe(200);

    const again = await post(`${PAGE}/chave`);
    expect(again.headers.location).toBe(`${PAGE}?aviso=mudou`);
    const page = (await get()).body;
    expect(page).not.toMatch(KEY_IN_PAGE);
    expect(page).toContain('data-trigger="on"');
    expect((await call(app, key)).statusCode).toBe(200);
  });

  it("troca a chave: a anterior para na hora", async () => {
    const old = await newKey(db);
    await call(app, old);
    const id = (await readTrigger(db))?.id ?? "";
    expect((await get(`${PAGE}/chave/${id}/trocar`)).body).toContain("Trocar a chave?");
    const replaced = await post(`${PAGE}/chave/${id}/trocar`);
    const key = KEY_IN_PAGE.exec(replaced.body)?.[0] ?? "";
    expect(key).not.toBe(old);
    // O último disparo era da chave anterior.
    expect((await readTrigger(db))?.lastCallAt).toBeNull();
    expect((await call(app, old)).statusCode).toBe(404);
    expect((await call(app, key)).statusCode).toBe(200);
    // O mesmo formulário de novo não gera outra.
    expect((await post(`${PAGE}/chave/${id}/trocar`)).headers.location).toBe(`${PAGE}?aviso=mudou`);
    expect((await call(app, key)).statusCode).toBe(200);
  });

  it("desliga: o endereço volta a responder 404", async () => {
    const key = await newKey(db);
    await call(app, key);
    expect((await get(`${PAGE}/desligar`)).body).toContain("Desligar o disparo externo?");
    expect((await post(`${PAGE}/desligar`)).headers.location).toBe(`${PAGE}?aviso=desligado`);
    expect((await call(app, key)).statusCode).toBe(404);
    expect(await settingKeys(db, "tasks.key")).toEqual([]);
    expect(await settingKeys(db, "tasks.last_call")).toEqual([]);
  });

  it("uma falha superada some da tela depois de uma semana", async () => {
    const save = async (ok: boolean, days: number) => {
      const at = new Date(Date.now() - days * 24 * 60 * MINUTE).toISOString();
      const state = { startedAt: at, finishedAt: at, ok, failedAt: at, failure: "EAUTH" };
      const value = JSON.stringify(state);
      await db
        .insert(appSettings)
        .values({ key: TASK_STATE_KEYS.alerts, value })
        .onDuplicateKeyUpdate({ set: { value } });
      return (await get()).body.includes("código EAUTH");
    };
    expect(await save(true, 6)).toBe(true);
    expect(await save(true, 8)).toBe(false);
    expect(await save(false, 8)).toBe(true);
  });

  it("avisa quando o disparo parou de chegar", async () => {
    const key = await newKey(db);
    await call(app, key);
    expect((await get()).body).toContain("Funcionando");
    const id = (await readTrigger(db))?.id;
    const ago = async (minutes: number) => {
      const value = JSON.stringify({
        key: id,
        at: new Date(Date.now() - minutes * MINUTE).toISOString(),
      });
      await db
        .update(appSettings)
        .set({ value })
        .where(eq(appSettings.key, TASKS_LAST_CALL_SETTING));
    };
    await ago(55);
    expect((await get()).body).toContain('data-trigger="on"');
    await ago(65);
    const page = (await get()).body;
    expect(page).toContain('data-trigger="late"');
    expect(page).toContain("Parou de chegar");
  });
});

describe("trava das tarefas", async () => {
  const { app, db } = await createTestApp();
  afterAll(() => app.close());
  beforeEach(async () => {
    await db.delete(appSettings).where(like(appSettings.key, "tasks.%"));
  });
  const guard = () => createTaskGuard({ db, log: app.log, id: "alerts" });
  const interval = TASKS.alerts.intervalMs;
  const at = (ms: number) => new Date(MONDAY.getTime() + ms);

  it("só um processo roda, mesmo com os relógios em ordem trocada", async () => {
    let runs = 0;
    const work = async () => {
      runs++;
    };
    await Promise.all([0, 5, -5, 3].map((ms) => guard()(at(ms), work)));
    expect(runs).toBe(1);
    // Depois que a primeira terminou, o intervalo ainda vale para os outros.
    expect(await guard()(at(-10), work)).toEqual(expect.any(Date));
    expect(await guard()(at(interval - 1000), work)).toEqual(expect.any(Date));
    expect(runs).toBe(1);
    expect(await guard()(at(interval + 1000), work)).toBeNull();
    expect(runs).toBe(2);
  });

  it("com algo novo a fazer, dispensa o intervalo, mas não a trava", async () => {
    let release = () => {};
    const slow = guard()(at(0), () => new Promise<void>((resolve) => (release = resolve)));
    await vi.waitFor(async () =>
      expect((await readTaskStates(db, ["alerts"])).get("alerts")?.claim).toBeTruthy(),
    );
    const work = vi.fn(async () => {});
    expect(await guard()(at(1000), work, { force: true })).toEqual(at(1000 + TASK_BUSY_RETRY_MS));
    release();
    expect(await slow).toBeNull();
    expect(await guard()(at(2000), work, { force: true })).toBeNull();
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("um processo encerrado no meio não prende a tarefa para sempre", async () => {
    const dead = {
      startedAt: at(0).toISOString(),
      claim: "processo-encerrado",
      leaseUntil: at(TASK_LEASE_MS).toISOString(),
    };
    await db
      .insert(appSettings)
      .values({ key: TASK_STATE_KEYS.alerts, value: JSON.stringify(dead) });
    const work = vi.fn(async () => {});
    expect(await guard()(at(TASK_LEASE_MS - 1), work, { force: true })).toEqual(expect.any(Date));
    expect(await guard()(at(TASK_LEASE_MS), work, { force: true })).toBeNull();
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("guarda a falha e a mantém depois de uma rodada certa", async () => {
    const boom = Object.assign(new Error("segredo no texto"), { code: "ECONNREFUSED" });
    await expect(guard()(at(0), () => Promise.reject(boom))).rejects.toBe(boom);
    const read = async () => (await readTaskStates(db, ["alerts"])).get("alerts");
    expect(await read()).toMatchObject({ ok: false, failure: "ECONNREFUSED", claim: null });
    await guard()(at(interval), async () => {});
    expect(await read()).toMatchObject({
      ok: true,
      failure: "ECONNREFUSED",
      failedAt: expect.any(String),
    });
    expect(failureCode(new Error("texto livre"))).toBe("Error");
    expect(failureCode("select * from users")).toBe("erro");
    expect(failureCode(null)).toBe("erro");
  });
});

describe("registro das tarefas", async () => {
  const { app } = await createTestApp();
  afterAll(() => app.close());

  it("uma tarefa que quebra ao começar não impede as outras", async () => {
    const registry = new TaskRegistry(app.log);
    const trigger = vi.fn();
    registry.register({
      id: "alerts",
      trigger: () => {
        throw new Error("falha");
      },
      idle: () => Promise.reject(new Error("falha")),
    });
    registry.register({ id: "retention", trigger, idle: async () => {} });
    expect(await registry.call()).toBe(true);
    expect(trigger).toHaveBeenCalledTimes(1);
    expect(() => registry.register({ id: "alerts", trigger, idle: async () => {} })).toThrow();
  });

  it("não espera para sempre, e recusa outro disparo até o primeiro acabar", async () => {
    const registry = new TaskRegistry(app.log, 20);
    let finish = () => {};
    const running = new Promise<void>((resolve) => (finish = resolve));
    registry.register({ id: "alerts", trigger: () => {}, idle: () => running });
    expect(await registry.call()).toBe(true);
    expect(await registry.call()).toBe(false);
    finish();
    await vi.waitFor(async () => expect(await registry.call()).toBe(true));
  });
});

describe("agendador da instalação por Docker", () => {
  const key = `imobiliaria_aberta_tarefas_${"b".repeat(43)}`;
  const answer = (status: number) => vi.fn(async () => new Response(null, { status }));

  it("chama o endereço com a chave no cabeçalho e nunca a escreve", async () => {
    const ok = answer(200);
    const messages = [await callTasks("http://app:3000/tarefas/executar", key, ok as never)];
    expect(ok).toHaveBeenCalledWith(
      "http://app:3000/tarefas/executar",
      expect.objectContaining({ method: "POST", headers: { authorization: `Bearer ${key}` } }),
    );
    messages.push(await callTasks("http://app:3000/x", key, answer(404) as never));
    messages.push(await callTasks("http://app:3000/x", key, answer(503) as never));
    const down = vi.fn(async () => Promise.reject(new TypeError(`falha com ${key}`)));
    messages.push(await callTasks("http://app:3000/x", key, down as never));
    expect(messages[0]).toContain("aceito");
    expect(messages[1]).toContain("TASKS_KEY");
    expect(messages[2]).toContain("503");
    expect(messages.join("\n")).not.toContain(key);
  });
});
