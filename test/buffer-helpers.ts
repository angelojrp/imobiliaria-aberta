import {
  SafeFetchError,
  type SafeFetchOptions,
  type SafePostJsonResult,
} from "../src/net/safe-fetch.js";

/**
 * Buffer simulado: responde às três consultas que o adaptador faz, só com os
 * campos que ele lê. Chaves, organizações e contas são fictícias.
 */
export const BUFFER_KEY = "ChaveFicticiaDoBufferParaTeste_0123456789";

export interface FakeChannel {
  id: string;
  name: string;
  service?: string;
  type?: string;
  isDisconnected?: boolean;
  isLocked?: boolean;
}

export interface BufferCall {
  address: string;
  query: string;
  variables: Record<string, string>;
  options: SafeFetchOptions;
}

export function fakeBuffer() {
  const initial = () => ({
    calls: [] as BufferCall[],
    keys: new Set([BUFFER_KEY]),
    organizations: [{ id: "org-exemplo", name: "Imobiliária Exemplo" }],
    channels: [{ id: "canal-exemplo", name: "imobiliariaexemplo" }] as FakeChannel[],
    /** Erro por consulta (`account`, `channels`, `posts`): status e código. */
    errors: {} as Record<string, { status: number; code: string }>,
    down: false,
  });
  const state = initial();

  const refusal = (status: number, code: string): SafePostJsonResult => ({
    status,
    document: { errors: [{ message: "recusado", extensions: { code } }] },
  });

  const safePostJson = async (
    address: string,
    body: Buffer,
    options: SafeFetchOptions,
  ): Promise<SafePostJsonResult> => {
    const { query, variables } = JSON.parse(body.toString("utf8"));
    state.calls.push({ address, query, variables, options });
    if (state.down) throw new SafeFetchError("timeout");
    const key = options.headers?.authorization?.replace("Bearer ", "") ?? "";
    if (!state.keys.has(key)) return refusal(401, "UNAUTHENTICATED");
    const name = ["channels", "posts", "account"].find((item) => query.includes(`${item}`)) ?? "";
    const error = state.errors[name];
    if (error) return refusal(error.status, error.code);
    const data =
      name === "account"
        ? { account: { organizations: state.organizations } }
        : name === "posts"
          ? { posts: { edges: [] } }
          : {
              channels: (variables.organization === state.organizations[0]?.id
                ? state.channels
                : []
              ).map((channel) => ({
                service: "instagram",
                type: "business",
                isDisconnected: false,
                isLocked: false,
                ...channel,
              })),
            };
    return { status: 200, document: { data } };
  };

  return { state, safePostJson, reset: () => Object.assign(state, initial()) };
}
