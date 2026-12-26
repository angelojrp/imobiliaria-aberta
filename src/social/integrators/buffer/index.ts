import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import { SafeFetchError, type SafePostJsonResult } from "../../../net/safe-fetch.js";
import {
  type Integrator,
  IntegratorError,
  type IntegratorHttp,
  type PostLimits,
  type SocialAccount,
} from "../../integrator.js";
import { LINKS, NOTES, PERMISSIONS, STEPS } from "./guide.js";

/**
 * Adaptador do Buffer (API GraphQL, https://developers.buffer.com), escrito só
 * com as operações e os campos que o site usa (ADR-028 §7). O endereço é fixo, e
 * a chave só vai para ele, no `Authorization`.
 *
 * Aqui só há leituras, para ligar o site (#469). O envio, em duas etapas, é a
 * #470: até lá, as funções de envio recusam sem chamar o serviço.
 */
export const BUFFER_API = "https://api.buffer.com";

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
  // Limite de pedidos, erro do serviço ou pedido que ele não entendeu.
  return new IntegratorError("unavailable");
}

/** O envio ainda não existe (#470): nada é pedido ao serviço. */
const notYet = async (): Promise<never> => {
  throw new IntegratorError("rejected");
};

export function createBuffer({ safePost, production }: IntegratorHttp): Integrator {
  /** Uma consulta. `permission` é a que ela exige, para a mensagem da recusa. */
  async function query<T extends TSchema>(
    key: string,
    schema: T,
    permission: string,
    text: string,
    variables: Record<string, string> = {},
  ): Promise<Static<T>> {
    let result: SafePostJsonResult;
    try {
      result = await safePost(BUFFER_API, Buffer.from(JSON.stringify({ query: text, variables })), {
        production,
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          "user-agent": "imobiliaria-aberta",
        },
      });
    } catch (error) {
      if (!(error instanceof SafeFetchError)) throw error;
      throw new IntegratorError("unavailable");
    }
    const { status, document } = result;
    const reply = Value.Check(Reply, document) ? (document as Static<typeof Reply>) : null;
    const codes = reply?.errors?.map((error) => error.extensions?.code ?? "") ?? [];
    if (status !== 200 || codes.length > 0) throw failure(status, codes, permission);
    const data: unknown = reply?.data;
    if (!Value.Check(schema, data)) throw new IntegratorError("unavailable");
    return data as Static<T>;
  }

  async function organizations(key: string) {
    const data = await query(key, Organizations, PERMISSIONS.account, ORGANIZATIONS_QUERY);
    return data.account.organizations;
  }

  return {
    id: "buffer",
    name: "Buffer",
    links: LINKS,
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
    uploadPhoto: notYet,
    photoState: notYet,
    postBody: ({ accountId, caption, photoIds }) =>
      JSON.stringify({ channelId: accountId, text: caption, photoIds }),
    createPost: notYet,
    postState: notYet,
  };
}
