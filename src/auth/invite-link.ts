import { createHash, randomBytes } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import {
  APIError,
  addOAuthServerContext,
  createAuthEndpoint,
  createAuthMiddleware,
  getOAuthState,
  isAPIError,
} from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { generateIdTokenNonce, generateState, getOAuthCallbackPath } from "better-auth/oauth2";
import { and, eq, gt } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { panelInvites, users } from "../db/schema.js";
import { IDENTITY_PROVIDER_ID } from "./identity-provider.js";

/**
 * Convite aceito com a conta do provedor de identidade, no modo em que o painel
 * só aceita essa entrada (#414, ADR-003). O e-mail do convite leva um token de
 * uso único: quem o recebe entra no provedor, e o `sub` da conta fica vinculado
 * ao acesso convidado. O e-mail que o provedor informa não decide nada.
 */

/** Validade do convite; "Reenviar convite" troca o token e recomeça o prazo. */
export const INVITE_TTL_DAYS = 7;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Cria o convite da pessoa e devolve o token. O anterior, se houver, deixa de valer. */
export async function createInvite(
  db: Database,
  userId: string,
  now = new Date(),
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const row = {
    tokenHash: hashToken(token),
    expiresAt: new Date(now.getTime() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
    createdAt: now,
  };
  await db
    .insert(panelInvites)
    .values({ userId, ...row })
    .onDuplicateKeyUpdate({ set: row });
  return token;
}

export interface PendingInvite {
  tokenHash: string;
  userId: string;
  name: string;
  email: string;
}

/** Convite ainda válido do token, ou null. Não o gasta. */
export async function findInvite(
  db: Database,
  token: string,
  now = new Date(),
): Promise<PendingInvite | null> {
  const [row] = await db
    .select({
      tokenHash: panelInvites.tokenHash,
      userId: users.id,
      name: users.name,
      email: users.email,
    })
    .from(panelInvites)
    .innerJoin(users, eq(users.id, panelInvites.userId))
    .where(and(eq(panelInvites.tokenHash, hashToken(token)), gt(panelInvites.expiresAt, now)))
    .limit(1);
  return row ?? null;
}

/**
 * Gasta o convite: só uma chamada apaga a linha, então o mesmo token nunca
 * vincula duas contas. O token chegou pelo e-mail, o que confirma o endereço.
 */
async function consumeInvite(db: Database, tokenHash: string, userId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [result] = await tx
      .delete(panelInvites)
      .where(
        and(
          eq(panelInvites.tokenHash, tokenHash),
          eq(panelInvites.userId, userId),
          gt(panelInvites.expiresAt, new Date()),
        ),
      );
    if (result.affectedRows !== 1) return false;
    await tx.update(users).set({ emailVerified: true }).where(eq(users.id, userId));
    return true;
  });
}

/** Convite que começou o fluxo OAuth desta requisição; vem do state, gravado no servidor. */
async function inviteOfFlow() {
  const state = await getOAuthState();
  const tokenHash = state?.serverContext?.panelInvite;
  if (typeof tokenHash !== "string" || !state?.link) return null;
  return { tokenHash, userId: state.link.userId, callbackURL: state.callbackURL };
}

/**
 * Plugin do Better Auth que aceita o convite. O state, o PKCE, o nonce, a
 * conferência do id_token e o vínculo são da biblioteca, no mesmo caminho de
 * "Vincular" em Minha conta; aqui entram só três pontos:
 * - startInvite, só de servidor, começa o vínculo da pessoa convidada;
 * - o convite é gasto quando a conta é criada, e sem ele o vínculo é recusado;
 * - com o vínculo feito, o retorno abre a sessão da pessoa.
 */
export function inviteLinkPlugin({ db }: { db: Database }) {
  return {
    id: "imobiliaria-aberta-invite-link",
    init: () => ({
      options: {
        databaseHooks: {
          account: {
            create: {
              before: async (account) => {
                const invite = await inviteOfFlow();
                if (!invite) return;
                if (account.userId !== invite.userId) return false;
                if (!(await consumeInvite(db, invite.tokenHash, invite.userId))) return false;
              },
            },
          },
        },
      },
    }),
    endpoints: {
      startInvite: createAuthEndpoint.serverOnly(
        {
          method: "POST",
          metadata: {
            $Infer: {
              body: {} as {
                /** Lido também pelo genericOAuth, que repete o discovery pendente. */
                provider: typeof IDENTITY_PROVIDER_ID;
                invite: PendingInvite;
                callbackURL: string;
                errorCallbackURL: string;
              },
            },
          },
        },
        async (ctx) => {
          const { invite } = ctx.body as { invite: PendingInvite };
          const provider = ctx.context.socialProviders.find(
            (item) => item.id === IDENTITY_PROVIDER_ID,
          );
          if (!provider) throw new APIError("NOT_FOUND", { message: "provedor indisponível" });
          await addOAuthServerContext({ panelInvite: invite.tokenHash });
          const idTokenNonce = generateIdTokenNonce(provider);
          const { state, codeVerifier } = await generateState(ctx, {
            link: { userId: invite.userId, email: invite.email },
            idTokenNonce,
          });
          const url = await provider.createAuthorizationURL({
            state,
            codeVerifier,
            idTokenNonce,
            redirectURI: `${ctx.context.baseURL}${getOAuthCallbackPath(provider)}`,
          });
          return ctx.json({ url: url.toString() });
        },
      ),
    },
    hooks: {
      after: [
        {
          matcher: (context) => context.path === "/callback/:id",
          handler: createAuthMiddleware(async (ctx) => {
            const invite = await inviteOfFlow();
            if (!invite) return;
            // O vínculo feito leva ao callbackURL; toda recusa leva ao errorCallbackURL.
            const { returned } = ctx.context;
            if (!isAPIError(returned)) return;
            if (new Headers(returned.headers).get("location") !== invite.callbackURL) return;
            const user = await ctx.context.internalAdapter.findUserById(invite.userId);
            if (!user) return;
            const session = await ctx.context.internalAdapter.createSession(user.id);
            if (!session) throw new APIError("INTERNAL_SERVER_ERROR");
            await setSessionCookie(ctx, { session, user });
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
