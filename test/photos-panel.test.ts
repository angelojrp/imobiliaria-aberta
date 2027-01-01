import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asc, eq } from "drizzle-orm";
import jpeg from "jpeg-js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_PHOTOS_PER_PROPERTY } from "../src/catalog/photos.js";
import { offers, propertyPhotos } from "../src/db/schema.js";
import { PHOTO_VARIANTS } from "../src/media/variants.js";
import {
  browse,
  type CookieJar,
  createListingByPanel,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import { gradientJpeg } from "./fixtures/bitmaps.js";
import {
  JPEG,
  jpegWithMetadata,
  PNG,
  patternPng,
  pngWithMetadata,
  SECRET_MARKERS,
  SVG,
  WEBP_LOSSY,
} from "./fixtures/images.js";
import { multipart, type Upload } from "./fixtures/multipart.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";

const MISSING_ID = "00000000-0000-4000-8000-000000000000";

/** Endereço de uma versão reduzida (ADR-008 §8): `<uuid>-<variante>.jpg`. */
const variantOf = (storageKey: string, name = "480") => `${storageKey.slice(0, 36)}-${name}.jpg`;

/** PNG entrelaçado, como o de alguns editores de imagem. */
const INTERLACED = {
  width: 40,
  height: 30,
  colorType: 6,
  depth: 8,
  interlaced: true,
} as const;

const listing = {
  type: "apartment",
  title: "Apartamento com vista para o mar",
  description: "Dois quartos, varanda e portaria.",
  bedrooms: "2",
  bathrooms: "1",
  parkingSpaces: "1",
  builtArea: "70",
  landArea: "",
  state: "BA",
  cityCode: "2925303",
  neighborhoodId: "",
  reference: "",
  latitude: "",
  longitude: "",
  locationPrecision: "city",
  purpose: "rent",
  price: "2.500",
};

describe("fotos do anúncio", async () => {
  const { app, db, mailer, config } = await createTestApp();
  const mediaDir = config.MEDIA_DIR;
  let users: SeededUsers;
  afterAll(async () => {
    await app.backgroundTasks.settled();
    await resetCatalogData(db);
    await app.close();
  });
  beforeEach(async () => {
    // A geração das variantes do teste anterior termina antes de limpar o disco.
    await app.backgroundTasks.settled();
    await resetCatalogData(db);
    await resetAuthData(db);
    mailer.messages.length = 0;
    rmSync(mediaDir, { recursive: true, force: true });
    users = await seedUsers(db);
  });

  const createListing = (jar: CookieJar) => createListingByPanel(app, jar, listing);

  async function upload(
    jar: CookieJar,
    url: string,
    files: Upload[],
    options: { csrf?: boolean } = {},
  ) {
    const fields: Record<string, string> = {};
    if (options.csrf !== false) fields._csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
    const body = multipart(fields, files);
    const response = await app.inject({
      method: "POST",
      url,
      headers: { cookie: jar.header(), "content-type": body.contentType },
      payload: body.payload,
    });
    jar.store(response);
    return response;
  }

  const photo = (filename: string, data: Buffer, field = "fotos"): Upload => ({
    field,
    filename,
    data,
  });

  async function post(jar: CookieJar, url: string, fields: Record<string, string> = {}) {
    const csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrf, ...fields } });
  }

  async function photosOf(propertyId: string) {
    return db
      .select()
      .from(propertyPhotos)
      .where(eq(propertyPhotos.propertyId, propertyId))
      .orderBy(asc(propertyPhotos.position));
  }

  async function publish(jar: CookieJar, propertyId: string) {
    const [offer] = await db.select().from(offers).where(eq(offers.propertyId, propertyId));
    if (!offer) throw new Error("oferta não encontrada");
    await post(jar, `/painel/imoveis/${propertyId}/ofertas/${offer.id}/publicar`);
    return offer.id;
  }

  const storedFiles = () => (existsSync(mediaDir) ? readdirSync(mediaDir) : []);
  /** Só as originais, sem as versões reduzidas geradas em segundo plano (#388). */
  const originals = () => storedFiles().filter((name) => /^[0-9a-f-]{36}\./.test(name));
  /** Arquivos de uma foto: a original e as variantes (`<uuid>-<nome>.jpg`). */
  const filesOf = (storageKey: string) =>
    storedFiles().filter((name) => name.startsWith(storageKey.slice(0, 36)));
  /** Variantes de PHOTO_VARIANTS de uma original JPEG, em ordem alfabética. */
  const allVariants = (storageKey: string) =>
    Object.keys(PHOTO_VARIANTS)
      .map((name) => variantOf(storageKey, name))
      .sort();

  it("exige sessão para enviar e para ver as fotos do painel", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const id = await createListing(jar);
    const body = multipart({}, [photo("casa.jpg", JPEG)]);
    const anonymous = await app.inject({
      method: "POST",
      url: `/painel/imoveis/${id}/fotos`,
      headers: { "content-type": body.contentType },
      payload: body.payload,
    });
    expect(anonymous.statusCode).toBe(401);
    expect(await photosOf(id)).toHaveLength(0);
    const page = await app.inject({
      url: `/painel/imoveis/${id}/fotos/00000000-0000-4000-8000-000000000000.jpg`,
    });
    expect(page.statusCode).toBe(303);
    expect(page.headers.location).toMatch(/^\/entrar(\?|$)/);
  });

  it("recusa envio sem token CSRF", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const id = await createListing(jar);
    const response = await upload(jar, `/painel/imoveis/${id}/fotos`, [photo("casa.jpg", JPEG)], {
      csrf: false,
    });
    expect(response.statusCode).toBe(403);
    expect(await photosOf(id)).toHaveLength(0);
    expect(storedFiles()).toHaveLength(0);
  });

  it("assistente envia fotos, que ficam na ordem do envio e sem metadados", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const id = await createListing(jar);
    const response = await upload(jar, `/painel/imoveis/${id}/fotos`, [
      photo("fachada.jpg", jpegWithMetadata(JPEG, 6)),
      photo("sala.png", pngWithMetadata(), "fotos"),
      photo("quarto.webp", WEBP_LOSSY, "fotos"),
    ]);
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe(`/painel/imoveis/${id}/fotos?aviso=fotos-adicionadas`);

    const list = await photosOf(id);
    expect(list.map((item) => [item.position, item.format, item.width, item.height])).toEqual([
      [1, "jpeg", 6, 8],
      [2, "png", 4, 3],
      [3, "webp", 4, 3],
    ]);
    // Chave aleatória, sem o nome enviado; arquivos gravados já limpos.
    for (const item of list) {
      expect(item.storageKey).toMatch(/^[0-9a-f-]{36}\.(jpg|png|webp)$/);
      const stored = readFileSync(join(mediaDir, item.storageKey));
      expect(stored.length).toBe(item.byteSize);
      for (const marker of SECRET_MARKERS) expect(stored.toString("latin1")).not.toContain(marker);
    }

    const page = await browse(app, jar, {
      url: `/painel/imoveis/${id}/fotos?aviso=fotos-adicionadas`,
    });
    expect(page.body).toContain("Fotos adicionadas à galeria.");
    expect(page.body).toContain('src="/assets/photos.js"');
    expect(page.body).not.toContain("fachada.jpg");
    const first = list[0];
    if (!first) throw new Error("sem fotos");
    // A miniatura do painel usa a versão reduzida.
    expect(page.body).toContain(`/painel/imoveis/${id}/fotos/${variantOf(first.storageKey)}`);

    // O painel serve a foto do rascunho, com o tipo fixo do formato conferido.
    const file = await browse(app, jar, { url: `/painel/imoveis/${id}/fotos/${first.storageKey}` });
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toBe("image/jpeg");
    expect(file.headers["x-content-type-options"]).toBe("nosniff");
    expect(file.headers["cache-control"]).toBe("no-store");
    expect(file.rawPayload.equals(readFileSync(join(mediaDir, first.storageKey)))).toBe(true);
  });

  it("recusa SVG e tipos não permitidos com mensagem clara e não grava nada do envio", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);
    const response = await upload(jar, `/painel/imoveis/${id}/fotos`, [
      photo("boa.jpg", JPEG),
      // O nome e o tipo informados mentem; vale o conteúdo.
      { field: "fotos", filename: "planta.jpg", data: SVG, type: "image/jpeg" },
      photo("<b>video.mp4", Buffer.from("não é imagem")),
    ]);
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Nenhuma foto deste envio foi salva");
    expect(response.body).toContain(
      "planta.jpg: não é uma foto em JPEG, PNG ou WebP. SVG e outros formatos não são aceitos.",
    );
    // O nome do arquivo aparece escapado.
    expect(response.body).toContain("&lt;b>video.mp4: não é uma foto");
    expect(response.body).not.toContain("<b>video");
    expect(await photosOf(id)).toHaveLength(0);
    expect(storedFiles()).toHaveLength(0);
  });

  it("avisa quando nenhum arquivo foi escolhido ou quando o arquivo está corrompido", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);
    const empty = await upload(jar, `/painel/imoveis/${id}/fotos`, [
      { field: "fotos", filename: "", data: Buffer.alloc(0), type: "application/octet-stream" },
    ]);
    expect(empty.statusCode).toBe(400);
    expect(empty.body).toContain("Escolha ao menos uma foto.");
    const broken = await upload(jar, `/painel/imoveis/${id}/fotos`, [
      photo("cortada.jpg", JPEG.subarray(0, 120)),
    ]);
    expect(broken.statusCode).toBe(400);
    expect(broken.body).toContain("cortada.jpg: está corrompido ou incompleto.");
    const surplus = await upload(jar, `/painel/imoveis/${id}/fotos`, [
      photo("sobra.png", patternPng(INTERLACED, 1)),
    ]);
    expect(surplus.statusCode).toBe(400);
    expect(surplus.body).toContain("sobra.png: está corrompido ou incompleto.");
    expect(storedFiles()).toHaveLength(0);
  });

  it("entrega a original quando a versão reduzida de um PNG gravado não pode ser gerada", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);
    const sent = await upload(jar, `/painel/imoveis/${id}/fotos`, [
      photo("planta.png", patternPng(INTERLACED)),
    ]);
    expect(sent.statusCode).toBe(303);
    await publish(jar, id);
    await app.backgroundTasks.settled();
    const [stored] = await photosOf(id);
    if (!stored) throw new Error("sem foto");
    // O PNG entrelaçado válido ganha todas as versões.
    expect(filesOf(stored.storageKey).sort()).toEqual(
      [stored.storageKey, ...allVariants(stored.storageKey)].sort(),
    );

    // Arquivo gravado antes da conferência dos dados: só a original, sem versões.
    for (const name of allVariants(stored.storageKey)) rmSync(join(mediaDir, name));
    const old = patternPng(INTERLACED, 1);
    writeFileSync(join(mediaDir, stored.storageKey), old);
    for (let i = 0; i < 3; i++) {
      const response = await app.inject({ url: `/fotos/${variantOf(stored.storageKey)}` });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toBe("image/png");
      expect(response.rawPayload.equals(old)).toBe(true);
    }
    expect(filesOf(stored.storageKey)).toEqual([stored.storageKey]);
  });

  it("recusa arquivo acima de 10 MB e mais de 10 fotos por envio", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);
    const big = Buffer.concat([JPEG, Buffer.alloc(10 * 1024 * 1024)]);
    const tooBig = await upload(jar, `/painel/imoveis/${id}/fotos`, [photo("enorme.jpg", big)]);
    expect(tooBig.statusCode).toBe(413);
    expect(tooBig.body).toContain("enorme.jpg: passa de 10 MB.");

    const many = Array.from({ length: 11 }, (_, index) => photo(`foto-${index}.jpg`, JPEG));
    const tooMany = await upload(jar, `/painel/imoveis/${id}/fotos`, many);
    expect(tooMany.statusCode).toBe(413);
    expect(tooMany.body).toContain("Envie no máximo 10 fotos por vez.");
    expect(await photosOf(id)).toHaveLength(0);
    expect(storedFiles()).toHaveLength(0);
  });

  it(`limita o imóvel a ${MAX_PHOTOS_PER_PROPERTY} fotos`, async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);
    const ten = Array.from({ length: 10 }, (_, index) => photo(`foto-${index}.png`, PNG));
    expect((await upload(jar, `/painel/imoveis/${id}/fotos`, ten)).statusCode).toBe(303);
    expect((await upload(jar, `/painel/imoveis/${id}/fotos`, ten)).statusCode).toBe(303);
    const extra = await upload(jar, `/painel/imoveis/${id}/fotos`, [photo("a-mais.png", PNG)]);
    expect(extra.statusCode).toBe(400);
    expect(extra.body).toContain("O imóvel pode ter até 20 fotos e já tem 20.");
    expect(extra.body).toContain("Exclua alguma para enviar outra.");
    expect(await photosOf(id)).toHaveLength(20);
    expect(originals()).toHaveLength(20);
  });

  it("escolhe a principal e muda a ordem; o site mostra a principal conforme a ordem salva", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const id = await createListing(jar);
    await upload(jar, `/painel/imoveis/${id}/fotos`, [
      photo("a.jpg", JPEG),
      photo("b.png", PNG),
      photo("c.webp", WEBP_LOSSY),
    ]);
    const [a, b, c] = await photosOf(id);
    if (!a || !b || !c) throw new Error("fotos não gravadas");
    const order = async () => (await photosOf(id)).map((item) => item.id);

    const main = await post(jar, `/painel/imoveis/${id}/fotos/${c.id}/principal`);
    expect(main.headers.location).toBe(`/painel/imoveis/${id}/fotos?aviso=foto-principal`);
    expect(await order()).toEqual([c.id, a.id, b.id]);
    expect((await photosOf(id)).map((item) => item.position)).toEqual([1, 2, 3]);

    await post(jar, `/painel/imoveis/${id}/fotos/${b.id}/subir`);
    expect(await order()).toEqual([c.id, b.id, a.id]);
    await post(jar, `/painel/imoveis/${id}/fotos/${c.id}/descer`);
    expect(await order()).toEqual([b.id, c.id, a.id]);
    const stay = await post(jar, `/painel/imoveis/${id}/fotos/${b.id}/subir`);
    expect(stay.headers.location).toBe(`/painel/imoveis/${id}/fotos?aviso=foto-no-lugar`);
    expect(await order()).toEqual([b.id, c.id, a.id]);

    // No painel, a galeria aparece na ordem salva.
    const page = (await browse(app, jar, { url: `/painel/imoveis/${id}/fotos` })).body;
    const positions = [b, c, a].map((item) => page.indexOf(item.storageKey.slice(0, 36)));
    expect(positions.every((value) => value > 0)).toBe(true);
    expect([...positions].sort((x, y) => x - y)).toEqual(positions);

    // No site, a principal (b) depois de publicar.
    expect((await app.inject({ url: "/" })).body).not.toContain(b.storageKey.slice(0, 36));
    await publish(jar, id);
    const home = (await app.inject({ url: "/" })).body;
    expect(home).toContain(`src="/fotos/${variantOf(b.storageKey)}"`);
    // O cartão leva à página do imóvel, onde a principal abre o carrossel.
    const link =
      /class="card-link" href="(\/imoveis\/[^"]+)">Apartamento com vista para o mar</.exec(
        home,
      )?.[1];
    expect(link).toBeDefined();
    const listing = (await app.inject({ url: link as string })).body;
    expect(listing).toContain('alt="Foto principal: Apartamento com vista para o mar"');
    expect(home).not.toContain(c.storageKey.slice(0, 36));
  });

  describe("enquadramento da capa (#615)", () => {
    const tall = patternPng({ ...INTERLACED, width: 30, height: 40 });
    const wide = patternPng(INTERLACED);
    const tabOf = async (jar: CookieJar, id: string) =>
      (await browse(app, jar, { url: `/painel/imoveis/${id}/fotos` })).body;

    it("começa no centro e vale no cartão, sem mudar o arquivo nem a galeria", async () => {
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const id = await createListing(jar);
      expect(await tabOf(jar, id)).not.toContain("cover-preview");
      await upload(jar, `/painel/imoveis/${id}/fotos`, [photo("a.png", tall)]);
      await publish(jar, id);
      const [cover] = await photosOf(id);
      if (!cover) throw new Error("foto não gravada");
      expect(cover.focus).toBe("center");
      const before = await tabOf(jar, id);
      expect(before).toMatch(/<input type="radio" name="focus" value="center" checked/);
      expect(before).not.toContain("style=");
      expect((await app.inject({ url: "/" })).body).not.toContain("focus-");

      const saved = await post(jar, `/painel/imoveis/${id}/fotos/${cover.id}/enquadrar`, {
        focus: "top",
      });
      expect(saved.headers.location).toBe(`/painel/imoveis/${id}/fotos?aviso=capa-enquadrada`);
      const [framed] = await photosOf(id);
      expect(framed).toMatchObject({ focus: "top", storageKey: cover.storageKey });
      const after = await tabOf(jar, id);
      expect(after).toMatch(/<input type="radio" name="focus" value="top" checked/);
      expect(after).toMatch(/<div class="cover-preview">\s*<img class="focus-top"/);
      expect((await app.inject({ url: "/" })).body).toContain('<img class="focus-top"');
      const page = (await app.inject({ url: `/imoveis/${id}` })).body;
      expect(page).toContain(cover.storageKey.slice(0, 36));
      expect(page).not.toContain("focus-");

      // A foto nova não herda o enquadramento da antiga.
      await upload(jar, `/painel/imoveis/${id}/fotos/${cover.id}/substituir`, [
        photo("b.png", tall, "foto"),
      ]);
      expect((await photosOf(id))[0]?.focus).toBe("center");
    });

    it("recusa valor desconhecido, foto de outro imóvel e envio sem CSRF", async () => {
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const id = await createListing(jar);
      const other = await createListing(jar);
      await upload(jar, `/painel/imoveis/${id}/fotos`, [photo("a.png", tall)]);
      const [cover] = await photosOf(id);
      if (!cover) throw new Error("foto não gravada");
      const url = `/painel/imoveis/${id}/fotos/${cover.id}/enquadrar`;
      expect((await post(jar, url, { focus: "left" })).statusCode).toBe(400);
      const foreign = `/painel/imoveis/${other}/fotos/${cover.id}/enquadrar`;
      const refused = await post(jar, foreign, { focus: "top" });
      expect(refused.headers.location).toBe("/painel/imoveis?aviso=nao-encontrado");
      const noToken = await browse(app, jar, { method: "POST", url, form: { focus: "top" } });
      expect(noToken.statusCode).toBe(403);
      expect((await photosOf(id))[0]?.focus).toBe("center");
    });

    it("sugere a foto deitada só quando a capa está em pé", async () => {
      const jar = await loginWithLink(app, mailer, users.assistant.email);
      const id = await createListing(jar);
      const SUGGESTION = "A capa está em pé";
      await upload(jar, `/painel/imoveis/${id}/fotos`, [photo("a.png", tall)]);
      expect(await tabOf(jar, id)).not.toContain(SUGGESTION);
      await upload(jar, `/painel/imoveis/${id}/fotos`, [
        photo("b.png", tall),
        photo("c.png", wide),
      ]);
      const [, , landscape] = await photosOf(id);
      const page = await tabOf(jar, id);
      expect(page).toContain(SUGGESTION);
      expect(page).toContain("Trocar pela foto 3");
      await post(jar, `/painel/imoveis/${id}/fotos/${landscape?.id}/principal`);
      expect((await photosOf(id))[0]?.id).toBe(landscape?.id);
      expect(await tabOf(jar, id)).not.toContain(SUGGESTION);
    });
  });

  it("substitui uma foto mantendo a posição e apaga o arquivo antigo", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const id = await createListing(jar);
    await upload(jar, `/painel/imoveis/${id}/fotos`, [photo("a.jpg", JPEG), photo("b.png", PNG)]);
    const [a, b] = await photosOf(id);
    if (!a || !b) throw new Error("fotos não gravadas");

    const response = await upload(jar, `/painel/imoveis/${id}/fotos/${a.id}/substituir`, [
      photo("nova.webp", WEBP_LOSSY, "foto"),
    ]);
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe(`/painel/imoveis/${id}/fotos?aviso=foto-substituida`);
    const [replaced, second] = await photosOf(id);
    expect(replaced).toMatchObject({ id: a.id, position: 1, format: "webp" });
    expect(replaced?.storageKey).not.toBe(a.storageKey);
    expect(second?.id).toBe(b.id);
    expect(originals().sort()).toEqual([replaced?.storageKey, b.storageKey].sort());
    await app.backgroundTasks.settled();
    // A original antiga sai com as variantes; a nova ganha as dela.
    expect(filesOf(a.storageKey)).toEqual([]);
    expect(filesOf(replaced?.storageKey as string)).toHaveLength(
      1 + Object.keys(PHOTO_VARIANTS).length,
    );

    const refused = await upload(jar, `/painel/imoveis/${id}/fotos/${a.id}/substituir`, [
      photo("desenho.svg", SVG, "foto"),
    ]);
    expect(refused.statusCode).toBe(400);
    expect(refused.body).toContain("desenho.svg: não é uma foto em JPEG, PNG ou WebP.");
    expect((await photosOf(id))[0]?.storageKey).toBe(replaced?.storageKey);
    expect(originals()).toHaveLength(2);

    const missing = await upload(jar, `/painel/imoveis/${id}/fotos/${MISSING_ID}/substituir`, [
      photo("nova.jpg", JPEG, "foto"),
    ]);
    expect(missing.headers.location).toBe("/painel/imoveis?aviso=nao-encontrado");
    expect(originals()).toHaveLength(2);
  });

  it("exclui uma foto, renumera as demais e apaga o arquivo", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);
    await upload(jar, `/painel/imoveis/${id}/fotos`, [
      photo("a.jpg", JPEG),
      photo("b.png", PNG),
      photo("c.webp", WEBP_LOSSY),
    ]);
    const [a, b, c] = await photosOf(id);
    if (!a || !b || !c) throw new Error("fotos não gravadas");
    const response = await post(jar, `/painel/imoveis/${id}/fotos/${a.id}/remover`);
    expect(response.headers.location).toBe(`/painel/imoveis/${id}/fotos?aviso=foto-removida`);
    const list = await photosOf(id);
    expect(list.map((item) => [item.id, item.position])).toEqual([
      [b.id, 1],
      [c.id, 2],
    ]);
    expect(storedFiles()).not.toContain(a.storageKey);
    expect(originals()).toHaveLength(2);
    await app.backgroundTasks.settled();
    expect(filesOf(a.storageKey)).toEqual([]);

    // Foto de outro imóvel não é alcançada pela URL deste.
    const other = await createListing(jar);
    const wrong = await post(jar, `/painel/imoveis/${other}/fotos/${b.id}/remover`);
    expect(wrong.headers.location).toBe("/painel/imoveis?aviso=nao-encontrado");
    expect(await photosOf(id)).toHaveLength(2);
  });

  it("o site só entrega fotos de imóvel com oferta publicada e disponível", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);
    await upload(jar, `/painel/imoveis/${id}/fotos`, [photo("a.jpg", jpegWithMetadata())]);
    const [a] = await photosOf(id);
    if (!a) throw new Error("foto não gravada");
    const url = `/fotos/${a.storageKey}`;

    expect((await app.inject({ url })).statusCode).toBe(404);
    const offerId = await publish(jar, id);
    const visible = await app.inject({ url });
    expect(visible.statusCode).toBe(200);
    expect(visible.headers["content-type"]).toBe("image/jpeg");
    expect(visible.headers["x-content-type-options"]).toBe("nosniff");
    expect(visible.headers["content-security-policy"]).toBe("default-src 'none'; sandbox");
    expect(visible.headers["cache-control"]).toBe("public, max-age=3600");
    for (const marker of SECRET_MARKERS) {
      expect(visible.rawPayload.toString("latin1")).not.toContain(marker);
    }

    await post(jar, `/painel/imoveis/${id}/ofertas/${offerId}/indisponivel`);
    expect((await app.inject({ url })).statusCode).toBe(404);
    await post(jar, `/painel/imoveis/${id}/ofertas/${offerId}/disponivel`);
    expect((await app.inject({ url })).statusCode).toBe(200);
    await post(jar, `/painel/imoveis/${id}/ofertas/${offerId}/retirar`);
    expect((await app.inject({ url })).statusCode).toBe(404);

    // Nome fora do padrão de chave: recusado antes de tocar no disco.
    expect((await app.inject({ url: "/fotos/..%2F..%2Fetc%2Fpasswd" })).statusCode).toBe(400);
    expect((await app.inject({ url: "/fotos/foto.svg" })).statusCode).toBe(400);
  });

  it("gera versões reduzidas sem metadados e apaga todas com a foto", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListing(jar);
    // 1000 × 750 com orientação 6: a câmera gravou deitada, a foto é 750 × 1000 em pé.
    const sent = await upload(jar, `/painel/imoveis/${id}/fotos`, [
      photo("grande.jpg", jpegWithMetadata(gradientJpeg(1000, 750), 6)),
    ]);
    expect(sent.statusCode).toBe(303);
    const [stored] = await photosOf(id);
    if (!stored) throw new Error("sem foto");
    expect([stored.width, stored.height]).toEqual([750, 1000]);
    // As variantes são geradas em segundo plano depois do envio, sem pedido a /fotos (#388).
    await app.backgroundTasks.settled();
    expect(storedFiles().sort()).toEqual(
      [stored.storageKey, ...allVariants(stored.storageKey)].sort(),
    );

    // Rascunho: nem a original nem as variantes aparecem no site.
    expect((await app.inject({ url: `/fotos/${variantOf(stored.storageKey)}` })).statusCode).toBe(
      404,
    );
    await publish(jar, id);

    const home = (await app.inject({ url: "/" })).body;
    expect(home).toContain(`srcset="/fotos/${variantOf(stored.storageKey)} 480w`);
    expect(home).toContain(`/fotos/${variantOf(stored.storageKey, "800")} 750w`);
    // A prévia de compartilhamento usa a variante 1200 × 630 da foto principal, com endereço absoluto.
    expect(home).toMatch(
      new RegExp(
        `<meta property="og:image" content="https://[^"]+/fotos/${variantOf(stored.storageKey, "og")}"`,
      ),
    );

    const expected: [string, number, number][] = [
      ["160", 160, 213],
      ["480", 480, 640],
      ["800", 750, 1000],
      ["og", 750, 394],
    ];
    for (const [name, width, height] of expected) {
      const response = await app.inject({ url: `/fotos/${variantOf(stored.storageKey, name)}` });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toBe("image/jpeg");
      expect(response.headers["cache-control"]).toBe("public, max-age=3600");
      const text = response.rawPayload.toString("latin1");
      for (const marker of SECRET_MARKERS) expect(text).not.toContain(marker);
      expect(text).not.toContain("Exif");
      const decoded = jpeg.decode(response.rawPayload);
      expect([decoded.width, decoded.height]).toEqual([width, height]);
    }
    // Segunda leitura vem do armazenamento, igual.
    const again = await app.inject({ url: `/fotos/${variantOf(stored.storageKey)}` });
    expect(again.rawPayload.length).toBeGreaterThan(0);
    expect(storedFiles()).toHaveLength(1 + Object.keys(PHOTO_VARIANTS).length);

    // Nome de variante desconhecido: recusado pelo schema.
    expect(
      (await app.inject({ url: `/fotos/${variantOf(stored.storageKey, "999")}` })).statusCode,
    ).toBe(400);

    // Substituir apaga a original antiga e as variantes dela.
    await upload(jar, `/painel/imoveis/${id}/fotos/${stored.id}/substituir`, [
      photo("nova.jpg", gradientJpeg(640, 480), "foto"),
    ]);
    const [replaced] = await photosOf(id);
    if (!replaced) throw new Error("sem foto");
    await app.backgroundTasks.settled();
    expect(storedFiles().sort()).toEqual(
      [replaced.storageKey, ...allVariants(replaced.storageKey)].sort(),
    );

    // Foto antiga, de antes da geração no envio: a variante nasce no primeiro pedido.
    rmSync(join(mediaDir, variantOf(replaced.storageKey)));
    const late = await app.inject({ url: `/fotos/${variantOf(replaced.storageKey)}` });
    expect(late.statusCode).toBe(200);
    expect(late.headers["content-type"]).toBe("image/jpeg");
    expect(storedFiles()).toContain(variantOf(replaced.storageKey));

    // Excluir não deixa nada órfão.
    await post(jar, `/painel/imoveis/${id}/fotos/${replaced.id}/remover`);
    expect(storedFiles()).toHaveLength(0);
  });

  it("excluir uma foto pede confirmação, com página sem JavaScript e diálogo com ele", async () => {
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const id = await createListing(jar);
    await upload(jar, `/painel/imoveis/${id}/fotos`, [photo("a.jpg", JPEG), photo("b.jpg", JPEG)]);
    const [first, second] = await photosOf(id);
    if (!first || !second) throw new Error("sem fotos");

    const page = (await browse(app, jar, { url: `/painel/imoveis/${id}/fotos` })).body;
    // O link leva à confirmação; o script troca por um <dialog> que envia o mesmo POST.
    expect(page).toContain(`href="/painel/imoveis/${id}/fotos/${second.id}/excluir"`);
    expect(page).toContain(
      `data-confirm-action="/painel/imoveis/${id}/fotos/${second.id}/remover"`,
    );
    expect(page).toContain('aria-label="Excluir a foto 2"');
    expect(page).toContain('aria-label="Subir a foto 2"');
    expect(page).toContain('src="/assets/confirmar.js"');

    // As ações ficam num <details> por foto (#252), e todas citam a posição.
    const menus = page.match(/<details class="ph-menu">[\s\S]*?<\/details>/g) ?? [];
    const labels = menus.map((menu) =>
      [...menu.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]),
    );
    expect(labels).toEqual([
      [
        "Opções da foto 1",
        "Descer a foto 1",
        "Arquivo para substituir a foto 1",
        "Substituir a foto 1",
        "Excluir a foto 1",
      ],
      [
        "Opções da foto 2",
        "Tornar principal a foto 2",
        "Subir a foto 2",
        "Arquivo para substituir a foto 2",
        "Substituir a foto 2",
        "Excluir a foto 2",
      ],
    ]);
    expect(page.match(/>Principal</g)).toHaveLength(1);

    const confirm = await browse(app, jar, {
      url: `/painel/imoveis/${id}/fotos/${second.id}/excluir`,
    });
    expect(confirm.statusCode).toBe(200);
    expect(confirm.body).toContain("Excluir a foto 2?");
    expect(confirm.body).toContain(`href="/painel/imoveis/${id}/fotos"`);
    expect(await photosOf(id)).toHaveLength(2);

    await post(jar, `/painel/imoveis/${id}/fotos/${second.id}/remover`);
    expect(await photosOf(id)).toHaveLength(1);
  });
});
