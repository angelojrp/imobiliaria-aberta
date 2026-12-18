import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { copyMedia, parseDirection, storageOf } from "../src/media/copy.js";
import { newStorageKey } from "../src/media/keys.js";
import { S3MediaStorage } from "../src/media/s3.js";
import { LocalDiskStorage, type MediaStorage } from "../src/media/storage.js";
import { testS3Env } from "./s3-helpers.js";

/** Cópia das mídias entre o disco e o S3 (#448), com as mesmas chaves. */

async function seed(storage: MediaStorage): Promise<Map<string, Buffer>> {
  const original = newStorageKey("jpg");
  const files = new Map<string, Buffer>([
    [original, Buffer.from("foto original")],
    [`${original.slice(0, 36)}-480.jpg`, Buffer.from("versão reduzida")],
    [newStorageKey("png"), Buffer.from("logotipo")],
  ]);
  for (const [key, data] of files) await storage.put(key, data);
  return files;
}

async function contents(storage: MediaStorage): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const key of await storage.keys()) found.set(key, String(await storage.get(key)));
  return found;
}

describe("cópia das mídias entre disco e S3", () => {
  const config = () =>
    loadConfig({
      NODE_ENV: "production",
      DATABASE_URL: "mysql://usuario:senha@127.0.0.1:3306/banco",
      BASE_URL: "https://imobiliaria-exemplo.test",
      AUTH_SECRET: "segredo-ficticio-0123456789abcdef0123",
      MEDIA_DIR: join(mkdtempSync(join(tmpdir(), "copia-midias-")), "fotos"),
      ...testS3Env(`teste-${randomUUID()}`),
      MEDIA_STORAGE: "disk",
    });

  it("leva do disco para o bucket e de volta, com as mesmas chaves, sem apagar a origem", async () => {
    const site = config();
    const disk = storageOf("disk", site);
    const bucket = storageOf("s3", site);
    expect(disk).toBeInstanceOf(LocalDiskStorage);
    expect(bucket).toBeInstanceOf(S3MediaStorage);
    const files = await seed(disk);
    const expected = new Map([...files].map(([key, data]) => [key, String(data)]));

    const progress: string[] = [];
    const up = await copyMedia(disk, bucket, (done, total) => progress.push(`${done}/${total}`));
    expect(up.copied).toBe(3);
    expect(progress).toEqual(["1/3", "2/3", "3/3"]);
    expect(await contents(bucket)).toEqual(expected);
    expect(await contents(disk)).toEqual(expected);

    // De volta, para outro disco: o bucket guarda tudo de que o site precisa.
    const restored = new LocalDiskStorage(mkdtempSync(join(tmpdir(), "copia-midias-volta-")));
    expect((await copyMedia(bucket, restored)).copied).toBe(3);
    expect(await contents(restored)).toEqual(expected);

    // Rodar de novo não duplica nada.
    expect((await copyMedia(disk, bucket)).copied).toBe(3);
    expect((await bucket.keys()).length).toBe(3);
    for (const key of await bucket.keys()) await bucket.delete(key);
  });

  it("origem vazia não copia nada", async () => {
    const site = config();
    expect(await copyMedia(storageOf("disk", site), storageOf("s3", site))).toEqual({ copied: 0 });
  });

  it("aceita só disk s3 ou s3 disk", () => {
    expect(parseDirection(["disk", "s3"])).toEqual(["disk", "s3"]);
    expect(parseDirection(["s3", "disk"])).toEqual(["s3", "disk"]);
    for (const args of [[], ["disk"], ["disk", "disk"], ["s3", "nuvem"], ["disk", "s3", "x"]]) {
      expect(() => parseDirection(args)).toThrow("Uso: node dist/media/copy.js disk s3");
    }
  });

  it("com o S3 incompleto, diz o que falta", () => {
    const site = { ...config(), S3_BUCKET: "" };
    expect(() => storageOf("s3", site)).toThrow("MEDIA_STORAGE=s3 precisa também de S3_BUCKET.");
  });
});
