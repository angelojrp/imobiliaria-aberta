import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { SafeFetchError, type safePostJson } from "../../../net/safe-fetch.js";
import {
  type CompatibleService,
  type Integrator,
  IntegratorError,
  type IntegratorHttp,
  type PostLimits,
} from "../../integrator.js";
import { postUrl } from "../post-url.js";
import {
  AccountList,
  INTEGRATOR_CONTRACT_VERSION,
  Photo,
  Post,
  type PostRequest,
  READ_TIMEOUT_MS,
  SEND_TIMEOUT_MS,
  SERVICE_KEY,
  SERVICE_MAX_BYTES,
} from "./contract.js";
import { serviceId } from "./service.js";

/**
 * Adaptador de qualquer serviço que siga o contrato público (ADR-028 §8, #466,
 * docs/api/social-integrator/). A chave só vai para a API na origem que o dono
 * viu e autorizou.
 */

/** Limites do feed do Instagram, para a conta que não informa os dela. */
export const DEFAULT_LIMITS: PostLimits = {
  captionMax: 2200,
  photosMax: 10,
  photoMaxBytes: 8 * 1024 * 1024,
  minRatio: 0.8,
  maxRatio: 1.91,
};

const PERMISSION = "enviar fotos e publicar postagens";

const stepsOf = ({ links }: CompatibleService): Integrator["steps"] => [
  {
    title: "Ligue o Instagram no serviço",
    items: [
      "Entre na sua conta no serviço ou crie uma.",
      "Ligue lá o Instagram da imobiliária e confira se é o perfil certo.",
    ],
    link: { href: links.accounts, label: "Abrir as contas do serviço" },
  },
  {
    title: "Crie uma chave para este site",
    items: [
      "A chave precisa poder ler as contas, enviar fotos e publicar postagens. Não dê outras permissões.",
      "Copie a chave e cole abaixo.",
    ],
    link: { href: links.keys, label: "Abrir as chaves do serviço" },
  },
];

export function createCompatible(
  { safeFetch, safePost, production }: IntegratorHttp,
  service: CompatibleService,
): Integrator {
  const headersFor = (key: string) => ({
    authorization: `Bearer ${key}`,
    "user-agent": "imobiliaria-aberta",
  });

  /** O que um status de erro prova. O corpo da resposta nunca segue adiante. */
  function failure(status: number | undefined): IntegratorError {
    switch (status) {
      case 401:
        return new IntegratorError("invalid-key");
      case 402:
        return new IntegratorError("plan-required");
      case 403:
        return new IntegratorError("missing-permission", [PERMISSION]);
      default:
        return new IntegratorError("unavailable");
    }
  }

  function parse<T extends TSchema>(schema: T, document: unknown): Static<T> {
    if (!Value.Check(schema, document)) throw new IntegratorError("unavailable");
    return document as Static<T>;
  }

  /** GET na API; null quando ela responde 404. */
  async function get(key: string, path: string): Promise<unknown> {
    try {
      return await safeFetch(`${service.api}${path}`, {
        production,
        timeoutMs: READ_TIMEOUT_MS,
        maxBytes: SERVICE_MAX_BYTES,
        headers: headersFor(key),
      });
    } catch (error) {
      if (!(error instanceof SafeFetchError)) throw error;
      if (error.status === 404) return null;
      throw failure(error.status);
    }
  }

  /** POST com o identificador que evita a duplicação. 409, 429 e 5xx pedem para repetir. */
  async function post(
    key: string,
    path: string,
    body: Buffer,
    contentType: string,
    idempotencyKey: string,
  ): Promise<unknown> {
    let result: Awaited<ReturnType<typeof safePostJson>>;
    try {
      result = await safePost(`${service.api}${path}`, body, {
        production,
        timeoutMs: SEND_TIMEOUT_MS,
        maxBytes: SERVICE_MAX_BYTES,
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
    throw refused ? new IntegratorError("rejected") : failure(status);
  }

  return {
    id: serviceId(service.origin),
    name: service.name,
    service,
    links: service.links,
    steps: stepsOf(service),
    keyHint: "Cole a chave inteira, sem espaços.",
    isKey: (text) => SERVICE_KEY.test(text),

    // A lista de contas já prova a chave e a permissão: o contrato pede 403 nela.
    checkKey: async () => {},

    async listAccounts(key) {
      const { accounts } = parse(AccountList, await get(key, "/accounts"));
      return accounts
        .filter((account) => account.network === "instagram")
        .map(({ id, name, active, group, limits }) => ({
          id,
          name,
          // O contrato não tem projeto: o envio da foto leva a conta (uploadPhoto).
          project: { id, name: group ?? "" },
          active,
          limits: limits ?? null,
        }));
    },

    limits: DEFAULT_LIMITS,

    async uploadPhoto(key, { projectId, file, idempotencyKey }) {
      const path = `/photos?account=${encodeURIComponent(projectId)}`;
      const { id, state } = parse(Photo, await post(key, path, file, "image/jpeg", idempotencyKey));
      return { id, state };
    },

    async photoState(key, id) {
      const document = await get(key, `/photos/${encodeURIComponent(id)}`);
      return document === null ? "failed" : parse(Photo, document).state;
    },

    postBody: ({ accountId, caption, photoIds }) =>
      JSON.stringify({
        version: INTEGRATOR_CONTRACT_VERSION,
        account: accountId,
        caption,
        photos: [...photoIds],
      } satisfies Static<typeof PostRequest>),

    async createPost(key, body, idempotencyKey) {
      const document = await post(
        key,
        "/posts",
        Buffer.from(body),
        "application/json",
        idempotencyKey,
      );
      return { id: parse(Post, document).id };
    },

    async postState(key, id) {
      const { state, url } = parse(Post, await get(key, `/posts/${encodeURIComponent(id)}`));
      return state === "published" ? { state, url: postUrl(url) } : { state };
    },
  };
}
