import { createHash } from "node:crypto";
import { Value } from "typebox/value";
import {
  SafeFetchError,
  type SafeFetchErrorCode,
  safeFetchMessage,
} from "../../../net/safe-fetch.js";
import type { CompatibleService } from "../../integrator.js";
import {
  INTEGRATOR_CONTRACT_VERSION,
  SERVICE_API_MAX,
  SERVICE_DOCUMENT_PATH,
  ServiceDocument,
} from "./contract.js";

/**
 * Serviço que o dono informa pelo endereço (ADR-028 §8, #466): leitura e
 * conferência do documento em que ele se apresenta. A leitura vai sem chave, e
 * nada é gravado: o dono vê o resultado e só então autoriza.
 */

const MAX_URL_LENGTH = 500;

export type ServiceRefusal =
  | { reason: "address" | "not-https" | "version" | "schema" | "origin" }
  | { reason: "fetch"; code: SafeFetchErrorCode };

const REFUSALS: Record<Exclude<ServiceRefusal["reason"], "fetch">, string> = {
  address: "Informe o endereço do serviço, como integrador.exemplo.com.br.",
  "not-https": "O endereço precisa usar HTTPS.",
  version: "Este serviço usa uma versão do contrato que este site não conhece.",
  schema: "Este serviço não se apresenta como o contrato pede. Avise o suporte dele.",
  origin:
    "Este serviço pede para usar outro endereço, diferente do informado. Avise o suporte dele.",
};

/** Mensagem fixa, em português, para a tela. */
export function serviceRefusalMessage(refusal: ServiceRefusal): string {
  if (refusal.reason !== "fetch") return REFUSALS[refusal.reason];
  if (refusal.code === "http-error") {
    return "Este endereço não é de um serviço compatível, ou o serviço está fora do ar.";
  }
  return `Não foi possível ler a apresentação do serviço. ${safeFetchMessage(refusal.code)}`;
}

/**
 * Reduz o que o dono digitou à origem do serviço. Sem esquema, vale `https://`.
 * `local` aceita `http:`, só para o verificador rodar no computador de quem
 * desenvolve o serviço.
 */
export function serviceOrigin(input: string, local = false): string | ServiceRefusal {
  const typed = input.trim();
  if (typed === "" || typed.length > MAX_URL_LENGTH) return { reason: "address" };
  const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  if (!URL.canParse(address)) return { reason: "address" };
  const url = new URL(address);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    return { reason: "not-https" };
  }
  if (url.username !== "" || url.password !== "" || url.hostname === "") {
    return { reason: "address" };
  }
  return url.origin;
}

/** Caractere invisível ou de controle de direção: serviria para disfarçar o nome. */
const HIDDEN = /\p{C}/u;

/** Confere o documento já lido: versão, forma e origem da API. */
export function checkServiceDocument(
  document: unknown,
  origin: string,
): CompatibleService | ServiceRefusal {
  if (typeof document !== "object" || document === null || Array.isArray(document)) {
    return { reason: "schema" };
  }
  const { version, api } = document as { version?: unknown; api?: unknown };
  // A versão vem antes do schema, que também a exige: a mensagem fica mais clara.
  if (typeof version === "string" && version !== INTEGRATOR_CONTRACT_VERSION) {
    return { reason: "version" };
  }
  // No teste local, a origem é http, que o schema recusa: só ela é trocada na conferência.
  const checked: unknown = origin.startsWith("http:")
    ? JSON.parse(JSON.stringify(document).replaceAll(origin, origin.replace("http:", "https:")))
    : document;
  if (!Value.Check(ServiceDocument, checked) || HIDDEN.test(checked.name)) {
    return { reason: "schema" };
  }
  const { service, accounts, keys, terms, privacy } = checked.links;
  const pages = [service, accounts, keys, terms, privacy];
  if (!pages.every((page) => URL.canParse(page)) || !URL.canParse(String(api))) {
    return { reason: "schema" };
  }
  const base = new URL(String(api));
  if (base.origin !== origin || base.username !== "" || base.password !== "") {
    return { reason: "origin" };
  }
  // O URL acrescenta uma barra à raiz e codifica o caminho: o que é gravado
  // precisa passar de novo por esta conferência (storedService).
  const normalized = base.href.replace(/\/+$/, "");
  if (normalized.length > SERVICE_API_MAX) return { reason: "schema" };
  return {
    origin,
    name: checked.name,
    api: normalized,
    links: { service, accounts, keys, terms, privacy },
  };
}

/** Lê e confere a apresentação do serviço no endereço informado. */
export async function readService(
  fetchDocument: (address: string) => Promise<unknown>,
  input: string,
  local = false,
): Promise<CompatibleService | ServiceRefusal> {
  const origin = serviceOrigin(input, local);
  if (typeof origin !== "string") return origin;
  let document: unknown;
  try {
    document = await fetchDocument(`${origin}${SERVICE_DOCUMENT_PATH}`);
  } catch (error) {
    return { reason: "fetch", code: error instanceof SafeFetchError ? error.code : "network" };
  }
  return checkServiceDocument(document, origin);
}

/** Confere de novo o que a instalação gravou; null se não tiver o formato. */
export function storedService(value: unknown): CompatibleService | null {
  const service = value as Partial<CompatibleService> | null | undefined;
  if (typeof service?.origin !== "string") return null;
  const { origin, name, api, links } = service;
  const checked = checkServiceDocument(
    { version: INTEGRATOR_CONTRACT_VERSION, name, api, links },
    origin,
  );
  return "reason" in checked ? null : checked;
}

/** Resumo do que o dono viu antes de autorizar. */
export function serviceDigest({ origin, name, api, links }: CompatibleService): string {
  const { service, accounts, keys, terms, privacy } = links;
  return createHash("sha256")
    .update(JSON.stringify([origin, name, api, service, accounts, keys, terms, privacy]))
    .digest("hex");
}

/** Identificador do integrador: um por origem, para a aprovação valer só nela. */
export const serviceId = (origin: string): string =>
  `compativel-${createHash("sha256").update(origin).digest("hex").slice(0, 16)}`;
