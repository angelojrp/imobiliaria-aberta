import { afterAll, describe, expect, it } from "vitest";
import { AUTH_BASE_PATH, createAuth } from "../src/auth/auth.js";
import { AUTH_HTTP_ENDPOINTS } from "../src/auth/fastify.js";
import { loadConfig } from "../src/config.js";
import { browse, CookieJar, nextAddress } from "./auth-helpers.js";
import { CapturingMailer, createTestApp, TEST_BASE_URL, testDatabaseUrl } from "./helpers.js";

/**
 * Endereços da biblioteca que ficam fechados (respondem 404). Quando uma versão nova
 * trouxer outro, o teste abaixo acusa: decida se ele entra em AUTH_HTTP_ENDPOINTS
 * (src/auth/fastify.ts), porque o painel o usa no navegador, ou nesta lista.
 */
const CLOSED = [
  "GET /account-info",
  "GET /delete-user/callback",
  "GET /error",
  "GET /get-session",
  "GET /list-accounts",
  "GET /list-sessions",
  "GET /ok",
  "GET /passkey/list-user-passkeys",
  "GET /reset-password/:token",
  "GET /verify-email",
  "POST /callback/:id",
  "POST /change-email",
  "POST /change-password",
  "POST /delete-user",
  "POST /email-otp/change-email",
  "POST /email-otp/check-verification-otp",
  "POST /email-otp/request-email-change",
  "POST /email-otp/request-password-reset",
  "POST /email-otp/reset-password",
  "POST /email-otp/send-verification-otp",
  "POST /email-otp/verify-email",
  "POST /forget-password/email-otp",
  "POST /get-access-token",
  "POST /get-session",
  "POST /link-social",
  "POST /passkey/delete-passkey",
  "POST /passkey/update-passkey",
  "POST /refresh-token",
  "POST /request-password-reset",
  "POST /reset-password",
  "POST /revoke-other-sessions",
  "POST /revoke-session",
  "POST /revoke-sessions",
  "POST /send-verification-email",
  "POST /sign-in/email",
  "POST /sign-in/email-otp",
  "POST /sign-in/magic-link",
  "POST /sign-in/social",
  "POST /sign-out",
  "POST /sign-up/email",
  "POST /unlink-account",
  "POST /update-session",
  "POST /update-user",
  "POST /verify-password",
];

/** Endereço da lista que, na biblioteca, tem um parâmetro no caminho. */
const pattern = (endpoint: string) => endpoint.replace(/\/callback\/.+$/, "/callback/:id");

interface Endpoint {
  path?: string;
  options?: { method?: string | string[]; metadata?: { SERVER_ONLY?: boolean } };
}

describe("endereços atendidos em /api/auth (#580)", async () => {
  // Com o provedor de identidade e a demonstração ligados, a biblioteca monta tudo.
  const config = loadConfig({
    ...process.env,
    DATABASE_URL: testDatabaseUrl(),
    LOG_LEVEL: "silent",
    BASE_URL: TEST_BASE_URL,
    AUTH_SECRET: "test-secret-0123456789abcdef0123456789",
    IDENTITY_PROVIDER_URL: "http://127.0.0.1:9",
    DEMO_MODE: "true",
  });
  const { app, db } = await createTestApp({ IDENTITY_PROVIDER_URL: "http://127.0.0.1:9" });
  afterAll(() => app.close());

  const auth = createAuth({ config, db, mailer: new CapturingMailer(), log: app.log });
  const library = (Object.values(auth.api) as Endpoint[]).flatMap(({ path, options }) => {
    if (!path || options?.metadata?.SERVER_ONLY) return [];
    return [options?.method ?? []].flat().map((method) => `${method} ${path}`);
  });
  const allowed = [...AUTH_HTTP_ENDPOINTS].map(pattern);

  it("não há endereço da biblioteca sem decisão", () => {
    const unknown = library.filter((item) => !allowed.includes(item) && !CLOSED.includes(item));

    expect(unknown).toEqual([]);
  });

  it("as duas listas só têm endereços que a biblioteca publica", () => {
    expect([...allowed, ...CLOSED].filter((item) => !library.includes(item))).toEqual([]);
    expect(allowed.filter((item) => CLOSED.includes(item))).toEqual([]);
  });

  it("responde 404 a tudo que não está na lista, em qualquer grafia", async () => {
    const urls = [
      ...CLOSED.map((item) => item.replace("/callback/:id", "/callback/outro")),
      // O mesmo endereço permitido com outro método ou escrito de outro jeito.
      "POST /magic-link/verify",
      "GET /passkey/verify-authentication",
      "GET //magic-link/verify",
      "GET /magic-link/verify/",
      "GET /magic-link/%76erify",
      "GET /passkey/../get-session",
    ];
    for (const item of urls) {
      const [method, path = ""] = item.split(" ");
      const response = await browse(app, new CookieJar(), {
        method: method as "GET" | "POST",
        url: `${AUTH_BASE_PATH}${path.replace(":token", "x")}`,
        remoteAddress: nextAddress(),
        ...(method === "POST" ? { json: {} } : {}),
      });
      expect(response.statusCode, item).toBe(404);
    }
  });

  it("atende os endereços da lista", async () => {
    for (const item of AUTH_HTTP_ENDPOINTS) {
      const [method, path = ""] = item.split(" ");
      const response = await browse(app, new CookieJar(), {
        method: method as "GET" | "POST",
        url: `${AUTH_BASE_PATH}${path}`,
        remoteAddress: nextAddress(),
        ...(method === "POST" ? { json: {} } : {}),
      });
      expect(response.statusCode, item).not.toBe(404);
    }
  });
});
