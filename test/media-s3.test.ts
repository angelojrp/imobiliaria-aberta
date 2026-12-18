import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings, offers, properties, propertyPhotos, teamMembers } from "../src/db/schema.js";
import { S3MediaStorage } from "../src/media/s3.js";
import { PHOTO_VARIANTS } from "../src/media/variants.js";
import { identityRows } from "../src/site/settings.js";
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
import { JPEG, PNG, WEBP_LOSSY } from "./fixtures/images.js";
import { multipart, type Upload } from "./fixtures/multipart.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";
import { testS3Env, testS3Settings } from "./s3-helpers.js";

/**
 * Site com as mídias num serviço compatível com S3 (#448), no serviço s3 do
 * compose.dev.yaml: os fluxos do painel e do site gravam, leem e apagam só no
 * bucket, sem nada na pasta MEDIA_DIR.
 */

const listing = {
  type: "apartment",
  title: "Apartamento com mídias no bucket",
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

const uuidOf = (key: string) => key.slice(0, 36);

describe("mídias no S3 (#448)", async () => {
  const prefix = `teste-${randomUUID()}`;
  const { app, db, mailer, config } = await createTestApp(testS3Env(prefix));
  const bucket = new S3MediaStorage(testS3Settings(prefix));
  let users: SeededUsers;

  afterAll(async () => {
    await app.backgroundTasks.settled();
    await resetCatalogData(db);
    await resetAuthData(db);
    await app.close();
  });
  beforeEach(async () => {
    await app.backgroundTasks.settled();
    await resetCatalogData(db);
    await resetAuthData(db);
    for (const key of await bucket.keys()) await bucket.delete(key);
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
  });

  /** Nada de mídia no disco local: MEDIA_DIR fica vazio (ou nem existe). */
  const expectNothingOnDisk = () => {
    const dir = config.MEDIA_DIR;
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  };
  const filesOf = async (key: string) =>
    (await bucket.keys()).filter((name) => name.startsWith(uuidOf(key))).sort();

  async function send(jar: CookieJar, url: string, files: Upload[]) {
    const csrf = await csrfToken(app, jar, "/painel/seguranca");
    const body = multipart({ _csrf: csrf }, files);
    const response = await app.inject({
      method: "POST",
      url,
      headers: { cookie: jar.header(), "content-type": body.contentType },
      payload: body.payload,
    });
    jar.store(response);
    return response;
  }

  async function post(jar: CookieJar, url: string, form: Record<string, string> = {}) {
    const csrf = await csrfToken(app, jar, "/painel/seguranca");
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrf, ...form } });
  }

  const photosOf = (propertyId: string) =>
    db
      .select()
      .from(propertyPhotos)
      .where(eq(propertyPhotos.propertyId, propertyId))
      .orderBy(asc(propertyPhotos.position));

  it("fotos do imóvel: enviar, mostrar, trocar e excluir, só no bucket", async () => {
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListingByPanel(app, jar, listing);
    const sent = await send(jar, `/painel/imoveis/${id}/fotos`, [
      { field: "fotos", filename: "fachada.jpg", data: gradientJpeg(900, 600) },
      { field: "fotos", filename: "sala.png", data: PNG },
    ]);
    expect(sent.statusCode).toBe(303);
    const [first, second] = await photosOf(id);
    if (!first || !second) throw new Error("fotos não gravadas");
    await app.backgroundTasks.settled();
    // A original e as versões reduzidas geradas em segundo plano, no bucket.
    expect(await filesOf(first.storageKey)).toHaveLength(1 + Object.keys(PHOTO_VARIANTS).length);
    expect(await bucket.has(second.storageKey)).toBe(true);

    // Rascunho: a foto responde 404, embora o arquivo esteja no bucket.
    const url = `/fotos/${first.storageKey}`;
    expect((await app.inject({ url })).statusCode).toBe(404);
    const [offer] = await db.select().from(offers).where(eq(offers.propertyId, id));
    if (!offer) throw new Error("oferta não encontrada");
    await post(jar, `/painel/imoveis/${id}/ofertas/${offer.id}/publicar`);
    const shown = await app.inject({ url });
    expect(shown.statusCode).toBe(200);
    expect(shown.headers["content-type"]).toBe("image/jpeg");
    expect(shown.rawPayload.equals((await bucket.get(first.storageKey)) as Buffer)).toBe(true);
    const variant = await app.inject({ url: `/fotos/${uuidOf(first.storageKey)}-480.jpg` });
    expect(variant.statusCode).toBe(200);
    // O painel mostra pela rota própria, sob sessão.
    const panel = await browse(app, jar, {
      url: `/painel/imoveis/${id}/fotos/${first.storageKey}`,
    });
    expect(panel.statusCode).toBe(200);

    // Oferta retirada: 404 de novo.
    await post(jar, `/painel/imoveis/${id}/ofertas/${offer.id}/retirar`);
    expect((await app.inject({ url })).statusCode).toBe(404);

    // Trocar grava a nova e apaga do bucket a antiga com as versões reduzidas.
    const replaced = await send(jar, `/painel/imoveis/${id}/fotos/${first.id}/substituir`, [
      { field: "foto", filename: "nova.webp", data: WEBP_LOSSY },
    ]);
    expect(replaced.statusCode).toBe(303);
    const [renewed] = await photosOf(id);
    await app.backgroundTasks.settled();
    expect(await filesOf(first.storageKey)).toEqual([]);
    expect(await bucket.has(renewed?.storageKey as string)).toBe(true);

    // Excluir apaga a original e as versões reduzidas.
    await app.inject({ url: `/painel/imoveis/${id}/fotos/${second.storageKey}` });
    const removed = await post(jar, `/painel/imoveis/${id}/fotos/${second.id}/remover`);
    expect(removed.headers.location).toBe(`/painel/imoveis/${id}/fotos?aviso=foto-removida`);
    await app.backgroundTasks.settled();
    expect(await filesOf(second.storageKey)).toEqual([]);
    expectNothingOnDisk();
  });

  it("identidade do site e equipe: enviar, mostrar, trocar e remover no bucket", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    expect(
      (
        await send(owner, "/painel/site/logotipo", [
          { field: "imagem", filename: "logo.png", data: PNG },
        ])
      ).statusCode,
    ).toBe(303);
    const logoUrl = (await app.inject({ url: "/" })).body.match(/src="(\/identidade\/[^"]+)"/)?.[1];
    expect(logoUrl).toBeDefined();
    expect((await app.inject({ url: logoUrl as string })).statusCode).toBe(200);
    const [logoKey] = await bucket.keys();
    expect(logoKey).toBeDefined();

    expect(
      (
        await send(owner, "/painel/site/logotipo", [
          { field: "imagem", filename: "novo.jpg", data: JPEG },
        ])
      ).statusCode,
    ).toBe(303);
    expect(await filesOf(logoKey as string)).toEqual([]);
    expect((await app.inject({ url: logoUrl as string })).statusCode).toBe(404);
    expect((await post(owner, "/painel/site/logotipo/remover")).headers.location).toBe(
      "/painel/site?aviso=logo-removido",
    );
    expect(await bucket.keys()).toEqual([]);

    const added = await post(owner, "/painel/site/equipe", {
      name: "Ana Exemplo",
      role: "Locação residencial",
      creci: "00001-F",
      whatsapp: "(73) 99999-0001",
      instagram: "",
      isPublic: "1",
    });
    expect(added.statusCode).toBe(303);
    const [member] = await db.select().from(teamMembers);
    if (!member) throw new Error("pessoa não gravada");
    expect(
      (
        await send(owner, `/painel/site/equipe/${member.id}/foto`, [
          { field: "imagem", filename: "ana.jpg", data: gradientJpeg(600, 600) },
        ])
      ).statusCode,
    ).toBe(303);
    const [withPhoto] = await db.select().from(teamMembers);
    const photoKey = withPhoto?.photoKey as string;
    const portrait = await app.inject({ url: `/equipe/fotos/${uuidOf(photoKey)}-400.jpg` });
    expect(portrait.statusCode).toBe(200);
    expect(await filesOf(photoKey)).toHaveLength(2);
    await post(owner, `/painel/site/equipe/${member.id}/remover`);
    expect(await bucket.keys()).toEqual([]);
    expectNothingOnDisk();
  });

  it("exporta e importa o site com as mídias no bucket", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const id = await createListingByPanel(app, owner, listing);
    await send(owner, `/painel/imoveis/${id}/fotos`, [
      { field: "fotos", filename: "a.jpg", data: JPEG },
      { field: "fotos", filename: "b.png", data: PNG },
    ]);
    await send(owner, "/painel/site/logotipo", [
      { field: "imagem", filename: "logo.png", data: PNG },
    ]);
    const exported = await browse(app, owner, { url: "/painel/dados/exportar" });
    expect(exported.statusCode).toBe(200);
    expect(exported.headers["content-type"]).toBe("application/zip");
    const originals = (await photosOf(id)).map((photo) => photo.storageKey);
    for (const key of originals) expect(exported.rawPayload.includes(key)).toBe(true);

    // Outra instalação, noutro prefixo do mesmo bucket: banco vazio, bucket vazio.
    const targetPrefix = `teste-${randomUUID()}`;
    const target = await createTestApp(testS3Env(targetPrefix));
    const targetBucket = new S3MediaStorage(testS3Settings(targetPrefix));
    try {
      await app.backgroundTasks.settled();
      await resetCatalogData(db);
      await resetAuthData(db);
      users = await seedUsers(db);
      await db
        .insert(appSettings)
        .values(identityRows({ name: "Site Novo", city: "Cidade", color: "#1f5f8b" }));
      const jar = await loginWithLink(target.app, target.mailer, users.owner.email);
      const csrf = await csrfToken(target.app, jar, "/painel/dados");
      const body = multipart({ _csrf: csrf, identidade: "1" }, [
        {
          field: "pacote",
          filename: "exportacao.zip",
          data: exported.rawPayload,
          type: "application/zip",
        },
      ]);
      const imported = await target.app.inject({
        method: "POST",
        url: "/painel/dados/importar",
        headers: { cookie: jar.header(), "content-type": body.contentType },
        payload: body.payload,
      });
      expect(imported.statusCode).toBe(200);
      await target.app.backgroundTasks.settled();
      const [property] = await db.select().from(properties);
      const photos = await photosOf(property?.id as string);
      expect(photos).toHaveLength(2);
      for (const photo of photos) {
        expect(await targetBucket.has(photo.storageKey)).toBe(true);
      }
      const logo = await db.select().from(appSettings).where(eq(appSettings.key, "site.logo"));
      const logoKey = (JSON.parse(logo[0]?.value ?? "{}") as { key?: string }).key as string;
      expect(await targetBucket.has(logoKey)).toBe(true);
      expect(
        existsSync(target.config.MEDIA_DIR) ? readdirSync(target.config.MEDIA_DIR) : [],
      ).toEqual([]);
    } finally {
      await target.app.backgroundTasks.settled();
      for (const key of await targetBucket.keys()) await targetBucket.delete(key);
      await target.app.close();
    }
  });
});

describe("mídias no S3 com o serviço fora do ar (#448)", async () => {
  let server: Server;
  let endpoint = "";
  beforeAll(async () => {
    // Aceita a conexão e nunca responde: o pior caso, um serviço travado.
    server = createServer(() => {});
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it("o site abre, a foto falha dentro do prazo e o log não leva as credenciais", async () => {
    const lines: string[] = [];
    const logStream = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const env = testS3Env();
    const settings = { ...testS3Settings(env.S3_PREFIX), endpoint };
    const { app, db, mailer } = await createTestApp(
      { ...env, S3_ENDPOINT: endpoint, LOG_LEVEL: "info" },
      { logStream, storage: new S3MediaStorage(settings, { readTimeoutMs: 300 }) },
    );
    try {
      await resetCatalogData(db);
      await resetAuthData(db);
      const users = await seedUsers(db);
      await db
        .insert(appSettings)
        .values(
          identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
        );
      const jar = await loginWithLink(app, mailer, users.owner.email);
      const id = await createListingByPanel(app, jar, listing);
      // A foto já está no banco; o arquivo estaria no bucket, que não responde.
      const key = `${randomUUID()}.jpg`;
      const now = new Date();
      await db.insert(propertyPhotos).values({
        id: randomUUID(),
        propertyId: id,
        storageKey: key,
        format: "jpeg",
        width: 900,
        height: 600,
        byteSize: 1000,
        position: 1,
        createdAt: now,
        updatedAt: now,
      });
      const [offer] = await db.select().from(offers).where(eq(offers.propertyId, id));
      const csrf = await csrfToken(app, jar, "/painel/seguranca");
      await browse(app, jar, {
        method: "POST",
        url: `/painel/imoveis/${id}/ofertas/${offer?.id}/publicar`,
        form: { _csrf: csrf },
      });

      // O site abre: as páginas não dependem do bucket.
      const home = await app.inject({ url: "/" });
      expect(home.statusCode).toBe(200);
      expect(home.body).toContain(uuidOf(key));

      // A foto falha dentro do prazo, sem ficar no cache.
      for (const url of [`/fotos/${key}`, `/fotos/${uuidOf(key)}-480.jpg`]) {
        const started = Date.now();
        const photo = await app.inject({ url, headers: { accept: "image/avif,image/*" } });
        expect(Date.now() - started).toBeLessThan(3_000);
        expect(photo.statusCode).toBe(503);
        expect(photo.headers["cache-control"]).toBe("no-store");
        expect(photo.body).toBe("Não foi possível responder.");
      }

      const log = lines.join("");
      expect(log).toContain("Armazenamento S3: falha ao ler (sem resposta: prazo esgotado).");
      for (const secret of [settings.secretAccessKey, settings.accessKeyId]) {
        expect(log).not.toContain(secret);
      }
    } finally {
      await resetCatalogData(db);
      await resetAuthData(db);
      await app.close();
    }
  });
});
