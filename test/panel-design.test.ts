import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings } from "../src/db/schema.js";
import { identityRows } from "../src/site/settings.js";
import { browse, loginWithLink, type SeededUsers, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

describe("painel no sistema visual", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetAuthData(db);
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
  });

  it("o menu mostra só o que cada papel pode usar, com a página atual marcada", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const ownerHome = (await browse(app, owner, { url: "/painel" })).body;
    expect(ownerHome).toContain('<a class="pn-link" href="/painel" aria-current="page">');
    expect(ownerHome).toContain('href="/painel/site"');
    expect(ownerHome).toContain('href="/painel/imoveis/campos"');
    expect(ownerHome).toContain('<form method="post" action="/painel/sair">');

    const assistant = await loginWithLink(app, mailer, users.assistant.email);
    const assistantHome = (await browse(app, assistant, { url: "/painel" })).body;
    expect(assistantHome).not.toContain('href="/painel/site"');
    expect(assistantHome).not.toContain('href="/painel/imoveis/campos"');
  });

  it("Identidade tem as abas Dados, Sobre e Equipe, só para o dono", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    for (const [url, current] of [
      ["/painel/site", "Dados"],
      ["/painel/site/sobre", "Sobre"],
      ["/painel/site/equipe", "Equipe"],
    ] as const) {
      const page = await browse(app, owner, { url });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain(
        `<a class="tab" href="${url}" aria-current="page">${current}</a>`,
      );
    }
    const assistant = await loginWithLink(app, mailer, users.assistant.email);
    expect((await browse(app, assistant, { url: "/painel/site/sobre" })).statusCode).toBe(403);
  });

  it("remover o acesso de alguém pede confirmação, só para o dono", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const security = (await browse(app, owner, { url: "/painel/seguranca" })).body;
    expect(security).toContain(`href="/painel/seguranca/usuarios/${users.assistant.id}/excluir"`);
    const confirm = await browse(app, owner, {
      url: `/painel/seguranca/usuarios/${users.assistant.id}/excluir`,
    });
    expect(confirm.statusCode).toBe(200);
    expect(confirm.body).toContain("Remover o acesso de Assistente Exemplo?");
    expect(confirm.body).toContain(
      `<form method="post" action="/painel/seguranca/usuarios/${users.assistant.id}/remover">`,
    );

    const assistant = await loginWithLink(app, mailer, users.assistant.email);
    const refused = await browse(app, assistant, {
      url: `/painel/seguranca/usuarios/${users.owner.id}/excluir`,
    });
    expect(refused.statusCode).toBe(403);
  });

  it("serve o script de confirmação", async () => {
    const response = await app.inject({ url: "/assets/confirmar.js" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(response.body).toContain("showModal");
  });
});
