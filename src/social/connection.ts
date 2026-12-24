import { and, eq } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "../auth/email-settings.js";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";
import { type Integrator, IntegratorError, type SocialAccount } from "./integrator.js";

/**
 * Ligação do site a um integrador de redes sociais (ADR-028 §5, #464): uma por
 * instalação, numa linha de app_settings, com a chave cifrada por encryptSecret.
 * A chave só é decifrada dentro das funções deste módulo que chamam o
 * integrador: nunca vai para a tela, para o log nem para a exportação (ADR-012).
 *
 * Sem tarefa agendada, a situação é conferida quando o dono abre a tela e, uma
 * vez por dia, depois de um acesso ao painel.
 */
export const SOCIAL_CONNECTION_KEY = "social.connection";

/** Intervalo mínimo entre conferências ao abrir a tela. */
export const CHECK_ON_OPEN_MS = 5 * 60 * 1000;
/** Intervalo da conferência disparada pelo acesso ao painel. */
export const CHECK_DAILY_MS = 24 * 60 * 60 * 1000;
/** Nova tentativa do acesso ao painel quando o integrador não respondeu. */
export const CHECK_RETRY_MS = 60 * 60 * 1000;
/** Intervalo mínimo entre leituras do banco feitas pelo acesso ao painel. */
const IDLE_CHECK_MS = 10 * 60 * 1000;

/** Motivos gravados quando a ligação deixa de valer. */
const PROBLEMS = [
  "invalid-key",
  "missing-permission",
  "plan-required",
  "account-expired",
  "account-missing",
] as const;
type StoredProblem = (typeof PROBLEMS)[number];
/** `unreadable-key` não é gravado: o AUTH_SECRET mudou, e a chave não abre mais. */
export type ConnectionProblem = StoredProblem | "unreadable-key";

export type ChosenAccount = Omit<SocialAccount, "active">;

interface StoredConnection {
  integrator: string;
  /** Chave cifrada (formato de encryptSecret). */
  key: string;
  connectedAt: string;
  account: ChosenAccount | null;
  /** Última conferência em que o integrador respondeu. */
  checkedAt: string;
  /** Última tentativa, com ou sem resposta. */
  attemptAt: string;
  problem: StoredProblem | null;
}

/** O que a tela mostra. Nunca leva a chave. */
export interface ConnectionView {
  integrator: Integrator;
  connectedAt: Date;
  account: ChosenAccount | null;
  checkedAt: Date;
  /** O integrador não respondeu na última tentativa; vale a situação anterior. */
  lastAttemptFailed: boolean;
  problem: ConnectionProblem | null;
}

export type ChooseResult = "saved" | "not-found" | "expired" | "changed";

export interface SocialConnection {
  readonly integrators: readonly Integrator[];
  find(id: string): Integrator | undefined;
  /** Ligação atual, ou null. Não chama o integrador. */
  view(): Promise<ConnectionView | null>;
  /**
   * Confere a chave no integrador e só então a grava, no lugar da anterior.
   * Mantém o Instagram escolhido se a chave nova também o alcança.
   */
  connect(
    integrator: Integrator,
    key: string,
  ): Promise<{ account: ChosenAccount | null; replaced: boolean }>;
  /** Contas do Instagram no integrador, na hora; null sem ligação ou com a chave ilegível. */
  accounts(): Promise<SocialAccount[] | null>;
  chooseAccount(id: string): Promise<ChooseResult>;
  /** Confere a chave e a conta se a última tentativa tem pelo menos `minAgeMs`. */
  check(minAgeMs: number): Promise<void>;
  /** Apaga a chave e a escolha; false se não havia ligação. */
  disconnect(): Promise<boolean>;
  /** Depois da resposta de uma página do painel: conferência diária, sem esperar. */
  trigger(): void;
}

export interface SocialConnectionOptions {
  db: Database;
  /** AUTH_SECRET, que cifra a chave. */
  secret: string;
  integrators: readonly Integrator[];
  log: { warn(details: object, message: string): void };
  /** Dispara uma tarefa depois da resposta (createBackgroundTasks). */
  run: (task: () => Promise<void>) => void;
  now?: () => Date;
}

const isDate = (value: unknown) => typeof value === "string" && !Number.isNaN(Date.parse(value));

function isAccount(value: unknown): value is ChosenAccount {
  const account = value as Partial<ChosenAccount> | null;
  return (
    typeof account?.id === "string" &&
    typeof account.name === "string" &&
    typeof account.project?.id === "string" &&
    typeof account.project.name === "string"
  );
}

/** Interpreta a linha gravada; o que não tem o formato esperado conta como sem ligação. */
function parseStored(json: string): StoredConnection | null {
  try {
    const value = JSON.parse(json) as Partial<StoredConnection> | null;
    const valid =
      typeof value?.integrator === "string" &&
      typeof value.key === "string" &&
      isDate(value.connectedAt) &&
      isDate(value.checkedAt) &&
      isDate(value.attemptAt) &&
      (value.account === null || isAccount(value.account)) &&
      (value.problem === null || PROBLEMS.some((problem) => problem === value.problem));
    return valid ? (value as StoredConnection) : null;
  } catch {
    return null;
  }
}

const chosen = ({ id, name, project }: SocialAccount): ChosenAccount => ({ id, name, project });

/** Situação da conta escolhida na lista que o integrador devolveu. */
function accountProblem(
  account: ChosenAccount | null,
  accounts: readonly SocialAccount[],
): StoredProblem | null {
  if (!account) return null;
  const current = accounts.find((item) => item.id === account.id);
  if (!current) return "account-missing";
  return current.active ? null : "account-expired";
}

/**
 * Confere as permissões e lê as contas. Toda gravação da situação passa por
 * aqui: só a lista de contas não mostra a falta de outra permissão.
 */
async function verifiedAccounts(integrator: Integrator, key: string): Promise<SocialAccount[]> {
  await integrator.checkKey(key);
  return integrator.listAccounts(key);
}

export function createSocialConnection(options: SocialConnectionOptions): SocialConnection {
  const { db, secret, integrators, log, run, now = () => new Date() } = options;
  let nextIdleCheckAt = 0;

  const find = (id: string) => integrators.find((integrator) => integrator.id === id);

  async function read() {
    const [row] = await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, SOCIAL_CONNECTION_KEY))
      .limit(1);
    const stored = row ? parseStored(row.value) : null;
    const integrator = stored ? find(stored.integrator) : undefined;
    if (!row || !stored || !integrator) return null;
    return { raw: row.value, stored, integrator, key: decryptSecret(stored.key, secret) };
  }

  /**
   * Grava só se a linha ainda for a lida: desligar ou trocar a chave no meio de
   * uma conferência não pode recriar nem estragar a ligação.
   */
  async function swap(raw: string, next: StoredConnection): Promise<boolean> {
    const [result] = await db
      .update(appSettings)
      .set({ value: JSON.stringify(next) })
      .where(and(eq(appSettings.key, SOCIAL_CONNECTION_KEY), eq(appSettings.value, raw)));
    return result.affectedRows === 1;
  }

  /**
   * Confere a chave, lê as contas e grava o que a resposta diz da ligação. A tentativa é gravada
   * antes da chamada, para duas telas abertas não repetirem a conferência.
   */
  async function probe(
    current: NonNullable<Awaited<ReturnType<typeof read>>>,
    key: string,
  ): Promise<SocialAccount[]> {
    const { stored, integrator } = current;
    const attemptAt = now().toISOString();
    const attempt: StoredConnection = { ...stored, attemptAt };
    const reserved = await swap(current.raw, attempt);
    const record = async (problem: StoredProblem | null) => {
      if (!reserved) return;
      const saved = await swap(JSON.stringify(attempt), {
        ...attempt,
        checkedAt: attemptAt,
        problem,
      });
      if (saved && problem && problem !== stored.problem) {
        log.warn(
          { integrator: integrator.id, problem },
          "redes sociais: a ligação deixou de valer",
        );
      }
    };
    try {
      const accounts = await verifiedAccounts(integrator, key);
      await record(accountProblem(stored.account, accounts));
      return accounts;
    } catch (error) {
      if (error instanceof IntegratorError && error.code !== "unavailable") {
        await record(error.code);
      }
      throw error;
    }
  }

  async function checkIfDue(minAge: (stored: StoredConnection) => number): Promise<void> {
    const current = await read();
    if (!current?.key) return;
    const age = now().getTime() - Date.parse(current.stored.attemptAt);
    if (age >= 0 && age < minAge(current.stored)) return;
    try {
      await probe(current, current.key);
    } catch (error) {
      // O que a falha diz da ligação já foi gravado; a tela mostra.
      if (!(error instanceof IntegratorError)) throw error;
    }
  }

  const attemptFailed = (stored: StoredConnection) => stored.attemptAt !== stored.checkedAt;

  return {
    integrators,
    find,

    async view() {
      const current = await read();
      if (!current) return null;
      const { stored, integrator, key } = current;
      return {
        integrator,
        connectedAt: new Date(stored.connectedAt),
        account: stored.account,
        checkedAt: new Date(stored.checkedAt),
        lastAttemptFailed: attemptFailed(stored),
        problem: key === null ? "unreadable-key" : stored.problem,
      };
    },

    async connect(integrator, key) {
      const accounts = await verifiedAccounts(integrator, key);
      const previous = await read();
      const kept =
        previous?.integrator.id === integrator.id && previous.stored.account
          ? accounts.find((item) => item.active && item.id === previous.stored.account?.id)
          : undefined;
      const at = now().toISOString();
      const account = kept ? chosen(kept) : null;
      const value = JSON.stringify({
        integrator: integrator.id,
        key: encryptSecret(key, secret),
        connectedAt: at,
        account,
        checkedAt: at,
        attemptAt: at,
        problem: null,
      } satisfies StoredConnection);
      await db
        .insert(appSettings)
        .values({ key: SOCIAL_CONNECTION_KEY, value })
        .onDuplicateKeyUpdate({ set: { value } });
      return { account, replaced: previous !== null };
    },

    async accounts() {
      const current = await read();
      return current?.key ? probe(current, current.key) : null;
    },

    async chooseAccount(id) {
      const current = await read();
      if (!current?.key) return "changed";
      const accounts = await verifiedAccounts(current.integrator, current.key);
      const account = accounts.find((item) => item.id === id);
      if (!account) return "not-found";
      if (!account.active) return "expired";
      const at = now().toISOString();
      const saved = await swap(current.raw, {
        ...current.stored,
        account: chosen(account),
        checkedAt: at,
        attemptAt: at,
        problem: null,
      });
      return saved ? "saved" : "changed";
    },

    check: (minAgeMs) => checkIfDue(() => minAgeMs),

    async disconnect() {
      const [result] = await db
        .delete(appSettings)
        .where(eq(appSettings.key, SOCIAL_CONNECTION_KEY));
      return result.affectedRows === 1;
    },

    trigger() {
      const at = now().getTime();
      if (at < nextIdleCheckAt) return;
      nextIdleCheckAt = at + IDLE_CHECK_MS;
      run(() => checkIfDue((stored) => (attemptFailed(stored) ? CHECK_RETRY_MS : CHECK_DAILY_MS)));
    },
  };
}
