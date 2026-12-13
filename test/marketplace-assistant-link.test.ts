import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { marketplaceConnections } from "../src/db/schema.js";
import {
  ASSISTANT_REFRESH_INTERVAL_MS,
  chooseAssistantConnection,
  chosenAssistantConnection,
} from "../src/marketplace/assistant-link.js";
import { declaredAssistantUri, rereadAssistantUri } from "../src/marketplace/client-metadata.js";
import {
  activateConnectionKey,
  createManualConnection,
  endConnectionByMarketplace,
  generateToken,
  hashToken,
  revokeConnection,
} from "../src/marketplace/credentials.js";
import { type ResolveAll, safeFetchJson } from "../src/net/safe-fetch.js";
import {
  browse,
  type CookieJar,
  csrfFrom,
  loginWithLink,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData } from "./helpers.js";

/**
 * Link do assistente de um marketplace no site (ADR-026 §8, #302). O
 * marketplace é um servidor local com o documento do cliente e o status; os
 * endereços https de exemplo são levados a ele pelo próprio safeFetchJson.
 */

const MARKETPLACE = "https://marketplace.exemplo.test";
const VITRINE = "https://vitrine.exemplo.test";
const DOUBLE_HOSTS = new Set([new URL(MARKETPLACE).host, new URL(VITRINE).host]);
const ASSISTANT_HOST = "assistente.exemplo.test";
const ASSISTANT = `https://${ASSISTANT_HOST}/marketplace-exemplo`;
const DOCUMENT_PATH = "/oauth/client.json";
const STATUS_PATH = "/api/conexoes/status";
const PANEL_PATH = "/painel/marketplace/assistente";
const SCREEN = "/painel/destinos";

/** Corpo servido por host + caminho; sem ele, 404. */
const served = new Map<string, string>();
const received: string[] = [];
let server: Server;
let local = "";

beforeAll(async () => {
  server = createServer((request, response) => {
    const key = (request.url ?? "").slice(1);
    received.push(key);
    const body = served.get(key);
    response.writeHead(body === undefined ? 404 : 200, { "content-type": "application/json" });
    response.end(body ?? "{}");
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
});

const privateDns: ResolveAll = (_hostname, callback) => {
  callback(null, [{ address: "10.0.0.7", family: 4 }]);
};

const safeFetch: typeof safeFetchJson = (address, options) => {
  const url = new URL(address);
  if (url.protocol === "https:" && DOUBLE_HOSTS.has(url.host)) {
    return safeFetchJson(`${local}/${url.host}${url.pathname}`, {
      ...options,
      localDoubles: { allowHttp: true, allowPrivateAddresses: true },
    });
  }
  return safeFetchJson(address, { ...options, localDoubles: { resolve: privateDns } });
};

const hostOf = (origin: string) => new URL(origin).host;

function publishStatus(origin: string, status: string) {
  served.set(
    `${hostOf(origin)}${STATUS_PATH}`,
    JSON.stringify({ status, updated_at: "2026-12-13T12:00:00Z" }),
  );
}

/** O documento do cliente relido; `extension` troca campos de imobiliaria_aberta. */
function publishDocument(
  origin: string,
  extension: Record<string, unknown> = {},
  clientId = `${origin}${DOCUMENT_PATH}`,
) {
  served.set(
    `${hostOf(origin)}${DOCUMENT_PATH}`,
    JSON.stringify({
      client_id: clientId,
      imobiliaria_aberta: {
        capabilities: ["feed.read", "agents.search"],
        assistant_uri: ASSISTANT,
        ...extension,
      },
    }),
  );
}

const linkOf = (html: string) =>
  /<a [^>]*href="([^"]*)"[^>]*data-assistant-link/.exec(html)?.[1] ?? null;

describe("endereço do assistente no documento do cliente (ADR-026 §8)", () => {
  const extension = { capabilities: ["feed.read", "agents.search"], assistant_uri: ASSISTANT };

  it("vale em qualquer origem, só com agents.search e só em https sem usuário", () => {
    expect(declaredAssistantUri(extension)).toBe(ASSISTANT);
    expect(declaredAssistantUri({ ...extension, capabilities: ["feed.read"] })).toBeNull();
    for (const assistant_uri of [
      undefined,
      "http://assistente.exemplo.test/x",
      "https://usuario:senha@assistente.exemplo.test/x",
      "javascript:alert(1)",
      "/caminho",
      `https://assistente.exemplo.test/${"a".repeat(2100)}`,
      42,
    ]) {
      expect(declaredAssistantUri({ ...extension, assistant_uri })).toBeNull();
    }
  });

  it("o documento relido de outro client_id não declara nada", () => {
    const clientId = `${MARKETPLACE}${DOCUMENT_PATH}`;
    const document = { client_id: clientId, imobiliaria_aberta: extension };
    expect(rereadAssistantUri(document, clientId)).toBe(ASSISTANT);
    expect(rereadAssistantUri(document, `${VITRINE}${DOCUMENT_PATH}`)).toBeNull();
    expect(rereadAssistantUri([], clientId)).toBeNull();
    expect(rereadAssistantUri(null, clientId)).toBeNull();
  });
});

describe("link do assistente no site (#302)", async () => {
  const { app, db, mailer, config } = await createTestApp({}, { safeFetch });
  afterAll(() => app.close());

  let users: SeededUsers;
  let owner: CookieJar;

  interface ConnectOptions {
    origin?: string;
    name?: string;
    capabilities?: string[];
    assistantUri?: string | null;
    /** Status já lido do marketplace; "approved" por padrão, com a consulta em dia. */
    status?: string | null;
  }

  /** Conexão por OAuth ativa, como fica depois do consentimento e de uma consulta. */
  async function connect({
    origin = MARKETPLACE,
    name = "Marketplace Exemplo",
    capabilities = ["feed.read", "agents.search"],
    assistantUri = ASSISTANT,
    status = "approved",
  }: ConnectOptions = {}) {
    const key = generateToken();
    const result = await activateConnectionKey(
      db,
      key,
      {
        kind: "oauth",
        name,
        origin,
        details: {
          clientId: `${origin}${DOCUMENT_PATH}`,
          policyUri: `${origin}/privacidade`,
          capabilities,
          statusEndpoint: `${origin}${STATUS_PATH}`,
          assistantUri,
          connectionToken: `mkt_conexao_${randomBytes(24).toString("base64url")}`,
          secret: config.AUTH_SECRET,
        },
      },
      users.owner.id,
    );
    if (result === "limit") throw new Error("limite");
    const now = new Date();
    await db
      .update(marketplaceConnections)
      .set({ status, statusCheckedAt: status ? now : null, statusAttemptedAt: status ? now : null })
      .where(eq(marketplaceConnections.id, result.id));
    return { id: result.id, key };
  }

  const row = async (id: string) => {
    const [found] = await db
      .select()
      .from(marketplaceConnections)
      .where(eq(marketplaceConnections.id, id));
    if (!found) throw new Error("conexão sumiu");
    return found;
  };
  /** Faz a última consulta parecer antiga, para o próximo acesso consultar de novo. */
  const age = (id: string) =>
    db
      .update(marketplaceConnections)
      .set({ statusAttemptedAt: new Date(Date.now() - ASSISTANT_REFRESH_INTERVAL_MS - 1000) })
      .where(eq(marketplaceConnections.id, id));
  /** Acesso de um visitante, esperando o que roda depois da resposta. */
  async function visit(url = "/") {
    const response = await app.inject({ url });
    await app.backgroundTasks.settled();
    return response;
  }
  const screen = () => browse(app, owner, { url: SCREEN });
  async function choose(assistente: string, as: CookieJar = owner) {
    const page = await browse(app, as, { url: "/painel/seguranca" });
    return browse(app, as, {
      method: "POST",
      url: PANEL_PATH,
      form: { _csrf: csrfFrom(page.body), assistente },
    });
  }

  beforeEach(async () => {
    await app.backgroundTasks.settled();
    await db.delete(marketplaceConnections);
    await resetCatalogData(db);
    await chooseAssistantConnection(db, null);
    await resetAuthData(db);
    users = await seedUsers(db);
    owner = await loginWithLink(app, mailer, users.owner.email);
    served.clear();
    received.length = 0;
    for (const origin of [MARKETPLACE, VITRINE]) {
      publishStatus(origin, "approved");
      publishDocument(origin);
    }
  });

  describe("o que o visitante vê", () => {
    it("começa desligado: sem a escolha do dono, nada aparece nem é consultado", async () => {
      const { id } = await connect();
      await age(id);

      const home = await visit();

      expect(home.statusCode).toBe(200);
      expect(home.body).not.toContain(ASSISTANT_HOST);
      expect(home.body).not.toContain("assistente");
      expect(received).toEqual([]);
    });

    it("sem endereço declarado, nada aparece", async () => {
      const { id } = await connect({ assistantUri: null });
      await chooseAssistantConnection(db, id);

      expect(linkOf((await visit()).body)).toBeNull();
    });

    it("sem agents.search no consentimento, nada aparece", async () => {
      const { id } = await connect({ capabilities: ["feed.read"] });
      await chooseAssistantConnection(db, id);

      expect(linkOf((await visit()).body)).toBeNull();
    });

    it("só aparece com a conexão aprovada pelo marketplace", async () => {
      for (const status of [null, "pending", "suspended"]) {
        const { id } = await connect({ status });
        await chooseAssistantConnection(db, id);
        publishStatus(MARKETPLACE, status ?? "pending");

        expect(linkOf((await visit()).body), String(status)).toBeNull();
      }
    });

    it("mostra o link com o nome do marketplace na home e na busca, sem carregar nada de fora", async () => {
      const { id } = await connect();
      await chooseAssistantConnection(db, id);

      for (const url of ["/", "/?finalidade=sale"]) {
        const page = await visit(url);
        expect(linkOf(page.body), url).toBe(ASSISTANT);
        expect(page.body).toContain("Abrir o assistente de Marketplace Exemplo");
        expect(page.body).toContain("inclui imóveis de outros");
        // Um link comum, alcançável pelo teclado; o endereço não aparece em mais nada.
        const [anchor = ""] = /<a [^>]*data-assistant-link[^>]*>/.exec(page.body) ?? [];
        expect(anchor).toContain('rel="noopener noreferrer"');
        expect(anchor).not.toContain("tabindex");
        expect(page.body.split(ASSISTANT_HOST)).toHaveLength(2);
        expect(page.headers["content-security-policy"]).not.toContain(ASSISTANT_HOST);
      }
      // Consulta em dia: o acesso não chama o marketplace.
      expect(received).toEqual([]);
    });

    it("o nome informado pelo marketplace sai como texto, sem caracteres de controle", async () => {
      const { id } = await connect({ name: "Portal‮ <script>x</script>" });
      await chooseAssistantConnection(db, id);

      const { body } = await visit();

      expect(body).not.toContain("<script>x");
      expect(body).not.toContain("‮");
      expect(body).toContain("Abrir o assistente de Portal &lt;script>x&lt;/script>");
    });

    it("desligar a conexão tira o link, sem outra ação do dono", async () => {
      const { id } = await connect();
      await chooseAssistantConnection(db, id);
      expect(linkOf((await visit()).body)).toBe(ASSISTANT);

      await revokeConnection(db, id);

      expect(linkOf((await visit()).body)).toBeNull();
    });

    it("a conexão encerrada pelo marketplace na revogação perde o link na hora", async () => {
      const { id, key } = await connect();
      await chooseAssistantConnection(db, id);

      await endConnectionByMarketplace(db, id, hashToken(key));

      expect(linkOf((await visit()).body)).toBeNull();
    });
  });

  describe("consulta disparada pelo acesso ao site", () => {
    it("o status encerrado tira o link sem o dono abrir o painel", async () => {
      const { id } = await connect();
      await chooseAssistantConnection(db, id);
      publishStatus(MARKETPLACE, "ended");
      await age(id);

      // Este acesso ainda mostra o que estava gravado e consulta depois da resposta.
      expect(linkOf((await visit()).body)).toBe(ASSISTANT);

      expect((await row(id)).revokedAt).not.toBeNull();
      expect(linkOf((await visit()).body)).toBeNull();
    });

    it("a aprovação suspensa tira o link, e a volta dela o devolve", async () => {
      const { id } = await connect();
      await chooseAssistantConnection(db, id);
      publishStatus(MARKETPLACE, "suspended");
      await age(id);
      await visit();
      expect(linkOf((await visit()).body)).toBeNull();

      publishStatus(MARKETPLACE, "approved");
      await age(id);
      await visit();
      expect(linkOf((await visit()).body)).toBe(ASSISTANT);
    });

    it.each([
      ["sem o assistant_uri", { assistant_uri: undefined }],
      ["sem agents.search", { capabilities: ["feed.read"] }],
      ["com endereço sem https", { assistant_uri: "http://assistente.exemplo.test/x" }],
    ])("o documento %s tira o link, sem mexer nas capacidades", async (_case, extension) => {
      const { id } = await connect();
      await chooseAssistantConnection(db, id);
      publishDocument(MARKETPLACE, extension);
      await age(id);

      await visit();

      expect(await row(id)).toMatchObject({
        assistantUri: null,
        capabilities: JSON.stringify(["feed.read", "agents.search"]),
        revokedAt: null,
      });
      expect(linkOf((await visit()).body)).toBeNull();
      // A escolha fica: o marketplace que volta a declarar volta ao site.
      publishDocument(MARKETPLACE);
      await age(id);
      await visit();
      expect(linkOf((await visit()).body)).toBe(ASSISTANT);
    });

    it("o endereço novo substitui o antigo", async () => {
      const { id } = await connect();
      await chooseAssistantConnection(db, id);
      publishDocument(MARKETPLACE, { assistant_uri: `${ASSISTANT}-novo` });
      await age(id);

      await visit();

      expect(linkOf((await visit()).body)).toBe(`${ASSISTANT}-novo`);
    });

    it("a falha na busca do documento ou do status não muda nada", async () => {
      const { id } = await connect();
      await chooseAssistantConnection(db, id);
      served.clear();
      await age(id);

      await visit();

      expect(received).toHaveLength(2);
      expect(await row(id)).toMatchObject({ status: "approved", assistantUri: ASSISTANT });
      expect(linkOf((await visit()).body)).toBe(ASSISTANT);
    });

    it("com o status fora do ar, o documento ainda retira o endereço", async () => {
      const { id } = await connect();
      await chooseAssistantConnection(db, id);
      served.delete(`${hostOf(MARKETPLACE)}${STATUS_PATH}`);
      publishDocument(MARKETPLACE, { assistant_uri: undefined });
      await age(id);

      await visit();

      expect((await row(id)).assistantUri).toBeNull();
    });

    it("consulta no máximo uma vez por hora, e só a conexão escolhida", async () => {
      const chosen = await connect();
      const other = await connect({ origin: VITRINE, name: "Vitrine Exemplo" });
      await chooseAssistantConnection(db, chosen.id);
      await age(chosen.id);
      await age(other.id);

      await visit();
      await visit();

      expect(received.sort()).toEqual([
        `${hostOf(MARKETPLACE)}${STATUS_PATH}`,
        `${hostOf(MARKETPLACE)}${DOCUMENT_PATH}`,
      ]);
    });
  });

  describe("escolha no painel", () => {
    it("não aparece sem uma conexão autorizada para agentes", async () => {
      await connect({ capabilities: ["feed.read"] });
      await createManualConnection(db, users.owner.id, "Portal Exemplo");

      expect((await screen()).body).not.toContain("data-assistant-choice");
    });

    it("explica quando nenhum marketplace informa o endereço", async () => {
      await connect({ assistantUri: null });

      const { body } = await screen();

      expect(body).toContain("data-assistant-none");
      expect(body).not.toContain('name="assistente"');
    });

    it("vem em Não mostrar e grava o marketplace escolhido", async () => {
      await connect();
      const vitrine = await connect({
        origin: VITRINE,
        name: "Vitrine Exemplo",
        assistantUri: `${ASSISTANT}-vitrine`,
      });
      publishDocument(VITRINE, { assistant_uri: `${ASSISTANT}-vitrine` });

      const before = (await screen()).body;
      expect(before).toMatch(/<option value="" selected[^>]*>\s*Não mostrar/);
      expect(before).toContain("Vitrine Exemplo (vitrine.exemplo.test)");
      expect(await chosenAssistantConnection(db)).toBeNull();

      const saved = await choose(vitrine.id);

      expect(saved.headers.location).toBe(`${SCREEN}?aviso=assistente-escolhido`);
      expect(linkOf((await visit()).body)).toBe(`${ASSISTANT}-vitrine`);
      expect((await visit()).body).toContain("Abrir o assistente de Vitrine Exemplo");
      expect((await screen()).body).toContain("O link aparece na página inicial do site.");

      const off = await choose("");
      expect(off.headers.location).toBe(`${SCREEN}?aviso=assistente-oculto`);
      expect(linkOf((await visit()).body)).toBeNull();
    });

    it("recusa a conexão sem endereço ou inexistente, sem mudar a escolha", async () => {
      const { id } = await connect({ assistantUri: null });

      for (const assistente of [id, "00000000-0000-0000-0000-000000000000"]) {
        const response = await choose(assistente);
        expect(response.headers.location).toBe(`${SCREEN}?aviso=assistente-indisponivel`);
      }
      expect(await chosenAssistantConnection(db)).toBeNull();
    });

    it("diz por que o link escolhido não está no site e deixa desligar", async () => {
      const { id } = await connect({ assistantUri: null, status: "pending" });
      await chooseAssistantConnection(db, id);
      publishStatus(MARKETPLACE, "pending");
      publishDocument(MARKETPLACE, { assistant_uri: undefined });

      const { body } = await screen();

      expect(body).toContain("não informa mais o endereço do assistente");
      expect(body).toContain('name="assistente"');
      expect((await choose("")).headers.location).toBe(`${SCREEN}?aviso=assistente-oculto`);
    });

    it("abrir a tela lê o endereço da conexão autorizada antes desta versão", async () => {
      const { id } = await connect({ assistantUri: null, status: null });

      const { body } = await screen();

      expect((await row(id)).assistantUri).toBe(ASSISTANT);
      expect(body).toContain('name="assistente"');
    });

    it("é só do dono e exige CSRF", async () => {
      const { id } = await connect();
      const assistant = await loginWithLink(app, mailer, users.assistant.email);

      expect((await choose(id, assistant)).statusCode).toBe(403);
      const forged = await browse(app, owner, {
        method: "POST",
        url: PANEL_PATH,
        form: { assistente: id },
      });
      expect(forged.statusCode).toBe(403);
      expect(await chosenAssistantConnection(db)).toBeNull();
    });
  });
});
