import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { asc, eq } from "drizzle-orm";
import jpeg from "jpeg-js";
import { Value } from "typebox/value";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createListing, findProperty, findPublicListing } from "../src/catalog/catalog.js";
import { addPhotos } from "../src/catalog/photos.js";
import { appSettings, socialPosts } from "../src/db/schema.js";
import type { NoticeTimers } from "../src/marketplace/notices.js";
import { sanitizeImage } from "../src/media/images.js";
import { createStorage } from "../src/media/storage.js";
import {
  SafeFetchError,
  type SafeFetchOptions,
  safeFetchJson,
  safePostJson,
} from "../src/net/safe-fetch.js";
import { SOCIAL_CONNECTION_KEY } from "../src/social/connection.js";
import { run as runVerifier } from "../src/social/integrators/compatible/cli.js";
import {
  INTEGRATOR_DOCUMENTS,
  type IntegratorDocument,
  integratorJsonSchema,
  integratorSchemaFile,
  PHOTO_STATES,
  POST_STATES,
  SERVICE_DOCUMENT_PATH,
} from "../src/social/integrators/compatible/contract.js";
import {
  checkServiceDocument,
  serviceId,
  serviceOrigin,
  storedService,
} from "../src/social/integrators/compatible/service.js";
import { renderReport, verifyService } from "../src/social/integrators/compatible/verify.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import {
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  TEST_BASE_URL,
} from "./helpers.js";

/**
 * Outro serviço compatível (ADR-028 §8, #466): o contrato publicado, a ligação
 * pelo endereço e a postagem. O serviço do outro lado é o de exemplo do guia
 * (docs/api/social-integrator/examples/service.mjs), escrito só a partir da
 * especificação: não importa nada de src/. Tudo aqui é fictício.
 */

const DIR = new URL("../docs/api/social-integrator/", import.meta.url);
const EXAMPLES = new URL("examples/", DIR);
const readJson = (url: URL) => JSON.parse(readFileSync(url, "utf8"));

const ORIGIN = "https://integrador.exemplo.test";
const OTHER_ORIGIN = "https://outro-integrador.exemplo.test";
const KEY = "chave-ficticia-de-teste-0123456789";
const PANEL = "/painel/redes-sociais";
const SERVICE = `${PANEL}/ligar/outro-servico`;
const AUTHORIZE = `${SERVICE}/autorizar`;
const POSTS = `${PANEL}/postagens`;
const HOUR = 60 * 60 * 1000;

interface ExampleState {
  keys: Map<string, { publish: boolean }>;
  accounts: { id: string; network: string; name: string; active: boolean }[];
  photos: Map<string, unknown>;
  posts: Map<string, unknown>;
  published: { account: string; caption: string; photos: string[] }[];
}
type CreateService = (options: { publicUrl: string; key: string; publishDelayMs?: number }) => {
  server: Server;
  state: ExampleState;
};
const { createExampleService } = (await import(new URL("service.mjs", EXAMPLES).href)) as {
  createExampleService: CreateService;
};

const servers: Server[] = [];
async function listen(server: Server): Promise<string> {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterAll(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

describe("contrato publicado", () => {
  const DOCUMENTS = Object.keys(INTEGRATOR_DOCUMENTS) as IntegratorDocument[];
  const files = readdirSync(EXAMPLES).filter((file) => file.endsWith(".json"));
  /** O documento de cada exemplo é o nome do arquivo, ou o começo dele. */
  const documentOf = (file: string): IntegratorDocument =>
    DOCUMENTS.find((name) => file === `${name}.json`) ??
    DOCUMENTS.filter((name) => file.startsWith(`${name}-`)).at(-1) ??
    "post";

  it.each(DOCUMENTS)("%s está em dia com o código (npm run social-integrator:schema)", (name) => {
    const published = readJson(new URL(integratorSchemaFile(name), DIR));
    expect(published).toEqual(JSON.parse(JSON.stringify(integratorJsonSchema(name))));
  });

  it.each(files)("exemplo %s segue o schema", (file) => {
    const { schema } = INTEGRATOR_DOCUMENTS[documentOf(file)];
    expect([...Value.Errors(schema, readJson(new URL(file, EXAMPLES)))]).toEqual([]);
  });

  it("há exemplo de cada documento e de cada situação, e o guia só mostra os exemplos", () => {
    expect(new Set(files.map(documentOf))).toEqual(new Set(DOCUMENTS));
    const states = files
      .filter((file) => documentOf(file) === "post")
      .map((file) => readJson(new URL(file, EXAMPLES)).state);
    expect(new Set(states)).toEqual(new Set(POST_STATES));
    const guide = readFileSync(new URL("README.md", DIR), "utf8");
    const examples = files.map((file) => readJson(new URL(file, EXAMPLES)));
    const blocks = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((match) =>
      JSON.parse(match[1] ?? ""),
    );
    expect(blocks.length).toBeGreaterThanOrEqual(DOCUMENTS.length);
    for (const block of blocks) expect(examples).toContainEqual(block);
    for (const state of [...PHOTO_STATES, ...POST_STATES]) expect(guide).toContain(`\`${state}\``);
    expect(guide).toContain(SERVICE_DOCUMENT_PATH);
  });

  it("o pedido de publicação é fechado, e as respostas aceitam campo novo", () => {
    const check = (name: IntegratorDocument, value: unknown) =>
      Value.Check(INTEGRATOR_DOCUMENTS[name].schema, value);
    const example = (file: string) => readJson(new URL(file, EXAMPLES));
    expect(check("post-request", { ...example("post-request.json"), site: "x" })).toBe(false);
    for (const [name, file] of [
      ["service", "service.json"],
      ["accounts", "accounts.json"],
      ["photo", "photo.json"],
      ["post", "post-published.json"],
    ] as const) {
      expect(check(name, { ...example(file), novo: 1 }), name).toBe(true);
    }
    // Identificador que mudaria o caminho do endereço.
    for (const id of ["..", ".", "a/b", "a?b", "", "x".repeat(101)]) {
      expect(check("photo", { id, state: "ready" }), id).toBe(false);
    }
  });
});

describe("endereço e apresentação", () => {
  it("reduz o que o dono digitou à origem, só com https", () => {
    expect(serviceOrigin(" integrador.exemplo.test/contas?x=1 ")).toBe(ORIGIN);
    expect(serviceOrigin("https://INTEGRADOR.exemplo.test")).toBe(ORIGIN);
    for (const [input, reason] of [
      ["", "address"],
      ["http://integrador.exemplo.test", "not-https"],
      ["ftp://integrador.exemplo.test", "not-https"],
      ["https://dono:senha@integrador.exemplo.test", "address"],
      ["https://", "address"],
    ] as const) {
      expect(serviceOrigin(input), input).toEqual({ reason });
    }
  });

  it("recusa API em outra origem, link que não é https, outra versão e nome disfarçado", () => {
    const document = readJson(new URL("service.json", EXAMPLES));
    expect(checkServiceDocument(document, ORIGIN)).toMatchObject({ origin: ORIGIN });
    for (const [change, reason] of [
      [{ api: "https://outro.exemplo.test/api" }, "origin"],
      [{ api: "https://integrador.exemplo.test.outro.test/api" }, "origin"],
      [{ api: "https://dono:senha@integrador.exemplo.test/api" }, "origin"],
      [{ api: "http://integrador.exemplo.test/api" }, "schema"],
      [{ api: `${ORIGIN}/api?x=1` }, "schema"],
      [{ version: "2" }, "version"],
      [{ name: "Integrador\u202eoãçart" }, "schema"],
      [{ links: { ...document.links, privacy: "javascript:alert(1)" } }, "schema"],
      [{ links: { ...document.links, privacy: undefined } }, "schema"],
    ] as const) {
      expect(checkServiceDocument({ ...document, ...change }, ORIGIN)).toEqual({ reason });
    }
    expect(checkServiceDocument([], ORIGIN)).toEqual({ reason: "schema" });
  });

  it("a API na raiz ou com acento no caminho continua valendo depois de gravada", () => {
    const document = readJson(new URL("service.json", EXAMPLES));
    for (const [api, expected] of [
      [ORIGIN, ORIGIN],
      [`${ORIGIN}/api/..`, ORIGIN],
      [`${ORIGIN}/integração`, `${ORIGIN}/integra%C3%A7%C3%A3o`],
    ] as const) {
      const service = checkServiceDocument({ ...document, api }, ORIGIN);
      expect(service, api).toMatchObject({ api: expected });
      expect(storedService(JSON.parse(JSON.stringify(service))), api).toEqual(service);
    }
    // Cabe no schema como veio, mas não depois de codificado.
    const long = `${ORIGIN}/${"ç".repeat(200)}`;
    expect(checkServiceDocument({ ...document, api: long }, ORIGIN)).toEqual({ reason: "schema" });
  });
});

describe("ligação e postagem por um serviço compatível", async () => {
  const first = createExampleService({ publicUrl: ORIGIN, key: KEY, publishDelayMs: 0 });
  const second = createExampleService({ publicUrl: OTHER_ORIGIN, key: KEY, publishDelayMs: 0 });
  /** Endereço local de cada origem de exemplo. */
  const local = new Map<string, string>();
  let calls: { method: string; path: string; authorization: string | undefined }[] = [];
  /** Perde a resposta de um pedido já atendido. */
  let lose: ((path: string) => boolean) | null = null;
  /** Troca a apresentação do serviço no caminho. */
  let rewrite: ((document: Record<string, unknown>) => unknown) | null = null;

  const doubles = { allowHttp: true, allowPrivateAddresses: true };
  /** Leva as origens de exemplo ao serviço local; o resto passa pelas proteções reais. */
  function route(method: string, address: string, options: SafeFetchOptions) {
    const url = new URL(address);
    calls.push({ method, path: url.pathname, authorization: options.headers?.authorization });
    const target = local.get(url.origin);
    return target
      ? { address: address.replace(url.origin, target), localDoubles: doubles, path: url.pathname }
      : { address, path: url.pathname };
  }
  const safeFetch = async (address: string, options: SafeFetchOptions) => {
    const { path, address: target, ...rest } = route("GET", address, options);
    const document = await safeFetchJson(target, { ...options, ...rest });
    if (lose?.(`GET ${path}`)) throw new SafeFetchError("timeout");
    return path === SERVICE_DOCUMENT_PATH && rewrite
      ? rewrite(document as Record<string, unknown>)
      : document;
  };
  const sendJson = async (address: string, body: Buffer, options: SafeFetchOptions) => {
    const { path, address: target, ...rest } = route("POST", address, options);
    const result = await safePostJson(target, body, { ...options, ...rest });
    if (lose?.(`POST ${path}`)) throw new SafeFetchError("timeout");
    return result;
  };

  let current = Date.now();
  let scheduled: { callback: () => void; at: number } | null = null;
  const timers: NoticeTimers = {
    set(callback, delayMs) {
      scheduled = { callback, at: current + delayMs };
      return scheduled;
    },
    clear(handle) {
      if (scheduled === handle) scheduled = null;
    },
  };
  let log = "";
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      log += String(chunk);
      done();
    },
  });
  const { app, db, mailer, config } = await createTestApp(
    { LOG_LEVEL: "info" },
    {
      safeFetch: safeFetch as never,
      safePostJson: sendJson,
      socialPosts: { clock: () => new Date(current), timers },
      logStream,
    },
  );
  const storage = createStorage(config);
  let users: SeededUsers;
  let owner: CookieJar;

  beforeAll(async () => {
    local.set(ORIGIN, await listen(first.server));
    local.set(OTHER_ORIGIN, await listen(second.server));
  });
  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });
  beforeEach(async () => {
    await idle();
    await resetCatalogData(db);
    await resetAuthData(db);
    mailer.messages.length = 0;
    current = Date.now();
    scheduled = null;
    lose = null;
    rewrite = null;
    first.state.keys.set(KEY, { publish: true });
    first.state.published.length = 0;
    second.state.published.length = 0;
    users = await seedUsers(db);
    owner = await loginWithLink(app, mailer, users.owner.email);
    await idle();
    calls = [];
    log = "";
  });

  async function idle() {
    await app.socialPosts?.idle();
    await app.backgroundTasks.settled();
  }
  const get = async (url: string, jar = owner) => {
    const response = await browse(app, jar, { url });
    await idle();
    return response;
  };
  let ip = 0;
  async function post(url: string, form: Record<string, string> = {}, jar = owner) {
    const _csrf = await csrfToken(app, jar, "/painel/seguranca");
    const remoteAddress = `203.0.113.${++ip % 250}`;
    const response = await browse(app, jar, {
      method: "POST",
      url,
      form: { _csrf, ...form },
      remoteAddress,
    });
    await idle();
    return response;
  }
  async function advance(ms: number) {
    const end = current + ms;
    while (scheduled && scheduled.at <= end) {
      const { callback, at } = scheduled;
      scheduled = null;
      current = Math.max(current, at);
      callback();
      await idle();
    }
    current = end;
  }
  const digestOf = (html: string, name: string) =>
    html.match(new RegExp(`name="${name}" value="([0-9a-f]{64})"`))?.[1] ?? "";
  async function stored() {
    const [row] = await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, SOCIAL_CONNECTION_KEY));
    return row ? JSON.parse(row.value) : null;
  }
  async function authorize(origin = ORIGIN, chave = KEY) {
    const page = await post(SERVICE, { endereco: origin });
    const apresentacao = digestOf(page.body, "apresentacao");
    return post(AUTHORIZE, { endereco: origin, apresentacao, chave });
  }
  async function connect(origin = ORIGIN) {
    expect((await authorize(origin)).statusCode).toBe(303);
    const { state } = origin === ORIGIN ? first : second;
    const account = state.accounts.find((item) => item.active && item.network === "instagram");
    const response = await post(`${PANEL}/conta`, { conta: account?.id ?? "" });
    expect(response.headers.location).toBe(`${PANEL}?aviso=ligado`);
    calls = [];
    return account?.id ?? "";
  }
  /** Imóvel publicado pelo painel, com a postagem à espera do dono. */
  async function pending() {
    const id = await createListing(
      db,
      {
        type: "house",
        title: "Casa Sentinela com quintal",
        description: "Casa térrea.",
        bedrooms: 3,
        bathrooms: 2,
        parkingSpaces: 1,
        builtArea: 120,
        landArea: 300,
        cityCode: 2925303,
        city: "",
        neighborhoodId: await seedNeighborhood(db, "Bairro Exemplo"),
        reference: "Rua Secreta, 100",
        latitude: "-16.450123",
        longitude: "-39.064321",
        locationPrecision: "neighborhood",
      },
      { purpose: "sale", priceCents: 48_000_000 },
    );
    const files = await Promise.all(
      [90, 180].map(async (tone) => {
        const data = Buffer.alloc(400 * 300 * 4, tone);
        const image = await sanitizeImage(jpeg.encode({ width: 400, height: 300, data }, 80).data);
        if (!image.ok) throw new Error("foto de teste inválida");
        return image;
      }),
    );
    expect(await addPhotos(db, storage, id, files)).toBe("added");
    const offerId = (await findProperty(db, id))?.offers[0]?.id ?? "";
    await post(`/painel/imoveis/${id}/ofertas/${offerId}/publicar`);
    const row = (await rows()).at(-1);
    if (!row) throw new Error("sem postagem");
    return { id, postId: row.id };
  }
  const rows = () => db.select().from(socialPosts).orderBy(asc(socialPosts.createdAt));
  async function approve(postId: string, form: Record<string, string> = {}) {
    const { body } = await get(`${POSTS}/${postId}`);
    const tentativa = body.match(/name="tentativa" value="([^"]+)"/)?.[1] ?? "";
    return post(`${POSTS}/${postId}/aprovar`, {
      previa: digestOf(body, "previa"),
      tentativa,
      ...form,
    });
  }

  it("a tela oferece a opção sem indicar serviço nenhum, e abrir não chama ninguém", async () => {
    const page = await get(PANEL);
    expect(page.body).toContain(`href="${SERVICE}"`);
    const form = await get(`${SERVICE}?endereco=${OTHER_ORIGIN}`);
    expect(form.body).toContain('name="endereco"');
    // Um link de terceiro não preenche o endereço.
    expect(form.body).not.toContain(OTHER_ORIGIN);
    expect(form.body).not.toContain("exemplo.test/");
    expect(calls).toHaveLength(0);
  });

  it("antes de ligar, mostra o endereço, o que será enviado e a privacidade", async () => {
    const page = await post(SERVICE, { endereco: "integrador.exemplo.test" });
    expect(page.statusCode).toBe(200);
    expect(page.body).toMatch(
      /data-service-origin[^>]*>\s*https:\/\/integrador\.exemplo\.test\s*</,
    );
    expect(page.body).toContain("não avaliou este serviço");
    expect(page.body).toContain("as fotos do anúncio, a legenda e o link");
    const { links } = (await safeFetchJson(`${local.get(ORIGIN)}${SERVICE_DOCUMENT_PATH}`, {
      production: false,
      localDoubles: doubles,
    })) as { links: Record<string, string> };
    expect(page.body).toContain(`href="${links.privacy}"`);
    expect(page.body).toContain(`href="${links.terms}"`);
    // Só a apresentação foi lida, sem chave, e nada foi gravado.
    expect(calls).toEqual([
      { method: "GET", path: SERVICE_DOCUMENT_PATH, authorization: undefined },
    ]);
    expect(await stored()).toBeNull();
  });

  it("recusa endereço interno, http, serviço que não é compatível e API em outro lugar", async () => {
    for (const [endereco, text] of [
      ["http://integrador.exemplo.test", "precisa usar HTTPS"],
      ["https://127.0.0.1", "rede interna"],
      ["https://[::1]:8443", "rede interna"],
      ["https://169.254.169.254", "rede interna"],
      ["", "Informe o endereço"],
    ] as const) {
      const page = await post(SERVICE, { endereco });
      expect(page.statusCode, endereco).toBe(422);
      expect(page.body, endereco).toContain(text);
      expect(page.body).not.toContain('name="chave"');
    }
    rewrite = (document) => ({ ...document, api: `${OTHER_ORIGIN}/api` });
    expect((await post(SERVICE, { endereco: ORIGIN })).body).toContain("usar outro endereço");
    rewrite = () => ({ ok: true });
    expect((await post(SERVICE, { endereco: ORIGIN })).statusCode).toBe(422);
    expect(await stored()).toBeNull();
  });

  it("não segue redirecionamento", async () => {
    const elsewhere = await listen(
      createServer((_request, response) => {
        response.writeHead(302, { location: `${ORIGIN}${SERVICE_DOCUMENT_PATH}` }).end();
      }),
    );
    local.set("https://desvio.exemplo.test", elsewhere);
    const page = await post(SERVICE, { endereco: "https://desvio.exemplo.test" });
    expect(page.statusCode).toBe(422);
    expect(page.body).toContain("redireciona");
  });

  it("a autorização vale só para a apresentação mostrada", async () => {
    const page = await post(SERVICE, { endereco: ORIGIN });
    const apresentacao = digestOf(page.body, "apresentacao");
    rewrite = (document) => ({
      ...document,
      links: { ...(document.links as object), privacy: "https://outra.exemplo.test/privacidade" },
    });
    calls = [];
    const response = await post(AUTHORIZE, { endereco: ORIGIN, apresentacao, chave: KEY });
    expect(response.statusCode).toBe(409);
    expect(response.body).toContain("https://outra.exemplo.test/privacidade");
    expect(calls.filter((call) => call.authorization)).toHaveLength(0);
    expect(await stored()).toBeNull();
  });

  it("confere a chave, guarda-a cifrada com o serviço e não a mostra", async () => {
    for (const [chave, status] of [
      ["curta", 400],
      ["chave com espaço no meio dela", 400],
      ["chave-errada-0123456789", 422],
    ] as const) {
      expect((await authorize(ORIGIN, chave)).statusCode, chave).toBe(status);
    }
    first.state.keys.set(KEY, { publish: false });
    expect((await authorize()).body).toContain("Falta permissão na chave");
    expect(await stored()).toBeNull();

    first.state.keys.set(KEY, { publish: true });
    const response = await authorize();
    expect(response.headers.location).toBe(`${PANEL}/conta?aviso=chave-salva`);
    const saved = await stored();
    expect(saved).toMatchObject({ integrator: serviceId(ORIGIN), service: { origin: ORIGIN } });
    expect(JSON.stringify(saved)).not.toContain(KEY);
    for (const url of [PANEL, `${PANEL}/conta`, SERVICE]) {
      const { body } = await get(url);
      expect(body, url).not.toContain(KEY);
      expect(body, url).toContain(url === `${PANEL}/conta` ? "Instagram do site" : ORIGIN);
    }
    expect(log).not.toContain(KEY);
  });

  it("só o dono confere e autoriza", async () => {
    const broker = await loginWithLink(app, mailer, (await seedBroker(db)).email);
    calls = [];
    expect((await get(SERVICE, broker)).statusCode).toBe(403);
    for (const url of [SERVICE, AUTHORIZE]) {
      const form = { endereco: ORIGIN, apresentacao: "a".repeat(64), chave: KEY };
      expect((await post(url, form, broker)).statusCode).toBe(403);
      const without = await browse(app, owner, { method: "POST", url, form });
      expect(without.statusCode).toBe(403);
    }
    expect(calls).toHaveLength(0);
  });

  it("um serviço feito só com a especificação recebe e publica a postagem aprovada", async () => {
    const account = await connect();
    const { id, postId } = await pending();
    // Nada sai antes da aprovação.
    expect(calls).toHaveLength(0);
    expect((await approve(postId)).headers.location).toBe(`${POSTS}/${postId}?aviso=aprovada`);
    await advance(HOUR);

    const [row] = await rows();
    expect(row).toMatchObject({
      status: "posted",
      integrator: serviceId(ORIGIN),
      accountId: account,
      failure: null,
    });
    expect(row?.url).toMatch(/^https:\/\/www\.instagram\.com\//);
    expect(first.state.published).toHaveLength(1);
    expect(first.state.published[0]).toMatchObject({ account, caption: row?.caption });
    expect(first.state.published[0]?.photos).toHaveLength(2);
    const listing = await findPublicListing(db, id);
    if (!listing || listing === "gone") throw new Error("sem anúncio");
    expect(row?.caption).toContain("?o=ig");
    for (const secret of ["Rua Secreta", "-16.450123", TEST_BASE_URL.replace("https", "http:")]) {
      expect(row?.caption).not.toContain(secret);
    }
    // Todo pedido foi à origem autorizada, com a chave.
    expect(new Set(calls.map((call) => call.authorization))).toEqual(new Set([`Bearer ${KEY}`]));
    expect(log).not.toContain(KEY);
    expect(log).not.toContain("Casa Sentinela");
  });

  it("resposta perdida não duplica a postagem", async () => {
    await connect();
    const { postId } = await pending();
    let lost = 0;
    lose = (path) => path.startsWith("POST") && lost++ % 2 === 0;
    await approve(postId);
    await advance(6 * HOUR);
    expect(lost).toBeGreaterThan(3);
    expect((await rows())[0]).toMatchObject({ status: "posted" });
    expect(first.state.published).toHaveLength(1);
  });

  it("chave trocada no meio de um reenvio também não duplica", async () => {
    await connect();
    const { postId } = await pending();
    lose = (path) => path.endsWith("/posts");
    await approve(postId);
    expect((await rows())[0]).toMatchObject({ status: "sending", externalId: null });
    const other = "outra-chave-ficticia-9876543210";
    first.state.keys.set(other, { publish: true });
    first.state.keys.delete(KEY);
    // A conta escolhida continua, porque a chave nova a alcança.
    expect((await authorize(ORIGIN, other)).headers.location).toBe(`${PANEL}?aviso=chave-trocada`);
    lose = null;
    await advance(HOUR);
    expect((await rows())[0]).toMatchObject({ status: "posted" });
    expect(first.state.published).toHaveLength(1);
  });

  it("trocar de integrador e desligar não apagam o histórico das postagens", async () => {
    await connect();
    const { id, postId } = await pending();
    await approve(postId);
    await advance(HOUR);
    const [before] = await rows();
    const name = before?.integratorName ?? "";
    expect(name).not.toBe("");

    rewrite = (document) => ({ ...document, name: "Segundo Integrador" });
    await connect(OTHER_ORIGIN);
    expect((await get(PANEL)).body).toContain("Segundo Integrador");
    expect(await rows()).toEqual([before]);
    const shows = async () => {
      const { body } = await get(`${POSTS}/${postId}`);
      expect(body).toContain("Saiu em");
      expect(body).toMatch(new RegExp(`data-post-integrator[^>]*>\\s*${name}\\s*<`));
      expect(body).toContain(`href="${before?.url}"`);
      expect((await get(`/painel/imoveis/${id}`)).body).toContain('data-post-status="posted"');
    };
    await shows();
    await post(`${PANEL}/desligar`);
    expect(await stored()).toBeNull();
    expect(await rows()).toEqual([before]);
    await shows();
  });

  it("a aprovação dada para um serviço não vale para outro", async () => {
    await connect();
    const { postId } = await pending();
    lose = (path) => path.startsWith("POST");
    await approve(postId);
    expect((await rows())[0]).toMatchObject({ status: "sending" });
    lose = null;
    await connect(OTHER_ORIGIN);
    await advance(HOUR);
    const [row] = await rows();
    expect(row).toMatchObject({ status: "pending", failure: "changed", approvedAt: null });
    expect(second.state.published).toHaveLength(0);
    // Com outra aprovação, sai pelo novo.
    await approve(postId);
    await advance(HOUR);
    expect((await rows())[0]).toMatchObject({ status: "posted" });
    expect(second.state.published).toHaveLength(1);
    expect(first.state.published).toHaveLength(0);
  });

  it("liga um serviço com a API na raiz, sem barra dobrada", async () => {
    rewrite = (document) => ({ ...document, api: ORIGIN });
    const response = await authorize();
    // O serviço de exemplo não responde ali: interessa o endereço chamado.
    expect(response.statusCode).toBe(422);
    expect(calls.map((call) => call.path)).toContain("/accounts");
  });

  it("chave revogada no serviço aparece no painel, com o caminho para resolver", async () => {
    await connect();
    first.state.keys.delete(KEY);
    await post(`${PANEL}/verificar`);
    const { body } = await get(PANEL);
    expect(body).toContain('data-social-problem="invalid-key"');
    expect(body).toContain(`href="${SERVICE}"`);
    expect((await get(SERVICE)).body).toContain(`value="${ORIGIN}"`);
  });

  it("ligação gravada com um endereço adulterado não é usada", async () => {
    await connect();
    const saved = await stored();
    const service = { ...saved.service, api: "https://outro.exemplo.test/api" };
    await db
      .update(appSettings)
      .set({ value: JSON.stringify({ ...saved, service }) })
      .where(eq(appSettings.key, SOCIAL_CONNECTION_KEY));
    expect((await get(PANEL)).body).toContain("Escolha o integrador");
    expect(calls).toHaveLength(0);
  });
});

describe("verificador", () => {
  const noWait = { sleep: async () => undefined };
  /** O serviço de exemplo, com um desvio opcional no caminho dos pedidos. */
  async function serve(wrap: (listener: RequestListener) => RequestListener = (same) => same) {
    let listener: RequestListener = (_request, response) => response.end();
    const address = await listen(createServer((request, response) => listener(request, response)));
    const example = createExampleService({ publicUrl: address, key: KEY, publishDelayMs: 0 });
    const [original] = example.server.listeners("request") as RequestListener[];
    if (!original) throw new Error("serviço sem tratamento de pedidos");
    listener = wrap(original);
    return { address, state: example.state };
  }
  const verify = (address: string, publish = true) =>
    verifyService({ address, key: KEY, publish, local: true, ...noWait });
  const problemsOf = async (address: string, id: string) =>
    (await verify(address)).checks.find((check) => check.id === id)?.problems.join("\n");

  it("aprova o serviço de exemplo e publica uma postagem só", async () => {
    const { address, state } = await serve();
    const report = await verify(address);
    expect(report.checks.flatMap((check) => check.problems)).toEqual([]);
    expect(report.result).toBe("approved");
    expect(state.published).toHaveLength(1);
  });

  it("sem --publish, não publica nada e diz que ficou incompleto", async () => {
    const { address, state } = await serve();
    const report = await verify(address, false);
    expect(report.result).toBe("incomplete");
    expect(state.published).toHaveLength(0);
    expect(renderReport(report)).toContain("Postagem: não rodou");
  });

  it("reprova quem duplica, quem não pede a chave e quem perde o registro", async () => {
    const duplicates = await serve((listener) => (request, response) => {
      if (request.headers["idempotency-key"]) request.headers["idempotency-key"] = randomUUID();
      listener(request, response);
    });
    expect(await problemsOf(duplicates.address, "photos")).toContain("criou outra foto");
    expect(await problemsOf(duplicates.address, "post")).toContain("criou outra postagem");

    const open = await serve((listener) => (request, response) => {
      request.headers.authorization = `Bearer ${KEY}`;
      listener(request, response);
    });
    expect(await problemsOf(open.address, "key")).toContain("o contrato pede 401");

    const forgetful = await serve((listener) => (request, response) => {
      if (/\/(posts|photos)\/inexistente-/.test(request.url ?? "")) response.writeHead(500).end();
      else listener(request, response);
    });
    expect(await problemsOf(forgetful.address, "refusals")).toContain("respondeu 500");
  });

  it("fora do modo local, recusa http e endereço interno", async () => {
    const { address } = await serve();
    const options = { key: KEY, publish: false, local: false, ...noWait };
    for (const target of [address, "https://127.0.0.1"]) {
      const report = await verifyService({ ...options, address: target });
      expect(report.result).toBe("failed");
      expect(report.checks.filter((check) => check.status === "skipped")).toHaveLength(5);
    }
  });

  it("o comando lê a chave só do ambiente e não a mostra", async () => {
    const { address } = await serve();
    let output = "";
    const print = (text: string) => {
      output += text;
    };
    expect(await runVerifier([address, "--local"], {}, print)).toBe(2);
    expect(await runVerifier([], { INTEGRATOR_KEY: KEY }, print)).toBe(2);
    expect(await runVerifier([address, "--nada"], { INTEGRATOR_KEY: KEY }, print)).toBe(2);
    output = "";
    expect(await runVerifier([address, "--local", "--json"], { INTEGRATOR_KEY: KEY }, print)).toBe(
      0,
    );
    expect(JSON.parse(output)).toMatchObject({ result: "incomplete", contract: "1" });
    const wrong = "chave-errada-0123456789";
    expect(await runVerifier([address, "--local"], { INTEGRATOR_KEY: wrong }, print)).toBe(1);
    expect(output).not.toContain(KEY);
    expect(output).not.toContain(wrong);
  });
});
