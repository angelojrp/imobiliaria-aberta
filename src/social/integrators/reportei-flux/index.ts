import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import { SafeFetchError, type safeFetchJson } from "../../../net/safe-fetch.js";
import { type Integrator, IntegratorError, type SocialAccount } from "../../integrator.js";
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

const NAME_MAX = 100;

export interface IntegratorHttp {
  /** safeFetchJson; os testes passam um integrador simulado. */
  safeFetch: typeof safeFetchJson;
  production: boolean;
}

export function createReporteiFlux({ safeFetch, production }: IntegratorHttp): Integrator {
  /** GET na API. `permission` é a que o endpoint exige, para a mensagem do 403. */
  async function get(key: string, path: string, permission: string): Promise<unknown> {
    try {
      return await safeFetch(`${FLUX_API}${path}`, {
        production,
        maxBytes: MAX_BYTES,
        headers: { authorization: `Bearer ${key}`, "user-agent": "imobiliaria-aberta" },
      });
    } catch (error) {
      if (!(error instanceof SafeFetchError)) throw error;
      switch (error.status) {
        case 401:
          throw new IntegratorError("invalid-key");
        case 402:
          throw new IntegratorError("plan-required");
        case 403:
          throw new IntegratorError("missing-permission", [permission]);
        case 404:
          return null;
        default:
          throw new IntegratorError("unavailable");
      }
    }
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
          });
        }
      }
      return accounts;
    },
  };
}
