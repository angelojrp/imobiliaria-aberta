import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { LocalDiskStorage, newStorageKey } from "../src/media/storage.js";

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
});
