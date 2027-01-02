import {
  decodeAttestationObject,
  isoBase64URL,
  parseAuthenticatorData,
} from "@simplewebauthn/server/helpers";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";

/**
 * Código da recusa de uma resposta de passkey sem a verificação da pessoa
 * (digital, rosto ou PIN), lido por assets/passkey.js para explicar o motivo.
 */
export const PASSKEY_UNVERIFIED = "PASSKEY_UNVERIFIED";

const REGISTRATION_PATH = "/passkey/verify-registration";
const AUTHENTICATION_PATH = "/passkey/verify-authentication";

interface CredentialResponse {
  response?: { attestationObject?: unknown; authenticatorData?: unknown };
}

/** true só quando dá para ler a resposta e ela diz que a pessoa não foi verificada. */
function lacksUserVerification(path: string, credential: unknown): boolean {
  const data = (credential as CredentialResponse | undefined)?.response;
  try {
    const authData =
      path === REGISTRATION_PATH
        ? decodeAttestationObject(isoBase64URL.toBuffer(data?.attestationObject as string)).get(
            "authData",
          )
        : isoBase64URL.toBuffer(data?.authenticatorData as string);
    return !parseAuthenticatorData(authData).flags.uv;
  } catch {
    // Resposta ilegível: a biblioteca a recusa.
    return false;
  }
}

/**
 * A exigência é da biblioteca (userVerification "required" em auth.ts), que
 * recusa a resposta sem verificação com o mesmo erro de uma assinatura errada.
 * Este gancho só dá a essa recusa um código próprio; ele nunca aceita nada.
 */
export function passkeyVerificationPlugin() {
  return {
    id: "imobiliaria-aberta-passkey-verification",
    hooks: {
      before: [
        {
          matcher: (context) =>
            context.path === REGISTRATION_PATH || context.path === AUTHENTICATION_PATH,
          handler: createAuthMiddleware(async (ctx) => {
            const credential = (ctx.body as { response?: unknown } | undefined)?.response;
            if (!lacksUserVerification(ctx.path, credential)) return;
            throw new APIError("BAD_REQUEST", {
              code: PASSKEY_UNVERIFIED,
              message: "O aparelho não confirmou que é você com a digital, o rosto ou o PIN.",
            });
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
