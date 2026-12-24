// Integrador de redes sociais de exemplo, contrato 1. A rede social é simulada.
// Tudo fica na memória: um serviço de verdade guarda fotos, postagens e pedidos em disco.
import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const DISCOVERY_PATH = "/.well-known/imobiliaria-aberta-social-integrator";
const API_PATH = "/api/v1";
const HOUR_MS = 60 * 60 * 1000;

// O contrato pede pelo menos 24 horas para pedidos e fotos e 30 dias para postagens.
const REQUEST_TTL_MS = 48 * HOUR_MS;
const PHOTO_TTL_MS = 48 * HOUR_MS;
const POST_TTL_MS = 31 * 24 * HOUR_MS;

const POST_BODY_MAX_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = 30_000;
const KEY_PATTERN = /^[\x21-\x7e]{16,300}$/;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,99}$/;
const POST_FIELDS = ["version", "account", "caption", "photos"];

// Valem para a conta que não informa os seus.
const DEFAULT_LIMITS = {
  captionMax: 2200,
  photosMax: 10,
  photoMaxBytes: 8 * 1024 * 1024,
  minRatio: 0.8,
  maxRatio: 1.91,
};

const DEFAULT_ACCOUNTS = [
  {
    id: "conta-88104",
    network: "instagram",
    name: "imobiliariaexemplo",
    active: true,
    group: "Imobiliária Exemplo",
    limits: DEFAULT_LIMITS,
  },
  { id: "conta-88105", network: "instagram", name: "aluguel.exemplo", active: false },
];

// Páginas públicas que a apresentação anuncia, com textos fictícios.
const PAGES = {
  "/precos": "Preço: serviço de exemplo, sem custo.",
  "/contas": "Contas: aqui o dono ligaria a conta do Instagram.",
  "/chaves": "Chaves: aqui o dono criaria e revogaria as chaves.",
  "/termos": "Termos: serviço de exemplo, que não publica nada de verdade.",
  "/privacidade": "Privacidade: os dados ficam na memória e somem quando o serviço para.",
};

/** Recusa com o status que o site vai interpretar. A mensagem só ajuda quem depura. */
class HttpError extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

const sha256 = (...parts) => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest("hex");
};

export function createExampleService(options) {
  const { key, accounts = structuredClone(DEFAULT_ACCOUNTS), publishDelayMs = 50 } = options;
  const publicUrl = new URL(options.publicUrl).origin;
  if (!KEY_PATTERN.test(key ?? "")) {
    throw new Error("A chave precisa ter de 16 a 300 caracteres visíveis do ASCII, sem espaço.");
  }

  // Um serviço de verdade guarda só o resumo da chave. Aqui ela fica aberta para os testes.
  const state = {
    keys: new Map([[key, { publish: true }]]),
    accounts,
    photos: new Map(),
    posts: new Map(),
    published: [],
  };
  // Pedidos já atendidos, para a repetição não criar outra foto nem outra postagem.
  const requests = new Map();

  function serviceDocument() {
    return {
      version: "1",
      name: "Integrador Exemplo",
      api: `${publicUrl}${API_PATH}`,
      links: {
        service: `${publicUrl}/precos`,
        accounts: `${publicUrl}/contas`,
        keys: `${publicUrl}/chaves`,
        terms: `${publicUrl}/termos`,
        privacy: `${publicUrl}/privacidade`,
      },
    };
  }

  /** Confere a chave em todo pedido: a revogada para de valer na hora. */
  function authenticate(req) {
    const accessKey = /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    const permissions = state.keys.get(accessKey);
    if (!permissions) {
      throw new HttpError(401, "Chave ausente ou inválida.", { "WWW-Authenticate": "Bearer" });
    }
    if (!permissions.publish) throw new HttpError(403, "A chave não tem permissão de publicar.");
  }

  /**
   * Atende uma vez cada Idempotency-Key e devolve o mesmo item na repetição.
   * Não há await entre a consulta e a gravação, então pedidos simultâneos não passam juntos.
   * Com banco de dados, uma restrição de unicidade faz esse papel.
   * Este exemplo tem um cliente só. Com vários, o cliente entra em requestId, e a chave não:
   * o dono pode trocar a chave entre um envio e a repetição.
   */
  function handleOnce({ path, idempotencyKey, fingerprint }, create) {
    const requestId = JSON.stringify([path, idempotencyKey]);
    const saved = requests.get(requestId);
    if (saved && saved.fingerprint !== fingerprint) {
      throw new HttpError(422, "A Idempotency-Key já foi usada com outro conteúdo.");
    }
    if (saved) return { item: saved.item, isNew: false };

    // Se create() recusar o pedido, nada é guardado.
    const item = create();
    requests.set(requestId, { fingerprint, item, createdAt: Date.now() });
    return { item, isNew: true };
  }

  function findUsableAccount(id) {
    const account = state.accounts.find((candidate) => candidate.id === id);
    if (account?.network !== "instagram") {
      throw new HttpError(422, "A conta não é desta chave.");
    }
    if (!account.active) throw new HttpError(422, "A conta perdeu a autorização da rede social.");
    return account;
  }

  async function receivePhoto(req, url) {
    requireContentType(req, "image/jpeg");
    const idempotencyKey = readIdempotencyKey(req);
    const accountId = url.searchParams.get("account") ?? "";
    const maxBytes = limitsOf(state.accounts.find(({ id }) => id === accountId)).photoMaxBytes;
    const bytes = await readBody(req, maxBytes);

    // A conta entra na comparação porque faz parte do pedido, embora não esteja no corpo.
    const fingerprint = sha256(accountId, "\n", bytes);
    const request = { path: url.pathname, idempotencyKey, fingerprint };
    const { item } = handleOnce(request, () => {
      findUsableAccount(accountId);
      if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new HttpError(422, "A foto não é JPEG.");
      const photo = {
        id: `foto-${randomUUID()}`,
        state: "ready",
        account: accountId,
        bytes,
        createdAt: Date.now(),
      };
      state.photos.set(photo.id, photo);
      return photo;
    });
    return photoDocument(item);
  }

  async function receivePost(req, url) {
    requireContentType(req, "application/json");
    const idempotencyKey = readIdempotencyKey(req);
    const body = await readBody(req, POST_BODY_MAX_BYTES);

    const request = { path: url.pathname, idempotencyKey, fingerprint: sha256(body) };
    const { item, isNew } = handleOnce(request, () => {
      const { account, caption, photos } = parsePostRequest(body);
      const limits = limitsOf(findUsableAccount(account));
      if ([...caption].length > limits.captionMax) {
        throw new HttpError(422, "A legenda passa do limite da conta.");
      }
      if (photos.length > limits.photosMax) {
        throw new HttpError(422, "A postagem tem mais fotos do que a conta aceita.");
      }
      for (const id of photos) {
        const photo = state.photos.get(id);
        if (photo?.account !== account || photo.state !== "ready") {
          throw new HttpError(422, "Há foto que não existe ou não está pronta.");
        }
      }
      const post = {
        id: `postagem-${randomUUID()}`,
        state: "publishing",
        url: null,
        account,
        caption,
        photos,
        createdAt: Date.now(),
      };
      state.posts.set(post.id, post);
      return post;
    });

    // Só chama a rede social com o pedido já guardado, e só na primeira vez.
    if (isNew) setTimeout(() => publish(item), publishDelayMs).unref();
    return postDocument(item);
  }

  /** Rede social simulada. Numa de verdade, a dúvida mantém a postagem em "publishing". */
  function publish(post) {
    const account = state.accounts.find(({ id }) => id === post.account);
    if (!account?.active) {
      post.state = "failed";
      return;
    }
    post.url = `https://www.instagram.com/p/Exemplo${post.id.slice(-12)}/`;
    post.state = "published";
    const { id, caption, photos, url } = post;
    state.published.push({ id, account: post.account, caption, photos: [...photos], url });
  }

  function dropExpired() {
    const stores = [
      [requests, REQUEST_TTL_MS],
      [state.photos, PHOTO_TTL_MS],
      [state.posts, POST_TTL_MS],
    ];
    for (const [items, ttl] of stores) {
      for (const [id, { createdAt }] of items) {
        if (Date.now() - createdAt > ttl) items.delete(id);
      }
    }
  }

  async function handleApi(req, res, url) {
    authenticate(req);
    dropExpired();
    const [, resource, id, ...rest] = url.pathname.slice(API_PATH.length).split("/");

    if (resource === "accounts" && id === undefined) {
      requireMethod(req, "GET");
      return sendJson(res, 200, { version: "1", accounts: state.accounts });
    }
    if (resource === "photos" && id === undefined) {
      requireMethod(req, "POST");
      return sendJson(res, 201, await receivePhoto(req, url));
    }
    if (resource === "posts" && id === undefined) {
      requireMethod(req, "POST");
      return sendJson(res, 201, await receivePost(req, url));
    }
    if (resource === "photos" && rest.length === 0) {
      requireMethod(req, "GET");
      const photo = state.photos.get(id);
      if (photo) return sendJson(res, 200, photoDocument(photo));
    }
    if (resource === "posts" && rest.length === 0) {
      requireMethod(req, "GET");
      const post = state.posts.get(id);
      if (post) return sendJson(res, 200, postDocument(post));
    }
    throw new HttpError(404, "Não encontrado.");
  }

  async function handle(req, res) {
    const url = parseTarget(req.url);
    if (url.pathname.startsWith(`${API_PATH}/`)) return handleApi(req, res, url);

    requireMethod(req, "GET");
    if (url.pathname === DISCOVERY_PATH) return sendJson(res, 200, serviceDocument());
    if (Object.hasOwn(PAGES, url.pathname)) {
      return send(res, 200, "text/plain; charset=utf-8", PAGES[url.pathname]);
    }
    throw new HttpError(404, "Não encontrado.");
  }

  const server = createServer({ requestTimeout: REQUEST_TIMEOUT_MS }, (req, res) => {
    handle(req, res).catch((error) => {
      if (error instanceof HttpError) {
        return sendJson(res, error.status, { error: error.message }, error.headers);
      }
      // O site desistiu no meio do envio: não há a quem responder.
      if (req.destroyed && !req.complete) return;
      // O log não leva cabeçalhos: a chave está neles.
      console.error("Erro inesperado:", error);
      sendJson(res, 500, { error: "Erro inesperado." });
    });
  });

  return { server, state };
}

const limitsOf = (account) => account?.limits ?? DEFAULT_LIMITS;
const photoDocument = ({ id, state }) => ({ id, state });
const postDocument = ({ id, state, url }) =>
  state === "published" ? { id, state, url } : { id, state };

function parseTarget(target) {
  try {
    return new URL(`http://localhost${target}`);
  } catch {
    throw new HttpError(400, "Endereço inválido.");
  }
}

function requireMethod(req, method) {
  if (req.method !== method) throw new HttpError(405, "Método não aceito.", { Allow: method });
}

function requireContentType(req, expected) {
  const received = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (received !== expected) throw new HttpError(415, `O corpo precisa ser ${expected}.`);
}

function readIdempotencyKey(req) {
  const value = req.headers["idempotency-key"] ?? "";
  if (value.length < 1 || value.length > 100) {
    throw new HttpError(400, "A Idempotency-Key é obrigatória e tem até 100 caracteres.");
  }
  return value;
}

/** Lê o corpo até o limite. O excesso é descartado, e a recusa sai quando o envio termina. */
function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= maxBytes) chunks.push(chunk);
      else chunks = [];
    });
    req.on("end", () => {
      if (size > maxBytes) reject(new HttpError(413, "O corpo passa do tamanho aceito."));
      else resolve(Buffer.concat(chunks));
    });
    req.on("error", reject);
  });
}

/** Confere o corpo de POST /posts contra post-request-v1.schema.json. */
function parsePostRequest(body) {
  let data;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new HttpError(400, "O corpo não é JSON em UTF-8.");
  }
  const isId = (value) => typeof value === "string" && ID_PATTERN.test(value);
  const valid =
    data !== null &&
    typeof data === "object" &&
    Object.keys(data).every((field) => POST_FIELDS.includes(field)) &&
    data.version === "1" &&
    isId(data.account) &&
    typeof data.caption === "string" &&
    data.caption.length > 0 &&
    Array.isArray(data.photos) &&
    data.photos.length >= 1 &&
    data.photos.length <= 10 &&
    data.photos.every(isId) &&
    new Set(data.photos).size === data.photos.length;
  if (!valid) throw new HttpError(422, "O corpo não segue o contrato.");
  return data;
}

function send(res, status, contentType, text, headers = {}) {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(text);
}

function sendJson(res, status, data, headers) {
  send(res, status, "application/json", JSON.stringify(data), headers);
}

function main() {
  const port = Number(process.env.PORT || 4010);
  const keyFromEnv = process.env.SERVICE_KEY;
  const key = keyFromEnv || "chave-ficticia-de-exemplo";
  // Só para uso local: o contrato exige https no endereço público.
  const publicUrl = `http://127.0.0.1:${port}`;
  const { server } = createExampleService({ publicUrl, key });
  server.listen(port, "127.0.0.1", () => {
    console.log(`Integrador de exemplo em ${publicUrl}`);
    console.log(keyFromEnv ? "Chave: a de SERVICE_KEY." : `Chave fictícia: ${key}`);
  });
}

const entryPoint = process.argv[1];
if (entryPoint && import.meta.url === pathToFileURL(realpathSync(entryPoint)).href) main();
