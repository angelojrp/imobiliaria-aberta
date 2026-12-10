import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client.js";
import {
  checkDatabase,
  checkEnvironment,
  checkNode,
  checkStorage,
  databaseErrorMessage,
  databaseVersionSupported,
  hasBlockingError,
} from "../src/installer/environment.js";
import { themeCss } from "../src/routes/theme.js";
import { contrastColor, isValidColor } from "../src/site/settings.js";
import { TEST_BASE_URL, TEST_INSTALL_CODE, testDatabaseUrl } from "./helpers.js";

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
    expect(email?.message).toContain("você entra com passkey");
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
