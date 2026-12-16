import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { emailOTP } from "better-auth/plugins/email-otp";
import { magicLink } from "better-auth/plugins/magic-link";
import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Config } from "../config.js";
import type { Database } from "../db/client.js";
import { accounts, passkeys, sessions, users, verifications } from "../db/schema.js";
import { demoSessionPlugin } from "./demo-session.js";
import {
  IDENTITY_PROVIDER_ID,
  identityProviderPlugin,
  identityProviderSetting,
} from "./identity-provider.js";
import { installerSessionPlugin } from "./installer-session.js";
import { inviteLinkPlugin } from "./invite-link.js";
import type { Mailer } from "./mailer.js";
import { RETURN_PARAM, safeReturnTo } from "./return-to.js";

/** Caminho em que o Better Auth atende (passkey, verificação do link, sessão). */
export const AUTH_BASE_PATH = "/api/auth";

/**
 * Cabeçalho interno com o IP do visitante, calculado pelo Fastify (TRUST_PROXY).
 * A ponte com o Better Auth descarta qualquer valor enviado pelo cliente.
 */
export const CLIENT_IP_HEADER = "x-imobiliaria-aberta-client-ip";

/** Validade do link de acesso por e-mail (e do código que vai junto, #233). */
export const MAGIC_LINK_TTL_SECONDS = 15 * 60;

/**
 * Código de acesso que vai no e-mail com o link (#233): no iPhone, o painel
 * instalado não recebe a sessão aberta pelo link, que abre no Safari. São 8
 * algarismos e 3 tentativas por código.
 */
export const ACCESS_CODE_LENGTH = 8;
export const ACCESS_CODE_ATTEMPTS = 3;

/** Código em dois grupos de quatro, para ler e digitar ("1234 5678"). */
export function formatAccessCode(code: string): string {
  return `${code.slice(0, 4)} ${code.slice(4)}`;
}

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
  // "Entrar com Google" pelo provedor de identidade (#37, #330), só com IDENTITY_PROVIDER_URL
  // ou o nome antigo, MARKETPLACE_URL.
  const identityProvider = identityProviderSetting(config).issuer;
  // O código do e-mail sai de um endpoint só de servidor da própria biblioteca,
  // chamado de dentro de sendMagicLink depois que a instância existe.
  let issueAccessCode: (email: string) => Promise<string> = async () => {
    throw new Error("Better Auth ainda não montado.");
  };

  const auth = betterAuth({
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
    account: {
      modelName: "accounts",
      // Tokens do provedor de identidade cifrados no banco; o painel não os usa.
      encryptOAuthTokens: true,
      accountLinking: {
        // Só o vínculo feito em Minha conta, com sessão, ou pelo convite (invite-link.ts):
        // nunca pelo e-mail na entrada.
        disableImplicitLinking: true,
        trustedProviders: [IDENTITY_PROVIDER_ID],
        // A conta Google pode ter outro e-mail que o do painel.
        allowDifferentEmails: true,
        // Passkeys não são contas: desvincular o Google pode tirar a única conta.
        allowUnlinkingAll: true,
        updateUserInfoOnLink: false,
      },
    },
    verification: { modelName: "verifications" },
    // Sem senha e sem cadastro aberto: usuários são criados pelo instalador ou pelo dono.
    emailAndPassword: { enabled: false },
    // O pedido de link passa pela rota /entrar/link, que tem CSRF e limite de tentativas.
    // Entrar, vincular e desvincular o Google passam pelas rotas /entrar/google e
    // /painel/seguranca/google/*, com CSRF; do fluxo OAuth, só o retorno
    // (/callback/marketplace, nome mantido pela #330) fica no roteador.
    disabledPaths: [
      "/sign-in/magic-link",
      // Código por e-mail (#233): a entrada é só por /entrar/codigo; o resto do plugin não é usado.
      "/sign-in/email-otp",
      "/email-otp/send-verification-otp",
      "/email-otp/check-verification-otp",
      "/email-otp/verify-email",
      "/email-otp/request-password-reset",
      "/forget-password/email-otp",
      "/email-otp/reset-password",
      "/email-otp/request-email-change",
      "/email-otp/change-email",
      "/sign-in/social",
      "/link-social",
      "/unlink-account",
      "/list-accounts",
      "/get-access-token",
      "/refresh-token",
      "/account-info",
    ],
    // Erro no retorno do provedor de identidade sem destino próprio volta para a entrada.
    onAPIError: { errorURL: `${baseUrl.origin}/entrar` },
    // O limite de tentativas é feito pelo @fastify/rate-limit, com o IP de TRUST_PROXY.
    rateLimit: { enabled: false },
    advanced: {
      useSecureCookies: isSecureBaseUrl(config),
      cookiePrefix: "imobiliaria-aberta",
      database: { generateId: "uuid" },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    plugins: [
      magicLink({
        expiresIn: MAGIC_LINK_TTL_SECONDS,
        disableSignUp: true,
        storeToken: "hashed",
        async sendMagicLink({ email, token, url: verifyUrl }) {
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
          const target = safeReturnTo(new URL(verifyUrl).searchParams.get("callbackURL"));
          if (target) url.searchParams.set(RETURN_PARAM, target);
          // Junto com o link, um código para digitar no painel instalado (#233).
          const code = await issueAccessCode(email);
          await mailer.send({
            to: email,
            subject: `Seu link de acesso ao painel de ${config.SITE_NAME}`,
            text: [
              `Use o link abaixo para entrar no painel de ${config.SITE_NAME}.`,
              "",
              url.toString(),
              "",
              "No painel instalado no celular, digite este código na tela de entrada:",
              "",
              formatAccessCode(code),
              "",
              `O link e o código valem por ${MAGIC_LINK_TTL_SECONDS / 60} minutos e só podem ser usados uma vez.`,
              "Se você não pediu este acesso, ignore este e-mail.",
            ].join("\n"),
          });
        },
      }),
      emailOTP({
        otpLength: ACCESS_CODE_LENGTH,
        expiresIn: MAGIC_LINK_TTL_SECONDS,
        allowedAttempts: ACCESS_CODE_ATTEMPTS,
        disableSignUp: true,
        // Cifrado com o AUTH_SECRET: 8 algarismos com hash simples sairiam por força bruta.
        storeOTP: "encrypted",
        // O código vai no e-mail do link (sendMagicLink); este envio avulso não é usado.
        async sendVerificationOTP() {
          log.warn("código de acesso pedido fora de /entrar/link; nada foi enviado");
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
      // Entrada por perfil do site de demonstração (#224): só atende com DEMO_MODE.
      demoSessionPlugin({ enabled: config.DEMO_MODE }),
      // Convite aceito com a conta do provedor (#414): só /entrar/convite o chama.
      inviteLinkPlugin({ db }),
      ...(identityProvider
        ? [identityProviderPlugin({ issuer: identityProvider, baseUrl: config.BASE_URL })]
        : []),
    ],
  });
  issueAccessCode = (email) => auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;
