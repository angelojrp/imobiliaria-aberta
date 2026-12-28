import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import { SafeFetchError, type SafePostJsonResult } from "../../../net/safe-fetch.js";
import {
  type Integrator,
  IntegratorError,
  type IntegratorHttp,
  type PostLimits,
  type PostState,
  type SocialAccount,
} from "../../integrator.js";
import { postUrl } from "../post-url.js";
import { GUIDE, LINKS, NOTES, PERMISSIONS, STEPS } from "./guide.js";

/**
 * Adaptador do Buffer (API GraphQL, https://developers.buffer.com), escrito só
 * com as operações e os campos que o site usa (ADR-028 §7). Os dois endereços são
 * fixos, e a chave só vai para eles, no `Authorization`.
 *
 * O serviço não aceita um identificador do pedido: criar de novo cria outra
 * postagem. Por isso o envio tem duas etapas (ADR-028 §4, #470): `createPost`
 * cria só um rascunho, e `publishPost` o publica. O serviço recusa publicar uma
 * postagem em envio ou já publicada, mas reenvia uma que deu erro: quem repete
 * consulta a situação antes (src/social/delivery.ts).
 */
export const BUFFER_API = "https://api.buffer.com";
/** Recebe os arquivos, um por pedido. Não conta no limite de pedidos do plano. */
export const BUFFER_UPLOADS = "https://uploads.buffer.com/uploads";

/** Um envio de foto pode demorar numa hospedagem com pouca banda de saída. */
const SEND_TIMEOUT_MS = 30_000;

/** Bem acima do que uma imobiliária tem; uma lista cortada esconderia contas. */
const MAX_ORGANIZATIONS = 10;

/** Limites do feed do Instagram. */
const LIMITS: PostLimits = {
  captionMax: 2200,
  photosMax: 10,
  photoMaxBytes: 8 * 1024 * 1024,
  minRatio: 0.75,
  maxRatio: 1.91,
};

const ORGANIZATIONS_QUERY = "query { account { organizations { id name } } }";
const CHANNELS_QUERY =
  "query($organization: OrganizationId!) { channels(input: { organizationId: $organization }) { id name service type isDisconnected isLocked } }";
const POSTS_QUERY =
  "query($organization: OrganizationId!) { posts(first: 1, input: { organizationId: $organization }) { edges { node { id } } } }";
const CREATE_DRAFT =
  "mutation($input: CreatePostInput!) { createPost(input: $input) { __typename ... on PostActionSuccess { post { id } } } }";
const PUBLISH =
  "mutation($input: PublishPostNowInput!) { publishPostNow(input: $input) { __typename } }";
const POST_QUERY = "query($input: PostInput!) { post(input: $input) { status externalLink } }";

// Só os campos pedidos acima; o resto da resposta é ignorado.
const Id = Type.String({ minLength: 1, maxLength: 100 });
const Organizations = Type.Object({
  account: Type.Object({
    organizations: Type.Array(
      Type.Object({ id: Id, name: Type.Union([Type.String(), Type.Null()]) }),
      { maxItems: MAX_ORGANIZATIONS },
    ),
  }),
});
const Channels = Type.Object({
  channels: Type.Array(
    Type.Object({
      id: Id,
      name: Type.Union([Type.String(), Type.Null()]),
      service: Type.String(),
      type: Type.String(),
      isDisconnected: Type.Boolean(),
      isLocked: Type.Boolean(),
    }),
  ),
});
const Posts = Type.Object({ posts: Type.Object({ edges: Type.Array(Type.Unknown()) }) });
const Created = Type.Object({
  createPost: Type.Object({
    __typename: Type.String(),
    post: Type.Optional(Type.Object({ id: Id })),
  }),
});
const Published = Type.Object({ publishPostNow: Type.Object({ __typename: Type.String() }) });
const Post = Type.Object({
  post: Type.Object({
    status: Type.String(),
    externalLink: Type.Union([Type.String(), Type.Null()]),
  }),
});
const Upload = Type.Object({ id: Id, status: Type.Literal("ready") });

const Reply = Type.Object({
  data: Type.Optional(Type.Unknown()),
  errors: Type.Optional(
    Type.Array(
      Type.Object({
        extensions: Type.Optional(Type.Object({ code: Type.Optional(Type.String()) })),
      }),
    ),
  ),
});

const NAME_MAX = 100;

/**
 * O que o status e o código de um erro provam: a chave recusada chega como 401
 * ou com um código de autenticação. O texto da resposta nunca segue adiante.
 */
function failure(status: number, codes: readonly string[], permission: string): IntegratorError {
  const has = (...expected: string[]) => codes.some((code) => expected.includes(code));
  if (status === 401 || has("UNAUTHENTICATED", "UNAUTHORIZED")) {
    return new IntegratorError("invalid-key");
  }
  if (status === 403 || has("FORBIDDEN", "INSUFFICIENT_SCOPE")) {
    return new IntegratorError("missing-permission", [permission]);
  }
  if (status === 429 || has("RATE_LIMIT_EXCEEDED")) return new IntegratorError("limit-reached");
  // Erro do serviço ou pedido que ele não entendeu.
  return new IntegratorError("unavailable");
}

/** O que diz a resposta de uma gravação que não deu certo. */
function refusal(type: string): IntegratorError {
  switch (type) {
    case "InvalidInputError":
    case "NotFoundError":
    // Também é a recusa de publicar de novo uma postagem em envio ou publicada.
    case "UnauthorizedError":
      return new IntegratorError("rejected");
    case "LimitReachedError":
      return new IntegratorError("limit-reached");
    default:
      // Erro interno: não diz se o pedido foi atendido.
      return new IntegratorError("unavailable");
  }
}

function stateOf({ status, externalLink }: Static<typeof Post>["post"]): PostState {
  switch (status) {
    case "sent":
      return { state: "published", url: postUrl(externalLink) };
    case "error":
      return { state: "failed" };
    case "draft":
      return { state: "draft" };
    default:
      // Em envio, ou agendada por alguém na tela do serviço.
      return { state: "publishing" };
  }
}

const base64 = (text: string) => Buffer.from(text).toString("base64");

export function createBuffer({ safePost, production }: IntegratorHttp): Integrator {
  async function send(
    address: string,
    key: string,
    body: Buffer,
    headers: Record<string, string>,
    timeoutMs?: number,
  ): Promise<SafePostJsonResult> {
    try {
      return await safePost(address, body, {
        production,
        ...(timeoutMs ? { timeoutMs } : {}),
        headers: {
          authorization: `Bearer ${key}`,
          "user-agent": "imobiliaria-aberta",
          ...headers,
        },
      });
    } catch (error) {
      if (!(error instanceof SafeFetchError)) throw error;
      throw new IntegratorError("unavailable");
    }
  }

  /** Um pedido já montado. `permission` é a que ele exige, para a mensagem da recusa. */
  async function request<T extends TSchema>(
    key: string,
    schema: T,
    permission: string,
    body: string,
    timeoutMs?: number,
  ): Promise<Static<T>> {
    const { status, document } = await send(
      BUFFER_API,
      key,
      Buffer.from(body),
      { "content-type": "application/json" },
      timeoutMs,
    );
    const reply = Value.Check(Reply, document) ? (document as Static<typeof Reply>) : null;
    const codes = reply?.errors?.map((error) => error.extensions?.code ?? "") ?? [];
    if (status !== 200 || codes.length > 0) throw failure(status, codes, permission);
    const data: unknown = reply?.data;
    if (!Value.Check(schema, data)) throw new IntegratorError("unavailable");
    return data as Static<T>;
  }

  const query = <T extends TSchema>(
    key: string,
    schema: T,
    permission: string,
    text: string,
    variables: Record<string, unknown> = {},
  ) => request(key, schema, permission, JSON.stringify({ query: text, variables }));

  async function organizations(key: string) {
    const data = await query(key, Organizations, PERMISSIONS.account, ORGANIZATIONS_QUERY);
    return data.account.organizations;
  }

  return {
    id: "buffer",
    name: "Buffer",
    links: LINKS,
    guide: GUIDE,
    steps: STEPS,
    notes: NOTES,
    keyHint: "É um texto longo, sem espaços.",
    // O formato não é documentado: só recusa o que não caberia no cabeçalho.
    isKey: (text) => /^[\w.~+/=-]{20,250}$/.test(text),

    /**
     * Prova a leitura da conta e das postagens. As permissões de criar postagem
     * e de enviar fotos não têm leitura que as prove, e o site não cria nada no
     * serviço só para testar (ADR-028 §5).
     */
    async checkKey(key) {
      const [first] = await organizations(key);
      if (!first) return;
      await query(key, Posts, PERMISSIONS.posts, POSTS_QUERY, { organization: first.id });
    },

    async listAccounts(key) {
      const list = await organizations(key);
      const accounts: SocialAccount[] = [];
      for (const organization of list) {
        const { channels } = await query(key, Channels, PERMISSIONS.account, CHANNELS_QUERY, {
          organization: organization.id,
        });
        for (const channel of channels) {
          if (channel.service !== "instagram") continue;
          const blocker =
            channel.type === "profile" ? "personal" : channel.isLocked ? "locked" : null;
          accounts.push({
            id: channel.id,
            name: (channel.name ?? "").slice(0, NAME_MAX) || `Conta ${channel.id}`,
            project: {
              id: organization.id,
              // Com uma organização só, o nome dela não ajuda a escolher.
              name: list.length > 1 ? (organization.name ?? "").slice(0, NAME_MAX) : "",
            },
            active: !channel.isDisconnected,
            ...(blocker ? { blocker } : {}),
            limits: null,
          });
        }
      }
      return accounts;
    },

    limits: LIMITS,

    // Unidades UTF-16 (um emoji vale 2 ou mais), e cada quebra de linha vale 2.
    captionLength: (caption) => caption.length + caption.split("\n").length - 1,

    /** Repetir deixa um arquivo solto, que o serviço apaga sozinho. */
    async uploadPhoto(key, { projectId, name, file }) {
      const { status, document } = await send(
        BUFFER_UPLOADS,
        key,
        file,
        {
          "content-type": "application/offset+octet-stream",
          "tus-resumable": "1.0.0",
          "upload-length": String(file.length),
          "upload-metadata": `filename ${base64(name)},organizationId ${base64(projectId)}`,
        },
        SEND_TIMEOUT_MS,
      );
      // Arquivo grande demais, de formato recusado ou que o serviço não leu.
      if ([413, 415, 422].includes(status)) return { id: "", state: "failed" };
      if (status !== 200 && status !== 201) throw failure(status, [], PERMISSIONS.media);
      if (!Value.Check(Upload, document)) throw new IntegratorError("unavailable");
      return { id: (document as Static<typeof Upload>).id, state: "ready" };
    },

    /**
     * Só uma foto já pronta tem o id gravado. Consultar de novo pediria mais uma
     * permissão na chave; se a foto sumiu, a criação do rascunho é recusada.
     */
    photoState: async () => "ready",

    postBody: ({ accountId, caption, photoIds }) =>
      JSON.stringify({
        query: CREATE_DRAFT,
        variables: {
          input: {
            channelId: accountId,
            text: caption,
            schedulingType: "automatic",
            mode: "shareNow",
            saveToDraft: true,
            assets: photoIds.map((id) => ({ image: { id } })),
            metadata: { instagram: { type: "post", shouldShareToFeed: true } },
          },
        },
      }),

    async createPost(key, body) {
      const { createPost } = await request(
        key,
        Created,
        PERMISSIONS.createPosts,
        body,
        SEND_TIMEOUT_MS,
      );
      if (!createPost.post) throw refusal(createPost.__typename);
      return { id: createPost.post.id };
    },

    async publishPost(key, id) {
      const { publishPostNow } = await request(
        key,
        Published,
        PERMISSIONS.createPosts,
        JSON.stringify({ query: PUBLISH, variables: { input: { id } } }),
        SEND_TIMEOUT_MS,
      );
      const { __typename: type } = publishPostNow;
      if (type !== "PostActionSuccess") throw refusal(type);
    },

    async postState(key, id) {
      const { post } = await query(key, Post, PERMISSIONS.posts, POST_QUERY, { input: { id } });
      return stateOf(post);
    },
  };
}
