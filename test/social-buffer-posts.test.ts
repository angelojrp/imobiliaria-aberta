import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import jpeg from "jpeg-js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  createListing,
  findProperty,
  findPublicListing,
  updateOffer,
} from "../src/catalog/catalog.js";
import type { PropertyInput } from "../src/catalog/forms.js";
import { noConditions } from "../src/catalog/model.js";
import { addPhotos } from "../src/catalog/photos.js";
import { socialPosts } from "../src/db/schema.js";
import type { NoticeTimers } from "../src/marketplace/notices.js";
import { sanitizeImage } from "../src/media/images.js";
import { createStorage } from "../src/media/storage.js";
import { createSiteSettings } from "../src/site/settings.js";
import { createSocialConnection } from "../src/social/connection.js";
import { createDelivery } from "../src/social/delivery.js";
import { createCompatibleServices, createIntegrators } from "../src/social/integrators/index.js";
import { RESEND_LIMIT_MS } from "../src/social/model.js";
import { browse, type CookieJar, csrfToken, loginWithLink, seedUsers } from "./auth-helpers.js";
import { BUFFER_KEY, BUFFER_LINK, type BufferFailure, fakeBuffer } from "./buffer-helpers.js";
import {
  createTestApp,
  resetAuthData,
  resetCatalogData,
  seedNeighborhood,
  TEST_BASE_URL,
} from "./helpers.js";

/**
 * Envio em duas etapas pelo Buffer (ADR-028 §4, #470), com o serviço simulado:
 * rascunho, id gravado e publicação desse id. `state.published` tem uma entrada
 * por postagem que foi à rede social; duas são uma duplicação.
 */

const POSTS = "/painel/redes-sociais/postagens";
const SECRET = "test-secret-0123456789abcdef0123456789";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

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

async function photo(tone: number) {
  const [width, height] = [400, 300];
  const data = Buffer.alloc(width * height * 4, tone);
  const image = await sanitizeImage(jpeg.encode({ width, height, data }, 80).data);
  if (!image.ok) throw new Error("foto de teste inválida");
  return image;
}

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

describe("postagem pelo Buffer, em duas etapas", async () => {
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
    { safePostJson: buffer.safePostJson, socialPosts: { clock, timers }, logStream },
  );
  const storage = createStorage(config);
  const http = {
    safeFetch: (async () => null) as never,
    safePost: buffer.safePostJson,
    production: false,
  };
  const integrators = createIntegrators(http);
  const connection = createSocialConnection({
    db,
    secret: SECRET,
    integrators,
    compatible: createCompatibleServices(http),
    log: { warn: () => undefined },
    run: () => undefined,
  });
  const deliveryDeps = {
    db,
    storage,
    connection,
    push: { notifyUsers: async () => undefined },
    baseUrl: TEST_BASE_URL,
    site: createSiteSettings(db, "Imobiliária Exemplo"),
    log: { info: () => undefined, warn: () => undefined },
    now: clock,
  };
  let owner: CookieJar;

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
    house.neighborhoodId = await seedNeighborhood(db, "Bairro Exemplo");
    const users = await seedUsers(db);
    owner = await loginWithLink(app, mailer, users.owner.email);
    await idle();
    buffer.reset();
    log = "";
  });

  async function idle() {
    await app.socialPosts?.idle();
    await app.backgroundTasks.settled();
  }
  const get = async (url: string) => {
    const response = await browse(app, owner, { url });
    await idle();
    return response;
  };
  let address = 0;
  async function post(url: string, form: Record<string, string> = {}) {
    const _csrf = await csrfToken(app, owner, "/painel/seguranca");
    const response = await browse(app, owner, {
      method: "POST",
      url,
      form: { _csrf, ...form },
      remoteAddress: `203.0.113.${++address % 250}`,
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
  async function connect() {
    const integrator = integrators.find((item) => item.id === "buffer");
    if (!integrator) throw new Error("sem integrador");
    await connection.connect(integrator, BUFFER_KEY);
    expect(await connection.chooseAccount("canal-exemplo")).toBe("saved");
    state.calls.length = 0;
  }
  async function only() {
    const [row, ...others] = await db.select().from(socialPosts);
    expect(others).toHaveLength(0);
    if (!row) throw new Error("sem postagem");
    return row;
  }
  /** Imóvel publicado, com a postagem à espera do dono. */
  async function pending() {
    await connect();
    const id = await createListing(db, house, { purpose: "sale", priceCents: 48_000_000 });
    const offerId = (await findProperty(db, id))?.offers[0]?.id ?? "";
    expect(await addPhotos(db, storage, id, [await photo(60), await photo(90)])).toBe("added");
    const publish = `/painel/imoveis/${id}/ofertas/${offerId}/publicar`;
    expect((await post(publish)).statusCode).toBe(303);
    const changePrice = (priceCents: number) =>
      updateOffer(db, id, offerId, {
        priceCents,
        terms: {
          condoFeeCents: null,
          iptuCents: null,
          iptuPeriod: "month",
          conditions: noConditions(),
        },
      });
    return { id, postId: (await only()).id, changePrice };
  }
  async function approve(id: string, form: Record<string, string> = {}) {
    const { body } = await get(`${POSTS}/${id}`);
    const field = (name: string) =>
      body.match(new RegExp(`name="${name}" value="([^"]+)"`))?.[1] ?? "";
    const shown = { previa: field("previa"), tentativa: field("tentativa") };
    return post(`${POSTS}/${id}/aprovar`, { ...shown, ...form });
  }
  /** Operações pedidas, na ordem, sem as conferências da chave. */
  const operations = () =>
    state.calls
      .map(({ name }) => name)
      .filter((name) => ["upload", "createPost", "publishPostNow", "post"].includes(name));
  const count = (name: string) => operations().filter((item) => item === name).length;
  const publishedIds = () =>
    state.calls
      .filter(({ name }) => name === "publishPostNow")
      .map(({ variables }) => (variables.input as { id: string }).id);
  /** Falha as `times` primeiras vezes de uma operação. */
  const failFirst = (operation: string, failure: BufferFailure, times = 1) => {
    let left = times;
    state.fail = (name) => (name === operation && left-- > 0 ? failure : null);
  };

  it("nada vai ao Buffer sem a aprovação; depois dela, rascunho e publicação uma vez", async () => {
    const { postId } = await pending();
    expect((await get(`${POSTS}/${postId}`)).statusCode).toBe(200);
    await advance(24 * HOUR);
    expect(operations()).toEqual([]);

    await approve(postId);
    await advance(HOUR);
    expect(operations()).toEqual(["upload", "upload", "createPost", "publishPostNow", "post"]);
    const row = await only();
    expect(row).toMatchObject({
      status: "posted",
      url: BUFFER_LINK,
      externalId: "rascunho-1",
      failure: null,
    });
    const create = state.calls.find(({ name }) => name === "createPost");
    expect(create?.variables.input).toMatchObject({
      channelId: "canal-exemplo",
      text: row.caption,
      saveToDraft: true,
      assets: [{ image: { id: "foto-1" } }, { image: { id: "foto-2" } }],
    });
    expect(state.published).toEqual(["rascunho-1"]);
  });

  it("grava o corpo antes do rascunho, e o id e o pedido antes de publicar", async () => {
    const { postId } = await pending();
    const seen: Record<string, Partial<typeof socialPosts.$inferSelect>> = {};
    state.onCall = async (name) => {
      seen[name] = await only();
    };
    await approve(postId);
    expect(seen.createPost).toMatchObject({
      requestBody: expect.stringContaining("saveToDraft"),
      externalId: null,
      requestedAt: null,
    });
    expect(seen.publishPostNow).toMatchObject({
      externalId: "rascunho-1",
      requestedAt: expect.any(Date),
      failure: "unavailable",
    });
  });

  it.each(
    (["upload", "createPost", "publishPostNow", "post"] as const).flatMap((operation) =>
      (["before", "after", 500] as const).map((failure) => [operation, failure] as const),
    ),
  )("falha em %s (%s): continua de onde parou e publica uma vez", async (operation, failure) => {
    const { postId } = await pending();
    failFirst(operation, failure);
    await approve(postId);
    await advance(HOUR);
    expect(await only()).toMatchObject({ status: "posted", url: BUFFER_LINK, failure: null });
    expect(state.published).toHaveLength(1);
    // Só a resposta perdida da criação deixa um rascunho a mais, que não é público.
    const orphan = operation === "createPost" && failure === "after";
    expect(state.posts.filter(({ status }) => status === "draft")).toHaveLength(orphan ? 1 : 0);
    // As fotos já enviadas não vão de novo.
    expect(count("upload")).toBe(operation === "upload" ? 3 : 2);
    // A publicação cuja resposta se perdeu é descoberta pela consulta, sem repetir.
    expect(count("publishPostNow")).toBe(
      operation === "publishPostNow" && failure !== "after" ? 2 : 1,
    );
  });

  it("consulta a situação antes de cada repetição, sempre do mesmo rascunho, até o prazo", async () => {
    const { postId } = await pending();
    state.fail = (name) => (name === "publishPostNow" ? "before" : null);
    await approve(postId);
    expect((await get(`${POSTS}/${postId}`)).body).toContain("sem duplicar a postagem");
    const { requestedAt } = await only();
    await advance(72 * HOUR);
    expect(await only()).toMatchObject({ status: "unconfirmed", failure: "unavailable" });
    expect(count("createPost")).toBe(1);
    expect(new Set(publishedIds())).toEqual(new Set(["rascunho-1"]));
    const steps = operations().slice(3);
    expect(steps.length).toBeGreaterThan(5);
    expect(steps.every((name, i) => name === (i % 2 === 0 ? "publishPostNow" : "post"))).toBe(true);
    // Cabe com folga no limite de pedidos do plano gratuito.
    expect(steps.length).toBeLessThan(30);
    expect((await only()).updatedAt.getTime() - (requestedAt?.getTime() ?? 0)).toBeLessThan(
      RESEND_LIMIT_MS,
    );

    // Sem marcar que conferiu o Instagram, nada sai de novo.
    state.fail = null;
    await approve(postId);
    expect(state.published).toEqual([]);
    await approve(postId, { conferi: "1" });
    await advance(HOUR);
    expect((await only()).status).toBe("posted");
    expect(state.published).toEqual(["rascunho-2"]);
  });

  it("processo parado por mais de um dia não publica ao voltar", async () => {
    const { postId } = await pending();
    state.fail = (name) => (name === "publishPostNow" ? "before" : null);
    await approve(postId);
    state.fail = null;
    current += 30 * HOUR;
    await createDelivery(deliveryDeps).deliverDue();
    expect((await only()).status).toBe("unconfirmed");
    expect(state.published).toEqual([]);
  });

  describe("recusa de publicar", () => {
    it("na primeira vez, com a postagem ainda rascunho: falhou, e tentar de novo cria outra", async () => {
      const { postId } = await pending();
      failFirst("publishPostNow", "UnauthorizedError");
      await approve(postId);
      expect(await only()).toMatchObject({ status: "failed", failure: "rejected" });
      await advance(24 * HOUR);
      expect(state.published).toEqual([]);
      await approve(postId);
      await advance(HOUR);
      expect((await only()).status).toBe("posted");
      expect(state.published).toEqual(["rascunho-2"]);
    });

    it("numa repetição, não prova nada: vale a consulta da situação", async () => {
      const { postId } = await pending();
      // O pedido foi atendido, mas a primeira consulta ainda o mostra como rascunho.
      failFirst("publishPostNow", "after");
      await approve(postId);
      const [item] = state.posts;
      if (!item) throw new Error("sem rascunho");
      item.status = "draft";
      state.onCall = async (name) => {
        if (name === "publishPostNow") item.status = "sent";
      };
      await advance(HOUR);
      expect(await only()).toMatchObject({ status: "posted", url: BUFFER_LINK });
      expect(state.published).toHaveLength(1);
    });

    it("a confirmação lida depois da recusa não se perde se a chave vencer em seguida", async () => {
      const { postId } = await pending();
      failFirst("publishPostNow", "before");
      await approve(postId);
      state.fail = null;
      state.link = null;
      // Outra pessoa publicou o rascunho na tela do serviço, logo depois da consulta.
      state.onCall = async (name) => {
        const [item] = state.posts;
        if (name === "publishPostNow" && item) item.status = "sent";
      };
      await advance(65_000);
      expect(count("publishPostNow")).toBe(2);
      const { status, postedAt } = await only();
      expect(status).toBe("sending");
      expect(postedAt).not.toBeNull();
      state.keys.clear();
      await advance(24 * HOUR);
      expect(await only()).toMatchObject({ status: "posted", url: null, postedAt });
    });

    it("repetição recusada e situação ainda rascunho: não confirmada", async () => {
      const { postId } = await pending();
      failFirst("publishPostNow", "before");
      await approve(postId);
      failFirst("publishPostNow", "UnauthorizedError");
      await advance(HOUR);
      expect(await only()).toMatchObject({ status: "unconfirmed", failure: "rejected" });
      expect(state.published).toEqual([]);
    });
  });

  it("recusada pelo Instagram: falhou, e o mesmo id nunca é publicado de novo", async () => {
    const { postId } = await pending();
    state.outcome = "error";
    await approve(postId);
    await advance(24 * HOUR);
    expect(await only()).toMatchObject({ status: "failed", failure: "not-published" });
    expect(publishedIds()).toEqual(["rascunho-1"]);
    state.outcome = "sent";
    await approve(postId);
    await advance(HOUR);
    expect((await only()).status).toBe("posted");
    expect(publishedIds()).toEqual(["rascunho-1", "rascunho-2"]);
  });

  it("resposta perdida de uma que o Instagram recusou: a consulta a encontra, sem reenviar", async () => {
    const { postId } = await pending();
    state.outcome = "error";
    failFirst("publishPostNow", "after");
    await approve(postId);
    await advance(24 * HOUR);
    expect(await only()).toMatchObject({ status: "failed", failure: "not-published" });
    expect(state.published).toHaveLength(1);
  });

  it("pedido aceito que continua rascunho não é repetido, e fica não confirmada", async () => {
    const { postId } = await pending();
    state.outcome = "draft";
    await approve(postId);
    await advance(24 * HOUR);
    expect((await only()).status).toBe("unconfirmed");
    expect(count("publishPostNow")).toBe(1);
    expect(count("post")).toBeLessThan(10);
    // Consultar de novo só consulta.
    await post(`${POSTS}/${postId}/consultar`);
    await advance(24 * HOUR);
    expect(count("publishPostNow")).toBe(1);
    expect((await only()).status).toBe("unconfirmed");
  });

  it("situação que nunca chega para de consultar e fica não confirmada", async () => {
    const { postId } = await pending();
    state.outcome = "sending";
    await approve(postId);
    await advance(72 * HOUR);
    expect((await only()).status).toBe("unconfirmed");
    expect(count("publishPostNow")).toBe(1);
    expect(count("post")).toBeLessThanOrEqual(10);
    for (const item of state.posts) item.status = "sent";
    await post(`${POSTS}/${postId}/consultar`);
    expect(await only()).toMatchObject({ status: "posted", url: BUFFER_LINK });
  });

  describe("anúncio que mudou depois do rascunho", () => {
    it("antes do pedido que publica: volta a esperar o dono, sem publicar", async () => {
      const { postId, changePrice } = await pending();
      state.onCall = async (name) => {
        if (name === "createPost") await changePrice(50_000_000);
      };
      await approve(postId);
      await advance(24 * HOUR);
      expect(await only()).toMatchObject({
        status: "pending",
        failure: "changed",
        approvedAt: null,
        externalId: null,
      });
      expect(count("publishPostNow")).toBe(0);
      state.onCall = null;
      await approve(postId);
      await advance(HOUR);
      expect(state.published).toEqual(["rascunho-2"]);
      expect(state.posts[1]?.input.text).toContain("500.000,00");
    });

    it("depois de um pedido sem resposta: não confirmada, sem repetir", async () => {
      const { postId, changePrice } = await pending();
      // O pedido foi atendido, mas a primeira consulta ainda o mostra como rascunho.
      failFirst("publishPostNow", "after");
      await approve(postId);
      const [item] = state.posts;
      if (!item) throw new Error("sem rascunho");
      item.status = "draft";
      await changePrice(50_000_000);
      await advance(24 * HOUR);
      expect(await only()).toMatchObject({
        status: "unconfirmed",
        failure: "changed",
        externalId: "rascunho-1",
        requestedAt: expect.any(Date),
      });
      expect(count("publishPostNow")).toBe(1);
      expect((await get(`${POSTS}/${postId}`)).body).toContain("O anúncio mudou, e o Buffer");

      // Sem marcar que conferiu o Instagram, nada sai de novo. A consulta a encontra.
      await approve(postId);
      expect(count("createPost")).toBe(1);
      item.status = "sent";
      await post(`${POSTS}/${postId}/consultar`);
      expect(await only()).toMatchObject({ status: "posted", url: BUFFER_LINK });
      expect(state.published).toEqual(["rascunho-1"]);
    });
  });

  describe("limite do plano", () => {
    it("na criação: diz o motivo, tenta de novo sozinho e, no fim do prazo, falha", async () => {
      const { postId } = await pending();
      state.fail = (name) => (name === "createPost" ? 429 : null);
      await approve(postId);
      expect((await get(`${POSTS}/${postId}`)).body).toContain(
        "O limite do seu plano no Buffer acabou por enquanto.",
      );
      await advance(24 * HOUR);
      expect(await only()).toMatchObject({ status: "failed", failure: "limit-reached" });
      expect((await get(`${POSTS}/${postId}`)).body).toContain(
        "O limite do seu plano no Buffer acabou. Nada foi postado.",
      );
      expect(count("createPost")).toBeLessThan(15);
    });

    it.each([429, "LimitReachedError"] as const)("ao publicar (%s): sai uma vez", async (limit) => {
      const { postId } = await pending();
      failFirst("publishPostNow", limit, 2);
      await approve(postId);
      await advance(HOUR);
      expect(await only()).toMatchObject({ status: "posted", failure: null });
      expect(state.published).toEqual(["rascunho-1"]);
    });
  });

  describe("chave", () => {
    it("vencida antes do rascunho: falhou, com o motivo e onde resolver", async () => {
      const { postId } = await pending();
      state.keys.clear();
      await approve(postId);
      expect(await only()).toMatchObject({ status: "failed", failure: "invalid-key" });
      const { body } = await get(`${POSTS}/${postId}`);
      expect(body).toContain("A chave do Buffer deixou de valer: ela venceu ou foi revogada.");
      expect((await get("/painel")).body).toContain('data-social-problem="invalid-key"');
    });

    it("vencida depois de uma resposta perdida: não confirmada", async () => {
      const { postId } = await pending();
      failFirst("publishPostNow", "after");
      await approve(postId);
      state.keys.clear();
      await advance(HOUR);
      expect(await only()).toMatchObject({ status: "unconfirmed", failure: "invalid-key" });
    });

    it("sem a permissão de criar postagens: falhou, e leva ao passo a passo", async () => {
      const { postId } = await pending();
      state.errors.createPost = { status: 200, code: "FORBIDDEN" };
      await approve(postId);
      expect(await only()).toMatchObject({ status: "failed", failure: "missing-permission" });
      expect((await get(`${POSTS}/${postId}`)).body).toContain("/ligar/buffer");
    });
  });

  describe("queda do processo", () => {
    it("com o rascunho gravado e nenhum pedido feito: publica esse rascunho", async () => {
      const { postId } = await pending();
      let stop = false;
      state.fail = (name) => (name === "upload" ? "before" : null);
      await approve(postId);
      state.fail = null;
      state.calls.length = 0;
      current += HOUR;
      state.onCall = async (name) => {
        if (name === "createPost") stop = true;
      };
      await createDelivery(deliveryDeps, () => stop).deliverDue();
      expect(await only()).toMatchObject({
        status: "sending",
        externalId: "rascunho-1",
        requestedAt: null,
        claim: null,
      });
      state.onCall = null;
      await createDelivery(deliveryDeps).deliverDue();
      expect(operations().slice(-3)).toEqual(["createPost", "post", "publishPostNow"]);
      expect(state.published).toEqual(["rascunho-1"]);
    });

    it("com o pedido registrado e sem a resposta: consulta antes, e não publica de novo", async () => {
      const { postId } = await pending();
      await approve(postId);
      expect(state.published).toHaveLength(1);
      // Como a linha estaria se o processo caísse logo depois do pedido.
      await db
        .update(socialPosts)
        .set({
          failure: "unavailable",
          claim: "processo-que-caiu",
          claimedUntil: new Date(current + 5 * MINUTE),
          dueAt: clock(),
        })
        .where(eq(socialPosts.id, postId));
      current += 6 * MINUTE;
      await createDelivery(deliveryDeps).deliverDue();
      expect((await only()).status).toBe("posted");
      expect(count("publishPostNow")).toBe(1);
    });
  });

  it("dois processos ao mesmo tempo publicam uma vez", async () => {
    const { postId } = await pending();
    failFirst("publishPostNow", "before");
    await approve(postId);
    current += HOUR;
    await Promise.all([1, 2, 3].map(() => createDelivery(deliveryDeps).deliverDue()));
    expect(state.published).toEqual(["rascunho-1"]);
    expect(count("publishPostNow")).toBe(2);
  });

  it("desligado com o rascunho criado: não publica", async () => {
    const { postId } = await pending();
    state.onCall = async (name) => {
      if (name === "createPost") await connection.disconnect();
    };
    await approve(postId);
    await advance(24 * HOUR);
    expect(await only()).toMatchObject({ status: "failed", failure: "not-connected" });
    expect(count("publishPostNow")).toBe(0);
  });

  it("fora do ar, não atrapalha a publicação do anúncio nem o painel", async () => {
    const { id, postId } = await pending();
    state.down = true;
    expect((await approve(postId)).statusCode).toBe(303);
    const other = await createListing(
      db,
      { ...house, title: "Outra casa" },
      { purpose: "sale", priceCents: 30_000_000 },
    );
    const offerId = (await findProperty(db, other))?.offers[0]?.id ?? "";
    await addPhotos(db, storage, other, [await photo(120)]);
    const published = await post(`/painel/imoveis/${other}/ofertas/${offerId}/publicar`);
    expect(published.headers.location).toContain("oferta-publicada");
    expect(await findPublicListing(db, other)).toMatchObject({ id: other });
    for (const url of ["/painel", `/painel/imoveis/${id}`, `${POSTS}/${postId}`]) {
      expect((await get(url)).statusCode, url).toBe(200);
    }
    await advance(24 * HOUR);
    const [row] = await db.select().from(socialPosts).where(eq(socialPosts.id, postId));
    expect(row).toMatchObject({ status: "failed", failure: "unavailable", requestedAt: null });
  });

  it("o registro não leva a chave, a legenda nem o conteúdo do anúncio", async () => {
    const { postId } = await pending();
    for (const failure of [500, "UnauthorizedError", "InvalidInputError"] as const) {
      state.fail = (name) => (name === "publishPostNow" ? failure : null);
      await approve(postId, { conferi: "1" });
      await advance(24 * HOUR);
    }
    expect(log).toContain("redes sociais: postagem não concluída");
    for (const secret of [BUFFER_KEY, house.title, "#portoseguro", "Bairro Exemplo", "o=ig"]) {
      expect(log).not.toContain(secret);
    }
  });
});
