import { and, asc, eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings, terms } from "../db/schema.js";
import { retentionInForce } from "../retention/settings.js";
import type { Transaction } from "../site/team.js";
import {
  type ConsentKind,
  fillConsent,
  TERM_CHANGED_MESSAGE,
  TERMS,
  type TermKind,
  type TermOrigin,
  versionNumber,
} from "./model.js";

/**
 * Termos no banco (#482, ADR-011, emenda da #481 §3): a versão em vigor, o
 * aceite e a gravação de uma versão do dono. Uma versão publicada nunca muda nem
 * é apagada. Os termos não são dados pessoais de terceiros.
 */

type Reader = Pick<Database, "select">;

/**
 * Chave de app_settings com a versão do dono em vigor. Sem ela, vale a versão
 * mais nova do projeto, então uma atualização só troca o texto de quem não editou.
 */
export const termSettingKey = (kind: TermKind) => `terms.${kind}`;

export interface TermVersion {
  kind: TermKind;
  version: string;
  origin: TermOrigin;
  /** Texto com os campos ({prazo}...), como foi publicado. */
  text: string;
}

/** Versão em vigor de um termo. Toda tela que mostra um termo lê por aqui. */
export async function termInForce(db: Reader, kind: TermKind): Promise<TermVersion> {
  const [chosen] = await db
    .select({ version: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, termSettingKey(kind)))
    .limit(1);
  const rows = await db
    .select({ version: terms.version, origin: terms.origin, text: terms.body })
    .from(terms)
    .where(eq(terms.kind, kind));
  const newest = rows
    .filter((row) => row.origin === "project")
    .sort(
      (a, b) =>
        versionNumber(kind, "project", b.version) - versionNumber(kind, "project", a.version),
    )[0];
  const row =
    rows.find((item) => item.origin === "owner" && item.version === chosen?.version) ?? newest;
  if (!row) throw new Error(`Termo ${kind} sem nenhuma versão no banco: rode as migrações.`);
  return { kind, ...row };
}

/** Todas as versões guardadas, da mais antiga à mais nova de cada tipo, para a exportação. */
export async function listTermVersions(db: Reader) {
  const rows = await db.select().from(terms).orderBy(asc(terms.kind), asc(terms.publishedAt));
  const current = new Map<TermKind, string>();
  for (const { kind } of rows) {
    if (!current.has(kind)) current.set(kind, (await termInForce(db, kind)).version);
  }
  return rows.map(({ body, ...row }) => ({
    ...row,
    text: body,
    inForce: current.get(row.kind) === row.version,
  }));
}

/** Consentimento como o formulário o mostra. */
export interface ShownConsent {
  version: string;
  /** Texto com o prazo preenchido. */
  text: string;
  /**
   * Versão e prazo mostrados ("contact-v2:6"), no campo oculto `termo`. O envio
   * o devolve, e o servidor confere se o texto ainda é o mesmo.
   */
  token: string;
  /** Prazo mostrado, em meses; null se o termo não promete prazo. */
  months: number | null;
}

export async function consentInForce(db: Reader, kind: ConsentKind): Promise<ShownConsent> {
  const { version, text } = await termInForce(db, kind);
  const { retention } = TERMS[kind];
  const months = retention === null ? null : await retentionInForce(db, retention);
  return {
    version,
    text: fillConsent(text, months),
    token: months === null ? version : `${version}:${months}`,
    months,
  };
}

/** Prova do aceite, gravada na linha do contato ou do alerta. */
export interface Acceptance {
  consentVersion: string;
  consentAt: Date;
  /** Prazo que o texto mostrava, em meses: vai na linha do contato, e não na do alerta. */
  retentionMonths: number | null;
}

/**
 * Registra o aceite de um formulário: só vale com a caixa marcada e com o texto
 * mostrado ainda em vigor. Sem os dois, `acceptance` é null e nada pode ser
 * gravado; se a caixa veio marcada num texto que mudou, `errors` traz a mensagem.
 */
export function acceptConsent(
  consent: ShownConsent,
  form: { checked: boolean; shown: string | undefined },
  now: Date,
): { acceptance: Acceptance | null; errors: { consent?: string } } {
  if (!form.checked) return { acceptance: null, errors: {} };
  if (form.shown !== consent.token) {
    return { acceptance: null, errors: { consent: TERM_CHANGED_MESSAGE } };
  }
  return {
    acceptance: {
      consentVersion: consent.version,
      consentAt: now,
      retentionMonths: consent.months,
    },
    errors: {},
  };
}

/** Linha de app_settings que só serve de trava: serializa as versões do dono (addOwnerTerm). */
const TERMS_LOCK_KEY = "terms_lock";

/** Versão do dono a guardar; o texto já passou por termTextError. */
export interface OwnerTerm {
  text: string;
  /** Versão do projeto que serviu de ponto de partida. */
  baseVersion: string | null;
  publishedAt: Date;
  publishedByUserId: string | null;
}

/** Todos os identificadores do dono que cabem na coluna já estão em uso. */
export class TermVersionsFull extends Error {
  constructor(kind: TermKind) {
    super(`O termo ${kind} não aceita mais versões do dono.`);
  }
}

/**
 * Identificador para uma versão nova: o número seguinte ou, se ele não cabe mais
 * na coluna (um pacote pode trazer um número alto), o menor livre.
 */
function nextOwnerVersion(kind: TermKind, used: string[]): string {
  const id = (number: number) => `${kind}-local-${number}`;
  const fits = (version: string) => versionNumber(kind, "owner", version) > 0;
  const last = Math.max(0, ...used.map((version) => versionNumber(kind, "owner", version)));
  if (fits(id(last + 1))) return id(last + 1);
  const taken = new Set(used);
  for (let number = 1; fits(id(number)); number++) {
    if (!taken.has(id(number))) return id(number);
  }
  throw new TermVersionsFull(kind);
}

/**
 * Guarda uma versão do dono e devolve o identificador. Um texto igual ao de
 * outra versão do dono a reaproveita. `preferred` é o identificador a usar se
 * estiver livre (importação); ocupado ou longo demais, a versão recebe outro número. Não a
 * põe em vigor: veja putTermInForce.
 */
export async function addOwnerTerm(
  tx: Transaction,
  kind: TermKind,
  term: OwnerTerm,
  preferred?: string,
): Promise<{ version: string; added: boolean }> {
  // A trava vem antes da leitura, como em lockIntake: duas publicações ao mesmo
  // tempo esperam uma pela outra, em vez de caírem em deadlock no FOR UPDATE.
  await tx
    .insert(appSettings)
    .values({ key: TERMS_LOCK_KEY, value: "1" })
    .onDuplicateKeyUpdate({ set: { value: "1" } });
  const rows = await tx
    .select({ version: terms.version, origin: terms.origin, text: terms.body })
    .from(terms)
    .where(eq(terms.kind, kind))
    .for("update");
  const owned = rows.filter((row) => row.origin === "owner");
  const same = owned.find((row) => row.text === term.text);
  if (same) return { version: same.version, added: false };
  const free =
    preferred !== undefined &&
    versionNumber(kind, "owner", preferred) > 0 &&
    !owned.some((row) => row.version === preferred);
  const version = free
    ? preferred
    : nextOwnerVersion(
        kind,
        owned.map((row) => row.version),
      );
  await tx.insert(terms).values({
    kind,
    version,
    origin: "owner",
    body: term.text,
    baseVersion: term.baseVersion,
    publishedAt: term.publishedAt,
    publishedByUserId: term.publishedByUserId,
  });
  return { version, added: true };
}

/** Põe em vigor uma versão do dono. */
export async function putTermInForce(
  tx: Pick<Database, "select" | "insert">,
  kind: TermKind,
  version: string,
): Promise<void> {
  const [row] = await tx
    .select({ version: terms.version })
    .from(terms)
    .where(and(eq(terms.kind, kind), eq(terms.version, version), eq(terms.origin, "owner")))
    .limit(1);
  if (!row) throw new Error(`O termo ${version} não é uma versão do dono.`);
  await tx
    .insert(appSettings)
    .values({ key: termSettingKey(kind), value: version })
    .onDuplicateKeyUpdate({ set: { value: version } });
}
