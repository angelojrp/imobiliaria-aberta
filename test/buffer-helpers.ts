import {
  SafeFetchError,
  type SafeFetchOptions,
  type SafePostJsonResult,
} from "../src/net/safe-fetch.js";
import { BUFFER_API, BUFFER_UPLOADS } from "../src/social/integrators/buffer/index.js";

/**
 * Buffer simulado: responde aos pedidos que o adaptador faz, só com os campos que
 * ele lê. Chaves, organizações, contas e postagens são fictícias.
 *
 * Como o serviço, cria outra postagem a cada criação repetida, recusa publicar a
 * que está em envio ou já saiu e publica de novo a que deu erro.
 */
export const BUFFER_KEY = "ChaveFicticiaDoBufferParaTeste_0123456789";
export const BUFFER_LINK = "https://www.instagram.com/p/ExemploBuffer/";

/** O endereço é de um dos dois serviços do Buffer. */
export const isBuffer = (address: string) => address === BUFFER_API || address === BUFFER_UPLOADS;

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
  /** Operação: `upload` ou o campo que a consulta pede. */
  name: BufferOperation;
  query: string;
  variables: Record<string, unknown>;
  options: SafeFetchOptions;
  body: Buffer;
}

const OPERATIONS = [
  "createPost",
  "publishPostNow",
  "channels",
  "posts",
  "post",
  "account",
] as const;
export type BufferOperation = (typeof OPERATIONS)[number] | "upload";

export interface FakePost {
  id: string;
  status: string;
  input: { channelId: string; text: string; assets: { image: { id: string } }[] };
}

/**
 * Falha de um pedido: `before`, a rede caiu antes de ele chegar; `after`, ele foi
 * atendido, e a resposta se perdeu; texto começado por maiúscula, a recusa que a
 * gravação devolve; número, só o status.
 */
export type BufferFailure = "before" | "after" | number | `${Capitalize<string>}Error`;

export function fakeBuffer() {
  const initial = () => ({
    calls: [] as BufferCall[],
    keys: new Set([BUFFER_KEY]),
    organizations: [{ id: "org-exemplo", name: "Imobiliária Exemplo" }],
    channels: [{ id: "canal-exemplo", name: "imobiliariaexemplo" }] as FakeChannel[],
    /** Erro por operação: status e código. */
    errors: {} as Partial<Record<BufferOperation, { status: number; code: string }>>,
    down: false,
    /** Decide a falha de cada pedido, na hora em que ele chega. */
    fail: null as null | ((name: BufferOperation) => BufferFailure | null),
    /** Chamada antes de atender: outro processo, uma mudança no anúncio... */
    onCall: null as null | ((name: BufferOperation) => Promise<void>),
    uploads: [] as Buffer[],
    /** Tudo o que foi criado, publicado ou não. */
    posts: [] as FakePost[],
    /** Ids na ordem em que foram à rede social: um repetido é uma duplicação. */
    published: [] as string[],
    /** Situação que a postagem assume quando a publicação é aceita. */
    outcome: "sent",
    link: BUFFER_LINK as string | null,
  });
  const state = initial();

  const refusal = (status: number, code: string): SafePostJsonResult => ({
    status,
    document: { errors: [{ message: "recusado", extensions: { code } }] },
  });

  /** O que o serviço faz com o pedido, com a resposta que daria. */
  function attend(name: BufferOperation, variables: Record<string, unknown>, body: Buffer) {
    const input = variables.input as never;
    switch (name) {
      case "upload":
        state.uploads.push(body);
        return { id: `foto-${state.uploads.length}`, status: "ready" };
      case "account":
        return { account: { organizations: state.organizations } };
      case "posts":
        return { posts: { edges: [] } };
      case "channels":
        return {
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
      case "createPost": {
        const post = { id: `rascunho-${state.posts.length + 1}`, status: "draft", input };
        state.posts.push(post);
        return { createPost: { __typename: "PostActionSuccess", post: { id: post.id } } };
      }
      case "publishPostNow": {
        const post = state.posts.find(({ id }) => id === (input as { id: string }).id);
        if (!post) return { publishPostNow: { __typename: "NotFoundError" } };
        if (post.status === "sending" || post.status === "sent") {
          return { publishPostNow: { __typename: "UnauthorizedError" } };
        }
        post.status = state.outcome;
        state.published.push(post.id);
        return { publishPostNow: { __typename: "PostActionSuccess" } };
      }
      case "post": {
        const post = state.posts.find(({ id }) => id === (input as { id: string }).id);
        if (!post) return null;
        const externalLink = post.status === "sent" ? state.link : null;
        return { post: { status: post.status, externalLink } };
      }
    }
  }

  const safePostJson = async (
    address: string,
    body: Buffer,
    options: SafeFetchOptions,
  ): Promise<SafePostJsonResult> => {
    const upload = address === BUFFER_UPLOADS;
    const { query, variables } = upload
      ? { query: "", variables: {} }
      : JSON.parse(body.toString("utf8"));
    const name = upload
      ? "upload"
      : OPERATIONS.find((item) => query.includes(`${item}(`) || query.includes(`${item} {`));
    if (!name) throw new Error("pedido que o Buffer simulado não conhece");
    state.calls.push({ address, name, query, variables, options, body });
    await state.onCall?.(name);
    if (state.down) throw new SafeFetchError("timeout");
    const key = options.headers?.authorization?.replace("Bearer ", "") ?? "";
    if (!state.keys.has(key)) return refusal(401, "UNAUTHENTICATED");
    const error = state.errors[name];
    if (error) return refusal(error.status, error.code);
    const failure = state.fail?.(name) ?? null;
    if (failure === "before") throw new SafeFetchError("network");
    if (typeof failure === "number") return { status: failure, document: null };
    if (failure && failure !== "after") {
      return { status: 200, document: { data: { [name]: { __typename: failure } } } };
    }
    const data = attend(name, variables, body);
    if (failure === "after") throw new SafeFetchError("timeout");
    if (upload) return { status: 201, document: data };
    return data ? { status: 200, document: { data } } : refusal(200, "NOT_FOUND");
  };

  return { state, safePostJson, reset: () => Object.assign(state, initial()) };
}
