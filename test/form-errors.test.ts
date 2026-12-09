import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { browse, type CookieJar, csrfToken, loginWithLink, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

describe("erro visível depois do envio (#274)", async () => {
  const { app, db, mailer } = await createTestApp();
  let owner: CookieJar;
  beforeAll(async () => {
    await resetAuthData(db);
    owner = await loginWithLink(app, mailer, (await seedUsers(db)).owner.email);
  });
  afterAll(() => app.close());

  const send = async (url: string, form: Record<string, string>) =>
    browse(app, owner, {
      method: "POST",
      url,
      form: { _csrf: await csrfToken(app, owner, url), ...form },
    });

  it("Equipe: aviso antes da lista, com o caminho até o campo", async () => {
    const { statusCode, body } = await send("/painel/site/equipe", {
      name: "Pessoa Exemplo",
      whatsapp: "99",
    });
    expect(statusCode).toBe(400);
    expect(body.indexOf("A pessoa não foi acrescentada.")).toBeLessThan(
      body.indexOf('id="nova-pessoa"'),
    );
    expect(body).toContain('href="#nova-pessoa"');
    expect(body).toMatch(
      /name="whatsapp" aria-invalid="true" aria-describedby="campo-whatsapp-erro"/,
    );
    expect(body).toContain('id="campo-whatsapp-erro"');
    expect(body.match(/aria-invalid/g)).toHaveLength(1);
    expect(body).toContain('src="/assets/erros.js"');
  });

  it("Identidade: aviso antes do formulário", async () => {
    const { statusCode, body } = await send("/painel/site/canais", { whatsapp: "99" });
    expect(statusCode).toBe(400);
    expect(body.indexOf("Nada foi salvo.")).toBeLessThan(body.indexOf('class="pn-form"'));
    expect(body).toContain('aria-describedby="campo-whatsapp-erro"');
  });

  it("o script é servido", async () => {
    expect((await app.inject({ url: "/assets/erros.js" })).statusCode).toBe(200);
  });
});
