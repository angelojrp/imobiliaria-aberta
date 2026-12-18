import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { S3MediaStorage } from "../src/media/s3.js";
import { createStorage, LocalDiskStorage, newStorageKey } from "../src/media/storage.js";

const productionEnv = {
  NODE_ENV: "production",
  DATABASE_URL: "mysql://usuario:senha@127.0.0.1:3306/banco",
  BASE_URL: "https://imobiliaria-exemplo.test",
  AUTH_SECRET: "segredo-ficticio-0123456789abcdef0123",
};

describe("armazenamento das fotos", () => {
  it("grava, lê e apaga pela chave, sem deixar temporários", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "imobiliaria-aberta-storage-")), "fotos");
    const storage = new LocalDiskStorage(dir);
    const key = newStorageKey("jpg");
    expect(key).toMatch(/^[0-9a-f-]{36}\.jpg$/);
    expect(await storage.get(key)).toBeNull();
    await storage.put(key, Buffer.from("conteúdo"));
    expect((await storage.get(key))?.toString()).toBe("conteúdo");
    expect(readdirSync(dir)).toEqual([key]);
    expect(statSync(join(dir, key)).mode & 0o777).toBe(0o640);
    await storage.delete(key);
    await storage.delete(key);
    expect(await storage.get(key)).toBeNull();
  });

  it("recusa chaves fora do padrão, como caminhos", async () => {
    const storage = new LocalDiskStorage(
      mkdtempSync(join(tmpdir(), "imobiliaria-aberta-storage-")),
    );
    for (const key of ["../segredo.jpg", "foto.svg", "a/b.jpg", ""]) {
      await expect(storage.get(key)).rejects.toThrow("Chave de armazenamento inválida.");
      await expect(storage.put(key, Buffer.from("x"))).rejects.toThrow();
    }
  });

  it("em produção exige MEDIA_DIR absoluto e fora da pasta da aplicação", () => {
    expect(() => loadConfig(productionEnv)).toThrow("MEDIA_DIR precisa ser um caminho absoluto");
    expect(() => loadConfig({ ...productionEnv, MEDIA_DIR: "fotos" })).toThrow(
      "MEDIA_DIR precisa ser um caminho absoluto",
    );
    expect(() => loadConfig({ ...productionEnv, MEDIA_DIR: resolve("storage/media") })).toThrow(
      "MEDIA_DIR não pode ficar dentro da pasta da aplicação",
    );
    const outside = mkdtempSync(join(tmpdir(), "imobiliaria-aberta-media-"));
    expect(loadConfig({ ...productionEnv, MEDIA_DIR: outside }).MEDIA_DIR).toBe(outside);
  });

  it("fora de produção usa storage/media por padrão", () => {
    expect(loadConfig({ ...productionEnv, NODE_ENV: "development" }).MEDIA_DIR).toBe(
      "storage/media",
    );
  });

  const s3Env = {
    MEDIA_STORAGE: "s3",
    S3_ENDPOINT: "https://s3.exemplo.test",
    S3_REGION: "us-east-1",
    S3_BUCKET: "fotos-exemplo",
    S3_ACCESS_KEY_ID: "chave-ficticia",
    S3_SECRET_ACCESS_KEY: "segredo-ficticio",
  };

  it("sem MEDIA_STORAGE, ou com ela vazia, as mídias ficam no disco", () => {
    const outside = mkdtempSync(join(tmpdir(), "imobiliaria-aberta-media-"));
    for (const value of [undefined, "", "  "]) {
      const config = loadConfig({ ...productionEnv, MEDIA_DIR: outside, MEDIA_STORAGE: value });
      expect(config.MEDIA_STORAGE).toBe("disk");
      expect(createStorage(config)).toBeInstanceOf(LocalDiskStorage);
    }
    expect(() =>
      loadConfig({ ...productionEnv, MEDIA_DIR: outside, MEDIA_STORAGE: "nuvem" }),
    ).toThrow();
  });

  it("com MEDIA_STORAGE=s3, não inicia sem a configuração completa e diz o que falta", () => {
    expect(() => loadConfig({ ...productionEnv, MEDIA_STORAGE: "s3" })).toThrow(
      "MEDIA_STORAGE=s3 precisa também de S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY.",
    );
    expect(() => loadConfig({ ...productionEnv, ...s3Env, S3_SECRET_ACCESS_KEY: " " })).toThrow(
      "MEDIA_STORAGE=s3 precisa também de S3_SECRET_ACCESS_KEY.",
    );
    // Variáveis do S3 sem MEDIA_STORAGE=s3 não mudam nada.
    const outside = mkdtempSync(join(tmpdir(), "imobiliaria-aberta-media-"));
    const disk = loadConfig({
      ...productionEnv,
      ...s3Env,
      MEDIA_STORAGE: "disk",
      MEDIA_DIR: outside,
    });
    expect(createStorage(disk)).toBeInstanceOf(LocalDiskStorage);
  });

  it("com MEDIA_STORAGE=s3, MEDIA_DIR não é conferido e o armazenamento é o bucket", () => {
    const config = loadConfig({ ...productionEnv, ...s3Env, S3_PREFIX: "sites/exemplo" });
    expect(createStorage(config)).toBeInstanceOf(S3MediaStorage);
  });

  it("recusa endereço, bucket e prefixo fora do formato", () => {
    for (const [name, value] of [
      ["S3_ENDPOINT", "s3.exemplo.test"],
      ["S3_ENDPOINT", "https://chave:segredo@s3.exemplo.test"],
      ["S3_ENDPOINT", "https://s3.exemplo.test/?x=1"],
      ["S3_BUCKET", "Fotos_Exemplo"],
      ["S3_PREFIX", "../outro-site"],
      ["S3_PREFIX", "sites//exemplo"],
      ["S3_PREFIX", "/sites"],
    ] as const) {
      expect(
        () => loadConfig({ ...productionEnv, ...s3Env, [name]: value }),
        `${name}=${value}`,
      ).toThrow();
    }
    expect(
      loadConfig({ ...productionEnv, ...s3Env, S3_ENDPOINT: "http://s3:7070" }).S3_ENDPOINT,
    ).toBe("http://s3:7070");
  });
});
