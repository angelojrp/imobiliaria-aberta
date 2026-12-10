import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { DEMO_USER_IDS } from "../demo/profiles.js";

/**
 * Sessão de um perfil fictício do site de demonstração (#224, ADR-017 §2),
 * aberta sem senha nem e-mail pela página /demonstracao. O plugin entra no
 * Better Auth de toda instalação (o tipo de auth.api não muda), mas só atende
 * com DEMO_MODE. O endpoint é só de servidor: fica fora do roteador HTTP, e só
 * a rota POST /demonstracao/entrar/:profile o chama.
 * Aceita apenas as contas de identificador fixo de src/demo/profiles.ts.
 */
export function demoSessionPlugin({ enabled }: { enabled: boolean }) {
  return {
    id: "imobiliaria-aberta-demo-session",
    endpoints: {
      openDemoSession: createAuthEndpoint.serverOnly(
        { method: "POST", metadata: { $Infer: { body: {} as { userId: string } } } },
        async (ctx) => {
          if (!enabled) throw new APIError("NOT_FOUND");
          const userId = (ctx.body as { userId?: unknown } | undefined)?.userId;
          if (typeof userId !== "string" || !DEMO_USER_IDS.includes(userId)) {
            throw new APIError("NOT_FOUND", { message: "perfil não encontrado" });
          }
          const user = await ctx.context.internalAdapter.findUserById(userId);
          if (!user) throw new APIError("NOT_FOUND", { message: "perfil não encontrado" });
          const session = await ctx.context.internalAdapter.createSession(userId);
          if (!session) throw new APIError("INTERNAL_SERVER_ERROR");
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ ok: true });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
