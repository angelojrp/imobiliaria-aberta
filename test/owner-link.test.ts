/** Link de acesso do dono gerado no servidor, depois da mudança de hospedagem (#459). */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createOwnerLink, OWNER_LINK_TARGET } from "../src/auth/owner-link.js";
import { browse, CookieJar, SESSION_COOKIE, type SeededUsers, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

describe("link de acesso do dono pelo servidor", async () => {
  const { app, db, mailer, config } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
  });

  const verify = (link: URL) => {
    const query = new URLSearchParams({
      token: link.searchParams.get("token") ?? "",
      callbackURL: link.searchParams.get("voltar") ?? "",
      errorCallbackURL: "/entrar",
    });
    return `/api/auth/magic-link/verify?${query}`;
  };

  it("leva à página de confirmação e abre a sessão do dono em Segurança, sem e-mail", async () => {
    const link = await createOwnerLink(config, db, "DONA@imobiliaria-exemplo.test");
    expect(link.origin + link.pathname).toBe(`${config.BASE_URL}/entrar/confirmar`);
    expect(link.searchParams.get("voltar")).toBe(OWNER_LINK_TARGET);
    // Nada sai pelo e-mail de envio do site.
    expect(mailer.messages).toHaveLength(0);

    const confirm = await app.inject({ url: `${link.pathname}${link.search}` });
    expect(confirm.statusCode).toBe(200);

    const jar = new CookieJar();
    const verified = await browse(app, jar, { url: verify(link) });
    expect(verified.statusCode).toBe(302);
    expect(verified.headers.location).toBe(`${config.BASE_URL}${OWNER_LINK_TARGET}`);
    expect(jar.get(SESSION_COOKIE)).toBeDefined();
  });

  it("vale uma vez só", async () => {
    const link = await createOwnerLink(config, db, users.owner.email);
    expect((await app.inject({ url: verify(link) })).statusCode).toBe(302);
    const jar = new CookieJar();
    const again = await browse(app, jar, { url: verify(link) });
    expect(again.headers.location).toContain("/entrar?error=INVALID_TOKEN");
    expect(jar.get(SESSION_COOKIE)).toBeUndefined();
  });

  it("não sai para quem não é dono nem para e-mail desconhecido", async () => {
    await expect(createOwnerLink(config, db, users.assistant.email)).rejects.toThrow(
      "Nenhum dono do site tem esse e-mail.",
    );
    await expect(createOwnerLink(config, db, "ninguem@exemplo.com.br")).rejects.toThrow(
      "Nenhum dono do site tem esse e-mail.",
    );
  });

  it("não vale no site que só aceita o provedor de identidade", async () => {
    await expect(
      createOwnerLink({ ...config, IDENTITY_PROVIDER_ONLY: true }, db, users.owner.email),
    ).rejects.toThrow("IDENTITY_PROVIDER_ONLY");
  });
});
