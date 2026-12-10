import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";

/**
 * Provedor de identidade falso para os testes de "Entrar com Google" (#37,
 * #330): um provedor OpenID Connect mínimo, com discovery, chaves (JWKS), troca
 * do código com PKCE e id_token RS256 assinado de verdade. A tela de
 * autorização é simulada por approve(), que faz o papel da pessoa entrando com
 * Google no provedor.
 *
 * Não é marketplace: o marketplace da conexão do feed fala o OAuth 2.0 com a
 * instalação como servidor de autorização (#323, #333), e os testes dele usam
 * um cliente de verdade (openid-client).
 */

export interface IdentityUser {
  sub: string;
  email: string;
}

interface PendingCode {
  user: IdentityUser;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  nonce: string | undefined;
}

const b64url = (data: Buffer | string) => Buffer.from(data).toString("base64url");

export class FakeIdentityProvider {
  private readonly server: Server;
  private readonly sockets = new Set<Socket>();
  private readonly keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  private readonly kid = randomBytes(8).toString("hex");
  private readonly codes = new Map<string, PendingCode>();
  /** Tokens emitidos, para conferir que o banco não guarda o access_token em claro. */
  readonly accessTokens: string[] = [];
  /** Pedidos ao token endpoint recusados, com o motivo. */
  readonly tokenErrors: string[] = [];
  issuer = "";

  /** hang = aceita a conexão e nunca responde (marketplace travado). */
  private constructor(private readonly mode: "ok" | "hang") {
    this.server = createServer((request, response) => {
      if (this.mode === "hang") return;
      this.handle(request, response).catch(() => {
        response.statusCode = 500;
        response.end();
      });
    });
    this.server.on("connection", (socket) => {
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
    });
  }

  static async start(mode: "ok" | "hang" = "ok"): Promise<FakeIdentityProvider> {
    const fake = new FakeIdentityProvider(mode);
    await new Promise<void>((resolve) => fake.server.listen(0, "127.0.0.1", resolve));
    fake.issuer = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`;
    return fake;
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /**
   * A pessoa entra no provedor e aprova: devolve o caminho do retorno no
   * site (com code, state e iss), como o redirecionamento do navegador.
   */
  approve(authorizationUrl: string, user: IdentityUser): string {
    const url = new URL(authorizationUrl);
    const params = url.searchParams;
    const redirectUri = params.get("redirect_uri") ?? "";
    const code = randomBytes(16).toString("hex");
    this.codes.set(code, {
      user,
      clientId: params.get("client_id") ?? "",
      redirectUri,
      codeChallenge: params.get("code_challenge") ?? "",
      nonce: params.get("nonce") ?? undefined,
    });
    const back = new URL(redirectUri);
    back.searchParams.set("code", code);
    back.searchParams.set("state", params.get("state") ?? "");
    back.searchParams.set("iss", this.issuer);
    return `${back.pathname}${back.search}`;
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = new URL(request.url ?? "/", this.issuer).pathname;
    if (request.method === "GET" && path === "/.well-known/openid-configuration") {
      return json(response, 200, {
        issuer: this.issuer,
        authorization_endpoint: `${this.issuer}/authorize`,
        token_endpoint: `${this.issuer}/token`,
        userinfo_endpoint: `${this.issuer}/userinfo`,
        jwks_uri: `${this.issuer}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        client_id_metadata_document_supported: true,
      });
    }
    if (request.method === "GET" && path === "/jwks") {
      const jwk = this.keys.publicKey.export({ format: "jwk" });
      return json(response, 200, { keys: [{ ...jwk, kid: this.kid, alg: "RS256", use: "sig" }] });
    }
    if (request.method === "POST" && path === "/token") {
      this.token(new URLSearchParams(await readBody(request)), response);
      return;
    }
    json(response, 404, { error: "not_found" });
  }

  private token(body: URLSearchParams, response: ServerResponse): void {
    const code = body.get("code") ?? "";
    const pending = this.codes.get(code);
    this.codes.delete(code);
    const verifier = body.get("code_verifier") ?? "";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const reason = !pending
      ? "código desconhecido"
      : body.get("grant_type") !== "authorization_code"
        ? "grant_type"
        : body.get("client_id") !== pending.clientId
          ? "client_id"
          : body.get("redirect_uri") !== pending.redirectUri
            ? "redirect_uri"
            : body.has("client_secret")
              ? "cliente público não manda segredo"
              : challenge !== pending.codeChallenge
                ? "PKCE"
                : undefined;
    if (reason || !pending) {
      this.tokenErrors.push(reason ?? "código desconhecido");
      json(response, 400, { error: "invalid_grant" });
      return;
    }
    const accessToken = randomBytes(24).toString("base64url");
    this.accessTokens.push(accessToken);
    const now = Math.floor(Date.now() / 1000);
    const idToken = this.signJwt({
      iss: this.issuer,
      sub: pending.user.sub,
      aud: pending.clientId,
      iat: now,
      exp: now + 300,
      email: pending.user.email,
      email_verified: true,
      ...(pending.nonce ? { nonce: pending.nonce } : {}),
    });
    json(response, 200, {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: 3600,
      scope: "openid email",
      id_token: idToken,
    });
  }

  private signJwt(payload: Record<string, unknown>): string {
    const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: this.kid }));
    const body = b64url(JSON.stringify(payload));
    const signature = sign("sha256", Buffer.from(`${header}.${body}`), this.keys.privateKey);
    return `${header}.${body}.${b64url(signature)}`;
  }
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/** Porta local sem nada escutando: o provedor fora do ar. */
export async function closedPortUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}
