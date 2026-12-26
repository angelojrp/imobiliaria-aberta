import { randomBytes, randomUUID } from "node:crypto";
import jpeg from "jpeg-js";
import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import {
  type LocalDoubles,
  SafeFetchError,
  type SafeFetchErrorCode,
  safeFetchJson,
  safeFetchMessage,
  safePostJson,
} from "../../../net/safe-fetch.js";
import type { CompatibleService } from "../../integrator.js";
import { postUrl } from "../post-url.js";
import {
  AccountList,
  INTEGRATOR_CONTRACT_VERSION,
  Photo,
  Post,
  READ_TIMEOUT_MS,
  SEND_TIMEOUT_MS,
  SERVICE_KEY,
  SERVICE_MAX_BYTES,
} from "./contract.js";
import { readService, serviceRefusalMessage } from "./service.js";

/**
 * Verificador do contrato dos integradores (ADR-028 §8, #466): quem oferece o
 * serviço o roda contra ele (cli.ts). Faz os mesmos pedidos que a instalação,
 * pela mesma conexão protegida, com fotos geradas na hora.
 *
 * Uma postagem só sai com `publish`: sem ele, essa parte fica de fora, e o
 * resultado é incompleto. O relatório nunca leva a chave nem o que o serviço
 * respondeu, só o campo ou o status que não segue o contrato.
 */

export type CheckId = "service" | "key" | "accounts" | "photos" | "refusals" | "post";
export interface ServiceCheck {
  id: CheckId;
  title: string;
  status: "passed" | "failed" | "skipped";
  /** O que não segue o contrato. */
  problems: string[];
  /** O que segue, mas merece atenção. */
  notes: string[];
}

export interface VerifyReport {
  contract: string;
  origin: string | null;
  /** `incomplete`: nada reprovado, mas alguma etapa não rodou. */
  result: "approved" | "incomplete" | "failed";
  checks: ServiceCheck[];
}

export interface VerifyOptions {
  address: string;
  key: string;
  /** Conta das fotos e da postagem; por padrão, a primeira ativa do Instagram. */
  account?: string | undefined;
  /** Publica uma postagem de verdade na conta. */
  publish: boolean;
  /** Serviço no próprio computador: aceita http e endereço interno. */
  local: boolean;
  /** Espera entre consultas; os testes a trocam. */
  sleep?: (ms: number) => Promise<void>;
  /** Tempo máximo à espera da foto pronta e da postagem publicada. */
  photoWaitMs?: number;
  postWaitMs?: number;
}

const TITLES: Record<CheckId, string> = {
  service: "Apresentação do serviço",
  key: "Chave exigida",
  accounts: "Contas",
  photos: "Fotos",
  refusals: "Recusas",
  post: "Postagem",
};

const POLL_MS = 2_000;
const CAPTION = "Postagem de teste do verificador de integradores. Pode apagar.";

/** Resposta de um pedido: o status com o documento, ou a falha antes dele. */
type Reply = { status: number; document: unknown } | { failure: SafeFetchErrorCode };

const isOk = (reply: Reply): reply is { status: number; document: unknown } =>
  "status" in reply && reply.status >= 200 && reply.status < 300;

const describe = (reply: Reply) =>
  "status" in reply ? `respondeu ${reply.status}` : `falhou: ${safeFetchMessage(reply.failure)}`;

/** Recusa definitiva: um 4xx que não pede para repetir nem fala da chave. */
const isRefusal = (reply: Reply) =>
  "status" in reply &&
  reply.status >= 400 &&
  reply.status < 500 &&
  ![401, 402, 403, 409, 429].includes(reply.status);

/** JPEG quadrado de 1080 px, com um padrão que muda com a semente. */
function testPhoto(seed: number): Buffer {
  const size = 1080;
  const data = Buffer.alloc(size * size * 4, 255);
  for (let index = 0; index < size * size; index++) {
    const band = Math.floor(index / size / 120) + Math.floor((index % size) / 120) + seed;
    data.fill(band % 2 === 0 ? 210 : 90, index * 4, index * 4 + 3);
  }
  return jpeg.encode({ width: size, height: size, data }, 80).data;
}

export async function verifyService(options: VerifyOptions): Promise<VerifyReport> {
  const { address, key, account: wanted, publish, local } = options;
  const { photoWaitMs = 60_000, postWaitMs = 5 * 60_000 } = options;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const localDoubles: LocalDoubles = { allowHttp: true, allowPrivateAddresses: true };
  const network = { production: !local, ...(local ? { localDoubles } : {}) };
  const checks: ServiceCheck[] = [];

  /** Roda uma etapa; `ready` false a deixa de fora. */
  async function step<T>(
    id: CheckId,
    ready: boolean,
    run: (check: ServiceCheck) => Promise<T>,
  ): Promise<T | null> {
    const check: ServiceCheck = {
      id,
      title: TITLES[id],
      status: "skipped",
      problems: [],
      notes: [],
    };
    checks.push(check);
    if (!ready) return null;
    const value = await run(check);
    check.status = check.problems.length > 0 ? "failed" : "passed";
    return value;
  }

  const report = (service: CompatibleService | null): VerifyReport => ({
    contract: INTEGRATOR_CONTRACT_VERSION,
    origin: service?.origin ?? null,
    result: checks.some((check) => check.status === "failed")
      ? "failed"
      : checks.some((check) => check.status === "skipped")
        ? "incomplete"
        : "approved",
    checks,
  });

  const service = await step("service", true, async (check) => {
    const found = await readService(
      (url) =>
        safeFetchJson(url, {
          ...network,
          timeoutMs: READ_TIMEOUT_MS,
          maxBytes: SERVICE_MAX_BYTES,
          headers: { "user-agent": "imobiliaria-aberta" },
        }),
      address,
      local,
    );
    if (!("reason" in found)) return found;
    check.problems.push(serviceRefusalMessage(found));
    return null;
  });

  const headersFor = (auth: string | null) => ({
    "user-agent": "imobiliaria-aberta",
    ...(auth === null ? {} : { authorization: `Bearer ${auth}` }),
  });
  async function get(path: string, auth: string | null = key): Promise<Reply> {
    try {
      const document = await safeFetchJson(`${service?.api}${path}`, {
        ...network,
        timeoutMs: READ_TIMEOUT_MS,
        maxBytes: SERVICE_MAX_BYTES,
        headers: headersFor(auth),
      });
      return { status: 200, document };
    } catch (error) {
      if (!(error instanceof SafeFetchError)) throw error;
      const { code, status } = error;
      return code === "http-error" && status ? { status, document: null } : { failure: code };
    }
  }
  async function send(
    path: string,
    body: Buffer,
    contentType: string,
    idempotencyKey: string,
    auth: string | null = key,
  ): Promise<Reply> {
    try {
      return await safePostJson(`${service?.api}${path}`, body, {
        ...network,
        timeoutMs: SEND_TIMEOUT_MS,
        maxBytes: SERVICE_MAX_BYTES,
        headers: {
          ...headersFor(auth),
          "content-type": contentType,
          "idempotency-key": idempotencyKey,
        },
      });
    } catch (error) {
      if (!(error instanceof SafeFetchError)) throw error;
      return { failure: error.code };
    }
  }
  const sendPhoto = (account: string, file: Buffer, idempotencyKey: string) =>
    send(`/photos?account=${encodeURIComponent(account)}`, file, "image/jpeg", idempotencyKey);
  const sendPost = (body: unknown, idempotencyKey: string, auth?: string | null) =>
    send("/posts", Buffer.from(JSON.stringify(body)), "application/json", idempotencyKey, auth);
  const postOf = (account: string, photos: string[], caption = CAPTION) => ({
    version: INTEGRATOR_CONTRACT_VERSION,
    account,
    caption,
    photos,
  });

  /** O documento de uma resposta 2xx que segue o schema; senão, anota o problema. */
  function read<T>(check: ServiceCheck, what: string, schema: TSchema, reply: Reply): T | null {
    if (!isOk(reply)) {
      check.problems.push(`${what}: ${describe(reply)}; o contrato pede 200 ou 201.`);
      return null;
    }
    if (Value.Check(schema, reply.document)) return reply.document as T;
    const [error] = Value.Errors(schema, reply.document);
    const field = error?.instancePath || "documento inteiro";
    check.problems.push(`${what}: a resposta não segue o schema (${field}).`);
    return null;
  }
  function expectStatus(check: ServiceCheck, what: string, reply: Reply, status: number) {
    if ("status" in reply && reply.status === status) return;
    check.problems.push(`${what}: ${describe(reply)}; o contrato pede ${status}.`);
  }
  function expectRefusal(check: ServiceCheck, what: string, reply: Reply) {
    if (isRefusal(reply)) return;
    check.problems.push(`${what}: ${describe(reply)}; o contrato pede uma recusa, como 422.`);
  }
  /** Consulta até `done`, ou até o prazo. */
  async function poll<T extends { state: string }>(
    first: T,
    waitMs: number,
    load: () => Promise<T | null>,
    done: (value: T) => boolean,
  ): Promise<T | null> {
    let value: T | null = first;
    for (let waited = 0; value && !done(value) && waited < waitMs; waited += POLL_MS) {
      await sleep(POLL_MS);
      value = await load();
    }
    return value;
  }

  const unknown = () => `inexistente-${randomBytes(6).toString("hex")}`;

  await step("key", service !== null, async (check) => {
    expectStatus(check, "Contas sem chave", await get("/accounts", null), 401);
    const wrong = randomBytes(24).toString("hex");
    expectStatus(check, "Contas com uma chave errada", await get("/accounts", wrong), 401);
    const post = await sendPost(postOf(unknown(), [unknown()]), randomUUID(), null);
    expectStatus(check, "Postagem sem chave", post, 401);
  });

  type Accounts = { accounts: { id: string; network: string; active: boolean }[] };
  const account = await step("accounts", service !== null, async (check) => {
    if (!SERVICE_KEY.test(key)) {
      check.problems.push("A chave precisa ter de 16 a 300 caracteres visíveis, sem espaço.");
      return null;
    }
    const list = read<Accounts>(check, "Contas", AccountList, await get("/accounts"));
    if (!list) return null;
    const { accounts } = list;
    if (new Set(accounts.map((item) => item.id)).size !== accounts.length) {
      check.problems.push("Contas: há identificadores repetidos.");
    }
    const usable = accounts.filter((item) => item.network === "instagram" && item.active);
    const chosen = wanted ? usable.find((item) => item.id === wanted) : usable[0];
    if (chosen) return chosen.id;
    check.problems.push(
      wanted
        ? "A conta pedida não está na lista ou não está ativa."
        : "Nenhuma conta ativa do Instagram: ligue uma de teste para verificar as outras etapas.",
    );
    return null;
  });

  type State = { id: string; state: string; url?: string | null };
  const photos = await step("photos", account !== null, async (check) => {
    const target = account as string;
    const ids: string[] = [];
    for (const seed of [0, 1]) {
      const file = testPhoto(seed);
      const idempotencyKey = `${randomUUID()}-${seed + 1}`;
      const reply = await sendPhoto(target, file, idempotencyKey);
      const photo = read<State>(check, "Envio da foto", Photo, reply);
      if (!photo) return null;
      if (seed === 0) {
        const again = await sendPhoto(target, file, idempotencyKey);
        const same = read<State>(check, "Mesma foto, mesmo identificador", Photo, again);
        if (same && same.id !== photo.id) {
          check.problems.push("Mesma foto, mesmo identificador: criou outra foto.");
        }
        const other = await sendPhoto(target, testPhoto(1), idempotencyKey);
        expectStatus(check, "Outra foto com o mesmo identificador", other, 422);
      }
      const load = async () => {
        const path = `/photos/${encodeURIComponent(photo.id)}`;
        const current = read<State>(check, "Consulta da foto", Photo, await get(path));
        if (current && current.id !== photo.id) {
          check.problems.push("Consulta da foto: veio outro identificador.");
        }
        return current;
      };
      const loaded = await load();
      if (!loaded) return null;
      const last = await poll(loaded, photoWaitMs, load, (item) => item.state !== "processing");
      if (last?.state !== "ready") {
        if (last) check.problems.push(`Foto de teste: parou em ${last.state}, e não em ready.`);
        return null;
      }
      ids.push(photo.id);
    }
    if (ids[0] === ids[1]) {
      check.problems.push("Duas fotos diferentes receberam o mesmo identificador.");
      return null;
    }
    return ids;
  });

  await step("refusals", account !== null, async (check) => {
    const target = account as string;
    expectStatus(check, "Foto que não existe", await get(`/photos/${unknown()}`), 404);
    expectStatus(check, "Postagem que não existe", await get(`/posts/${unknown()}`), 404);
    const toUnknown = await sendPhoto(unknown(), testPhoto(0), randomUUID());
    expectRefusal(check, "Foto para uma conta que não é da chave", toUnknown);
    const missing = await sendPost(postOf(target, [unknown()]), randomUUID());
    expectRefusal(check, "Postagem com uma foto que não existe", missing);
    const { caption: _caption, ...incomplete } = postOf(target, [unknown()]);
    expectRefusal(check, "Postagem sem legenda", await sendPost(incomplete, randomUUID()));
  });

  await step("post", publish && account !== null && photos !== null, async (check) => {
    const target = account as string;
    const body = postOf(target, photos as string[]);
    const idempotencyKey = randomUUID();
    // Dois pedidos iguais ao mesmo tempo, como numa resposta perdida: só um publica.
    const replies = await Promise.all([
      sendPost(body, idempotencyKey),
      sendPost(body, idempotencyKey),
    ]);
    const accepted = replies.filter((reply) => !("status" in reply && reply.status === 409));
    const [first = replies[0] as Reply, second] = accepted;
    const post = read<State>(check, "Publicação", Post, first);
    if (!post) return;
    const repeated = [...(second ? [second] : []), await sendPost(body, idempotencyKey)];
    for (const reply of repeated) {
      const same = read<State>(check, "Mesmo pedido, mesmo identificador", Post, reply);
      if (same && same.id !== post.id) {
        check.problems.push("Mesmo pedido, mesmo identificador: criou outra postagem.");
      }
    }
    const changed = await sendPost({ ...body, caption: `${CAPTION} Outra.` }, idempotencyKey);
    expectStatus(check, "Outra legenda com o mesmo identificador", changed, 422);

    const load = async () => {
      const path = `/posts/${encodeURIComponent(post.id)}`;
      const current = read<State>(check, "Consulta da postagem", Post, await get(path));
      if (current && current.id !== post.id) {
        check.problems.push("Consulta da postagem: veio outro identificador.");
      }
      return current;
    };
    const loaded = await load();
    if (!loaded) return;
    const last = await poll(loaded, postWaitMs, load, (item) => item.state !== "publishing");
    if (!last) return;
    if (last.state !== "published") {
      check.problems.push(`Postagem de teste: parou em ${last.state}, e não em published.`);
    } else if (!last.url) {
      check.notes.push("A postagem saiu sem o link. O painel só o mostra se ele vier depois.");
    } else if (!postUrl(last.url)) {
      check.problems.push("O link da postagem não é um endereço https de instagram.com.");
    }
  });

  return report(service);
}

const MARKS = { passed: "ok", failed: "REPROVADA", skipped: "não rodou" } as const;
const RESULTS = {
  approved: "Aprovado: o serviço segue o contrato.",
  incomplete: "Incompleto: nada foi reprovado, mas falta rodar as etapas marcadas.",
  failed: "Reprovado: corrija os pontos acima e rode de novo.",
} as const;

/** Relatório em texto, para o terminal. */
export function renderReport({ contract, origin, result, checks }: VerifyReport): string {
  const lines = [`Contrato ${contract} · ${origin ?? "serviço não encontrado"}`, ""];
  for (const { title, status, problems, notes } of checks) {
    lines.push(`- ${title}: ${MARKS[status]}`);
    lines.push(...problems.map((text) => `    - ${text}`));
    lines.push(...notes.map((text) => `    - Atenção: ${text}`));
  }
  return [...lines, "", RESULTS[result]].join("\n");
}
