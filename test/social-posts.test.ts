import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { and, desc, eq } from "drizzle-orm";
import jpeg from "jpeg-js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addOffer,
  createListing,
  findProperty,
  findPublicListing,
  setOfferAvailability,
  updateOffer,
  withdrawOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { noConditions } from "../src/catalog/model.js";
import { addPhotos } from "../src/catalog/photos.js";
import { offers, properties, propertyPhotos, socialPosts } from "../src/db/schema.js";
import type { NoticeTimers } from "../src/marketplace/notices.js";
import { sanitizeImage } from "../src/media/images.js";
import { createStorage } from "../src/media/storage.js";
import { SOCIAL_VARIANTS, variantSize } from "../src/media/variants.js";
import {
  SafeFetchError,
  type SafeFetchOptions,
  type SafePostJsonResult,
} from "../src/net/safe-fetch.js";
import { exportEntries } from "../src/portability/export.js";
import { importPackage } from "../src/portability/import.js";
import { createSiteSettings } from "../src/site/settings.js";
import { createSocialConnection, SendRefused } from "../src/social/connection.js";
import { createDelivery } from "../src/social/delivery.js";
import { createCompatibleServices, createIntegrators } from "../src/social/integrators/index.js";
import { POST_STATUSES, RESEND_LIMIT_MS } from "../src/social/model.js";
import { createSocialPosts } from "../src/social/posts.js";
import { frameFor } from "../src/social/preview.js";
import { readTaskStates } from "../src/tasks/runs.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { BUFFER_KEY, BUFFER_LINK, fakeBuffer, isBuffer } from "./buffer-helpers.js";
import {
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  TEST_BASE_URL,
} from "./helpers.js";
import { CapturingPush, FakeDevice } from "./push-helpers.js";

/**
 * Aprovação e envio da postagem (ADR-028, #465), com um integrador simulado que
 * guarda as postagens criadas e responde como a API v1: a mesma chave de
 * idempotência com o mesmo corpo devolve a primeira resposta; com outro corpo,
 * 422. Imóveis, chaves e contas são fictícios.
 */

const PANEL = "/painel/redes-sociais";
const POSTS = `${PANEL}/postagens`;
const KEY = "flux_ChaveFicticiaDeTeste0123456789";
const SECRET = "test-secret-0123456789abcdef0123456789";
const HOUR = 60 * 60 * 1000;
const LINK = "https://www.instagram.com/p/Exemplo123/";

const house: PropertyInput = {
  type: "house",
  title: "Casa Sentinela com quintal",
  description: "Casa térrea.",
  bedrooms: 3,
  bathrooms: 2,
  parkingSpaces: 1,
  builtArea: 120,
  landArea: 300,
  cityCode: 2925303, // Porto Seguro (BA)
  city: "",
  neighborhoodId: null,
  reference: "Rua Secreta, 100",
  latitude: "-16.450123",
  longitude: "-39.064321",
  locationPrecision: "neighborhood",
};

/** Foto fictícia de uma cor só. */
async function photo(width: number, height: number, tone = 120) {
  const data = Buffer.alloc(width * height * 4, tone);
  const image = await sanitizeImage(jpeg.encode({ width, height, data }, 80).data);
  if (!image.ok) throw new Error("foto de teste inválida");
  return image;
}

interface SentPost {
  key: string;
  body: string;
  at: number;
}

/** Relógio e temporizador do teste: `advance` anda no tempo e dispara o que venceu. */
let current = Date.now();
const clock = () => new Date(current);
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

function fakeIntegrator() {
  const initial = () => ({
    /** Todos os envios de foto e de postagem que chegaram, com ou sem resposta. */
    media: [] as { key: string; body: Buffer }[],
    posts: [] as SentPost[],
    /** O que o integrador publicou de verdade. */
    published: [] as { id: number; body: string }[],
    replies: new Map<string, { body: string; result: SafePostJsonResult }>(),
    reads: [] as string[],
    account: { id: 88104, name: "imobiliariaexemplo", project: 3312 },
    /** Decide a falha de um envio: antes de chegar, depois de atendido, ou um status. */
    fail: null as null | ((path: string) => "before" | "after" | number | null),
    onSend: null as null | ((path: string) => Promise<void>),
    keyValid: true,
    mediaStatus: "ready",
    postStatus: "published",
    url: LINK as string | null,
  });
  const state = initial();

  const authorize = (options: SafeFetchOptions) =>
    state.keyValid && options.headers?.authorization === `Bearer ${KEY}`;

  const safeFetch = async (address: string, options: SafeFetchOptions): Promise<unknown> => {
    const path = new URL(address).pathname.replace("/api/v1", "");
    state.reads.push(path);
    const failure = state.fail?.(`GET ${path}`);
    if (failure === "before" || failure === "after") throw new SafeFetchError("timeout");
    if (failure) throw new SafeFetchError("http-error", failure);
    if (!authorize(options)) throw new SafeFetchError("http-error", 401);
    if (path === "/media/0") throw new SafeFetchError("http-error", 404);
    if (path.startsWith("/media/")) return { data: { id: 1, status: state.mediaStatus } };
    if (path === "/integrations") {
      const { id, name, project } = state.account;
      return {
        data: [
          {
            id,
            project: { id: project, name: "Imobiliária Exemplo" },
            network_group: "instagram",
            account: { id: "17840000000000000", name },
            status: "active",
            limits: {
              feed: {
                caption: { max_length: 2200 },
                media: {
                  max: 3,
                  image: { max_size: 8388608, min_aspect_ratio: 0.75, max_aspect_ratio: 1.91 },
                },
              },
            },
          },
        ],
        meta: { last_page: 1 },
      };
    }
    if (path.startsWith("/posts/")) {
      return { data: { status: state.postStatus, published_url: state.url } };
    }
    return { data: [], meta: { last_page: 1 } };
  };

  const safePostJson = async (
    address: string,
    body: Buffer,
    options: SafeFetchOptions,
  ): Promise<SafePostJsonResult> => {
    const path = new URL(address).pathname.replace("/api/v1", "");
    const key = options.headers?.["idempotency-key"] ?? "";
    const text = body.toString("latin1");
    await state.onSend?.(path);
    if (path === "/media") state.media.push({ key, body });
    else state.posts.push({ key, body: body.toString("utf8"), at: current });
    const failure = state.fail?.(`POST ${path}`) ?? null;
    if (failure === "before") throw new SafeFetchError("network");
    if (typeof failure === "number") return { status: failure, document: { error: {} } };
    if (!authorize(options)) return { status: 401, document: { error: {} } };
    const known = state.replies.get(key);
    let result = known?.result;
    if (known && known.body !== text) return { status: 422, document: { error: {} } };
    if (!result) {
      const id = 1000 + state.replies.size;
      if (path === "/posts") state.published.push({ id, body: body.toString("utf8") });
      result = {
        status: 201,
        document:
          path === "/media"
            ? { data: { id, status: state.mediaStatus } }
            : { data: { id: 71, posts: [{ id, status: "publishing" }] } },
      };
      state.replies.set(key, { body: text, result });
    }
    if (failure === "after") throw new SafeFetchError("timeout");
    return result;
  };

  return {
    state,
    safeFetch: safeFetch as never,
    safePostJson,
    reset: () => Object.assign(state, initial()),
  };
}

describe("postagem do imóvel no Instagram", async () => {
  const integrator = fakeIntegrator();
  const { state } = integrator;
  // O segundo integrador, para a troca: cada um só recebe o que vai ao endereço dele.
  const buffer = fakeBuffer();
  const safePostJson: typeof integrator.safePostJson = (address, body, options) =>
    isBuffer(address)
      ? buffer.safePostJson(address, body, options)
      : integrator.safePostJson(address, body, options);
  let log = "";
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      log += String(chunk);
      done();
    },
  });
  const push = new CapturingPush();
  const { app, db, mailer, config } = await createTestApp(
    { LOG_LEVEL: "info", AUTH_SECRET: SECRET },
    {
      safeFetch: integrator.safeFetch,
      safePostJson,
      pushTransport: push.transport,
      socialPosts: { clock, timers },
      logStream,
    },
  );
  const storage = createStorage(config);
  const integrators = createIntegrators({
    safeFetch: integrator.safeFetch,
    safePost: integrator.safePostJson,
    production: false,
  });
  const connection = createSocialConnection({
    db,
    secret: SECRET,
    integrators,
    compatible: createCompatibleServices({
      safeFetch: integrator.safeFetch,
      safePost: integrator.safePostJson,
      production: false,
    }),
    log: { warn: () => undefined },
    run: () => undefined,
  });
  const quiet = { info: () => undefined, warn: () => undefined };
  const deliveryDeps = {
    db,
    storage,
    connection,
    push: { notifyUsers: async () => undefined },
    baseUrl: TEST_BASE_URL,
    site: createSiteSettings(db, "Imobiliária Exemplo"),
    log: quiet,
    now: clock,
  };
  let users: SeededUsers;
  let owner: CookieJar;

  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });

  beforeEach(async () => {
    await app.backgroundTasks.settled();
    await resetCatalogData(db);
    await resetAuthData(db);
    mailer.messages.length = 0;
    current = Date.now();
    scheduled = null;
    house.neighborhoodId = await seedNeighborhood(db, "Bairro Exemplo");
    users = await seedUsers(db);
    owner = await loginWithLink(app, mailer, users.owner.email);
    await idle();
    integrator.reset();
    buffer.reset();
    push.sent.length = 0;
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
  let address = 0;
  async function post(url: string, form: Record<string, string> = {}, jar = owner) {
    const _csrf = await csrfToken(app, jar, "/painel/seguranca");
    const remoteAddress = `203.0.113.${++address % 250}`;
    const response = await browse(app, jar, {
      method: "POST",
      url,
      form: { _csrf, ...form },
      remoteAddress,
    });
    await idle();
    return response;
  }
  /** Anda no tempo, disparando cada prazo no momento dele. */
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
  /** Liga o integrador, com o Instagram escolhido. */
  async function connect() {
    const flux = integrators.find((item) => item.id === "reportei-flux");
    if (!flux) throw new Error("sem integrador");
    await connection.connect(flux, KEY);
    expect(await connection.chooseAccount(String(state.account.id))).toBe("saved");
    state.reads.length = 0;
  }
  async function seed({ photos = 2, input = {} as Partial<PropertyInput> } = {}) {
    const id = await createListing(
      db,
      { ...house, ...input },
      { purpose: "sale", priceCents: 48_000_000 },
    );
    const offerId = (await findProperty(db, id))?.offers[0]?.id ?? "";
    const files = await Promise.all(
      Array.from({ length: photos }, (_, index) => photo(400, 300, 60 + index * 20)),
    );
    if (files.length > 0) expect(await addPhotos(db, storage, id, files)).toBe("added");
    return { id, offerId, publish: `/painel/imoveis/${id}/ofertas/${offerId}/publicar` };
  }
  const rows = () => db.select().from(socialPosts).orderBy(desc(socialPosts.createdAt));
  async function only() {
    const [row, ...others] = await rows();
    expect(others).toHaveLength(0);
    if (!row) throw new Error("sem postagem");
    return row;
  }
  const digestOf = (html: string) => html.match(/name="previa" value="([0-9a-f]{64})"/)?.[1] ?? "";
  const attemptIn = (html: string) => html.match(/name="tentativa" value="([^"]+)"/)?.[1] ?? "";
  /** O formulário da aprovação, como a tela o mostra agora. */
  async function approvalForm(id: string) {
    const { body } = await get(`${POSTS}/${id}`);
    return { previa: digestOf(body), tentativa: attemptIn(body) };
  }
  async function approve(id: string, form: Record<string, string> = {}) {
    return post(`${POSTS}/${id}/aprovar`, { ...(await approvalForm(id)), ...form });
  }
  /** Dispensar ou "a postagem saiu", sobre a tentativa que a tela mostra agora. */
  async function decide(id: string, action: "dispensar" | "saiu") {
    const { tentativa } = await approvalForm(id);
    return post(`${POSTS}/${id}/${action}`, { tentativa });
  }
  /** Imóvel publicado, com a postagem à espera do dono. */
  async function pending(options: Parameters<typeof seed>[0] = {}) {
    await connect();
    const listing = await seed(options);
    expect((await post(listing.publish)).statusCode).toBe(303);
    return { ...listing, postId: (await only()).id };
  }
  /** "Já corrigi ou apaguei", sobre a mudança que a tela mostra agora. */
  const changeIn = (html: string) => html.match(/name="mudanca" value="([^"]+)"/)?.[1] ?? "";
  async function solve(id: string) {
    const mudanca = changeIn((await get(`${POSTS}/${id}`)).body);
    return post(`${POSTS}/${id}/tratada`, { mudanca });
  }
  const sends = () => state.media.length + state.posts.length;
  const changePrice = (id: string, offerId: string, priceCents: number) =>
    updateOffer(db, id, offerId, {
      priceCents,
      terms: {
        condoFeeCents: null,
        iptuCents: null,
        iptuPeriod: "month",
        conditions: noConditions(),
      },
    });

  describe("sem integrador", () => {
    it("publicar não prepara nada, e o painel e a tela Divulgar não mudam", async () => {
      const { id, offerId, publish } = await seed();
      expect((await post(publish)).statusCode).toBe(303);
      expect(await rows()).toHaveLength(0);
      expect((await get(`/painel/imoveis/${id}/divulgar`)).body).not.toContain("data-share-post");
      expect((await get(`/painel/imoveis/${id}`)).body).not.toContain("data-offer-posts");
      expect((await get("/painel")).body).not.toContain('data-pending="postagens"');
      const response = await post(POSTS, { oferta: offerId });
      expect(response.headers.location).toBe(`${PANEL}?aviso=sem-postagem`);
      expect(await rows()).toHaveLength(0);
      expect(state.reads).toHaveLength(0);
      expect(sends()).toBe(0);
    });
  });

  describe("preparo", () => {
    it("a primeira publicação deixa a postagem à espera e avisa o dono no celular", async () => {
      const device = new FakeDevice();
      // A tela gera as chaves de envio do site na primeira visita.
      await get("/painel/avisos-no-celular");
      await post("/painel/avisos-no-celular/aparelhos", device.subscription());
      const { id, postId } = await pending();
      expect(await only()).toMatchObject({ status: "pending", approvedAt: null, approvedBy: null });
      const [message] = push.to(device);
      if (!message) throw new Error("sem aviso");
      expect(device.read(message)).toMatchObject({
        title: "Postagem para aprovar",
        body: house.title,
        path: `${POSTS}/${postId}`,
      });
      const summary = await get(`/painel/imoveis/${id}`);
      expect(summary.body).toContain('data-post-status="pending"');
      expect(summary.body).toContain(`href="${POSTS}/${postId}"`);
      const home = await get("/painel");
      expect(home.body).toContain('data-pending="postagens"');
      expect(home.body).toContain("Aguardando a sua aprovação.");
      // Horas depois, sem o toque do dono, nada foi ao integrador.
      await advance(48 * HOUR);
      await get("/painel");
      expect(sends()).toBe(0);
    });

    it("retirar e publicar de novo não cria outra, nem depois de dispensada", async () => {
      const { id, offerId, publish, postId } = await pending();
      await withdrawOffer(db, id, offerId);
      await post(publish);
      expect((await only()).id).toBe(postId);
      await decide(postId, "dispensar");
      await withdrawOffer(db, id, offerId);
      await post(publish);
      expect(await only()).toMatchObject({ id: postId, status: "dismissed" });
    });

    it("dois preparos ao mesmo tempo criam uma postagem só", async () => {
      await connect();
      const { offerId, publish } = await seed();
      await post(publish);
      await db.delete(socialPosts);
      const service = createSocialPosts({
        ...deliveryDeps,
        enabled: true,
        run: () => undefined,
        wake: () => undefined,
      });
      const ids = await Promise.all([1, 2, 3].map(() => service.prepare(offerId)));
      expect(new Set(ids).size).toBe(1);
      await only();
    });

    it("na demonstração, nada é preparado nem aprovado", async () => {
      const { offerId, postId } = await pending();
      await db.delete(socialPosts);
      const service = createSocialPosts({
        ...deliveryDeps,
        enabled: false,
        run: () => undefined,
        wake: () => undefined,
      });
      await service.prepareFirst(offerId);
      expect(await service.prepare(offerId)).toBeNull();
      const approval = { digest: "0".repeat(64), attempt: "pending.0", checked: false };
      expect(await service.approve(postId, { ...approval, ownerId: users.owner.id })).toBe("stale");
      expect(await rows()).toHaveLength(0);
    });

    it("a importação não gera postagem, nem quando a oferta importada volta ao site", async () => {
      const { publish } = await seed();
      await post(publish);
      const files = new Map<string, Buffer>();
      for await (const { name, data } of exportEntries(db, storage)) files.set(name, data);
      await resetCatalogData(db);
      await connect();
      await importPackage(
        db,
        storage,
        { read: async (name) => files.get(name) ?? null },
        { replaceIdentity: false },
      );
      const [imported] = await db.select().from(offers);
      if (!imported) throw new Error("sem oferta importada");
      expect(imported.status).toBe("published");
      await withdrawOffer(db, imported.propertyId, imported.id);
      const url = `/painel/imoveis/${imported.propertyId}/ofertas/${imported.id}/publicar`;
      expect((await post(url)).headers.location).toContain("oferta-publicada");
      expect(await rows()).toHaveLength(0);
    });

    it("a postagem não vai para a exportação", async () => {
      const { postId } = await pending();
      await approve(postId);
      const { requestKey } = await only();
      for await (const { data } of exportEntries(db, storage)) {
        for (const text of [postId, requestKey ?? postId, KEY])
          expect(data.includes(text)).toBe(false);
      }
    });

    it("excluir a foto apaga também o recorte da postagem", async () => {
      const { id, postId } = await pending({ photos: 1 });
      expect((await get(`${POSTS}/${postId}/fotos/1`)).statusCode).toBe(200);
      const [stored] = await db
        .select({ id: propertyPhotos.id, key: propertyPhotos.storageKey })
        .from(propertyPhotos)
        .where(eq(propertyPhotos.propertyId, id));
      const prefix = `${stored?.key.split(".")[0]}-ig`;
      const cropped = async () => (await storage.keys()).filter((key) => key.startsWith(prefix));
      expect(await cropped()).toHaveLength(1);
      await post(`/painel/imoveis/${id}/fotos/${stored?.id}/remover`);
      expect(await cropped()).toHaveLength(0);
    });

    it("a tela Divulgar prepara outra depois da dispensada e reabre a que está à espera", async () => {
      const { id, offerId, postId } = await pending();
      expect((await get(`/painel/imoveis/${id}/divulgar`)).body).not.toContain('name="oferta"');
      expect((await post(POSTS, { oferta: offerId })).headers.location).toBe(`${POSTS}/${postId}`);
      await decide(postId, "dispensar");
      current += 1000;
      const share = await get(`/painel/imoveis/${id}/divulgar`);
      expect(share.body).toContain("Preparar outra postagem");
      const { location } = (await post(POSTS, { oferta: offerId })).headers;
      expect(location).toMatch(new RegExp(`^${POSTS}/`));
      expect(location).not.toBe(`${POSTS}/${postId}`);
      expect(await rows()).toHaveLength(2);
    });
  });

  describe("acesso", () => {
    it("só o dono vê, prepara e aprova", async () => {
      const { id, offerId, postId } = await pending();
      const form = await approvalForm(postId);
      const { tentativa } = form;
      const page = `${POSTS}/${postId}`;
      const writes = [
        [POSTS, { oferta: offerId }],
        [`${page}/aprovar`, form],
        [`${page}/dispensar`, { tentativa }],
        [`${page}/saiu`, { tentativa }],
        [`${page}/consultar`, {}],
        [`${page}/tratada`, { mudanca: "offline" }],
      ] as const;
      for (const [url] of writes) {
        const response = await app.inject({ method: "POST", url, payload: {} });
        expect(response.statusCode, url).toBe(401);
      }
      for (const email of [users.assistant.email, (await seedBroker(db)).email]) {
        const jar = await loginWithLink(app, mailer, email);
        expect((await get(page, jar)).statusCode).toBe(403);
        expect((await get(`${page}/fotos/1`, jar)).statusCode).toBe(403);
        for (const [url, fields] of writes) {
          expect((await post(url, fields, jar)).statusCode, url).toBe(403);
        }
      }
      const assistant = await loginWithLink(app, mailer, users.assistant.email);
      for (const url of ["/painel", `/painel/imoveis/${id}`, `/painel/imoveis/${id}/divulgar`]) {
        expect((await get(url, assistant)).body, url).not.toContain(POSTS);
      }
      const noToken = await browse(app, owner, {
        method: "POST",
        url: `${page}/aprovar`,
        form,
      });
      expect(noToken.statusCode).toBe(403);
      await advance(HOUR);
      expect(sends()).toBe(0);
      expect((await only()).status).toBe("pending");
    });
  });

  describe("prévia", () => {
    it("mostra a conta, as fotos recortadas e a legenda como vão sair", async () => {
      await connect();
      const { id, publish } = await seed({ photos: 0 });
      await addPhotos(db, storage, id, [
        await photo(400, 300),
        await photo(300, 400),
        await photo(400, 400),
      ]);
      await addPhotos(db, storage, id, [await photo(400, 300)]);
      await post(publish);
      const { id: postId } = await only();
      const { body } = await get(`${POSTS}/${postId}`);
      expect(body).toContain("@imobiliariaexemplo");
      expect(body).toContain("Aprovar e postar");
      expect(body).toContain("Dispensar");
      // O limite de três fotos veio do integrador, na ligação.
      expect(body.match(/\/fotos\/\d\?v=/g)).toHaveLength(3);
      for (const index of [1, 2, 3]) {
        const file = await get(`${POSTS}/${postId}/fotos/${index}`);
        expect(file.headers["content-type"]).toBe("image/jpeg");
        const { width, height } = jpeg.decode(file.rawPayload);
        expect(width / height).toBeCloseTo(4 / 3, 1);
      }
      expect((await get(`${POSTS}/${postId}/fotos/4`)).statusCode).toBe(404);
    });

    it("a legenda só vai até onde o anúncio mostra a localização", async () => {
      const { id, postId } = await pending({ input: { locationPrecision: "city" } });
      const caption = async () =>
        (await get(`${POSTS}/${postId}`)).body.match(/data-post-caption>(.*?)<\/p>/s)?.[1] ?? "";
      expect(await caption()).toContain("Porto Seguro");
      expect(await caption()).toContain("o=ig");
      expect(await caption()).not.toContain("Bairro Exemplo");
      await db
        .update(properties)
        .set({ locationPrecision: "neighborhood" })
        .where(eq(properties.id, id));
      expect(await caption()).toContain("Bairro Exemplo");
      for (const hidden of ["Rua Secreta", "16.45", "39.06"]) {
        expect(await caption()).not.toContain(hidden);
      }
    });

    it("sem foto ou fora do ar, diz o que falta e não aprova", async () => {
      const { id, offerId, postId } = await pending({ photos: 0 });
      expect((await get(`${POSTS}/${postId}`)).body).toContain('data-preview-problem="no-photos"');
      await setOfferAvailability(db, id, offerId, false);
      const { body } = await get(`${POSTS}/${postId}`);
      expect(body).toContain("data-post-offline");
      expect(body).not.toContain("Aprovar e postar");
      const refused = await post(`${POSTS}/${postId}/aprovar`, {
        previa: "0".repeat(64),
        tentativa: attemptIn(body),
      });
      expect(refused.headers.location).toBe(`${POSTS}/${postId}?aviso=nao-pronta`);
      expect(sends()).toBe(0);
    });

    it("escolhe a proporção mais próxima da primeira foto, dentro dos limites", () => {
      const limits = {
        captionMax: 2200,
        photosMax: 10,
        photoMaxBytes: 1,
        minRatio: 0.75,
        maxRatio: 1.91,
      };
      expect(frameFor([{ width: 4000, height: 3000 }], limits)).toBe("ig43");
      expect(frameFor([{ width: 3000, height: 4000 }], limits)).toBe("ig45");
      expect(frameFor([{ width: 1000, height: 1000 }], limits)).toBe("ig11");
      expect(frameFor([{ width: 1920, height: 1080 }], limits)).toBe("ig169");
      expect(frameFor([{ width: 4000, height: 1000 }], limits)).toBe("ig19");
      expect(frameFor([{ width: 3000, height: 4000 }], { ...limits, minRatio: 1 })).toBe("ig11");
    });

    it("confere a medida de cada foto que vai sair, e não só a proporção da lista", () => {
      const limits = {
        captionMax: 2200,
        photosMax: 10,
        photoMaxBytes: 1,
        minRatio: 0.8,
        maxRatio: 1.5,
      };
      const wide = { width: 1600, height: 900 };
      expect(frameFor([wide], limits)).toBe("ig32");
      // Em 3:2, a segunda sairia com 401 x 267: 1,502.
      expect(frameFor([wide, { width: 401, height: 800 }], limits)).toBe("ig43");
      expect(frameFor([], limits)).toBe("ig11");
    });

    it("o arquivo de uma foto pequena não passa dos limites da rede pelo arredondamento", () => {
      for (const spec of Object.values(SOCIAL_VARIANTS)) {
        for (let side = 320; side <= 1400; side++) {
          for (const [w, h] of [[side, 4000] as const, [4000, side] as const]) {
            const { width, height } = variantSize(spec, w, h);
            expect(width / height, `${w}x${h}`).toBeGreaterThanOrEqual(0.8);
            expect(width / height, `${w}x${h}`).toBeLessThanOrEqual(1.91);
          }
        }
      }
    });
  });

  describe("aprovação", () => {
    it("envia as fotos e a legenda aprovadas uma vez, e mostra quando saiu", async () => {
      const { id, postId } = await pending();
      const response = await approve(postId);
      expect(response.headers.location).toBe(`${POSTS}/${postId}?aviso=aprovada`);
      expect(await only()).toMatchObject({ status: "sending", approvedBy: users.owner.id });
      const listing = await findPublicListing(db, id);
      if (!listing || listing === "gone") throw new Error("sem anúncio");

      expect(state.media).toHaveLength(2);
      for (const { body } of state.media) {
        const text = body.toString("latin1");
        expect(text).toContain('name="project_id"\r\n\r\n3312\r\n');
        expect(text).toContain("Content-Type: image/jpeg");
      }
      expect(state.posts).toHaveLength(1);
      const sent = JSON.parse(state.posts[0]?.body ?? "");
      expect(sent).toEqual({
        project_id: 3312,
        intent: "publish_now",
        caption: (await only()).caption,
        media_ids: [1000, 1001],
        posts: [{ integration_id: 88104, type: "feed" }],
      });
      expect(sent.caption).toContain(house.title);
      expect(sent.caption).toContain("?o=ig");

      await advance(HOUR);
      expect(await only()).toMatchObject({ status: "posted", url: LINK, dueAt: null });
      expect(state.published).toHaveLength(1);
      const { body } = await get(`${POSTS}/${postId}`);
      expect(body).toContain("Saiu em");
      expect(body).toContain("O site não sabe se ela");
      expect(body).toContain(`href="${LINK}"`);
      expect((await get(`/painel/imoveis/${id}`)).body).toContain('data-post-status="posted"');
      expect((await get("/painel")).body).not.toContain('data-pending="postagens"');
    });

    it("vale para a prévia mostrada: anúncio que mudou pede outra aprovação", async () => {
      const { id, offerId, postId } = await pending();
      const form = await approvalForm(postId);
      await changePrice(id, offerId, 45_000_000);
      const response = await post(`${POSTS}/${postId}/aprovar`, form);
      expect(response.headers.location).toBe(`${POSTS}/${postId}?aviso=mudou`);
      expect((await only()).status).toBe("pending");
      expect(sends()).toBe(0);
      expect((await get(`${POSTS}/${postId}`)).body).toContain("450.000,00");
      await approve(postId);
      expect(JSON.parse(state.posts[0]?.body ?? "").caption).toContain("450.000,00");
    });

    it("anúncio que muda durante o envio das fotos volta a esperar o dono", async () => {
      const { id, offerId, postId } = await pending();
      state.onSend = async () => {
        await changePrice(id, offerId, 45_000_000);
      };
      await approve(postId);
      expect(await only()).toMatchObject({
        status: "pending",
        failure: "changed",
        approvedAt: null,
        approvedBy: null,
      });
      expect(state.posts).toHaveLength(0);
      expect((await get(`${POSTS}/${postId}`)).body).toContain("data-post-again");
      await advance(24 * HOUR);
      expect(state.posts).toHaveLength(0);
    });

    it("anúncio que muda antes da próxima tentativa não envia mais nenhuma foto", async () => {
      const { id, offerId, postId } = await pending();
      state.fail = () => "before";
      await approve(postId);
      const count = sends();
      state.fail = null;
      await changePrice(id, offerId, 45_000_000);
      await advance(24 * HOUR);
      expect(sends()).toBe(count);
      expect(await only()).toMatchObject({ status: "pending", failure: "changed" });
    });

    it("dispensar não envia nada, e a dispensada não é aprovada", async () => {
      const { postId } = await pending();
      const form = await approvalForm(postId);
      await decide(postId, "dispensar");
      const response = await post(`${POSTS}/${postId}/aprovar`, form);
      expect(response.headers.location).toBe(`${POSTS}/${postId}?aviso=outra-aba`);
      await advance(24 * HOUR);
      expect((await only()).status).toBe("dismissed");
      expect(sends()).toBe(0);
    });

    it("dois toques enviam uma vez", async () => {
      const { postId } = await pending();
      const form = await approvalForm(postId);
      await Promise.all([1, 2].map(() => post(`${POSTS}/${postId}/aprovar`, form)));
      await advance(HOUR);
      expect(state.published).toHaveLength(1);
    });
  });

  describe("trava: sem aprovação gravada, o integrador não é chamado", () => {
    const APPROVED = {
      approvedAt: new Date(),
      approvedBy: randomUUID(),
      digest: "a".repeat(64),
      integrator: "reportei-flux",
      accountId: "88104",
      projectId: "3312",
      requestKey: randomUUID(),
      requestBody: "{}",
      requestedAt: new Date(),
      externalId: "1",
    };

    /** Tenta todas as funções que usam a chave. */
    async function attempts(postId: string) {
      const { sender } = connection;
      const file = { name: "foto-1.jpg", file: Buffer.from("x"), idempotencyKey: "chave" };
      const codes: string[] = [];
      for (const call of [
        () => sender.uploadPhoto(postId, file),
        () => sender.photoState(postId, "1"),
        () => sender.createPost(postId),
        () => sender.publishPost(postId),
        () => sender.postState(postId),
      ]) {
        const error = await call().then(
          () => null,
          (reason: unknown) => reason,
        );
        expect(error).toBeInstanceOf(SendRefused);
        codes.push((error as SendRefused).code);
      }
      return new Set(codes);
    }

    it("em nenhuma situação e com nenhuma parte da aprovação faltando", async () => {
      const { postId } = await pending();
      const set = (values: Partial<typeof socialPosts.$inferInsert>) =>
        db.update(socialPosts).set(values).where(eq(socialPosts.id, postId));
      state.reads.length = 0;
      expect(await attempts(randomUUID())).toEqual(new Set(["not-approved"]));
      for (const status of POST_STATUSES.filter((item) => item !== "sending")) {
        await set({ ...APPROVED, status });
        expect(await attempts(postId), status).toEqual(new Set(["not-approved"]));
      }
      for (const missing of ["approvedAt", "approvedBy", "digest"] as const) {
        await set({ ...APPROVED, status: "sending", [missing]: null });
        expect(await attempts(postId), missing).toEqual(new Set(["not-approved"]));
      }
      // Aprovada para outra conta ou outro integrador: também não.
      for (const other of [{ accountId: "1" }, { projectId: "1" }, { integrator: "outro" }]) {
        await set({ ...APPROVED, status: "sending", ...other });
        expect(await attempts(postId)).toEqual(new Set(["account-changed"]));
      }
      expect(sends()).toBe(0);
      expect(state.reads).toHaveLength(0);
    });

    it("uma linha em envio sem aprovação volta a esperar o dono", async () => {
      const { postId } = await pending();
      await db
        .update(socialPosts)
        .set({ status: "sending", dueAt: clock(), requestKey: randomUUID() })
        .where(eq(socialPosts.id, postId));
      await createDelivery(deliveryDeps).deliverDue();
      expect(await only()).toMatchObject({ status: "pending", failure: "changed" });
      expect(sends()).toBe(0);
    });
  });

  describe("troca de integrador (ADR-028 §9)", () => {
    /** Troca pela tela, como o dono faz. */
    async function switchTo(id: "buffer" | "reportei-flux") {
      const [chave, conta] =
        id === "buffer" ? [BUFFER_KEY, "canal-exemplo"] : [KEY, String(state.account.id)];
      expect((await post(`${PANEL}/ligar/${id}`, { chave })).statusCode).toBe(303);
      expect((await post(`${PANEL}/conta`, { conta })).statusCode).toBe(303);
    }
    async function published() {
      const listing = await seed();
      expect((await post(listing.publish)).statusCode).toBe(303);
      const [row] = await db
        .select()
        .from(socialPosts)
        .where(eq(socialPosts.offerId, listing.offerId));
      if (!row) throw new Error("sem postagem");
      return row.id;
    }
    async function rowOf(id: string) {
      const [row] = await db.select().from(socialPosts).where(eq(socialPosts.id, id));
      return row;
    }

    it("trata as pendentes, sem passar nada ao novo sem aprovação nem perder o histórico", async () => {
      await connect();
      const posted = await published();
      await approve(posted);
      await advance(HOUR);
      const waiting = await published();
      // O pedido saiu, e a resposta se perdeu.
      const sent = await published();
      state.fail = (path) => (path === "POST /posts" ? "after" : null);
      await approve(sent);
      // Aprovada, mas nenhuma foto chegou.
      const approved = await published();
      state.fail = (path) => (path === "POST /media" ? "before" : null);
      await approve(approved);
      state.fail = null;
      expect(await rowOf(sent)).toMatchObject({ status: "sending" });
      expect(await rowOf(approved)).toMatchObject({ status: "sending", requestedAt: null });

      const screen = (await get(`${PANEL}/ligar/buffer`)).body;
      expect(screen).toContain("data-social-switch");
      expect(screen).toContain("a chave do Reportei Flux é apagada");
      const before = sends();
      await switchTo("buffer");
      await advance(2 * HOUR);

      expect(await rowOf(posted)).toMatchObject({ status: "posted", url: LINK });
      expect(await rowOf(waiting)).toMatchObject({ status: "pending", approvedAt: null });
      expect(await rowOf(sent)).toMatchObject({
        status: "unconfirmed",
        failure: "account-changed",
      });
      expect(await rowOf(approved)).toMatchObject({
        status: "pending",
        failure: "changed",
        approvedAt: null,
      });
      expect(sends()).toBe(before);
      expect((await get(`${POSTS}/${posted}`)).body).toContain("Reportei Flux");
      expect((await get(`${POSTS}/${waiting}`)).body).toContain("@imobiliariaexemplo");

      // Nada foi criado no integrador novo antes da aprovação.
      expect(buffer.state.uploads).toHaveLength(0);
      expect(buffer.state.posts).toHaveLength(0);
      await approve(waiting);
      await advance(HOUR);
      expect(await rowOf(waiting)).toMatchObject({
        status: "posted",
        url: BUFFER_LINK,
        integratorName: "Buffer",
      });
      expect(buffer.state.published).toHaveLength(1);
      expect(sends()).toBe(before);

      await switchTo("reportei-flux");
      expect(await rows()).toHaveLength(4);
      expect(await rowOf(posted)).toMatchObject({
        status: "posted",
        url: LINK,
        integratorName: "Reportei Flux",
      });
      expect((await get(`${POSTS}/${waiting}`)).body).toContain("Buffer");
      await approve(approved);
      await advance(HOUR);
      expect(await rowOf(approved)).toMatchObject({
        status: "posted",
        integratorName: "Reportei Flux",
      });
      expect(buffer.state.published).toHaveLength(1);
    });
  });

  describe("falhas", () => {
    it("resposta perdida: repete a mesma chave e o mesmo corpo, e publica uma vez", async () => {
      const { postId } = await pending();
      let failures = 2;
      state.fail = (path) => (path === "POST /posts" && failures-- > 0 ? "after" : null);
      await approve(postId);
      expect((await only()).status).toBe("sending");
      expect((await get(`${POSTS}/${postId}`)).body).toContain("sem duplicar a postagem");
      await advance(HOUR);
      expect(state.posts).toHaveLength(3);
      expect(new Set(state.posts.map(({ key }) => key)).size).toBe(1);
      expect(new Set(state.posts.map(({ body }) => body)).size).toBe(1);
      expect(state.published).toHaveLength(1);
      // As fotos já enviadas não vão de novo.
      expect(state.media).toHaveLength(2);
      expect((await only()).status).toBe("posted");
    });

    it("queda no meio das fotos continua de onde parou", async () => {
      const { postId } = await pending({ photos: 3 });
      let uploads = 0;
      state.fail = (path) => (path === "POST /media" && ++uploads === 2 ? "before" : null);
      await approve(postId);
      expect(state.posts).toHaveLength(0);
      await advance(HOUR);
      expect(state.media).toHaveLength(4);
      expect(state.media[1]?.key).toBe(state.media[2]?.key);
      expect(state.media[1]?.body.equals(state.media[2]?.body ?? Buffer.alloc(0))).toBe(true);
      expect(state.published).toHaveLength(1);
      expect(JSON.parse(state.published[0]?.body ?? "").media_ids).toHaveLength(3);
    });

    it("sem resposta segura, para antes de 24 horas e pede a conferência do dono", async () => {
      const { postId } = await pending();
      state.fail = (path) => (path === "POST /posts" ? "after" : null);
      await approve(postId);
      await advance(72 * HOUR);
      expect(await only()).toMatchObject({ status: "unconfirmed", dueAt: null });
      const [first] = state.posts;
      const last = state.posts.at(-1);
      expect(state.posts.length).toBeGreaterThan(3);
      expect((last?.at ?? 0) - (first?.at ?? 0)).toBeLessThan(RESEND_LIMIT_MS);
      expect(new Set(state.posts.map(({ key }) => key)).size).toBe(1);
      expect(state.published).toHaveLength(1);
      expect((await get("/painel")).body).toContain("Confira no Instagram se a postagem saiu.");

      // Sem marcar que conferiu, nada sai de novo.
      const count = state.posts.length;
      expect((await approve(postId)).headers.location).toContain("aviso=conferir");
      expect(state.posts).toHaveLength(count);
      // O dono viu a postagem no Instagram.
      await decide(postId, "saiu");
      expect((await only()).status).toBe("posted");
      expect(state.posts).toHaveLength(count);
    });

    it("tentar de novo depois da conferência é um pedido novo", async () => {
      const { postId } = await pending();
      state.fail = (path) => (path === "POST /posts" ? "before" : null);
      await approve(postId);
      await advance(24 * HOUR);
      expect((await only()).status).toBe("unconfirmed");
      state.fail = null;
      await approve(postId, { conferi: "1" });
      await advance(HOUR);
      expect((await only()).status).toBe("posted");
      expect(state.published).toHaveLength(1);
      expect(state.posts.at(-1)?.key).not.toBe(state.posts[0]?.key);
    });

    it("a conferência do dono vale só para a tentativa que a tela mostrou", async () => {
      const { postId } = await pending();
      const fail = (path: string) => (path === "POST /posts" ? ("after" as const) : null);
      state.fail = fail;
      await approve(postId);
      await advance(24 * HOUR);
      const old = await approvalForm(postId);
      expect(old.tentativa).toMatch(/^unconfirmed\./);
      // Outra aba tenta de novo, e essa tentativa também fica sem resposta.
      await approve(postId, { conferi: "1" });
      await advance(24 * HOUR);
      expect((await only()).status).toBe("unconfirmed");
      state.fail = null;
      const count = state.posts.length;
      const { tentativa } = old;
      for (const [action, form] of [
        ["aprovar", { ...old, conferi: "1" }],
        ["saiu", { tentativa }],
        ["dispensar", { tentativa }],
      ] as const) {
        const response = await post(`${POSTS}/${postId}/${action}`, form);
        expect(response.headers.location, action).toBe(`${POSTS}/${postId}?aviso=outra-aba`);
      }
      expect((await only()).status).toBe("unconfirmed");
      expect(state.posts).toHaveLength(count);
    });

    it("o dono pode desistir da que falhou e da não confirmada, e o aviso sai do Início", async () => {
      const { postId } = await pending();
      const home = async () => (await get("/painel")).body;
      state.postStatus = "failed";
      await approve(postId);
      await advance(HOUR);
      expect((await only()).status).toBe("failed");
      expect(await home()).toContain("A postagem não saiu.");
      const before = await approvalForm(postId);
      state.postStatus = "publishing";
      await approve(postId);
      // Em envio, não dá mais para desistir.
      await post(`${POSTS}/${postId}/dispensar`, { tentativa: before.tentativa });
      expect((await only()).status).toBe("sending");
      await advance(24 * HOUR);
      expect((await only()).status).toBe("unconfirmed");
      await decide(postId, "dispensar");
      expect((await only()).status).toBe("dismissed");
      expect(await home()).not.toContain('data-pending="postagens"');

      await db.update(socialPosts).set({ status: "failed", failure: "rejected" });
      await decide(postId, "dispensar");
      expect(await only()).toMatchObject({ status: "dismissed", failure: null });
    });

    it("processo parado por mais de um dia não reenvia ao voltar", async () => {
      const { postId } = await pending();
      state.fail = (path) => (path === "POST /posts" ? "after" : null);
      await approve(postId);
      const count = state.posts.length;
      current += 30 * HOUR;
      state.fail = null;
      await createDelivery(deliveryDeps).deliverDue();
      expect(state.posts).toHaveLength(count);
      expect((await only()).status).toBe("unconfirmed");
    });

    it("integrador fora do ar não atrapalha a publicação nem o painel", async () => {
      state.fail = () => "before";
      await expect(connect()).rejects.toThrow();
      state.fail = null;
      const { id, postId } = await pending();
      state.fail = () => "before";
      const again = await seed();
      expect((await post(again.publish)).headers.location).toContain("oferta-publicada");
      expect(await findPublicListing(db, again.id)).toMatchObject({ id: again.id });
      expect((await approve(postId)).statusCode).toBe(303);
      for (const url of ["/painel", `/painel/imoveis/${id}`, `${POSTS}/${postId}`]) {
        expect((await get(url)).statusCode, url).toBe(200);
      }
      // Nenhuma foto chegou: não há dúvida de que nada saiu.
      await advance(24 * HOUR);
      const [row] = await db.select().from(socialPosts).where(eq(socialPosts.id, postId));
      expect(row).toMatchObject({ status: "failed", failure: "unavailable", requestedAt: null });
      expect((await get(`${POSTS}/${postId}`)).body).toContain("Nada foi postado.");
    });

    it("sem a permissão de criar posts, diz o que fazer e deixa tentar de novo", async () => {
      const { postId } = await pending();
      state.fail = (path) => (path === "POST /posts" ? 403 : null);
      await approve(postId);
      expect(await only()).toMatchObject({ status: "failed", failure: "missing-permission" });
      const { body } = await get(`${POSTS}/${postId}`);
      expect(body).toContain("criar posts");
      expect(body).toContain(`href="${PANEL}/ligar/reportei-flux"`);
      expect(body).toContain("Tentar de novo");
      state.fail = null;
      await approve(postId);
      await advance(HOUR);
      expect((await only()).status).toBe("posted");
      expect(state.published).toHaveLength(1);
    });

    it("chave revogada depois de uma resposta perdida fica não confirmada", async () => {
      const { postId } = await pending();
      state.fail = (path) => (path === "POST /posts" ? "after" : null);
      await approve(postId);
      state.fail = null;
      state.keyValid = false;
      await advance(HOUR);
      expect(await only()).toMatchObject({ status: "unconfirmed", failure: "invalid-key" });
      expect((await get("/painel")).body).toContain('data-social-problem="invalid-key"');
    });

    it("integrador desligado antes do envio não deixa nada sair", async () => {
      const { postId } = await pending();
      state.fail = (path) => (path === "POST /media" ? "before" : null);
      await approve(postId);
      const count = sends();
      await connection.disconnect();
      state.fail = null;
      await advance(HOUR);
      expect(sends()).toBe(count);
      expect(await only()).toMatchObject({ status: "failed", failure: "not-connected" });
    });

    it("recusa da rede social e do integrador viram falha com o motivo", async () => {
      const { postId } = await pending();
      state.postStatus = "failed";
      await approve(postId);
      await advance(HOUR);
      expect(await only()).toMatchObject({ status: "failed", failure: "not-published" });
      state.fail = (path) => (path === "POST /posts" ? 422 : null);
      await approve(postId);
      expect(await only()).toMatchObject({ status: "failed", failure: "rejected" });
    });

    it("a postagem que não saiu aparece como falha em Tarefas agendadas", async () => {
      const task = async () => {
        await app.tasks.call();
        return (await readTaskStates(db, ["social-posts"])).get("social-posts");
      };
      const { postId } = await pending();
      state.fail = (path) => (path === "POST /posts" ? 422 : null);
      await approve(postId);
      expect(await task()).toMatchObject({ failure: "rejected" });
      const page = (await get("/painel/tarefas")).body;
      expect(page).toContain("código rejected");
      expect(page).toContain("espera uma decisão sua");
      // A que não se sabe se saiu também conta.
      state.fail = (path) => (path === "POST /posts" ? "after" : null);
      await approve(postId);
      state.fail = null;
      state.keyValid = false;
      await advance(HOUR);
      expect(await task()).toMatchObject({ failure: "invalid-key" });
    });

    it("situação que nunca chega fica não confirmada e pode ser consultada de novo", async () => {
      const { postId } = await pending();
      state.postStatus = "publishing";
      await approve(postId);
      await advance(24 * HOUR);
      expect((await only()).status).toBe("unconfirmed");
      state.postStatus = "published";
      await post(`${POSTS}/${postId}/consultar`);
      expect(await only()).toMatchObject({ status: "posted", url: LINK });
      expect(state.posts).toHaveLength(1);
    });

    it("publicada sem link ou com um link estranho não mostra link nenhum", async () => {
      const { postId } = await pending();
      state.url = "https://instagram.com.exemplo.test/p/1";
      await approve(postId);
      await advance(HOUR);
      expect(await only()).toMatchObject({ status: "posted", url: null });
      expect((await get(`${POSTS}/${postId}`)).body).not.toContain("data-post-link");
    });

    it("a que já saiu, sem o link, não volta a ficar em dúvida quando a consulta falha", async () => {
      const cases: (() => Promise<unknown>)[] = [
        async () => {
          state.keyValid = false;
        },
        () => connection.disconnect(),
        async () => {
          state.fail = () => "before";
        },
      ];
      const { postId } = await pending();
      for (const [index, breakIt] of cases.entries()) {
        integrator.reset();
        if (index > 0) {
          await connect();
          await db.update(socialPosts).set({ status: "failed" });
        }
        state.url = null;
        await approve(postId);
        await advance(12_000);
        const { status, postedAt } = await only();
        expect(status).toBe("sending");
        expect(postedAt).not.toBeNull();
        await breakIt();
        await advance(24 * HOUR);
        expect(await only()).toMatchObject({ status: "posted", url: null, postedAt, dueAt: null });
      }
    });

    it("foto em processamento espera; foto recusada falha sem postar", async () => {
      const { postId } = await pending();
      state.mediaStatus = "processing";
      await approve(postId);
      expect(state.posts).toHaveLength(0);
      state.mediaStatus = "ready";
      await advance(HOUR);
      expect((await only()).status).toBe("posted");
      expect(state.media).toHaveLength(2);

      await db.delete(socialPosts);
      state.mediaStatus = "failed";
      const second = await seed();
      await post(second.publish);
      await approve((await only()).id);
      expect(await only()).toMatchObject({ status: "failed", failure: "photo" });
      expect(state.published).toHaveLength(1);
    });

    it("dois processos ao mesmo tempo publicam uma vez", async () => {
      const { postId } = await pending();
      state.fail = (path) => (path === "POST /media" ? "before" : null);
      await approve(postId);
      state.fail = null;
      const { media } = state;
      media.length = 0;
      current += HOUR;
      await Promise.all([1, 2, 3].map(() => createDelivery(deliveryDeps).deliverDue()));
      expect(media).toHaveLength(2);
      expect(state.posts).toHaveLength(1);
    });

    it("desligamento no meio do envio devolve a linha, e o próximo processo termina", async () => {
      const { postId } = await pending({ photos: 3 });
      await db
        .update(socialPosts)
        .set({ createdAt: clock() })
        .where(and(eq(socialPosts.id, postId), eq(socialPosts.status, "pending")));
      state.fail = (path) => (path === "POST /media" ? "before" : null);
      await approve(postId);
      state.fail = null;
      state.media.length = 0;
      current += HOUR;
      let stop = false;
      state.onSend = async () => {
        stop = true;
      };
      await createDelivery(deliveryDeps, () => stop).deliverDue();
      expect(state.media).toHaveLength(1);
      expect(await only()).toMatchObject({ status: "sending", claim: null });
      state.onSend = null;
      await createDelivery(deliveryDeps).deliverDue();
      expect(state.media).toHaveLength(3);
      expect(state.published).toHaveLength(1);
    });

    it("o registro não leva a chave, a legenda nem o conteúdo do anúncio", async () => {
      const { postId } = await pending();
      const statuses = [500, 422, 403, 401];
      for (const status of statuses) {
        state.fail = (path) => (path === "POST /posts" ? status : null);
        await approve(postId, { conferi: "1" });
        await advance(24 * HOUR);
      }
      expect(log).toContain("redes sociais: postagem aprovada pelo dono");
      expect(log).toContain("redes sociais: postagem não concluída");
      for (const secret of [KEY, house.title, "#portoseguro", "Bairro Exemplo", "o=ig"]) {
        expect(log).not.toContain(secret);
      }
    });
  });

  describe("anúncio que mudou depois de postado", () => {
    it("avisa, leva à postagem e some quando o dono diz que resolveu", async () => {
      const { id, offerId, postId } = await pending();
      await approve(postId);
      await advance(HOUR);
      const home = async () => (await get("/painel")).body;
      expect(await home()).not.toContain('data-pending="postagens"');

      await changePrice(id, offerId, 45_000_000);
      expect(await home()).toContain("O preço mudou");
      expect((await get(`/painel/imoveis/${id}`)).body).toContain('data-post-change="price"');
      const page = await get(`${POSTS}/${postId}`);
      expect(page.body).toContain('data-post-change="price"');
      expect(page.body).toContain(`href="${LINK}"`);
      await solve(postId);
      expect(await home()).not.toContain('data-pending="postagens"');

      // Uma mudança nova avisa de novo, inclusive com o integrador desligado.
      await connection.disconnect();
      await withdrawOffer(db, id, offerId);
      expect(await home()).toContain("O anúncio saiu do ar");
      expect((await get(`${POSTS}/${postId}`)).body).toContain('data-post-change="offline"');
      expect(state.published).toHaveLength(1);
    });

    it("esconder o preço pede a correção da postagem, e o novo valor oculto não (#526)", async () => {
      const { id, offerId, postId } = await pending();
      await approve(postId);
      await advance(HOUR);
      const home = async () => (await get("/painel")).body;
      const hide = (priceCents: number, hidePrice: boolean) =>
        updateOffer(db, id, offerId, { priceCents, hidePrice });
      await hide(48_000_000, true);
      expect(await home()).toContain('data-pending="postagens"');
      expect((await get(`${POSTS}/${postId}`)).body).toContain('data-post-change="price"');
      await solve(postId);
      expect(await home()).not.toContain('data-pending="postagens"');
      await hide(49_000_000, true);
      expect(await home()).not.toContain('data-pending="postagens"');
      await hide(49_000_000, false);
      expect(await home()).toContain('data-pending="postagens"');
    });

    it("a prévia aprovada depois de esconder o preço sai sem o valor (#526)", async () => {
      const { id, offerId, postId } = await pending();
      const form = await approvalForm(postId);
      await updateOffer(db, id, offerId, { priceCents: 48_000_000, hidePrice: true });
      const stale = await post(`${POSTS}/${postId}/aprovar`, form);
      expect(stale.headers.location).toBe(`${POSTS}/${postId}?aviso=mudou`);
      expect(sends()).toBe(0);
      await approve(postId);
      const { caption } = JSON.parse(state.posts[0]?.body ?? "");
      expect(caption).toContain("Preço sob consulta");
      expect(caption).not.toContain("480.000");
      expect(await only()).toMatchObject({ priceCents: null });
    });

    it("compara com o preço que o dono disse ter corrigido, e não com o da aprovação", async () => {
      const { id, offerId, publish, postId } = await pending();
      await approve(postId);
      await advance(HOUR);
      const home = async () => (await get("/painel")).body;
      await changePrice(id, offerId, 45_000_000);
      await solve(postId);
      expect(await home()).not.toContain('data-pending="postagens"');
      // O preço volta ao da aprovação, mas o Instagram mostra o corrigido.
      await changePrice(id, offerId, 48_000_000);
      expect(await home()).toContain("O preço mudou");
      expect((await get(`${POSTS}/${postId}`)).body).toContain('data-post-change="price"');
      await solve(postId);
      expect(await home()).not.toContain('data-pending="postagens"');

      // Sair do ar e voltar com o mesmo preço não pede nada; com outro preço, pede.
      await withdrawOffer(db, id, offerId);
      await solve(postId);
      expect(await home()).not.toContain('data-pending="postagens"');
      await post(publish);
      expect(await home()).not.toContain('data-pending="postagens"');
      await changePrice(id, offerId, 45_000_000);
      expect(await home()).toContain("O preço mudou");
      await solve(postId);
      // Corrigida de novo, a postagem existe: sair do ar volta a avisar.
      await withdrawOffer(db, id, offerId);
      expect(await home()).toContain("O anúncio saiu do ar");
    });

    it("o dono só trata a mudança que a tela mostrou", async () => {
      const { id, offerId, postId } = await pending();
      await approve(postId);
      await advance(HOUR);
      await changePrice(id, offerId, 45_000_000);
      const mudanca = changeIn((await get(`${POSTS}/${postId}`)).body);
      // Outra pessoa muda o preço enquanto o dono corrige o Instagram.
      await changePrice(id, offerId, 44_000_000);
      const stale = await post(`${POSTS}/${postId}/tratada`, { mudanca });
      expect(stale.headers.location).toBe(`${POSTS}/${postId}?aviso=mudou-de-novo`);
      expect((await get("/painel")).body).toContain("O preço mudou");
      await solve(postId);
      expect((await get("/painel")).body).not.toContain('data-pending="postagens"');
      expect((await only()).priceCents).toBe(44_000_000);
    });

    it("avisa a cada saída do ar, mesmo com o preço igual", async () => {
      const { id, offerId, publish, postId } = await pending();
      await approve(postId);
      await advance(HOUR);
      const home = async () => (await get("/painel")).body;
      await setOfferAvailability(db, id, offerId, false);
      await solve(postId);
      // Confirmar que segue indisponível não é outra saída.
      await setOfferAvailability(db, id, offerId, false);
      expect(await home()).not.toContain('data-pending="postagens"');
      await setOfferAvailability(db, id, offerId, true);
      await setOfferAvailability(db, id, offerId, false);
      expect(await home()).toContain("O anúncio saiu do ar");
      await solve(postId);
      // Retirada e publicada ainda indisponível, a oferta não chegou a voltar.
      await withdrawOffer(db, id, offerId);
      await post(publish);
      expect(await home()).not.toContain('data-pending="postagens"');
      await setOfferAvailability(db, id, offerId, true);
      await withdrawOffer(db, id, offerId);
      expect(await home()).toContain("O anúncio saiu do ar");
    });
  });

  it("cada oferta do imóvel tem a sua postagem", async () => {
    const { id, postId } = await pending();
    await addOffer(db, id, {
      purpose: "rent",
      priceCents: 200_000,
      terms: {
        condoFeeCents: null,
        iptuCents: null,
        iptuPeriod: "month",
        conditions: noConditions(),
      },
    });
    const rent = (await findProperty(db, id))?.offers.find((offer) => offer.purpose === "rent");
    current += 1000;
    await post(`/painel/imoveis/${id}/ofertas/${rent?.id}/publicar`);
    const [second] = await rows();
    expect(second?.offerId).toBe(rent?.id);
    expect((await get(`${POSTS}/${postId}`)).body).toContain("480.000,00");
    expect((await get(`${POSTS}/${second?.id}`)).body).toContain("2.000,00");
  });
});
