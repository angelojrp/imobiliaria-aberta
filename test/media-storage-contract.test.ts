import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newStorageKey } from "../src/media/keys.js";
import { MediaStorageError, parseListPage, S3MediaStorage } from "../src/media/s3.js";
import { LocalDiskStorage, type MediaStorage } from "../src/media/storage.js";
import { testS3Settings } from "./s3-helpers.js";

/**
 * Contrato do armazenamento das mídias (#448): os mesmos testes no disco e no
 * serviço compatível com S3 local (serviço s3 do compose.dev.yaml).
 */

const variantOf = (key: string, name: string) => `${key.slice(0, 36)}-${name}.jpg`;

const implementations: [string, () => MediaStorage][] = [
  [
    "disco",
    () => new LocalDiskStorage(join(mkdtempSync(join(tmpdir(), "contrato-midias-")), "fotos")),
  ],
  ["S3", () => new S3MediaStorage(testS3Settings())],
];

describe.each(implementations)("armazenamento das mídias: %s", (_name, create) => {
  it("grava, lê, confere e apaga pela chave", async () => {
    const storage = create();
    const key = newStorageKey("jpg");
    expect(await storage.get(key)).toBeNull();
    expect(await storage.has(key)).toBe(false);
    await storage.put(key, Buffer.from("conteúdo da foto"));
    expect((await storage.get(key))?.toString()).toBe("conteúdo da foto");
    expect(await storage.has(key)).toBe(true);
    // Gravar de novo troca o conteúdo.
    await storage.put(key, Buffer.from("outra versão"));
    expect((await storage.get(key))?.toString()).toBe("outra versão");
    await storage.delete(key);
    // Apagar o que não existe não é erro.
    await storage.delete(key);
    expect(await storage.get(key)).toBeNull();
    expect(await storage.has(key)).toBe(false);
  });

  it("guarda o conteúdo binário byte a byte, inclusive vazio", async () => {
    const storage = create();
    const binary = Buffer.from(Array.from({ length: 70_000 }, (_, index) => index % 256));
    const key = newStorageKey("png");
    await storage.put(key, binary);
    expect((await storage.get(key))?.equals(binary)).toBe(true);
    const empty = newStorageKey("webp");
    await storage.put(empty, Buffer.alloc(0));
    expect((await storage.get(empty))?.length).toBe(0);
    expect(await storage.has(empty)).toBe(true);
  });

  it("lista as originais e as variantes guardadas", async () => {
    const storage = create();
    expect(await storage.keys()).toEqual([]);
    const original = newStorageKey("jpg");
    const variant = variantOf(original, "480");
    const other = newStorageKey("png");
    for (const key of [original, variant, other]) await storage.put(key, Buffer.from(key));
    expect((await storage.keys()).sort()).toEqual([original, variant, other].sort());
    await storage.delete(variant);
    expect((await storage.keys()).sort()).toEqual([original, other].sort());
  });

  it("recusa chaves fora do padrão, como caminhos", async () => {
    const storage = create();
    for (const key of ["../segredo.jpg", "foto.svg", "a/b.jpg", "", `${randomUUID()}.JPG`]) {
      await expect(storage.get(key)).rejects.toThrow("Chave de armazenamento inválida.");
      await expect(storage.has(key)).rejects.toThrow("Chave de armazenamento inválida.");
      await expect(storage.put(key, Buffer.from("x"))).rejects.toThrow(
        "Chave de armazenamento inválida.",
      );
      await expect(storage.delete(key)).rejects.toThrow("Chave de armazenamento inválida.");
    }
  });
});

describe("armazenamento no disco", () => {
  it("lista só as chaves válidas, sem temporários nem arquivos de fora", async () => {
    const dir = mkdtempSync(join(tmpdir(), "contrato-midias-"));
    const storage = new LocalDiskStorage(dir);
    const key = newStorageKey("jpg");
    await storage.put(key, Buffer.from("x"));
    writeFileSync(join(dir, "leia-me.txt"), "não é mídia");
    writeFileSync(join(dir, `.${randomUUID()}.tmp`), "temporário");
    expect(await storage.keys()).toEqual([key]);
  });

  it("falha de disco é erro, e não arquivo inexistente", async () => {
    const dir = mkdtempSync(join(tmpdir(), "contrato-midias-"));
    const file = join(dir, "arquivo");
    writeFileSync(file, "x");
    // A pasta das fotos é um arquivo: ler dá ENOTDIR, que não é "não existe".
    const storage = new LocalDiskStorage(file);
    await expect(storage.get(newStorageKey("jpg"))).rejects.toThrow();
    await expect(storage.has(newStorageKey("jpg"))).rejects.toThrow();
  });
});

describe("armazenamento no S3", () => {
  it("instalações com prefixos diferentes no mesmo bucket não se enxergam", async () => {
    const base = `teste-${randomUUID()}`;
    const first = new S3MediaStorage(testS3Settings(base));
    // Prefixo que começa igual ao outro, um debaixo do outro e a raiz do bucket.
    const lookalike = new S3MediaStorage(testS3Settings(`${base}x`));
    const nested = new S3MediaStorage(testS3Settings(`${base}/filha`));
    const root = new S3MediaStorage(testS3Settings(""));
    const sites = [first, lookalike, nested, root];
    const keys = sites.map(() => newStorageKey("jpg"));
    for (const [index, site] of sites.entries()) {
      await site.put(keys[index] as string, Buffer.from(`site ${index}`));
    }
    try {
      for (const [index, site] of sites.entries()) {
        const listed = await site.keys();
        expect(listed).toContain(keys[index]);
        for (const [other, key] of keys.entries()) {
          if (other === index) continue;
          expect(listed).not.toContain(key);
          expect(await site.get(key)).toBeNull();
          expect(await site.has(key)).toBe(false);
          // Apagar a chave de outro site não apaga o arquivo dele.
          await site.delete(key);
          expect((await sites[other]?.get(key))?.toString()).toBe(`site ${other}`);
        }
      }
    } finally {
      for (const [index, site] of sites.entries()) await site.delete(keys[index] as string);
    }
  });

  it("aceita o prefixo com barras nas pontas e o endereço com barra no fim", async () => {
    const prefix = `teste-${randomUUID()}`;
    const settings = testS3Settings(`/${prefix}/`);
    const storage = new S3MediaStorage({ ...settings, endpoint: `${settings.endpoint}/` });
    const key = newStorageKey("jpg");
    await storage.put(key, Buffer.from("x"));
    expect(await new S3MediaStorage(testS3Settings(prefix)).has(key)).toBe(true);
    await storage.delete(key);
  });

  it("bucket inexistente é erro, nunca arquivo inexistente", async () => {
    const storage = new S3MediaStorage({
      ...testS3Settings(),
      bucket: `sem-bucket-${randomUUID().slice(0, 8)}`,
    });
    const key = newStorageKey("jpg");
    for (const call of [
      () => storage.get(key),
      () => storage.has(key),
      () => storage.delete(key),
      () => storage.keys(),
    ]) {
      const error = await call().catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(MediaStorageError);
      expect((error as MediaStorageError).failure).toMatchObject({
        status: 404,
        code: "NoSuchBucket",
      });
      expect((error as MediaStorageError).statusCode).toBe(503);
    }
  });

  it("credencial recusada é erro, e a mensagem não leva as credenciais", async () => {
    const settings = testS3Settings();
    const storage = new S3MediaStorage({ ...settings, secretAccessKey: "segredo-errado-ficticio" });
    const error = (await storage
      .put(newStorageKey("jpg"), Buffer.from("x"))
      .catch((thrown: unknown) => thrown)) as MediaStorageError;
    expect(error).toBeInstanceOf(MediaStorageError);
    expect(error.failure.status).toBe(403);
    expect(error.message).toMatch(/^Armazenamento S3: falha ao gravar \(HTTP 403/);
    const logged = JSON.stringify({ ...error, message: error.message, stack: error.stack });
    for (const secret of ["segredo-errado-ficticio", settings.accessKeyId, settings.endpoint]) {
      expect(logged).not.toContain(secret);
    }
    const missing = (await storage
      .get(newStorageKey("jpg"))
      .catch((thrown: unknown) => thrown)) as MediaStorageError;
    expect(missing).toBeInstanceOf(MediaStorageError);
  });

  describe("serviço lento ou fora do ar", () => {
    let server: Server;
    let endpoint: string;
    let requests = 0;
    beforeAll(async () => {
      // Aceita a conexão e nunca responde.
      server = createServer(() => {
        requests++;
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });

    it("a chamada falha dentro do prazo", async () => {
      const storage = new S3MediaStorage(
        { ...testS3Settings(), endpoint },
        { readTimeoutMs: 300, writeTimeoutMs: 300 },
      );
      const started = Date.now();
      const error = (await storage
        .get(newStorageKey("jpg"))
        .catch((thrown: unknown) => thrown)) as MediaStorageError;
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(error).toBeInstanceOf(MediaStorageError);
      expect(error.failure).toEqual({ timeout: true });
      expect(error.message).toBe("Armazenamento S3: falha ao ler (sem resposta: prazo esgotado).");
      await expect(storage.put(newStorageKey("jpg"), Buffer.from("x"))).rejects.toThrow(
        "prazo esgotado",
      );
      expect(requests).toBeGreaterThan(0);
    });

    it("sem serviço no endereço, o erro diz a causa da rede depois de uma nova tentativa", async () => {
      const closed = createServer();
      await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
      const port = (closed.address() as AddressInfo).port;
      await new Promise((resolve) => closed.close(resolve));
      let calls = 0;
      const counting: typeof fetch = (input, init) => {
        calls++;
        return fetch(input, init);
      };
      const storage = new S3MediaStorage(
        { ...testS3Settings(), endpoint: `http://127.0.0.1:${port}` },
        { fetch: counting },
      );
      const error = (await storage
        .has(newStorageKey("jpg"))
        .catch((thrown: unknown) => thrown)) as MediaStorageError;
      expect(error).toBeInstanceOf(MediaStorageError);
      expect(error.failure).toEqual({ code: "ECONNREFUSED" });
      expect(calls).toBe(2);
    });
  });

  it("tenta de novo uma vez quando o serviço pede para esperar", async () => {
    const statuses = [503, 200];
    const seen: string[] = [];
    const fake: typeof fetch = async (input, init) => {
      seen.push(`${init?.method} ${String(input)}`);
      return new Response("conteúdo", { status: statuses.shift() ?? 500 });
    };
    const storage = new S3MediaStorage(testS3Settings("p"), { fetch: fake });
    const key = newStorageKey("jpg");
    expect((await storage.get(key))?.toString()).toBe("conteúdo");
    expect(seen).toHaveLength(2);
    expect(seen[0]).toMatch(new RegExp(`^GET http://[^/]+/imobiliaria-aberta-teste/p/${key}$`));
    // Duas respostas ruins seguidas: erro, sem terceira tentativa.
    statuses.push(500, 500, 200);
    await expect(storage.get(key)).rejects.toThrow("HTTP 500");
    expect(seen).toHaveLength(4);
  });

  it("404 sem o código NoSuchKey é erro, e redirecionamento também", async () => {
    let response = () => new Response("<html>não achei</html>", { status: 404 });
    const storage = new S3MediaStorage(testS3Settings(), { fetch: async () => response() });
    const key = newStorageKey("jpg");
    await expect(storage.get(key)).rejects.toThrow("falha ao ler (HTTP 404).");
    await expect(storage.has(key)).rejects.toThrow("HTTP 404");
    response = () =>
      new Response("<Error><Code>PermanentRedirect</Code></Error>", {
        status: 301,
        headers: { location: "https://outro.exemplo.test" },
      });
    await expect(storage.get(key)).rejects.toThrow("HTTP 301, PermanentRedirect");
  });

  it("não lê um arquivo maior que o limite", async () => {
    const storage = new S3MediaStorage(testS3Settings(), {
      fetch: async () =>
        new Response("x", { status: 200, headers: { "content-length": String(64 * 1024 ** 2) } }),
    });
    await expect(storage.get(newStorageKey("jpg"))).rejects.toBeInstanceOf(MediaStorageError);
  });

  it("percorre as páginas da listagem", async () => {
    const a = newStorageKey("jpg");
    const b = newStorageKey("png");
    const pages = [
      `<ListBucketResult><Contents><Key>p/${a}</Key></Contents><Contents><Key>p/leia-me.txt</Key></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>m&amp;1</NextContinuationToken></ListBucketResult>`,
      `<ListBucketResult><Contents><Key>p/${b}</Key></Contents><IsTruncated>false</IsTruncated></ListBucketResult>`,
    ];
    const urls: URL[] = [];
    const storage = new S3MediaStorage(testS3Settings("p"), {
      fetch: async (input) => {
        urls.push(new URL(String(input)));
        return new Response(pages.shift(), { status: 200 });
      },
    });
    expect(await storage.keys()).toEqual([a, b]);
    expect(urls.map((url) => url.searchParams.get("continuation-token"))).toEqual([null, "m&1"]);
    expect(urls[0]?.searchParams.get("prefix")).toBe("p/");
    expect(urls[0]?.searchParams.get("delimiter")).toBe("/");
  });

  it("lê a página da listagem com entidades do XML", () => {
    expect(
      parseListPage(
        "<R><Contents><Key>a&lt;b&#38;c&#x41;</Key><Size>1</Size></Contents><IsTruncated>false</IsTruncated><NextContinuationToken>x</NextContinuationToken></R>",
      ),
    ).toEqual({ keys: ["a<b&cA"], next: undefined });
  });
});
