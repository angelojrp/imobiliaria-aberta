import type { IncomingHttpHeaders } from "node:http";
import { AGENT_CONTRACT_VERSION, AGENT_INSTRUCTIONS, AGENT_TOOLS } from "./contract.js";
import { type AgentDeps, AgentQueryError, isAgentTool, runAgentTool } from "./queries.js";

/**
 * Servidor MCP (Model Context Protocol) mínimo, por HTTP, sem sessão e só com
 * ferramentas de leitura (ADR-018, #30). Atende duas gerações do protocolo no
 * mesmo endereço:
 * - a atual, sem sessão: cada pedido leva a versão em `_meta` e nos cabeçalhos;
 * - a anterior, que começa por `initialize`. O servidor não guarda nada entre
 *   pedidos, então não cria Mcp-Session-Id.
 * Toda resposta é um JSON só, sem SSE.
 */
export const MCP_VERSION = "2026-07-28";
/** Versões com initialize; a primeira é oferecida a quem pede uma desconhecida. */
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18"] as const;

const META = "io.modelcontextprotocol/";
const SERVER_INFO = {
  name: "imobiliaria-aberta",
  title: "Imobiliária Aberta",
  // Versão do contrato, não a da instalação: o endereço é público.
  version: AGENT_CONTRACT_VERSION,
};
const CAPABILITIES = { tools: {} };
/** Por quanto tempo o cliente pode guardar a descoberta e a lista de ferramentas. */
const CACHE = { ttlMs: 60 * 60 * 1000, cacheScope: "public" };

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
/** Limite de pedidos estourado; faixa do JSON-RPC deixada a cada servidor. */
export const RATE_LIMITED = -32000;
export const HEADER_MISMATCH = -32020;
export const UNSUPPORTED_VERSION = -32022;

type Id = string | number;
type Json = Record<string, unknown>;
export interface McpReply {
  status: number;
  /** Sem corpo na resposta a uma notificação. */
  body?: Json;
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function mcpError(
  status: number,
  code: number,
  message: string,
  id?: Id,
  data?: Json,
): McpReply {
  return {
    status,
    body: {
      jsonrpc: "2.0",
      ...(id === undefined ? {} : { id }),
      error: { code, message, ...(data ? { data } : {}) },
    },
  };
}

const success = (id: Id, result: Json): McpReply => ({
  status: 200,
  body: { jsonrpc: "2.0", id, result },
});

/** O id da mensagem, quando ela tem um id que o JSON-RPC aceita. */
export function requestId(message: unknown): Id | undefined {
  if (!isObject(message)) return undefined;
  const { id } = message;
  return typeof id === "string" || Number.isInteger(id) ? (id as Id) : undefined;
}

/** Cabeçalho Mcp-*: texto simples ou "=?base64?...?=" quando tem caracteres especiais. */
function headerValue(value: string | string[] | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const encoded = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(value)?.[1];
  return encoded === undefined ? value : Buffer.from(encoded, "base64").toString("utf8");
}

/** Resultado de tools/call, ou null se a ferramenta não existe. */
async function callTool(deps: AgentDeps, params: Json): Promise<Json | null> {
  if (!isAgentTool(params.name)) return null;
  try {
    const output = await runAgentTool(deps, params.name, params.arguments ?? {});
    return {
      content: [{ type: "text", text: JSON.stringify(output) }],
      structuredContent: output,
      isError: false,
    };
  } catch (error) {
    if (!(error instanceof AgentQueryError)) throw error;
    return { content: [{ type: "text", text: error.message }], isError: true };
  }
}

const unknownTool = (id: Id) => mcpError(200, INVALID_PARAMS, "Unknown tool", id);

/** Confere a versão e os cabeçalhos da geração atual; devolve a recusa, se houver. */
function checkModern(
  headers: IncomingHttpHeaders,
  method: string,
  params: Json,
  id: Id,
): McpReply | null {
  const meta = isObject(params._meta) ? params._meta : {};
  const version = meta[`${META}protocolVersion`];
  const header = headers["mcp-protocol-version"];
  const mismatch = (name: string) => mcpError(400, HEADER_MISMATCH, `Header mismatch: ${name}`, id);
  if (version !== undefined && header !== version) return mismatch("MCP-Protocol-Version");
  const requested = version ?? header;
  if (requested !== undefined && requested !== MCP_VERSION) {
    return mcpError(400, UNSUPPORTED_VERSION, "Unsupported protocol version", id, {
      supported: [MCP_VERSION],
      requested,
    });
  }
  if (version === undefined || !isObject(meta[`${META}clientCapabilities`])) {
    return mcpError(400, INVALID_PARAMS, "Missing required _meta fields", id);
  }
  if (headerValue(headers["mcp-method"]) !== method) return mismatch("Mcp-Method");
  if (method === "tools/call" && headerValue(headers["mcp-name"]) !== params.name) {
    return mismatch("Mcp-Name");
  }
  return null;
}

async function handleModern(
  deps: AgentDeps,
  headers: IncomingHttpHeaders,
  method: string,
  params: Json,
  id: Id,
): Promise<McpReply> {
  const refused = checkModern(headers, method, params, id);
  if (refused) return refused;
  const complete = (result: Json) =>
    success(id, {
      resultType: "complete",
      ...result,
      _meta: { [`${META}serverInfo`]: SERVER_INFO },
    });
  switch (method) {
    case "server/discover":
      return complete({
        supportedVersions: [MCP_VERSION],
        capabilities: CAPABILITIES,
        instructions: AGENT_INSTRUCTIONS,
        ...CACHE,
      });
    case "tools/list":
      return complete({ tools: AGENT_TOOLS, ...CACHE });
    case "tools/call": {
      const result = await callTool(deps, params);
      return result ? complete(result) : unknownTool(id);
    }
    default:
      return mcpError(404, METHOD_NOT_FOUND, "Method not found", id);
  }
}

async function handleLegacy(
  deps: AgentDeps,
  method: string,
  params: Json,
  id: Id,
): Promise<McpReply> {
  switch (method) {
    case "initialize":
      return success(id, {
        protocolVersion:
          LEGACY_VERSIONS.find((version) => version === params.protocolVersion) ??
          LEGACY_VERSIONS[0],
        capabilities: CAPABILITIES,
        serverInfo: SERVER_INFO,
        instructions: AGENT_INSTRUCTIONS,
      });
    case "ping":
      return success(id, {});
    case "tools/list":
      return success(id, { tools: AGENT_TOOLS });
    case "tools/call": {
      const result = await callTool(deps, params);
      return result ? success(id, result) : unknownTool(id);
    }
    default:
      return mcpError(200, METHOD_NOT_FOUND, "Method not found", id);
  }
}

/** Responde a uma mensagem JSON-RPC. O corpo chega sem conversão de tipos: o id volta como veio. */
export async function handleMcp(
  deps: AgentDeps,
  headers: IncomingHttpHeaders,
  message: unknown,
): Promise<McpReply> {
  const invalid = mcpError(400, INVALID_REQUEST, "Invalid Request");
  if (!isObject(message) || message.jsonrpc !== "2.0") return invalid;
  const { id, method, params = {} } = message;
  if (typeof method !== "string" || !isObject(params)) return invalid;
  // Notificação: nada a fazer, porque o servidor não guarda estado.
  if (id === undefined) return { status: 202 };
  if (typeof id !== "string" && !Number.isInteger(id)) return invalid;

  const header = headers["mcp-protocol-version"];
  const modern =
    method === "server/discover" ||
    (isObject(params._meta) && params._meta[`${META}protocolVersion`] !== undefined) ||
    // O initialize escolhe a versão no corpo; nos demais, o cabeçalho ausente é da geração anterior.
    (method !== "initialize" &&
      header !== undefined &&
      !LEGACY_VERSIONS.some((version) => version === header));
  return modern
    ? handleModern(deps, headers, method, params, id as Id)
    : handleLegacy(deps, method, params, id as Id);
}
