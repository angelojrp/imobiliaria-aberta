import { afterAll, describe, expect, it, vi } from "vitest";
import { passkeys, sessions } from "../src/db/schema.js";
import {
  browse,
  CookieJar,
  loginWithLink,
  registerPasskey,
  SoftAuthenticator,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

// Sem o gancho que dá o código à recusa: a exigência precisa valer na própria biblioteca,
// para um erro na leitura da resposta não abrir a entrada.
vi.mock("../src/auth/passkey-verification.js", () => ({
  passkeyVerificationPlugin: () => ({ id: "sem-gancho" }),
}));

describe("biblioteca de passkey sem o gancho da recusa (#580)", async () => {
  const { app, db, mailer } = await createTestApp();
  afterAll(() => app.close());

  it("recusa cadastro e entrada sem a verificação", async () => {
    await resetAuthData(db);
    const users = await seedUsers(db);
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const key = await registerPasskey(app, owner);
    const opened = (await db.select().from(sessions)).length;

    const other = new SoftAuthenticator();
    other.userVerified = false;
    const register = await browse(app, owner, {
      url: "/api/auth/passkey/generate-register-options",
    });
    const registered = await browse(app, owner, {
      method: "POST",
      url: "/api/auth/passkey/verify-registration",
      json: { response: other.register(register.json()), name: "Chave sem PIN" },
    });
    expect(registered.statusCode).toBe(400);
    expect(await db.select().from(passkeys)).toHaveLength(1);

    key.userVerified = false;
    const jar = new CookieJar();
    const options = await browse(app, jar, {
      url: "/api/auth/passkey/generate-authenticate-options",
    });
    const entered = await browse(app, jar, {
      method: "POST",
      url: "/api/auth/passkey/verify-authentication",
      json: { response: key.authenticate(options.json()) },
    });
    expect(entered.statusCode).toBe(400);
    expect(await db.select().from(sessions)).toHaveLength(opened);
  });
});
