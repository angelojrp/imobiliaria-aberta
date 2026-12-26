import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { Value } from "typebox/value";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";
import { claimOutbound } from "../net/outbound-gap.js";
import type { SiteIdentity } from "../site/settings.js";
import { TASKS } from "../tasks/model.js";
import { type TaskGuard, unguarded } from "../tasks/runs.js";
import {
  consentCovers,
  DIRECTORY_CONSENT_VERSION,
  type DirectoryConsent,
  type DirectoryOrigins,
  readDirectoryConsent,
  removeDirectoryConsent,
  saveDirectoryConsent,
} from "./consent.js";
import {
  type AgencyProfile,
  DIRECTORY_VERSION,
  DirectoryNotice,
  DirectoryStatus,
  type DirectoryStatusValue,
  STATUS_SITE_PARAM,
} from "./contract.js";
import { type AgencyDraft, buildAgencyProfile } from "./profile.js";

/**
 * Aviso e situação na lista pública de imobiliárias (ADR-025 §4, #418). Nada
 * sai sem o aceite do dono, e só o endereço do site sai. Sem cron: o aviso sai
 * depois da resposta que mudou a opção e, se falhar, num acesso seguinte.
 *
 * Este módulo não conhece as estatísticas anônimas. O intervalo entre as duas
 * saídas fica em src/net/outbound-gap.ts, que só guarda uma hora.
 */

/** Aviso a entregar, ou o último entregue. */
export const DIRECTORY_NOTICE_KEY = "agency_directory.notice";
/** Última situação lida e a última consulta. */
export const DIRECTORY_STATUS_KEY = "agency_directory.status";
/** Hora da última saída da lista, para comparar com a da peça neutra. */
export const DIRECTORY_SENT_KEY = "agency_directory.sent_at";

export const DIRECTORY_TIMEOUT_MS = 5000;
/** Nova tentativa do aviso e intervalo mínimo entre consultas da situação. */
export const DIRECTORY_RETRY_MS = 60 * 60 * 1000;
/** Prazo das tentativas depois de desligar e intervalo mínimo para avisar de novo. */
export const DIRECTORY_DAY_MS = 24 * 60 * 60 * 1000;
/** Tempo que a tela do dono espera pela situação; depois, mostra a última lida. */
export const STATUS_WAIT_MS = 2000;
/** Uma situação tem menos de 400 bytes; o que passar disso não é lido. */
const MAX_STATUS_BYTES = 4096;
/** Intervalo mínimo entre consultas ao banco quando não há aviso a entregar. */
const IDLE_CHECK_MS = TASKS["agency-directory"].intervalMs;

/** Cabeçalhos das duas requisições: só estes, iguais em toda instalação. */
export const DIRECTORY_STATUS_HEADERS = { "user-agent": "imobiliaria-aberta" } as const;
export const DIRECTORY_NOTICE_HEADERS = {
  "content-type": "application/json",
  ...DIRECTORY_STATUS_HEADERS,
} as const;

export interface NoticeState extends DirectoryOrigins {
  /** A opção ao criar o aviso. Só decide o prazo das tentativas: não vai no corpo. */
  option: "on" | "off";
  requestedAt: string;
  attemptAt: string | null;
  delivered: boolean;
}

export interface StatusState {
  checkedAt: string;
  /** A última consulta deu certo. */
  ok: boolean;
  /** Última situação lida, mantida quando uma consulta falha. */
  status: DirectoryStatusValue | null;
  readAt: string | null;
}

export interface DirectoryOverview {
  /** `stale`: há um aceite, mas de outro texto ou de outro endereço, e ele não vale. */
  option: "on" | "off" | "stale";
  consent: DirectoryConsent | null;
  notice: NoticeState | null;
  status: StatusState | null;
  draft: AgencyDraft;
  /** Resumo da prévia, que volta no formulário do aceite; null sem prévia. */
  digest: string | null;
}

export interface AgencyDirectoryServiceOptions {
  db: Database;
  /** AGENCY_DIRECTORY_URL, nunca vazio aqui. */
  url: string;
  origins: DirectoryOrigins;
  log: FastifyBaseLogger;
  fetch?: typeof fetch;
  now?: () => Date;
  /** Trava e resultado da tarefa (#502). */
  guard?: TaskGuard;
}

export type EnableResult = "enabled" | "already" | "changed" | "missing";

export interface AgencyDirectoryService {
  readonly origins: DirectoryOrigins;
  overview(identity: SiteIdentity): Promise<DirectoryOverview>;
  /** Grava o aceite do que a prévia mostrou (`digest`) e deixa o aviso pronto. */
  enable(identity: SiteIdentity, ownerId: string, digest: string): Promise<EnableResult>;
  /** Fecha o endereço público na hora e deixa o aviso pronto. */
  disable(): Promise<void>;
  /** Consulta a situação se já puder; não falha e espera no máximo STATUS_WAIT_MS. */
  refreshStatus(identity: SiteIdentity): Promise<void>;
  /** Entrega o aviso pendente, se já puder. */
  run(): Promise<void>;
  /** Dispara run sem esperar, depois da resposta. */
  trigger(): void;
  /** Espera o que estiver em andamento (fechamento da aplicação e testes). */
  idle(): Promise<void>;
}

/** Aceitar vale para este texto e para estes dados. */
export function previewDigest(profile: AgencyProfile): string {
  return createHash("sha256")
    .update(JSON.stringify([DIRECTORY_CONSENT_VERSION, profile]))
    .digest("hex");
}

function parse<T>(text: string | undefined, valid: (value: Partial<T>) => boolean): T | null {
  if (text === undefined) return null;
  try {
    const value = JSON.parse(text) as Partial<T> | null;
    return value && valid(value) ? (value as T) : null;
  } catch {
    return null;
  }
}

const parseNotice = (text: string | undefined) =>
  parse<NoticeState>(
    text,
    (value) =>
      (value.option === "on" || value.option === "off") &&
      typeof value.site === "string" &&
      typeof value.service === "string" &&
      typeof value.requestedAt === "string" &&
      typeof value.delivered === "boolean",
  );

const parseStatus = (text: string | undefined) =>
  parse<StatusState>(
    text,
    (value) =>
      typeof value.checkedAt === "string" &&
      (value.status === null || Value.Check(DirectoryStatus.properties.status, value.status)),
  );

/** Passou o prazo desde a data; sem data, ou com uma data inválida ou no futuro, também. */
function elapsed(since: string | null | undefined, at: Date, ms: number): boolean {
  const age = since ? at.getTime() - Date.parse(since) : Number.NaN;
  return !Number.isFinite(age) || age < 0 || age >= ms;
}

async function readLimited(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_STATUS_BYTES) throw new Error("Resposta grande demais.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const errorName = (error: unknown) => (error as { name?: string }).name ?? "";

export function createAgencyDirectory(
  options: AgencyDirectoryServiceOptions,
): AgencyDirectoryService {
  const { db, url, origins, log, fetch: fetchFn = fetch, now = () => new Date() } = options;
  const guard = options.guard ?? unguarded;
  let running: Promise<void> | null = null;
  /** A opção mudou durante uma entrega: há outro aviso a entregar logo depois dela. */
  let changedWhileRunning = false;
  let nextCheckAt = 0;
  /** Há aviso novo a entregar: a próxima rodada não espera o intervalo da tarefa. */
  let force = false;
  const queries = new Set<Promise<void>>();

  async function readText(key: string): Promise<string | undefined> {
    const [row] = await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, key));
    return row?.value;
  }

  /** Grava só se o valor ainda for o lido: dois processos, duas abas ou uma troca no meio. */
  async function swap(key: string, old: string | undefined, value: string): Promise<boolean> {
    const [result] =
      old === undefined
        ? await db.insert(appSettings).ignore().values({ key, value })
        : await db
            .update(appSettings)
            .set({ value })
            .where(and(eq(appSettings.key, key), eq(appSettings.value, old)));
    return result.affectedRows === 1;
  }

  async function put(target: Pick<Database, "insert">, key: string, value: string): Promise<void> {
    await target
      .insert(appSettings)
      .values({ key, value })
      .onDuplicateKeyUpdate({ set: { value } });
  }

  function newNotice(option: "on" | "off", at: Date): string {
    const notice: NoticeState = {
      option,
      site: origins.site,
      service: origins.service,
      requestedAt: at.toISOString(),
      attemptAt: null,
      delivered: false,
    };
    return JSON.stringify(notice);
  }

  /** Reserva a saída na peça que separa a lista das estatísticas. */
  async function claimSlot(at: Date): Promise<boolean> {
    const slot = await claimOutbound(db, at, (await readText(DIRECTORY_SENT_KEY)) ?? null);
    if (slot === null) return false;
    await put(db, DIRECTORY_SENT_KEY, slot);
    return true;
  }

  function noticeChanged() {
    nextCheckAt = 0;
    force = true;
    if (running) changedWhileRunning = true;
  }

  const isOn = async () => consentCovers(await readDirectoryConsent(db), origins);

  async function deliver(onFailure: (reason: unknown) => void = () => undefined): Promise<void> {
    const at = now();
    const old = await readText(DIRECTORY_NOTICE_KEY);
    const notice = parseNotice(old);
    if (old === undefined || !notice || notice.delivered) return;
    const expired = notice.option === "off" && elapsed(notice.requestedAt, at, DIRECTORY_DAY_MS);
    // Endereço do site ou do serviço diferente: não há aceite para este aviso.
    const foreign = notice.site !== origins.site || notice.service !== origins.service;
    if (expired || foreign) {
      await db
        .delete(appSettings)
        .where(and(eq(appSettings.key, DIRECTORY_NOTICE_KEY), eq(appSettings.value, old)));
      return;
    }
    if (notice.attemptAt !== null && !elapsed(notice.attemptAt, at, DIRECTORY_RETRY_MS)) return;
    if (notice.option === "on" && !(await isOn())) return;
    const payload: DirectoryNotice = { version: DIRECTORY_VERSION, site: origins.site };
    if (!Value.Check(DirectoryNotice, payload)) return;

    if (!(await claimSlot(at))) return;
    const claimed = JSON.stringify({ ...notice, attemptAt: at.toISOString() });
    if (!(await swap(DIRECTORY_NOTICE_KEY, old, claimed))) return;

    let status: number | null = null;
    try {
      const response = await fetchFn(url, {
        method: "POST",
        headers: DIRECTORY_NOTICE_HEADERS,
        body: JSON.stringify(payload),
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: AbortSignal.timeout(DIRECTORY_TIMEOUT_MS),
      });
      status = response.status;
      // Só o status conta: o serviço não manda instruções.
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      log.warn(
        { error: errorName(error) },
        "lista de imobiliárias: aviso falhou; nova tentativa em 1 hora",
      );
      onFailure(error);
    }
    if (status === null) return;
    if (status < 200 || status >= 300) {
      log.warn({ status }, "lista de imobiliárias: aviso recusado; nova tentativa em 1 hora");
      onFailure(`http-${status}`);
      return;
    }
    // Se a opção mudou durante o envio, há outro aviso no lugar, e ele fica.
    await swap(
      DIRECTORY_NOTICE_KEY,
      claimed,
      JSON.stringify({ ...notice, attemptAt: at.toISOString(), delivered: true }),
    );
    log.info("lista de imobiliárias: aviso entregue");
  }

  async function queryStatus(identity: SiteIdentity): Promise<void> {
    const at = now();
    if (!(await isOn())) return;
    const noticeText = await readText(DIRECTORY_NOTICE_KEY);
    const notice = parseNotice(noticeText);
    // Com um aviso por entregar, ou recém-entregue, o serviço ainda não leu o site.
    if (notice && (!notice.delivered || !elapsed(notice.attemptAt, at, DIRECTORY_RETRY_MS))) return;
    const old = await readText(DIRECTORY_STATUS_KEY);
    const previous = parseStatus(old);
    if (previous && !elapsed(previous.checkedAt, at, DIRECTORY_RETRY_MS)) return;
    // Faltando um dado, o endereço público responde 404: o site está fora da lista.
    if (!(await buildAgencyProfile(db, identity, origins.site)).profile) return;

    if (!(await claimSlot(at))) return;
    const state: StatusState = {
      checkedAt: at.toISOString(),
      ok: false,
      status: previous?.status ?? null,
      readAt: previous?.readAt ?? null,
    };
    const claimed = JSON.stringify(state);
    if (!(await swap(DIRECTORY_STATUS_KEY, old, claimed))) return;

    const target = new URL(url);
    target.searchParams.set(STATUS_SITE_PARAM, origins.site);
    let answer: unknown;
    try {
      const response = await fetchFn(target.href, {
        method: "GET",
        headers: DIRECTORY_STATUS_HEADERS,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: AbortSignal.timeout(DIRECTORY_TIMEOUT_MS),
      });
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        log.warn({ status: response.status }, "lista de imobiliárias: consulta recusada");
        return;
      }
      answer = JSON.parse(await readLimited(response));
    } catch (error) {
      log.warn({ error: errorName(error) }, "lista de imobiliárias: consulta da situação falhou");
      return;
    }
    if (!Value.Check(DirectoryStatus, answer) || answer.site !== origins.site) {
      log.warn("lista de imobiliárias: situação fora do contrato");
      return;
    }
    const read: StatusState = {
      checkedAt: state.checkedAt,
      ok: true,
      status: answer.status,
      readAt: state.checkedAt,
    };
    // Desligar no meio da consulta apaga a situação; ela não volta.
    if (!(await swap(DIRECTORY_STATUS_KEY, claimed, JSON.stringify(read)))) return;
    if (answer.status !== "not_listed") return;
    // O serviço não tem o site: avisa de novo, no máximo uma vez por dia.
    if (notice && !elapsed(notice.requestedAt, at, DIRECTORY_DAY_MS)) return;
    if (await swap(DIRECTORY_NOTICE_KEY, noticeText, newNotice("on", at))) noticeChanged();
  }

  function start(): void {
    const forced = force;
    force = false;
    running = guard(now(), (task) => deliver(task.fail), { force: forced })
      .then((retryAt) => {
        if (!retryAt) return;
        nextCheckAt = retryAt.getTime();
        force ||= forced;
      })
      .catch((error: unknown) => {
        log.warn({ error: errorName(error) }, "lista de imobiliárias: falha ao preparar o aviso");
      })
      .finally(() => {
        running = null;
        if (!changedWhileRunning) return;
        changedWhileRunning = false;
        start();
      });
  }

  return {
    origins,
    async overview(identity) {
      const [consent, notice, status, draft] = await Promise.all([
        readDirectoryConsent(db),
        readText(DIRECTORY_NOTICE_KEY),
        readText(DIRECTORY_STATUS_KEY),
        buildAgencyProfile(db, identity, origins.site),
      ]);
      return {
        option: consentCovers(consent, origins) ? "on" : consent ? "stale" : "off",
        consent,
        notice: parseNotice(notice),
        status: parseStatus(status),
        draft,
        digest: draft.profile ? previewDigest(draft.profile) : null,
      };
    },
    async enable(identity, ownerId, digest) {
      if (await isOn()) return "already";
      const { profile } = await buildAgencyProfile(db, identity, origins.site);
      if (!profile) return "missing";
      if (previewDigest(profile) !== digest) return "changed";
      const at = now();
      await db.transaction(async (tx) => {
        await saveDirectoryConsent(tx, origins, ownerId, at);
        await put(tx, DIRECTORY_NOTICE_KEY, newNotice("on", at));
        await tx.delete(appSettings).where(eq(appSettings.key, DIRECTORY_STATUS_KEY));
      });
      noticeChanged();
      return "enabled";
    },
    async disable() {
      const at = now();
      const wasOn = await isOn();
      await db.transaction(async (tx) => {
        // Já estava desligada: o aviso de saída em andamento continua como está.
        if (!(await removeDirectoryConsent(tx))) return;
        if (wasOn) {
          await put(tx, DIRECTORY_NOTICE_KEY, newNotice("off", at));
          await tx.delete(appSettings).where(eq(appSettings.key, DIRECTORY_STATUS_KEY));
        } else {
          await tx
            .delete(appSettings)
            .where(inArray(appSettings.key, [DIRECTORY_NOTICE_KEY, DIRECTORY_STATUS_KEY]));
        }
      });
      noticeChanged();
    },
    async refreshStatus(identity) {
      const query = queryStatus(identity)
        .catch((error: unknown) => {
          log.warn({ error: errorName(error) }, "lista de imobiliárias: situação indisponível");
        })
        .finally(() => queries.delete(query));
      queries.add(query);
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, STATUS_WAIT_MS);
      });
      await Promise.race([query, limit]);
      clearTimeout(timer);
    },
    async run() {
      await deliver();
    },
    trigger() {
      const at = now().getTime();
      if (running || at < nextCheckAt) return;
      nextCheckAt = at + IDLE_CHECK_MS;
      start();
    },
    async idle() {
      await Promise.all(queries);
      while (running) await running;
    },
  };
}
