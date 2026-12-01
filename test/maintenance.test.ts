import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ageInstallation, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

const migrationError = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });

describe("modo de manutenção (migrações falharam na inicialização)", async () => {
  const { app } = await createTestApp(
    { DATABASE_URL: "mysql://usuario:senha-ficticia@127.0.0.1:1/banco" },
    { migrationError },
  );
  afterAll(() => app.close());

  it("mostra no instalador o que corrigir no banco", async () => {
    const response = await app.inject({ url: "/instalar" });

    expect(response.statusCode).toBe(503);
    expect(response.body).toContain('data-check="database" data-status="error"');
    expect(response.body).toContain("use 127.0.0.1 e a porta 3306");
    expect(response.body).toContain("reinicie a aplicação");
    expect(response.body).not.toContain('name="code"');
    expect(response.body).not.toContain("senha-ficticia");
  });

  it("serve o tema com a cor padrão", async () => {
    const response = await app.inject({ url: "/tema.css" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/css; charset=utf-8");
  });

  it("serve o CSS base e a fonte", async () => {
    const css = await app.inject({ url: "/assets/site.css" });
    expect(css.statusCode).toBe(200);
    const font = await app.inject({ url: "/assets/fonts/figtree.woff2" });
    expect(font.statusCode).toBe(200);
  });

  it.each(["/", "/entrar", "/painel", "/api/auth/get-session"])(
    "responde 503 em %s sem tocar no banco",
    async (url) => {
      const response = await app.inject({ url });
      expect(response.statusCode).toBe(503);
      expect(response.body).toContain("Site em manutenção");
    },
  );

  it("informa a falha no /healthz", async () => {
    const response = await app.inject({ url: "/healthz" });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: "error", database: "unavailable" });
  });
});

describe("modo de manutenção com o banco já corrigido", async () => {
  const { app, db } = await createTestApp({}, { migrationError });
  afterAll(() => app.close());
  beforeEach(() => resetAuthData(db));

  it("pede para reiniciar a aplicação antes de instalar", async () => {
    const response = await app.inject({ url: "/instalar" });

    expect(response.statusCode).toBe(503);
    expect(response.body).toContain("Reinicie a aplicação");
    expect(response.body).not.toContain('name="code"');
  });

  it("num site já instalado, mostra só o diagnóstico do banco, sem reabrir o instalador", async () => {
    await seedUsers(db);
    await ageInstallation(db, 48);
    const response = await app.inject({ url: "/instalar" });

    // Depois de uma atualização com migração que falhou (#136), o dono vê o que fazer.
    expect(response.statusCode).toBe(503);
    expect(response.body).toContain("Site em manutenção");
    expect(response.body).toContain('data-check="database" data-status="error"');
    expect(response.body).toContain("Reinicie a aplicação");
    expect(response.body).toContain("restaure o backup do banco");
    expect(response.body.match(/data-check="/g)).toHaveLength(1);
    expect(response.body).not.toContain('name="code"');
    expect(response.body).not.toContain("<form");

    const post = await app.inject({ method: "POST", url: "/instalar", payload: {} });
    expect(post.statusCode).not.toBe(200);
    expect(post.body).not.toContain("data-check");
  });
});
