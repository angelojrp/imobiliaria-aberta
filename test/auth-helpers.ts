import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";
import { eq } from "drizzle-orm";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { createUser, installOwner, inviteBroker } from "../src/auth/users.js";
import type { Database } from "../src/db/client.js";
import { appSettings, type Role, teamMembers } from "../src/db/schema.js";
import { type CapturingMailer, TEST_BASE_URL } from "./helpers.js";

/** Cookies de um navegador simulado, alimentados pelas respostas do inject. */
export class CookieJar {
  private readonly cookies = new Map<string, string>();

  store(response: LightMyRequestResponse): void {
    const header = response.headers["set-cookie"];
    const list = header === undefined ? [] : Array.isArray(header) ? header : [header];
    for (const cookie of list) {
      const [pair = "", ...attributes] = cookie.split(";");
      const index = pair.indexOf("=");
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      const expired = attributes.some((item) => /max-age=0\b/i.test(item.trim())) || value === "";
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  get(name: string): string | undefined {
    return this.cookies.get(name);
  }

  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  clone(): CookieJar {
    const copy = new CookieJar();
    for (const [name, value] of this.cookies) copy.cookies.set(name, value);
    return copy;
  }
}

export const SESSION_COOKIE = "__Secure-imobiliaria-aberta.session_token";

/** Requisição com os cookies do navegador simulado; guarda os cookies da resposta. */
export async function browse(
  app: FastifyInstance,
  jar: CookieJar,
  options: {
    method?: "GET" | "POST";
    url: string;
    /** Em pares, para repetir um campo (várias caixas com o mesmo nome). */
    form?: Record<string, string> | [string, string][];
    json?: unknown;
    remoteAddress?: string;
    headers?: Record<string, string>;
  },
): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = { cookie: jar.header(), ...options.headers };
  let payload: string | undefined;
  if (options.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    payload = new URLSearchParams(options.form).toString();
  } else if (options.json !== undefined) {
    headers["content-type"] = "application/json";
    headers.origin = TEST_BASE_URL;
    payload = JSON.stringify(options.json);
  }
  const response = await app.inject({
    method: options.method ?? "GET",
    url: options.url,
    headers,
    remoteAddress: options.remoteAddress ?? "127.0.0.1",
    ...(payload === undefined ? {} : { payload }),
  });
  jar.store(response);
  return response;
}

/** Token CSRF do primeiro formulário da página. */
export function csrfFrom(html: string): string {
  const match = html.match(/name="_csrf" value="([^"]+)"/);
  if (!match?.[1]) throw new Error("Página sem token CSRF.");
  return match[1];
}

/** Carrega a página e devolve o token CSRF dela. */
export async function csrfToken(app: FastifyInstance, jar: CookieJar, url: string) {
  const response = await browse(app, jar, { url });
  return csrfFrom(response.body);
}

let addressCounter = 0;
/** IP fictício diferente a cada chamada, para não esbarrar no limite de tentativas. */
export function nextAddress(): string {
  addressCounter++;
  return `198.51.100.${addressCounter % 250}`;
}

/** Pede o link por /entrar/link e devolve o link de confirmação enviado por e-mail. */
export async function requestLink(
  app: FastifyInstance,
  mailer: CapturingMailer,
  email: string,
): Promise<URL> {
  const jar = new CookieJar();
  const remoteAddress = nextAddress();
  const csrf = await csrfToken(app, jar, "/entrar");
  const response = await browse(app, jar, {
    method: "POST",
    url: "/entrar/link",
    form: { _csrf: csrf, email },
    remoteAddress,
  });
  if (response.statusCode !== 200) throw new Error(`/entrar/link respondeu ${response.statusCode}`);
  const link = mailer.lastLinkTo(email);
  if (!link) throw new Error("Nenhum link enviado.");
  return link;
}

/** URL de verificação a que o botão da página de confirmação leva. */
export function verifyUrl(link: URL): string {
  const token = link.searchParams.get("token") ?? "";
  const query = new URLSearchParams({ token, callbackURL: "/painel", errorCallbackURL: "/entrar" });
  return `/api/auth/magic-link/verify?${query}`;
}

/** Entra pelo link por e-mail e devolve os cookies da sessão. */
export async function loginWithLink(
  app: FastifyInstance,
  mailer: CapturingMailer,
  email: string,
): Promise<CookieJar> {
  const link = await requestLink(app, mailer, email);
  const jar = new CookieJar();
  const response = await browse(app, jar, { url: verifyUrl(link), remoteAddress: nextAddress() });
  if (response.statusCode !== 302 || !jar.get(SESSION_COOKIE)) {
    throw new Error(
      `Verificação do link falhou: ${response.statusCode} ${response.headers.location}`,
    );
  }
  return jar;
}

export interface SeededUsers {
  owner: { id: string; email: string };
  assistant: { id: string; email: string };
}

/** Cria um dono (como o instalador) e um assistente, com dados fictícios. */
export async function seedUsers(db: Database): Promise<SeededUsers> {
  const owner = { name: "Dona Exemplo", email: "dona@imobiliaria-exemplo.test" };
  const assistant = { name: "Assistente Exemplo", email: "assistente@imobiliaria-exemplo.test" };
  const ownerId = await installOwner(db, owner);
  const assistantId = await createUser(db, { ...assistant, role: "assistant" as Role });
  return {
    owner: { id: ownerId, email: owner.email },
    assistant: { id: assistantId, email: assistant.email },
  };
}

export interface SeededBroker {
  id: string;
  email: string;
  /** Pessoa da Equipe ligada ao acesso. */
  memberId: string;
}

/** Cria um corretor (#139) com uma pessoa nova na Equipe, com dados fictícios. */
export async function seedBroker(
  db: Database,
  name = "Corretora Exemplo",
  email = "corretora@imobiliaria-exemplo.test",
  whatsapp = "5573999991001",
): Promise<SeededBroker> {
  const id = await inviteBroker(db, { name, email }, { whatsapp });
  const [member] = await db
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(eq(teamMembers.userId, id));
  if (!member) throw new Error("Corretor sem pessoa na Equipe.");
  return { id, email, memberId: member.id };
}

/** Recua a marca de instalação: o site foi instalado há `hours` horas. */
export async function ageInstallation(db: Database, hours: number): Promise<void> {
  const value = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  await db.update(appSettings).set({ value }).where(eq(appSettings.key, "owner_created_at"));
}

// ── Autenticador WebAuthn em software ────────────────────────────────────────
// Gera respostas reais (attestation "none" e assinatura ES256) para os
// endpoints de passkey, como um aparelho faria.

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest();

const b64 = (data: Uint8Array) => isoBase64URL.fromBuffer(new Uint8Array(data));

function uint32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value);
  return buffer;
}

export class SoftAuthenticator {
  private readonly keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  private readonly credentialId = randomBytes(16);
  private counter = 0;
  private readonly rpId = new URL(TEST_BASE_URL).hostname;
  /** false: como uma chave sem PIN, confirma só a presença, sem verificar a pessoa. */
  userVerified = true;

  /** Presença (0x01) e, se a pessoa foi verificada, a verificação (0x04). */
  private get userFlags(): number {
    return this.userVerified ? 0x05 : 0x01;
  }

  get id(): string {
    return b64(this.credentialId);
  }

  private clientData(type: string, challenge: string, origin: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  private coseKey(): Uint8Array {
    const jwk = this.keys.publicKey.export({ format: "jwk" });
    return isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, isoBase64URL.toBuffer(jwk.x ?? "")],
        [-3, isoBase64URL.toBuffer(jwk.y ?? "")],
      ]),
    );
  }

  register(options: { challenge: string }, origin = TEST_BASE_URL) {
    const clientDataJSON = this.clientData("webauthn.create", options.challenge, origin);
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(this.credentialId.length);
    const authData = Buffer.concat([
      sha256(this.rpId),
      Buffer.from([this.userFlags | 0x40]), // e os dados da credencial
      uint32(this.counter),
      Buffer.alloc(16), // AAGUID zerado
      idLength,
      this.credentialId,
      this.coseKey(),
    ]);
    const attestationObject = isoCBOR.encode(
      new Map<string, unknown>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", new Uint8Array(authData)],
      ]) as never,
    );
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      response: {
        clientDataJSON: b64(clientDataJSON),
        attestationObject: b64(attestationObject),
        transports: ["internal"],
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }

  authenticate(options: { challenge: string }, origin = TEST_BASE_URL) {
    this.counter++;
    const clientDataJSON = this.clientData("webauthn.get", options.challenge, origin);
    const flags = Buffer.from([this.userFlags]);
    const authData = Buffer.concat([sha256(this.rpId), flags, uint32(this.counter)]);
    const signature = sign(
      "sha256",
      Buffer.concat([authData, sha256(clientDataJSON)]),
      this.keys.privateKey,
    );
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      response: {
        clientDataJSON: b64(clientDataJSON),
        authenticatorData: b64(authData),
        signature: b64(signature),
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }
}

/** Cadastra uma passkey com a sessão do navegador simulado e devolve o autenticador. */
export async function registerPasskey(
  app: FastifyInstance,
  jar: CookieJar,
  name = "Celular de teste",
): Promise<SoftAuthenticator> {
  const authenticator = new SoftAuthenticator();
  const options = await browse(app, jar, {
    url: `/api/auth/passkey/generate-register-options?${new URLSearchParams({ name })}`,
  });
  if (options.statusCode !== 200) throw new Error(`Opções de cadastro: ${options.statusCode}`);
  const verified = await browse(app, jar, {
    method: "POST",
    url: "/api/auth/passkey/verify-registration",
    json: { response: authenticator.register(options.json()), name },
  });
  if (verified.statusCode !== 200) throw new Error(`Cadastro da passkey: ${verified.statusCode}`);
  return authenticator;
}

/** Entra com a passkey num navegador novo e devolve os cookies da sessão. */
export async function loginWithPasskey(
  app: FastifyInstance,
  authenticator: SoftAuthenticator,
): Promise<CookieJar> {
  const jar = new CookieJar();
  const options = await browse(app, jar, {
    url: "/api/auth/passkey/generate-authenticate-options",
  });
  const response = await browse(app, jar, {
    method: "POST",
    url: "/api/auth/passkey/verify-authentication",
    json: { response: authenticator.authenticate(options.json()) },
  });
  if (response.statusCode !== 200 || !jar.get(SESSION_COOKIE)) {
    throw new Error(`Entrada com passkey falhou: ${response.statusCode}`);
  }
  return jar;
}

/**
 * Cadastra um imóvel pelo painel, como a pessoa faz (#253): cria o rascunho e
 * completa as abas Dados, Localização e Fotos e vídeo com os campos de `form`.
 */
export async function createListingByPanel(
  app: FastifyInstance,
  jar: CookieJar,
  form: Record<string, string>,
): Promise<string> {
  const _csrf = await csrfToken(app, jar, "/painel/imoveis/novo");
  const send = async (url: string) => {
    const response = await browse(app, jar, { method: "POST", url, form: { _csrf, ...form } });
    if (response.statusCode !== 303) throw new Error(`${url}: ${response.statusCode}`);
    return String(response.headers.location);
  };
  const location = await send("/painel/imoveis");
  const id = location.match(
    /^\/painel\/imoveis\/([0-9a-f-]{36})\/preco\?aviso=imovel-criado$/,
  )?.[1];
  if (!id) throw new Error(`redirecionamento inesperado: ${location}`);
  await send(`/painel/imoveis/${id}/dados`);
  if (form.locationPrecision) await send(`/painel/imoveis/${id}/localizacao`);
  if (form.videoUrl || form.tourUrl) await send(`/painel/imoveis/${id}/midia`);
  return id;
}

/** Campos de cada bloco da Identidade do site (#274). */
const SITE_BLOCKS: Record<string, string[]> = {
  "/painel/site": ["name", "color", "appearance"],
  "/painel/site/canais": [
    "whatsapp",
    "phone",
    "email",
    "address",
    "instagram",
    "facebook",
    "youtube",
  ],
  "/painel/site/inicio": ["cities", "state", "tagline"],
  "/painel/site/atendimento": ["hours", "replyDeadline"],
};

/**
 * Salva a identidade pelos blocos do painel, um envio por bloco, e devolve a
 * primeira resposta recusada (ou a última, se todas passarem).
 */
export async function saveSiteBlocks(
  app: FastifyInstance,
  jar: CookieJar,
  values: Record<string, string>,
): Promise<LightMyRequestResponse> {
  const csrf = await csrfToken(app, jar, "/painel/site");
  let response: LightMyRequestResponse | undefined;
  for (const [url, fields] of Object.entries(SITE_BLOCKS)) {
    const form = Object.fromEntries(fields.map((field) => [field, values[field] ?? ""]));
    response = await browse(app, jar, { method: "POST", url, form: { _csrf: csrf, ...form } });
    if (response.statusCode !== 303) return response;
  }
  if (!response) throw new Error("nenhum bloco enviado");
  return response;
}
