import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";

/**
 * Abre a sessão do dono recém-criado pelo instalador, para ele cadastrar a
 * passkey sem depender de e-mail (ADR-003, issue #106). O endpoint é só de
 * servidor: fica fora do roteador HTTP e só o /instalar o chama, por
 * auth.api.openOwnerSession, logo depois de criar o dono na mesma requisição
 * ou na retomada com o código de instalação, enquanto o site não tem passkey
 * (issue #147).
 * Sessão e cookie seguem o mesmo caminho da entrada pelo link (createSession e
 * setSessionCookie da biblioteca).
 */
export function installerSessionPlugin() {
  return {
    id: "imobiliaria-aberta-installer-session",
    endpoints: {
      openOwnerSession: createAuthEndpoint.serverOnly(
        // Sem schema de validação: o tipo do corpo vem de $Infer e o valor é conferido abaixo.
        { method: "POST", metadata: { $Infer: { body: {} as { userId: string } } } },
        async (ctx) => {
          const userId = (ctx.body as { userId?: unknown } | undefined)?.userId;
          if (typeof userId !== "string" || userId === "") {
            throw new APIError("BAD_REQUEST", { message: "userId ausente" });
          }
          const user = await ctx.context.internalAdapter.findUserById(userId);
          // Só para o dono: o endpoint não abre sessão de assistente nem de outra pessoa.
          if (!user || (user as { role?: unknown }).role !== "owner") {
            throw new APIError("NOT_FOUND", { message: "dono não encontrado" });
          }
          const session = await ctx.context.internalAdapter.createSession(userId);
          if (!session) throw new APIError("INTERNAL_SERVER_ERROR");
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ ok: true });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
