import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client.js";
import {
  checkBucket,
  checkDatabase,
  checkEnvironment,
  checkNode,
  checkStorage,
  databaseErrorMessage,
  databaseVersionSupported,
  hasBlockingError,
} from "../src/installer/environment.js";
import { MediaStorageError, S3MediaStorage } from "../src/media/s3.js";
import type { MediaStorage } from "../src/media/storage.js";
import { themeCss } from "../src/routes/theme.js";
import { contrastColor, isValidColor } from "../src/site/settings.js";
import { TEST_BASE_URL, TEST_INSTALL_CODE, testDatabaseUrl } from "./helpers.js";
import { testS3Settings } from "./s3-helpers.js";

describe("verificações de ambiente", () => {
  const { db, close } = createDb(testDatabaseUrl());
  let scratch: string;
  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), "imobiliaria-aberta-ambiente-"));
  });
  afterAll(async () => {
    await close();
    await rm(scratch, { recursive: true, force: true });
  });

  const config = {
    NODE_ENV: "production" as const,
    BASE_URL: TEST_BASE_URL,
    INSTALL_CODE: TEST_INSTALL_CODE,
  };

  it.each([
    ["22.12.0", "ok"],
    ["24.1.0", "ok"],
    ["22.11.0", "error"],
    ["20.18.1", "error"],
  ])("Node.js %s → %s", (version, status) => {
    const check = checkNode(version);
    expect(check.status).toBe(status);
    if (status === "error") expect(check.message).toContain("Node.js 22 ou 24");
  });

  it.each([
    ["8.4.3", "MySQL", true],
    ["9.1.0", "MySQL", true],
    ["8.0.40", "MySQL", false],
    ["11.4.4-MariaDB-ubu2404", "MariaDB", true],
    ["11.8.3-MariaDB-log", "MariaDB", true],
    ["10.11.9-MariaDB", "MariaDB", false],
  ])("banco %s", (version, product, supported) => {
    expect(databaseVersionSupported(version)).toEqual({ product, supported });
  });

  it("aceita o banco de testes", async () => {
    const check = await checkDatabase(db);
    expect(check.status).toBe("ok");
  });

  it("explica a falha de conexão sem expor o erro do driver", async () => {
    const unreachable = createDb("mysql://usuario:senha-ficticia@127.0.0.1:1/banco");
    try {
      const check = await checkDatabase(unreachable.db);
      expect(check.status).toBe("error");
      expect(check.message).toContain("use 127.0.0.1 e a porta 3306");
      expect(check.message).not.toContain("senha-ficticia");
    } finally {
      await unreachable.close();
    }
  });

  it("pede para reiniciar quando as migrações falharam na inicialização", async () => {
    const check = await checkDatabase(db, { migrationFailed: true });
    expect(check.status).toBe("error");
    expect(check.message).toContain("Reinicie a aplicação");
  });

  it("orienta sobre migrações quando faltam tabelas", () => {
    expect(databaseErrorMessage("ER_NO_SUCH_TABLE")).toContain("MIGRATE_ON_START=true");
    expect(databaseErrorMessage("ER_ACCESS_DENIED_ERROR")).toContain("usuário ou a senha");
  });

  it("grava e apaga o arquivo de teste num diretório válido", async () => {
    const dir = join(scratch, "fotos");
    const check = await checkStorage(dir, { production: true });

    expect(check.status).toBe("ok");
    expect(await readdir(dir)).toEqual([]);
  });

  it("exige caminho absoluto em produção", async () => {
    const check = await checkStorage("storage/media", { production: true });
    expect(check.status).toBe("error");
    expect(check.message).toContain("MEDIA_DIR precisa ser um caminho completo");
  });

  it("recusa MEDIA_DIR dentro da pasta da aplicação em produção e só avisa fora dela", async () => {
    const appRoot = join(scratch, "app");
    const dir = join(appRoot, "storage");
    const check = await checkStorage(dir, { production: true, appRoot });
    expect(check.status).toBe("error");
    expect(check.message).toContain("apagada a cada nova publicação");
    expect(check.message).not.toContain(scratch);

    const local = await checkStorage(dir, { production: false, appRoot });
    expect(local.status).toBe("warning");
    expect(await readdir(dir)).toEqual([]);
  });

  it("recusa link simbólico que aponta para dentro da pasta da aplicação", async () => {
    const appRoot = join(scratch, "app-com-link");
    await mkdir(join(appRoot, "storage"), { recursive: true });
    const link = join(scratch, "link-para-app");
    await symlink(join(appRoot, "storage"), link);

    for (const dir of [link, join(link, "fotos")]) {
      const check = await checkStorage(dir, { production: true, appRoot });
      expect(check.status).toBe("error");
      expect(check.message).toContain("apagada a cada nova publicação");
    }
    expect(await readdir(join(appRoot, "storage"))).toEqual([]);
  });

  it("recusa MEDIA_DIR que não aceita gravação", async () => {
    const file = join(scratch, "arquivo");
    await writeFile(file, "x");
    const check = await checkStorage(join(file, "fotos"), { production: true });

    expect(check.status).toBe("error");
    expect(check.message).toContain("MEDIA_DIR");
    expect(check.message).not.toContain(scratch);
  });

  it("bloqueia sem INSTALL_CODE e avisa endereço diferente de BASE_URL", async () => {
    const { INSTALL_CODE: _omitted, ...withoutCode } = config;
    const checks = await checkEnvironment({
      db,
      config: { ...withoutCode, MEDIA_DIR: join(scratch, "ok") },
      requestHost: "outro-endereco.test",
      emailConfigured: true,
    });

    expect(checks.find((check) => check.id === "install_code")?.status).toBe("error");
    expect(checks.find((check) => check.id === "base_url")?.status).toBe("warning");
    expect(checks.find((check) => check.id === "smtp")).toBeUndefined();
    expect(JSON.stringify(checks)).not.toContain("outro-endereco");
    expect(hasBlockingError(checks)).toBe(true);
  });

  it("libera a instalação com o ambiente completo", async () => {
    const checks = await checkEnvironment({
      db,
      config: { ...config, MEDIA_DIR: join(scratch, "completo") },
      requestHost: new URL(TEST_BASE_URL).host,
      nodeVersion: "24.1.0",
      emailConfigured: true,
    });

    expect(checks.map((check) => check.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(hasBlockingError(checks)).toBe(false);
  });

  describe("mídias no S3 (#448)", () => {
    /** Nada de endereço, bucket, chave nem segredo na mensagem da página pública. */
    function expectNoSettings(message: string, settings = testS3Settings()) {
      for (const value of [
        settings.endpoint,
        new URL(settings.endpoint).host,
        settings.bucket,
        settings.accessKeyId,
        settings.secretAccessKey,
      ]) {
        expect(message).not.toContain(value);
      }
    }

    it("grava, lê e apaga no bucket, sem deixar o arquivo de teste", async () => {
      const storage = new S3MediaStorage(testS3Settings());
      const checks = await checkEnvironment({
        db,
        config: { ...config, MEDIA_DIR: "relativo-e-ignorado", MEDIA_STORAGE: "s3" },
        storage,
        requestHost: new URL(TEST_BASE_URL).host,
        nodeVersion: "24.1.0",
        emailConfigured: true,
      });
      expect(checks.map((check) => check.status)).toEqual(["ok", "ok", "ok", "ok"]);
      const bucket = checks.find((check) => check.id === "storage");
      expect(bucket).toMatchObject({ label: "Gravação no bucket", status: "ok" });
      expect(await storage.keys()).toEqual([]);
    });

    it("diz o que corrigir quando o bucket não existe ou a chave é recusada", async () => {
      const settings = testS3Settings();
      const noBucket = await checkBucket(
        new S3MediaStorage({ ...settings, bucket: "bucket-que-nao-existe" }),
      );
      expect(noBucket.status).toBe("error");
      expect(noBucket.message).toContain("O bucket não existe nesse serviço");
      expect(noBucket.message).not.toContain("bucket-que-nao-existe");

      const refused = await checkBucket(
        new S3MediaStorage({ ...settings, secretAccessKey: "segredo-errado-ficticio" }),
      );
      expect(refused.status).toBe("error");
      expect(refused.message).toContain("O serviço recusou a chave de acesso");
      expectNoSettings(refused.message);
      expect(refused.message).not.toContain("segredo-errado-ficticio");
    });

    it("diz o que corrigir com o serviço fora do ar ou lento", async () => {
      const offline = await checkBucket(
        new S3MediaStorage({ ...testS3Settings(), endpoint: "http://127.0.0.1:9" }),
      );
      expect(offline.status).toBe("error");
      expect(offline.message).toContain("Não foi possível falar com o serviço de armazenamento");

      const slow = await checkBucket(
        new S3MediaStorage(testS3Settings(), {
          fetch: (_input, init) =>
            new Promise((_resolve, reject) =>
              init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
            ),
          writeTimeoutMs: 50,
        }),
      );
      expect(slow.message).toContain("não respondeu dentro do prazo");
    });

    it("acusa a chave que grava e lê, mas não pode listar", async () => {
      const files = new Map<string, Buffer>();
      const denied = new MediaStorageError("has", { status: 403, code: "AccessDenied" });
      const storage: MediaStorage = {
        put: async (key, data) => void files.set(key, data),
        get: async (key) => files.get(key) ?? null,
        has: async () => {
          throw denied;
        },
        delete: async (key) => void files.delete(key),
        keys: async () => [...files.keys()],
      };
      const check = await checkBucket(storage);
      expect(check.status).toBe("error");
      expect(check.message).toContain("não pode listar o bucket");
      expect(files.size).toBe(0);
    });

    it("acusa o arquivo que volta diferente ou que não sai", async () => {
      const different: MediaStorage = {
        put: async () => {},
        get: async () => Buffer.from("outra coisa"),
        has: async () => true,
        delete: async () => {},
        keys: async () => [],
      };
      expect((await checkBucket(different)).message).toContain("voltou diferente");
      const sticky = new Map<string, Buffer>();
      const undeletable: MediaStorage = {
        put: async (key, data) => void sticky.set(key, data),
        get: async (key) => sticky.get(key) ?? null,
        has: async (key) => sticky.has(key),
        delete: async () => {},
        keys: async () => [],
      };
      expect((await checkBucket(undeletable)).message).toContain("continua no bucket");
    });
  });

  describe("pasta dos temas (#596)", () => {
    const themes = async (THEMES_DIR: string, MEDIA_DIR: string) => {
      const checks = await checkEnvironment({
        db,
        config: { ...config, MEDIA_DIR, THEMES_DIR },
        requestHost: new URL(TEST_BASE_URL).host,
        nodeVersion: "24.1.0",
        emailConfigured: true,
      });
      expect(hasBlockingError(checks)).toBe(false);
      return checks.find((check) => check.id === "themes");
    };

    it("cria a pasta ao lado da das fotos numa instalação nova", async () => {
      const dir = join(scratch, "nova", "temas");
      const check = await themes(dir, join(scratch, "nova", "fotos"));
      expect(check).toMatchObject({ label: "Pasta dos temas", status: "ok" });
      expect(await readdir(dir)).toEqual([]);
      // Uma pasta que já existe, com temas, fica como está.
      await mkdir(join(dir, "meu-tema"));
      expect((await themes(dir, join(scratch, "nova", "fotos")))?.status).toBe("ok");
      expect(await readdir(dir)).toEqual(["meu-tema"]);
    });

    it("não cria o caminho que o site não aceita, e a instalação segue", async () => {
      const media = join(scratch, "recusada", "fotos");
      for (const dir of [join(media, "temas"), "temas-relativos"]) {
        const check = await themes(dir, media);
        expect(check?.status).toBe("warning");
        expect(check?.message).toContain("THEMES_DIR");
        expect(check?.message).not.toContain(scratch);
      }
      expect(await readdir(media)).toEqual([]);
    });

    it("avisa quando não consegue criar, sem citar o caminho", async () => {
      const file = join(scratch, "arquivo-dos-temas");
      await writeFile(file, "x");
      const check = await themes(join(file, "temas"), join(scratch, "fotos-ok"));
      expect(check?.status).toBe("warning");
      expect(check?.message).not.toContain(scratch);
    });

    it("sem THEMES_DIR, a verificação não aparece", async () => {
      expect(await themes("", join(scratch, "sem-temas"))).toBeUndefined();
    });
  });

  it("trata o e-mail de envio ausente como recomendação, e não como erro", async () => {
    const checks = await checkEnvironment({
      db,
      config: { ...config, MEDIA_DIR: join(scratch, "sem-email") },
      requestHost: new URL(TEST_BASE_URL).host,
      nodeVersion: "24.1.0",
      emailConfigured: false,
    });

    const email = checks.find((check) => check.id === "smtp");
    expect(email?.status).toBe("warning");
    expect(email?.label).toContain("recomendado");
    expect(email?.message).toContain("você entra com a digital ou o rosto (passkey)");
    // Em produção, nada de "o link aparece no log".
    expect(email?.message).not.toContain("log");
    expect(hasBlockingError(checks)).toBe(false);
  });
});

describe("cor do tema", () => {
  it("aceita só #rrggbb", () => {
    expect(isValidColor("#1f5f8b")).toBe(true);
    expect(isValidColor("#FFF")).toBe(false);
    expect(isValidColor("#1f5f8b;}")).toBe(false);
    expect(() => themeCss("red;}body{display:none")).toThrow();
  });

  it("escolhe o texto com mais contraste", () => {
    expect(contrastColor("#1f5f8b")).toBe("#ffffff");
    expect(contrastColor("#f5d547")).toBe("#111111");
  });
});
