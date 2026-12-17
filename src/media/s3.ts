import { createHash } from "node:crypto";
import { assertKey, isStorageKey, keyMediaType } from "./keys.js";
import type { MediaStorage } from "./storage.js";

/**
 * Mídias num serviço compatível com S3 (ADR-002 §3, #448), a alternativa ao
 * disco local para quem roda em contêiner sem volume persistente.
 *
 * O bucket é privado: as mídias continuam saindo pelas rotas da aplicação, que
 * respondem 404 à foto de um rascunho ou de uma oferta retirada. As chaves são
 * as mesmas do disco, debaixo de um prefixo opcional, para mais de uma
 * instalação usar o mesmo bucket sem misturar arquivos.
 *
 * O cliente é o aws4fetch (MIT, sem dependências), só para a assinatura SigV4;
 * as chamadas usam o fetch do Node.js. Ele é carregado na primeira chamada:
 * com as mídias no disco, nunca entra na memória.
 *
 * "Não existe" é só a resposta 404 NoSuchKey. Bucket inexistente, credencial
 * recusada, redirecionamento, prazo esgotado e falha de rede viram
 * MediaStorageError, sem o corpo da resposta nem as credenciais.
 */

export interface S3Settings {
  /** Endereço do serviço (http ou https), sem o bucket: endereçamento por caminho. */
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Pasta das mídias no bucket, sem barra nas pontas; vazio é a raiz. */
  prefix: string;
}

export interface S3Options {
  /** Cliente HTTP; os testes passam um falso. */
  fetch?: typeof fetch;
  /** Prazo de leitura, exclusão e listagem (ms). */
  readTimeoutMs?: number;
  /** Prazo de gravação (ms): o envio leva o arquivo inteiro. */
  writeTimeoutMs?: number;
}

/** Prazos por chamada, com a nova tentativa dentro deles. */
export const S3_READ_TIMEOUT_MS = 10_000;
export const S3_WRITE_TIMEOUT_MS = 30_000;
/** Maior arquivo lido do bucket: as mídias têm até 10 MB (limite do envio). */
const MAX_OBJECT_BYTES = 32 * 1024 * 1024;
/** Maior corpo lido de uma resposta de erro ou de uma página da listagem. */
const MAX_XML_BYTES = 1024 * 1024;

export type StorageOperation = "put" | "get" | "has" | "delete" | "list";

const OPERATION_LABELS: Record<StorageOperation, string> = {
  put: "gravar",
  get: "ler",
  has: "conferir",
  delete: "apagar",
  list: "listar",
};

export interface StorageFailure {
  /** Situação HTTP da resposta, se houve resposta. */
  status?: number;
  /** Código do serviço (AccessDenied, NoSuchBucket...) ou da rede (ECONNREFUSED...). */
  code?: string;
  /** O prazo da chamada se esgotou. */
  timeout?: boolean;
}

/**
 * Falha do serviço de armazenamento. Responde 503: o problema é de um serviço
 * de fora, e a página de erro não mostra a mensagem. A mensagem vai para o log
 * e só leva a operação, a situação HTTP e o código.
 */
export class MediaStorageError extends Error {
  readonly statusCode = 503;

  constructor(
    readonly operation: StorageOperation,
    readonly failure: StorageFailure,
  ) {
    super(`Armazenamento S3: falha ao ${OPERATION_LABELS[operation]} (${describe(failure)}).`);
    this.name = "MediaStorageError";
  }
}

function describe({ status, code, timeout }: StorageFailure): string {
  if (timeout) return "sem resposta: prazo esgotado";
  if (status === undefined) return `sem resposta${code ? `: ${code}` : ""}`;
  return `HTTP ${status}${code ? `, ${code}` : ""}`;
}

/** Só um código simples entra na mensagem: o XML de erro pode trazer a chave de acesso. */
const SAFE_CODE = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;

function networkCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  const code = cause?.code ?? (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && SAFE_CODE.test(code) ? code : undefined;
}

type Signer = typeof import("aws4fetch").AwsV4Signer;
let signer: Promise<Signer> | undefined;

function loadSigner(): Promise<Signer> {
  signer ??= import("aws4fetch").then((module) => module.AwsV4Signer);
  return signer;
}

/** Corpo da resposta até o limite; além dele, é erro, e nada mais é lido. */
async function readBody(response: Response, limit: number): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel();
    throw new Error("resposta grande demais");
  }
  if (!response.body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw new Error("resposta grande demais");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

const XML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (entity, name: string) => {
    if (name.startsWith("#x")) return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    if (name.startsWith("#")) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    return XML_ENTITIES[name] ?? entity;
  });
}

/** Conteúdo de cada <tag>...</tag> do XML, decodificado. */
function xmlValues(xml: string, tag: string): string[] {
  const pattern = new RegExp(`<${tag}>([^<]*)</${tag}>`, "g");
  return [...xml.matchAll(pattern)].map((match) => decodeXml(match[1] as string));
}

/** Página da listagem: as chaves e o marcador da próxima, se houver. */
export function parseListPage(xml: string): { keys: string[]; next: string | undefined } {
  const contents = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(
    (match) => match[1] as string,
  );
  const keys = contents.flatMap((item) => xmlValues(item, "Key").slice(0, 1));
  const truncated = xmlValues(xml, "IsTruncated")[0] === "true";
  const next = truncated ? xmlValues(xml, "NextContinuationToken")[0] : undefined;
  return { keys, next };
}

/** Bucket e prefixo da configuração, sem barras nas pontas do endereço. */
function baseUrl({ endpoint, bucket }: S3Settings): string {
  return `${endpoint.replace(/\/+$/, "")}/${bucket}`;
}

export class S3MediaStorage implements MediaStorage {
  private readonly fetch: typeof fetch;
  private readonly readTimeoutMs: number;
  private readonly writeTimeoutMs: number;
  private readonly base: string;
  private readonly prefix: string;

  constructor(
    private readonly settings: S3Settings,
    options: S3Options = {},
  ) {
    this.fetch = options.fetch ?? fetch;
    this.readTimeoutMs = options.readTimeoutMs ?? S3_READ_TIMEOUT_MS;
    this.writeTimeoutMs = options.writeTimeoutMs ?? S3_WRITE_TIMEOUT_MS;
    this.base = baseUrl(settings);
    this.prefix = settings.prefix.replace(/^\/+|\/+$/g, "");
  }

  private objectName(key: string): string {
    assertKey(key);
    return this.prefix ? `${this.prefix}/${key}` : key;
  }

  /**
   * Uma chamada assinada, com prazo. Erro de rede, 429 e 5xx têm uma nova
   * tentativa, dentro do mesmo prazo: o serviço pode pedir para esperar.
   */
  private async send(
    operation: StorageOperation,
    method: string,
    name: string | null,
    init: {
      query?: Record<string, string>;
      headers?: Record<string, string>;
      body?: Buffer;
      timeoutMs: number;
    },
  ): Promise<Response> {
    const AwsV4Signer = await loadSigner();
    const url = new URL(name === null ? this.base : `${this.base}/${name}`);
    for (const [key, value] of Object.entries(init.query ?? {})) url.searchParams.set(key, value);
    const deadline = AbortSignal.timeout(init.timeoutMs);
    const body = init.body ? new Uint8Array(init.body) : undefined;
    for (let attempt = 1; ; attempt++) {
      const signed = await new AwsV4Signer({
        method,
        url: url.toString(),
        headers: init.headers ?? {},
        accessKeyId: this.settings.accessKeyId,
        secretAccessKey: this.settings.secretAccessKey,
        service: "s3",
        region: this.settings.region,
      }).sign();
      let response: Response;
      try {
        response = await this.fetch(signed.url, {
          method,
          headers: signed.headers,
          ...(body ? { body } : {}),
          signal: deadline,
          redirect: "manual",
        });
      } catch (error) {
        if (deadline.aborted) throw new MediaStorageError(operation, { timeout: true });
        if (attempt < 2) continue;
        const code = networkCode(error);
        throw new MediaStorageError(operation, code ? { code } : {});
      }
      if (attempt < 2 && (response.status === 429 || response.status >= 500)) {
        await response.body?.cancel();
        continue;
      }
      return response;
    }
  }

  /** Código do serviço no XML de erro (corpo descartado), se for um código simples. */
  private async errorCode(response: Response): Promise<string | undefined> {
    try {
      const xml = (await readBody(response, MAX_XML_BYTES)).toString("utf8");
      const code = xmlValues(xml, "Code")[0];
      return code && SAFE_CODE.test(code) ? code : undefined;
    } catch {
      return undefined;
    }
  }

  /** Erro da resposta, com o código do XML de erro (já lido, se code for passado). */
  private async failure(
    operation: StorageOperation,
    response: Response,
    code: string | undefined | null = null,
  ): Promise<MediaStorageError> {
    const found = code === null ? await this.errorCode(response) : code;
    return new MediaStorageError(operation, {
      status: response.status,
      ...(found ? { code: found } : {}),
    });
  }

  /** Lê o corpo dentro do prazo; o prazo esgotado no meio é erro da operação. */
  private async body(
    operation: StorageOperation,
    response: Response,
    limit: number,
  ): Promise<Buffer> {
    try {
      return await readBody(response, limit);
    } catch (error) {
      const code = networkCode(error);
      const timeout = (error as { name?: string } | null)?.name === "TimeoutError";
      throw new MediaStorageError(operation, timeout ? { timeout } : code ? { code } : {});
    }
  }

  async put(key: string, data: Buffer): Promise<void> {
    const response = await this.send("put", "PUT", this.objectName(key), {
      headers: {
        "content-type": keyMediaType(key),
        // O serviço confere o conteúdo pelo hash assinado: nada chega pela metade.
        "x-amz-content-sha256": createHash("sha256").update(data).digest("hex"),
      },
      body: data,
      timeoutMs: this.writeTimeoutMs,
    });
    if (!response.ok) throw await this.failure("put", response);
    await response.body?.cancel();
  }

  async get(key: string): Promise<Buffer | null> {
    const response = await this.send("get", "GET", this.objectName(key), {
      timeoutMs: this.readTimeoutMs,
    });
    if (response.status === 200) return this.body("get", response, MAX_OBJECT_BYTES);
    if (response.status === 404) {
      const code = await this.errorCode(response);
      if (code === "NoSuchKey") return null;
      throw await this.failure("get", response, code);
    }
    throw await this.failure("get", response);
  }

  /** Lê só o primeiro byte: o 404 vem com o código, e o HEAD não traria o corpo. */
  async has(key: string): Promise<boolean> {
    const response = await this.send("has", "GET", this.objectName(key), {
      headers: { range: "bytes=0-0" },
      timeoutMs: this.readTimeoutMs,
    });
    // 416: o arquivo existe, mas está vazio.
    if (response.status === 200 || response.status === 206 || response.status === 416) {
      await response.body?.cancel();
      return true;
    }
    if (response.status === 404) {
      const code = await this.errorCode(response);
      if (code === "NoSuchKey") return false;
      throw await this.failure("has", response, code);
    }
    throw await this.failure("has", response);
  }

  async delete(key: string): Promise<void> {
    const response = await this.send("delete", "DELETE", this.objectName(key), {
      timeoutMs: this.readTimeoutMs,
    });
    if (response.ok) {
      await response.body?.cancel();
      return;
    }
    if (response.status === 404) {
      // Alguns serviços respondem 404 à chave que já não existe: não é erro.
      const code = await this.errorCode(response);
      if (code === "NoSuchKey") return;
      throw await this.failure("delete", response, code);
    }
    throw await this.failure("delete", response);
  }

  /**
   * Chaves debaixo do prefixo, sem descer a outras pastas: um prefixo mais
   * longo (outra instalação) fica de fora pela barra e pelo formato da chave.
   */
  async keys(): Promise<string[]> {
    const folder = this.prefix ? `${this.prefix}/` : "";
    const found: string[] = [];
    let next: string | undefined;
    do {
      const response = await this.send("list", "GET", null, {
        query: {
          "list-type": "2",
          prefix: folder,
          delimiter: "/",
          ...(next ? { "continuation-token": next } : {}),
        },
        timeoutMs: this.readTimeoutMs,
      });
      if (response.status !== 200) throw await this.failure("list", response);
      const page = parseListPage((await this.body("list", response, MAX_XML_BYTES)).toString());
      for (const name of page.keys) {
        if (!name.startsWith(folder)) continue;
        const key = name.slice(folder.length);
        if (isStorageKey(key)) found.push(key);
      }
      next = page.next;
    } while (next);
    return found;
  }
}
