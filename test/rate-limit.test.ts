import { Writable } from "node:stream";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createDb } from "../src/db/client.js";
import { browse, CookieJar, csrfToken, requestLink, seedUsers, verifyUrl } from "./auth-helpers.js";
import {
  CapturingMailer,
  createTestApp,
  resetAuthData,
  TEST_BASE_URL,
  testDatabaseUrl,
} from "./helpers.js";

const email = "dona@imobiliaria-exemplo.test";

async function askLinks(
  app: Awaited<ReturnType<typeof createTestApp>>["app"],
  times: number,
  headers: (attempt: number) => Record<string, string> = () => ({}),
  remoteAddress = "203.0.113.20",
) {
  const jar = new CookieJar();
  const csrf = await csrfToken(app, jar, "/entrar");
  const statuses: number[] = [];
  for (let attempt = 0; attempt < times; attempt++) {
    const response = await browse(app, jar, {
      method: "POST",
      url: "/entrar/link",
      form: { _csrf: csrf, email },
      remoteAddress,
      headers: headers(attempt),
    });
    statuses.push(response.statusCode);
  }
  return statuses;
}

describe("limite de tentativas", () => {
  describe("sem proxy confiável", async () => {
    const { app, db, mailer } = await createTestApp();
    afterAll(() => app.close());
    beforeEach(async () => {
      await resetAuthData(db);
      mailer.messages.length = 0;
      await seedUsers(db);
    });

    it("limita o envio de link por IP", async () => {
      const statuses = await askLinks(app, 6);
      expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
      expect(mailer.messages).toHaveLength(5);
    });

    it("ignora X-Forwarded-For forjado pelo visitante", async () => {
      const statuses = await askLinks(
        app,
        6,
        (attempt) => ({ "x-forwarded-for": `192.0.2.${attempt + 1}` }),
        "203.0.113.21",
      );
      expect(statuses.at(-1)).toBe(429);
    });

    it("limita as requisições aos endpoints de passkey e de verificação", async () => {
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 31; attempt++) {
        const response = await app.inject({
          url: "/api/auth/passkey/generate-authenticate-options",
          remoteAddress: "203.0.113.22",
        });
        statuses.push(response.statusCode);
      }
      expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
      expect(statuses[30]).toBe(429);
    });
  });

  describe("com proxy confiável", async () => {
    const { app, db, mailer } = await createTestApp({ TRUST_PROXY: "127.0.0.1" });
    afterAll(() => app.close());
    beforeEach(async () => {
      await resetAuthData(db);
      mailer.messages.length = 0;
      await seedUsers(db);
    });

    it("usa o IP do visitante informado pelo proxy", async () => {
      // Visitantes diferentes atrás do mesmo proxy não dividem o limite.
      const statuses = await askLinks(
        app,
        6,
        (attempt) => ({ "x-forwarded-for": `192.0.2.${attempt + 1}` }),
        "127.0.0.1",
      );
      expect(statuses).toEqual([200, 200, 200, 200, 200, 200]);

      // O mesmo visitante esbarra no limite.
      const same = await askLinks(app, 6, () => ({ "x-forwarded-for": "192.0.2.99" }), "127.0.0.1");
      expect(same.at(-1)).toBe(429);
    });
  });
});

describe("log", () => {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(String(chunk));
      callback();
    },
  });
  const config = loadConfig({
    ...process.env,
    DATABASE_URL: testDatabaseUrl(),
    LOG_LEVEL: "info",
    BASE_URL: TEST_BASE_URL,
    AUTH_SECRET: "test-secret-0123456789abcdef0123456789",
  });
  const { db, close } = createDb(config.DATABASE_URL);
  const mailer = new CapturingMailer();
  afterAll(() => close());

  it("não registra o token do link de acesso", async () => {
    const app = await buildApp({ config, db, mailer, weeklyDigest: false }, { logStream: stream });
    try {
      await resetAuthData(db);
      await seedUsers(db);
      const link = await requestLink(app, mailer, email);
      const token = link.searchParams.get("token") ?? "";
      await app.inject({ url: `${link.pathname}${link.search}` });
      await app.inject({ url: verifyUrl(link) });

      expect(token.length).toBeGreaterThan(10);
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.join("\n")).not.toContain(token);
    } finally {
      await app.close();
    }
  });
});
