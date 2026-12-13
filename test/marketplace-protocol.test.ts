import { readdirSync, readFileSync } from "node:fs";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { FEED_V2_PATH } from "../src/marketplace/contract.js";
import {
  AGENTS_SEARCH_CAPABILITY,
  AUTHORIZE_PATH,
  ChangeNotice,
  type ClientMetadata,
  ConnectionStatus,
  EXTENSION_KEY,
  type InstallationMetadata,
  MAX_NOTICE_OFFER_IDS,
  MAX_STATUS_MESSAGE_LENGTH,
  type MarketplaceDiscovery,
  PROTOCOL_DOCUMENTS,
  type ProtocolDocument,
  protocolJsonSchema,
  protocolSchemaFile,
  REVOKE_PATH,
  readConnectionStatus,
  TOKEN_PATH,
} from "../src/marketplace/protocol.js";

/**
 * Especificação do protocolo de conexão a marketplaces (ADR-019, #329,
 * docs/api/marketplace/). Confere que os JSON Schema publicados estão em dia
 * com o código, que cada exemplo segue o schema e as regras entre campos da
 * especificação, e que todo bloco JSON do guia é um dos exemplos conferidos.
 */

const DIR = new URL("../docs/api/marketplace/", import.meta.url);
const EXAMPLES = new URL("examples/", DIR);
const readJson = (url: URL) => JSON.parse(readFileSync(url, "utf8"));
const example = (name: string) => readJson(new URL(`${name}.json`, EXAMPLES));
const DOCUMENTS = Object.keys(PROTOCOL_DOCUMENTS) as ProtocolDocument[];

/** O documento de cada exemplo é o prefixo do nome do arquivo. */
function documentOf(file: string): ProtocolDocument {
  const name = DOCUMENTS.find((doc) => file === `${doc}.json` || file.startsWith(`${doc}-`));
  if (!name) throw new Error(`exemplo sem documento conhecido: ${file}`);
  return name;
}

const check = (name: ProtocolDocument, value: unknown) =>
  Value.Check(PROTOCOL_DOCUMENTS[name].schema, value);
const origin = (url: string) => new URL(url).origin;
const clone = <T>(value: T): T => structuredClone(value);

describe("JSON Schema do protocolo de marketplaces", () => {
  it.each(DOCUMENTS)("%s está em dia com o código (npm run marketplace:schema)", (name) => {
    const published = readJson(new URL(protocolSchemaFile(name), DIR));
    expect(published).toEqual(JSON.parse(JSON.stringify(protocolJsonSchema(name))));
  });

  it("nenhum identificador usa o nome antigo do projeto", () => {
    for (const name of DOCUMENTS) {
      const text = JSON.stringify(protocolJsonSchema(name));
      expect(text).not.toMatch(/open-real-estate|\bore[_-]/i);
    }
  });
});

describe("exemplos da especificação", () => {
  const files = readdirSync(EXAMPLES).filter((file) => file.endsWith(".json"));

  it("há ao menos um exemplo de cada documento", () => {
    expect(new Set(files.map(documentOf))).toEqual(new Set(DOCUMENTS));
  });

  it.each(files)("%s segue o schema", (file) => {
    const name = documentOf(file);
    const value = readJson(new URL(file, EXAMPLES));
    const errors = [...Value.Errors(PROTOCOL_DOCUMENTS[name].schema, value)];
    expect(errors).toEqual([]);
  });

  it("os metadados da instalação seguem as regras entre campos", () => {
    const metadata: InstallationMetadata = example("installation-metadata");
    const issuer = metadata.issuer;
    expect(origin(issuer)).toBe(issuer);
    expect(metadata.authorization_endpoint).toBe(`${issuer}${AUTHORIZE_PATH}`);
    expect(metadata.token_endpoint).toBe(`${issuer}${TOKEN_PATH}`);
    expect(metadata.revocation_endpoint).toBe(`${issuer}${REVOKE_PATH}`);
    expect(metadata[EXTENSION_KEY].feed_endpoint).toBe(`${issuer}${FEED_V2_PATH}`);
    const resource = example("protected-resource");
    expect(resource.resource).toBe(issuer);
    expect(resource.authorization_servers).toEqual([issuer]);
  });

  it("o documento do cliente e a descoberta seguem as regras de origem", () => {
    const client: ClientMetadata = example("client-metadata");
    const discovery: MarketplaceDiscovery = example("marketplace-discovery");
    const home = origin(client.client_id);
    const sameOrigin = [
      client.client_uri,
      client.logo_uri ?? home,
      ...client.redirect_uris,
      client[EXTENSION_KEY].connection_status_endpoint,
      discovery.connect_uri,
    ];
    for (const url of sameOrigin) expect(origin(url)).toBe(home);
    expect(discovery.client_id).toBe(client.client_id);
    const notify: ClientMetadata = example("client-metadata-notify");
    expect(notify.client_id).toBe(client.client_id);
    const webhook = notify[EXTENSION_KEY].webhook_endpoint;
    expect(webhook && origin(webhook)).toBe(home);
    expect(notify[EXTENSION_KEY].capabilities).toContain("feed.notify");
    // O assistente pode ficar em outra origem (ADR-026); o resto, não.
    const agents: ClientMetadata = example("client-metadata-agents");
    expect(agents.client_id).toBe(client.client_id);
    expect(agents[EXTENSION_KEY].capabilities).toContain(AGENTS_SEARCH_CAPABILITY);
    expect(origin(agents[EXTENSION_KEY].assistant_uri ?? "")).not.toBe(home);
    for (const name of ["connection-status-pending", "connection-status-approved"]) {
      const status = example(name);
      if (status.action_url) expect(origin(status.action_url)).toBe(home);
    }
  });

  it("o token de acesso usa o prefixo novo, sem a sigla antiga", () => {
    const token = example("token-response").access_token as string;
    expect(token).toMatch(/^imobiliaria_aberta_feed_[A-Za-z0-9_-]{43}$/);
  });

  it("todo bloco JSON do guia é um dos exemplos, e todo exemplo aparece no guia", () => {
    const guide = readFileSync(new URL("README.md", DIR), "utf8");
    const blocks = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) =>
      JSON.parse(m[1] ?? ""),
    );
    const examples = files.map((file) => readJson(new URL(file, EXAMPLES)));
    for (const block of blocks) expect(examples).toContainEqual(block);
    for (const value of examples) expect(blocks).toContainEqual(value);
  });
});

describe("o que os esquemas recusam", () => {
  it("documento do cliente sem https, sem feed.read ou sem endpoint de status", () => {
    const client = example("client-metadata");
    expect(check("client-metadata", client)).toBe(true);

    const http = clone(client);
    http.redirect_uris = ["http://marketplace.exemplo.test/conexoes/retorno"];
    expect(check("client-metadata", http)).toBe(false);

    const noScope = clone(client);
    noScope.scope = "offers";
    expect(check("client-metadata", noScope)).toBe(false);

    const noCapability = clone(client);
    noCapability[EXTENSION_KEY].capabilities = ["contacts.write"];
    expect(check("client-metadata", noCapability)).toBe(false);

    const noStatus = clone(client);
    delete noStatus[EXTENSION_KEY].connection_status_endpoint;
    expect(check("client-metadata", noStatus)).toBe(false);

    const oldProtocol = clone(client);
    oldProtocol[EXTENSION_KEY].protocol_versions = ["2"];
    expect(check("client-metadata", oldProtocol)).toBe(false);

    const secret = clone(client);
    secret.token_endpoint_auth_method = "client_secret_basic";
    expect(check("client-metadata", secret)).toBe(false);
  });

  it("aceita campos e capacidades desconhecidos", () => {
    const client = example("client-metadata");
    client.software_version = "2.3.0";
    client[EXTENSION_KEY].capabilities.push("notify.save");
    client[EXTENSION_KEY].future_field = { anything: true };
    expect(check("client-metadata", client)).toBe(true);
    const status = { ...example("connection-status-approved"), plan: "gratuito" };
    expect(check("connection-status", status)).toBe(true);
  });

  it("status desconhecido, data inválida e mensagem acima do limite", () => {
    const status = example("connection-status-pending");
    expect(Value.Check(ConnectionStatus, { ...status, status: "paused" })).toBe(false);
    expect(Value.Check(ConnectionStatus, { ...status, updated_at: "ontem" })).toBe(false);
    const long = "x".repeat(MAX_STATUS_MESSAGE_LENGTH + 1);
    expect(Value.Check(ConnectionStatus, { ...status, message: long })).toBe(false);
    expect(Value.Check(ConnectionStatus, { ...status, action_url: "javascript:alert(1)" })).toBe(
      false,
    );
  });

  it("metadados da instalação sem PKCE S256, com issuer com caminho ou sem a extensão", () => {
    const metadata = example("installation-metadata");
    expect(check("installation-metadata", { ...metadata, issuer: `${metadata.issuer}/` })).toBe(
      false,
    );
    expect(
      check("installation-metadata", { ...metadata, code_challenge_methods_supported: ["plain"] }),
    ).toBe(false);
    const { [EXTENSION_KEY]: _, ...plain } = metadata;
    expect(check("installation-metadata", plain)).toBe(false);
  });

  it("aviso sem ids, com ids demais ou repetidos, de tipo desconhecido ou de outra versão", () => {
    const changed = example("change-notice-offers-changed");
    expect(Value.Check(ChangeNotice, changed)).toBe(true);
    const { offerIds: _, ...noIds } = changed;
    expect(Value.Check(ChangeNotice, noIds)).toBe(false);
    expect(Value.Check(ChangeNotice, { ...changed, offerIds: [] })).toBe(false);
    const many = Array.from(
      { length: MAX_NOTICE_OFFER_IDS + 1 },
      (_, i) => `6f1c2a7e-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    expect(Value.Check(ChangeNotice, { ...changed, offerIds: many })).toBe(false);
    const [id] = changed.offerIds;
    expect(Value.Check(ChangeNotice, { ...changed, offerIds: [id, id] })).toBe(false);
    expect(Value.Check(ChangeNotice, { ...changed, offerIds: ["oferta-1"] })).toBe(false);
    const reset = example("change-notice-catalog-reset");
    expect(Value.Check(ChangeNotice, { ...reset, type: "offers.deleted" })).toBe(false);
    expect(Value.Check(ChangeNotice, { ...reset, version: "2" })).toBe(false);
    expect(Value.Check(ChangeNotice, { ...reset, eventId: "aviso-1" })).toBe(false);
  });

  it("documento do cliente com webhook_endpoint fora de https", () => {
    const client = example("client-metadata-notify");
    client[EXTENSION_KEY].webhook_endpoint = "http://marketplace.exemplo.test/api/conexoes/avisos";
    expect(check("client-metadata", client)).toBe(false);
  });

  it("documento do cliente com assistant_uri fora de https", () => {
    const client = example("client-metadata-agents");
    for (const uri of ["http://assistente.exemplo.test/", "javascript:alert(1)"]) {
      client[EXTENSION_KEY].assistant_uri = uri;
      expect(check("client-metadata", client)).toBe(false);
    }
  });

  it("resposta do token sem Bearer", () => {
    const token = example("token-response");
    expect(check("token-response", { ...token, token_type: "mac" })).toBe(false);
  });
});

describe("leitura do status pela instalação (readConnectionStatus)", () => {
  const CLIENT_ID = "https://marketplace.exemplo.test/oauth/client.json";
  const rejected = {
    status: "rejected",
    updated_at: "2026-12-09T16:00:00Z",
    message: "Cadastro recusado.",
  };

  it("aceita o exemplo como está", () => {
    const pending = example("connection-status-pending");
    expect(readConnectionStatus(pending, CLIENT_ID)).toEqual(pending);
  });

  it.each([
    ["http", "http://marketplace.exemplo.test/conexoes/c-1"],
    ["outra origem", "https://outro.exemplo.test/conexoes/c-1"],
    ["javascript", "javascript:alert(1)"],
    ["não texto", 42],
    ["inválido", "https://"],
  ])("descarta só o action_url (%s) e mantém o status", (_, actionUrl) => {
    const read = readConnectionStatus({ ...rejected, action_url: actionUrl }, CLIENT_ID);
    expect(read).toEqual(rejected);
  });

  it("falha com status desconhecido, data inválida, mensagem longa ou corpo que não é objeto", () => {
    const long = "x".repeat(MAX_STATUS_MESSAGE_LENGTH + 1);
    expect(readConnectionStatus({ ...rejected, status: "paused" }, CLIENT_ID)).toBeNull();
    expect(readConnectionStatus({ ...rejected, updated_at: "ontem" }, CLIENT_ID)).toBeNull();
    expect(readConnectionStatus({ ...rejected, message: long }, CLIENT_ID)).toBeNull();
    expect(readConnectionStatus([rejected], CLIENT_ID)).toBeNull();
    expect(readConnectionStatus(null, CLIENT_ID)).toBeNull();
    expect(readConnectionStatus(rejected, "não é endereço")).toBeNull();
  });
});
