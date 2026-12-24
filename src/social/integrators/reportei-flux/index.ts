import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import { SafeFetchError, type safeFetchJson, type safePostJson } from "../../../net/safe-fetch.js";
import {
  type Integrator,
  IntegratorError,
  type PhotoState,
  type PostLimits,
  type SocialAccount,
} from "../../integrator.js";
import { LINKS, PERMISSIONS, STEPS } from "./guide.js";

/**
 * Adaptador do Reportei Flux (API v1, https://developers.reportei.com/flux).
 * O endereço da API é fixo, e a chave só vai para ele, no `Authorization`.
 */
export const FLUX_API = "https://flux.reportei.com/api/v1";

/** Uma página com 50 contas e os limites de cada uma passa dos 256 KiB padrão. */
const MAX_BYTES = 1024 * 1024;
const PAGE_SIZE = 50;
/** Teto de páginas: bem abaixo do limite de 120 pedidos por minuto da API. */
const MAX_PAGES = 20;
/** Um envio de foto pode demorar numa hospedagem com pouca banda de saída. */
const SEND_TIMEOUT_MS = 30_000;

/** Limites do feed do Instagram, conferidos na API em 2026-12-24. */
const LIMITS: PostLimits = {
  captionMax: 2200,
  photosMax: 10,
  photoMaxBytes: 8 * 1024 * 1024,
  minRatio: 0.75,
  maxRatio: 1.91,
};

// Só os campos usados; o resto da resposta é ignorado.
const Id = Type.Union([Type.Integer(), Type.String({ minLength: 1, maxLength: 100 })]);
const Accounts = Type.Object({
  data: Type.Array(
    Type.Object({
      id: Id,
      network_group: Type.String(),
      status: Type.String(),
      account: Type.Object({ name: Type.Union([Type.String(), Type.Null()]) }),
      project: Type.Object({ id: Id, name: Type.Union([Type.String(), Type.Null()]) }),
    }),
  ),
  meta: Type.Object({ last_page: Type.Integer() }),
});

const Feed = Type.Object({
  limits: Type.Object({
    feed: Type.Object({
      caption: Type.Object({ max_length: Type.Integer({ minimum: 1 }) }),
      media: Type.Object({
        max: Type.Integer({ minimum: 1 }),
        image: Type.Object({
          max_size: Type.Integer({ minimum: 1 }),
          min_aspect_ratio: Type.Number({ exclusiveMinimum: 0 }),
          max_aspect_ratio: Type.Number({ exclusiveMinimum: 0 }),
        }),
      }),
    }),
  }),
});
const Media = Type.Object({ data: Type.Object({ id: Id, status: Type.String() }) });
const CreatedPost = Type.Object({
  data: Type.Object({ posts: Type.Array(Type.Object({ id: Id }), { minItems: 1 }) }),
});
const Post = Type.Object({
  data: Type.Object({
    status: Type.String(),
    published_url: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  }),
});

const NAME_MAX = 100;
const URL_MAX = 500;

/** Os limites da conta, ou null se a resposta não os trouxer no formato esperado. */
function limitsOf(item: unknown): PostLimits | null {
  if (!Value.Check(Feed, item)) return null;
  const { caption, media } = item.limits.feed;
  return {
    captionMax: caption.max_length,
    photosMax: media.max,
    photoMaxBytes: media.image.max_size,
    minRatio: media.image.min_aspect_ratio,
    maxRatio: media.image.max_aspect_ratio,
  };
}

/** Só aceita um endereço do Instagram: o painel o mostra como link. */
function postUrl(text: string | null | undefined): string | null {
  if (!text || text.length > URL_MAX || !URL.canParse(text)) return null;
  const url = new URL(text);
  const known = url.hostname === "instagram.com" || url.hostname.endsWith(".instagram.com");
  return url.protocol === "https:" && known ? url.href : null;
}

const photoStateOf = (status: string): PhotoState =>
  status === "ready" || status === "failed" ? status : "processing";

/** A API usa números; um identificador fora desse formato vai como veio. */
const apiId = (id: string) => (/^\d{1,15}$/.test(id) ? Number(id) : id);

/** Formulário com a foto. A divisa sai da chave: o mesmo envio tem sempre os mesmos bytes. */
function photoForm(projectId: string, name: string, file: Buffer, idempotencyKey: string) {
  const boundary = `foto-${idempotencyKey}`;
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="project_id"\r\n\r\n${projectId}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\n` +
        "Content-Type: image/jpeg\r\n\r\n",
    ),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

export interface IntegratorHttp {
  /** safeFetchJson; os testes passam um integrador simulado. */
  safeFetch: typeof safeFetchJson;
  /** safePostJson, para os envios. */
  safePost: typeof safePostJson;
  production: boolean;
}

export function createReporteiFlux({
  safeFetch,
  safePost,
  production,
}: IntegratorHttp): Integrator {
  const headersFor = (key: string) => ({
    authorization: `Bearer ${key}`,
    "user-agent": "imobiliaria-aberta",
  });

  /** O que um status de erro prova. O texto da resposta nunca segue adiante. */
  function failure(status: number | undefined, permission: string): IntegratorError {
    switch (status) {
      case 401:
        return new IntegratorError("invalid-key");
      case 402:
        return new IntegratorError("plan-required");
      case 403:
        return new IntegratorError("missing-permission", [permission]);
      default:
        return new IntegratorError("unavailable");
    }
  }

  /** GET na API. `permission` é a que o endpoint exige, para a mensagem do 403. */
  async function get(key: string, path: string, permission: string): Promise<unknown> {
    try {
      return await safeFetch(`${FLUX_API}${path}`, {
        production,
        maxBytes: MAX_BYTES,
        headers: headersFor(key),
      });
    } catch (error) {
      if (!(error instanceof SafeFetchError)) throw error;
      if (error.status === 404) return null;
      throw failure(error.status, permission);
    }
  }

  /**
   * POST na API, com o identificador que evita a duplicação. 409 (o mesmo
   * identificador em andamento), 429 e 5xx pedem para repetir o mesmo pedido;
   * os outros 4xx são recusa.
   */
  async function post(
    key: string,
    path: string,
    permission: string,
    body: Buffer,
    contentType: string,
    idempotencyKey: string,
  ): Promise<unknown> {
    let result: Awaited<ReturnType<typeof safePost>>;
    try {
      result = await safePost(`${FLUX_API}${path}`, body, {
        production,
        timeoutMs: SEND_TIMEOUT_MS,
        maxBytes: MAX_BYTES,
        headers: {
          ...headersFor(key),
          "content-type": contentType,
          "idempotency-key": idempotencyKey,
        },
      });
    } catch (error) {
      if (!(error instanceof SafeFetchError)) throw error;
      throw new IntegratorError("unavailable");
    }
    const { status, document } = result;
    if (status >= 200 && status < 300) return document;
    const refused = status >= 400 && status < 500 && ![401, 402, 403, 409, 429].includes(status);
    throw refused ? new IntegratorError("rejected") : failure(status, permission);
  }

  function parse<T extends TSchema>(schema: T, document: unknown): Static<T> {
    if (!Value.Check(schema, document)) throw new IntegratorError("unavailable");
    return document as Static<T>;
  }

  return {
    id: "reportei-flux",
    name: "Reportei Flux",
    links: LINKS,
    steps: STEPS,
    keyHint: "Começa com flux_.",
    isKey: (text) => /^flux_[\w-]{10,250}$/.test(text),

    /**
     * Uma leitura por permissão. `/media/0` não existe: sem a permissão, a API
     * responde 403; com ela, 404. "Criar posts" não tem leitura que a prove, e
     * o site não cria nada no integrador só para testar (ADR-028 §3).
     */
    async checkKey(key) {
      const results = await Promise.allSettled([
        get(key, "/projects?per_page=1", PERMISSIONS.projects),
        get(key, "/posts?per_page=1", PERMISSIONS.posts),
        get(key, "/integrations?per_page=1", PERMISSIONS.accounts),
        get(key, "/media/0", PERMISSIONS.media),
      ]);
      const missing: string[] = [];
      for (const result of results) {
        if (result.status === "fulfilled") continue;
        const error: unknown = result.reason;
        if (!(error instanceof IntegratorError) || error.code !== "missing-permission") throw error;
        missing.push(...error.permissions);
      }
      if (missing.length > 0) throw new IntegratorError("missing-permission", missing);
    },

    async listAccounts(key) {
      const accounts: SocialAccount[] = [];
      for (let page = 1, last = 1; page <= last; page++) {
        // Uma lista cortada faria a conta escolhida parecer desligada.
        if (page > MAX_PAGES) throw new IntegratorError("unavailable");
        const query = `per_page=${PAGE_SIZE}&page=${page}&network[]=instagram&network[]=instagram_business`;
        const document = parse(
          Accounts,
          await get(key, `/integrations?${query}`, PERMISSIONS.accounts),
        );
        last = document.meta.last_page;
        for (const item of document.data) {
          if (item.network_group !== "instagram") continue;
          accounts.push({
            id: String(item.id),
            name: (item.account.name ?? "").slice(0, NAME_MAX) || `Conta ${item.id}`,
            project: {
              id: String(item.project.id),
              name: (item.project.name ?? "").slice(0, NAME_MAX),
            },
            active: item.status === "active",
            limits: limitsOf(item),
          });
        }
      }
      return accounts;
    },

    limits: LIMITS,

    async uploadPhoto(key, { projectId, name, file, idempotencyKey }) {
      const { body, contentType } = photoForm(projectId, name, file, idempotencyKey);
      const { data } = parse(
        Media,
        await post(key, "/media", PERMISSIONS.media, body, contentType, idempotencyKey),
      );
      return { id: String(data.id), state: photoStateOf(data.status) };
    },

    async photoState(key, id) {
      const document = await get(key, `/media/${encodeURIComponent(id)}`, PERMISSIONS.media);
      // A foto sumiu do integrador: não serve mais para a postagem.
      return document === null ? "failed" : photoStateOf(parse(Media, document).data.status);
    },

    postBody: ({ accountId, projectId, caption, photoIds }) =>
      JSON.stringify({
        project_id: apiId(projectId),
        intent: "publish_now",
        caption,
        media_ids: photoIds.map(apiId),
        posts: [{ integration_id: apiId(accountId), type: "feed" }],
      }),

    async createPost(key, body, idempotencyKey) {
      const { data } = parse(
        CreatedPost,
        await post(
          key,
          "/posts",
          PERMISSIONS.createPosts,
          Buffer.from(body),
          "application/json",
          idempotencyKey,
        ),
      );
      return { id: String(data.posts[0]?.id) };
    },

    async postState(key, id) {
      const { data } = parse(
        Post,
        await get(key, `/posts/${encodeURIComponent(id)}`, PERMISSIONS.posts),
      );
      if (data.status === "published") {
        return { state: "published", url: postUrl(data.published_url) };
      }
      return { state: data.status === "failed" ? "failed" : "publishing" };
    },
  };
}
