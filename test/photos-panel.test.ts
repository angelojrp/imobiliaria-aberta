import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_PHOTOS_PER_PROPERTY } from "../src/catalog/photos.js";
import { offers, propertyPhotos } from "../src/db/schema.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import {
  JPEG,
  jpegWithMetadata,
  PNG,
  pngWithMetadata,
  SECRET_MARKERS,
  SVG,
  WEBP_LOSSY,
} from "./fixtures/images.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";

const MISSING_ID = "00000000-0000-4000-8000-000000000000";

const listing = {
  type: "apartment",
  title: "Apartamento com vista para o mar",
  description: "Dois quartos, varanda e portaria.",
  bedrooms: "2",
  bathrooms: "1",
  parkingSpaces: "1",
  builtArea: "70",
  landArea: "",
  city: "Porto Seguro",
  neighborhood: "Centro",
  reference: "",
  latitude: "",
  longitude: "",
  locationPrecision: "neighborhood",
  purpose: "rent",
  price: "2.500",
};

interface Upload {
  field: string;
  filename: string;
  data: Buffer;
  type?: string;
}

/** Corpo multipart/form-data, como um formulário com enctype multipart. */
function multipart(fields: Record<string, string>, files: Upload[]) {
  const boundary = `----teste${randomBytes(8).toString("hex")}`;
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  }
  for (const file of files) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.type ?? "image/jpeg"}\r\n\r\n`,
      ),
      file.data,
      Buffer.from("\r\n"),
    );
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

describe("fotos do anúncio", async () => {
  const { app, db, mailer, config } = await createTestApp();
  const mediaDir = config.MEDIA_DIR;
  let users: SeededUsers;
  afterAll(async () => {
    await resetCatalogData(db);
    await app.close();
  });
  beforeEach(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    mailer.messages.length = 0;
    rmSync(mediaDir, { recursive: true, force: true });
    users = await seedUsers(db);
  });

  async function createListing(jar: CookieJar) {
    const csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
    const response = await browse(app, jar, {
      method: "POST",
      url: "/painel/imoveis",
      form: { _csrf: csrf, ...listing },
    });
    const match = String(response.headers.location).match(/imoveis\/([0-9a-f-]{36})\?/);
    if (!match?.[1]) throw new Error(`redirecionamento inesperado: ${response.headers.location}`);
    return match[1];
  }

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

  async function post(jar: CookieJar, url: string) {
    const csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrf } });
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
    expect(page.headers.location).toBe("/entrar");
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
    expect(response.headers.location).toBe(`/painel/imoveis/${id}?aviso=fotos-adicionadas`);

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

    const page = await browse(app, jar, { url: `/painel/imoveis/${id}?aviso=fotos-adicionadas` });
    expect(page.body).toContain("Fotos adicionadas à galeria.");
    expect(page.body).toContain('src="/assets/photos.js"');
    expect(page.body).not.toContain("fachada.jpg");
    const first = list[0];
    if (!first) throw new Error("sem fotos");
    expect(page.body).toContain(`/painel/imoveis/${id}/fotos/${first.storageKey}`);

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
    expect(storedFiles()).toHaveLength(20);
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
    expect(main.headers.location).toBe(`/painel/imoveis/${id}?aviso=foto-principal`);
    expect(await order()).toEqual([c.id, a.id, b.id]);
    expect((await photosOf(id)).map((item) => item.position)).toEqual([1, 2, 3]);

    await post(jar, `/painel/imoveis/${id}/fotos/${b.id}/subir`);
    expect(await order()).toEqual([c.id, b.id, a.id]);
    await post(jar, `/painel/imoveis/${id}/fotos/${c.id}/descer`);
    expect(await order()).toEqual([b.id, c.id, a.id]);
    const stay = await post(jar, `/painel/imoveis/${id}/fotos/${b.id}/subir`);
    expect(stay.headers.location).toBe(`/painel/imoveis/${id}?aviso=foto-no-lugar`);
    expect(await order()).toEqual([b.id, c.id, a.id]);

    // No painel, a galeria aparece na ordem salva.
    const page = (await browse(app, jar, { url: `/painel/imoveis/${id}` })).body;
    const positions = [b, c, a].map((item) => page.indexOf(item.storageKey));
    expect(positions.every((value) => value > 0)).toBe(true);
    expect([...positions].sort((x, y) => x - y)).toEqual(positions);

    // No site, a principal (b) depois de publicar.
    expect((await app.inject({ url: "/" })).body).not.toContain(b.storageKey);
    await publish(jar, id);
    const home = (await app.inject({ url: "/" })).body;
    expect(home).toContain(`src="/fotos/${b.storageKey}"`);
    expect(home).toContain('alt="Foto principal: Apartamento com vista para o mar"');
    expect(home).not.toContain(c.storageKey);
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
    expect(response.headers.location).toBe(`/painel/imoveis/${id}?aviso=foto-substituida`);
    const [replaced, second] = await photosOf(id);
    expect(replaced).toMatchObject({ id: a.id, position: 1, format: "webp" });
    expect(replaced?.storageKey).not.toBe(a.storageKey);
    expect(second?.id).toBe(b.id);
    expect(storedFiles().sort()).toEqual([replaced?.storageKey, b.storageKey].sort());

    const refused = await upload(jar, `/painel/imoveis/${id}/fotos/${a.id}/substituir`, [
      photo("desenho.svg", SVG, "foto"),
    ]);
    expect(refused.statusCode).toBe(400);
    expect(refused.body).toContain("desenho.svg: não é uma foto em JPEG, PNG ou WebP.");
    expect((await photosOf(id))[0]?.storageKey).toBe(replaced?.storageKey);
    expect(storedFiles()).toHaveLength(2);

    const missing = await upload(jar, `/painel/imoveis/${id}/fotos/${MISSING_ID}/substituir`, [
      photo("nova.jpg", JPEG, "foto"),
    ]);
    expect(missing.headers.location).toBe("/painel/imoveis?aviso=nao-encontrado");
    expect(storedFiles()).toHaveLength(2);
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
    expect(response.headers.location).toBe(`/painel/imoveis/${id}?aviso=foto-removida`);
    const list = await photosOf(id);
    expect(list.map((item) => [item.id, item.position])).toEqual([
      [b.id, 1],
      [c.id, 2],
    ]);
    expect(storedFiles()).not.toContain(a.storageKey);
    expect(storedFiles()).toHaveLength(2);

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
});
