import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins/magic-link";
import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Config } from "../config.js";
import type { Database } from "../db/client.js";
import { accounts, passkeys, sessions, users, verifications } from "../db/schema.js";
import { installerSessionPlugin } from "./installer-session.js";
import type { Mailer } from "./mailer.js";

/** Caminho em que o Better Auth atende (passkey, verificação do link, sessão). */
export const AUTH_BASE_PATH = "/api/auth";

/**
 * Cabeçalho interno com o IP do visitante, calculado pelo Fastify (TRUST_PROXY).
 * A ponte com o Better Auth descarta qualquer valor enviado pelo cliente.
 */
export const CLIENT_IP_HEADER = "x-ore-client-ip";

/** Validade do link de acesso por e-mail. */
export const MAGIC_LINK_TTL_SECONDS = 15 * 60;

export interface AuthDeps {
  config: Config;
  db: Database;
  mailer: Mailer;
  log: FastifyBaseLogger;
}

export function isSecureBaseUrl(config: Config): boolean {
  return config.BASE_URL.startsWith("https://");
}

/**
 * Configura o Better Auth (ADR-003): sessões no banco, passkey vinculada ao
 * domínio de BASE_URL, link por e-mail (opcional) para quem já tem acesso e a
 * sessão que o instalador abre para o dono recém-criado.
 */
export function createAuth({ config, db, mailer, log }: AuthDeps) {
  const baseUrl = new URL(config.BASE_URL);

  return betterAuth({
    appName: config.SITE_NAME,
    baseURL: config.BASE_URL,
    basePath: AUTH_BASE_PATH,
    secret: config.AUTH_SECRET,
    trustedOrigins: [baseUrl.origin],
    telemetry: { enabled: false },
    logger: {
      level: "warn",
      log: (level, message) => log[level]({ component: "better-auth" }, message),
    },
    database: drizzleAdapter(db, {
      provider: "mysql",
      schema: { users, sessions, accounts, verifications, passkeys },
    }),
    user: {
      modelName: "users",
      additionalFields: {
        role: { type: "string", required: true, input: false, defaultValue: "assistant" },
      },
    },
    session: {
      modelName: "sessions",
      expiresIn: 7 * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
      // Sem cache da sessão no cookie: revogar no banco vale na próxima requisição.
      cookieCache: { enabled: false },
    },
    account: { modelName: "accounts" },
    verification: { modelName: "verifications" },
    // Sem senha e sem cadastro aberto: usuários são criados pelo instalador ou pelo dono.
    emailAndPassword: { enabled: false },
    // O pedido de link passa pela rota /entrar/link, que tem CSRF e limite de tentativas.
    disabledPaths: ["/sign-in/magic-link"],
    // O limite de tentativas é feito pelo @fastify/rate-limit, com o IP de TRUST_PROXY.
    rateLimit: { enabled: false },
    advanced: {
      useSecureCookies: isSecureBaseUrl(config),
      cookiePrefix: "ore",
      database: { generateId: "uuid" },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    plugins: [
      magicLink({
        expiresIn: MAGIC_LINK_TTL_SECONDS,
        disableSignUp: true,
        storeToken: "hashed",
        async sendMagicLink({ email, token }) {
          // Só quem já tem acesso recebe e-mail; a resposta ao visitante é a mesma.
          const [user] = await db
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, email.toLowerCase()))
            .limit(1);
          if (!user) return;
          // O link abre uma página de confirmação, e não a verificação direta: leitores
          // automáticos de e-mail que visitam links não consomem o token de uso único.
          const url = new URL("/entrar/confirmar", config.BASE_URL);
          url.searchParams.set("token", token);
          await mailer.send({
            to: email,
            subject: `Seu link de acesso ao painel de ${config.SITE_NAME}`,
            text: [
              `Use o link abaixo para entrar no painel de ${config.SITE_NAME}.`,
              "",
              url.toString(),
              "",
              `O link vale por ${MAGIC_LINK_TTL_SECONDS / 60} minutos e só pode ser usado uma vez.`,
              "Se você não pediu este acesso, ignore este e-mail.",
            ].join("\n"),
          });
        },
      }),
      passkey({
        rpID: baseUrl.hostname,
        rpName: config.SITE_NAME,
        origin: baseUrl.origin,
        schema: { passkey: { modelName: "passkeys" } },
      }),
      // Sessão do dono aberta pelo instalador, sem e-mail (só de servidor).
      installerSessionPlugin(),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
