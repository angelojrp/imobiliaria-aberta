import { and, asc, eq, inArray } from "drizzle-orm";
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
import { withNewSections } from "./page.js";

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

/**
 * Chave de app_settings com o que aconteceu na última troca do termo: a versão
 * anterior e até que texto inicial o dono já olhou. Vale só para a versão que
 * ela cita; sem ela, usa-se a versão de base gravada com o texto.
 */
const termChangeKey = (kind: TermKind) => `terms.${kind}.change`;

interface TermChange {
  /** Versão que entrou em vigor. */
  version: string;
  /** Versão que valia antes dela. */
  previous: string | null;
  /** Texto inicial mostrado quando o dono publicou: as seções dele já estão no texto. */
  base: string | null;
  /** Texto inicial mais novo que o dono marcou como comparado, sem trocar o dele. */
  compared: string | null;
}

function parseChange(value: string | undefined): TermChange | null {
  if (value === undefined) return null;
  try {
    const raw = JSON.parse(value) as Record<string, unknown>;
    const text = (item: unknown) => (typeof item === "string" ? item : null);
    const version = text(raw.version);
    if (version === null) return null;
    return {
      version,
      previous: text(raw.previous),
      base: text(raw.base),
      compared: text(raw.compared),
    };
  } catch {
    return null;
  }
}

/** Uma versão guardada, como foi publicada. */
export interface StoredTerm extends TermVersion {
  baseVersion: string | null;
  publishedAt: Date;
}

/** Tudo o que se sabe de um termo: a versão em vigor, as outras e o que falta comparar. */
export interface TermState {
  kind: TermKind;
  current: StoredTerm;
  /** O texto que o site mostra: o da versão em vigor, com as seções novas do projeto no fim. */
  shown: string;
  /** Versão que valia antes da atual; null se não houve outra. */
  previous: StoredTerm | null;
  /** Texto inicial mais novo do projeto. */
  latest: StoredTerm;
  /** Texto inicial de onde o do dono partiu; null na versão do projeto ou sem registro. */
  base: StoredTerm | null;
  /** O dono editou, e o projeto trouxe depois um texto inicial que ele não comparou. */
  outdated: boolean;
  /** Todas as versões, da mais nova à mais antiga. */
  versions: StoredTerm[];
}

export async function readTerm(db: Reader, kind: TermKind): Promise<TermState> {
  const settings = await db
    .select({ key: appSettings.key, value: appSettings.value })
    .from(appSettings)
    .where(inArray(appSettings.key, [termSettingKey(kind), termChangeKey(kind)]));
  const setting = (key: string) => settings.find((row) => row.key === key)?.value;
  const rows = await db
    .select({
      version: terms.version,
      origin: terms.origin,
      text: terms.body,
      baseVersion: terms.baseVersion,
      publishedAt: terms.publishedAt,
    })
    .from(terms)
    .where(eq(terms.kind, kind));
  const number = (row: Pick<StoredTerm, "origin" | "version">) =>
    versionNumber(kind, row.origin, row.version);
  const versions = rows
    .map((row): StoredTerm => ({ kind, ...row }))
    .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime() || number(b) - number(a));
  const project = versions
    .filter((row) => row.origin === "project")
    .sort((a, b) => number(b) - number(a));
  const [latest] = project;
  if (!latest) throw new Error(`Termo ${kind} sem nenhuma versão no banco: rode as migrações.`);
  const find = (version: string | null | undefined) =>
    versions.find((row) => row.version === version) ?? null;
  const chosen = find(setting(termSettingKey(kind)));
  const current = chosen?.origin === "owner" ? chosen : latest;
  const stored = parseChange(setting(termChangeKey(kind)));
  const change = stored?.version === current.version ? stored : null;
  const owned = current.origin === "owner";
  const base = owned ? find(change?.base ?? current.baseVersion) : null;
  // O texto inicial que o dono já viu; um termo importado pode citar um que não existe aqui.
  const seen = [change?.base ?? current.baseVersion, change?.compared].map((version) =>
    version ? versionNumber(kind, "project", version) : 0,
  );
  const outdated = owned && number(latest) > Math.max(...seen);
  const isPage = TERMS[kind].format === "page";
  return {
    kind,
    current,
    shown: isPage && base ? withNewSections(current.text, base.text, latest.text) : current.text,
    previous:
      find(change?.previous) ?? (owned ? base : (project.find((row) => row !== latest) ?? null)),
    latest,
    base,
    outdated,
    versions,
  };
}

/**
 * O que o site mostraria se `text` fosse publicado por quem tinha o texto
 * inicial `base` à vista: as seções que o projeto trouxe depois dele continuam
 * no fim da página.
 */
export function textIfPublished(state: TermState, text: string, base: string): string {
  if (TERMS[state.kind].format !== "page") return text;
  const seen = state.versions.find((row) => row.origin === "project" && row.version === base);
  return seen ? withNewSections(text, seen.text, state.latest.text) : text;
}

/**
 * O texto com que o campo de edição abre: o que o site mostra ou, a partir de
 * outra versão, o dela com as seções que o projeto trouxe depois. Quem publica
 * vê essas seções, então o texto inicial mais novo passa a ser a base.
 */
export function textToEdit(state: TermState, from: StoredTerm = state.current): string {
  if (from.version === state.current.version) return state.shown;
  const base = from.origin === "project" ? from.version : from.baseVersion;
  return base === null ? from.text : textIfPublished(state, from.text, base);
}

/** Versão em vigor de um termo, com o texto que o site mostra. Toda tela que mostra um termo lê por aqui. */
export async function termInForce(db: Reader, kind: TermKind): Promise<TermVersion> {
  const { current, shown } = await readTerm(db, kind);
  return { kind, version: current.version, origin: current.origin, text: shown };
}

/**
 * Texto exato que a pessoa aceitou: a versão gravada no registro, com o prazo
 * gravado nele. null se a versão não está guardada.
 */
export async function acceptedText(
  db: Reader,
  kind: ConsentKind,
  version: string,
  months: number,
): Promise<string | null> {
  const [row] = await db
    .select({ text: terms.body })
    .from(terms)
    .where(and(eq(terms.kind, kind), eq(terms.version, version)))
    .limit(1);
  return row ? fillConsent(row.text, months) : null;
}

/**
 * Todas as versões guardadas, da mais antiga à mais nova de cada tipo, para a
 * exportação. A em vigor leva a base que vale (`TermState.base`), que muda sem
 * versão nova quando o dono republica um texto antigo: é ela que diz que seções
 * o site acrescenta.
 */
export async function listTermVersions(db: Reader) {
  const rows = await db.select().from(terms).orderBy(asc(terms.kind), asc(terms.publishedAt));
  const states = new Map<TermKind, TermState>();
  for (const { kind } of rows) {
    if (!states.has(kind)) states.set(kind, await readTerm(db, kind));
  }
  return rows.map(({ body, ...row }) => {
    const state = states.get(row.kind);
    const inForce = state?.current.version === row.version;
    return {
      ...row,
      text: body,
      baseVersion: (inForce ? state.base?.version : null) ?? row.baseVersion,
      inForce,
    };
  });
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

/**
 * Vem antes da leitura, como lockIntake: duas publicações ao mesmo tempo esperam
 * uma pela outra, em vez de caírem em deadlock no FOR UPDATE.
 */
async function lockTerms(tx: Transaction): Promise<void> {
  await tx
    .insert(appSettings)
    .values({ key: TERMS_LOCK_KEY, value: "1" })
    .onDuplicateKeyUpdate({ set: { value: "1" } });
}

async function writeSetting(tx: Pick<Database, "insert">, key: string, value: string) {
  await tx.insert(appSettings).values({ key, value }).onDuplicateKeyUpdate({ set: { value } });
}

const writeChange = (tx: Pick<Database, "insert">, kind: TermKind, change: TermChange) =>
  writeSetting(tx, termChangeKey(kind), JSON.stringify(change));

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
  await lockTerms(tx);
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

/**
 * Põe em vigor uma versão do dono e guarda a que valia antes. `base` é o texto
 * inicial que ele tinha à vista ao publicar, aqui ou no site de origem do pacote
 * importado; sem ele, vale o que a versão cita.
 */
export async function putTermInForce(
  tx: Pick<Database, "select" | "insert">,
  kind: TermKind,
  version: string,
  base: string | null = null,
): Promise<void> {
  const { current, previous, versions } = await readTerm(tx, kind);
  if (!versions.some((row) => row.origin === "owner" && row.version === version)) {
    throw new Error(`O termo ${version} não é uma versão do dono.`);
  }
  const before = current.version === version ? previous : current;
  await writeSetting(tx, termSettingKey(kind), version);
  await writeChange(tx, kind, {
    version,
    previous: before?.version ?? null,
    base,
    compared: null,
  });
}

/** Texto inicial citado pelo formulário, se existe: o que o dono tinha à vista. */
const projectVersion = (state: TermState, version: string): string | null =>
  state.versions.find((row) => row.origin === "project" && row.version === version)?.version ??
  null;

/**
 * Publica o texto do dono (#484): guarda a versão e a põe em vigor. O texto já
 * passou por cleanTermText e termTextError. O mesmo texto que já vale não cria
 * versão, só conta como comparado com `base`.
 */
export async function publishTerm(
  db: Database,
  kind: TermKind,
  { text, base, userId, now }: { text: string; base: string; userId: string; now: Date },
): Promise<"published" | "unchanged"> {
  return db.transaction(async (tx) => {
    await lockTerms(tx);
    const state = await readTerm(tx, kind);
    const { current, shown, previous } = state;
    const seen = projectVersion(state, base);
    if (text === current.text && text === shown) {
      if (current.origin === "owner" && seen) {
        await writeChange(tx, kind, {
          version: current.version,
          previous: previous?.version ?? null,
          base: seen,
          compared: null,
        });
      }
      return "unchanged";
    }
    const { version } = await addOwnerTerm(tx, kind, {
      text,
      baseVersion: seen,
      publishedAt: now,
      publishedByUserId: userId,
    });
    await putTermInForce(tx, kind, version, seen);
    return "published";
  });
}

/** O dono comparou o texto inicial `compared` e mantém o dele: a pendência some. */
export async function keepOwnerTerm(
  db: Database,
  kind: TermKind,
  compared: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockTerms(tx);
    const state = await readTerm(tx, kind);
    const seen = projectVersion(state, compared);
    if (state.current.origin !== "owner" || !seen) return false;
    await writeChange(tx, kind, {
      version: state.current.version,
      previous: state.previous?.version ?? null,
      base: state.base?.version ?? null,
      compared: seen,
    });
    return true;
  });
}

/** "Voltar ao texto inicial": o termo volta a seguir o projeto. Nenhuma versão é apagada. */
export async function restoreProjectTerm(db: Database, kind: TermKind): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockTerms(tx);
    const { current, latest } = await readTerm(tx, kind);
    if (current.origin !== "owner") return false;
    await tx.delete(appSettings).where(eq(appSettings.key, termSettingKey(kind)));
    await writeChange(tx, kind, {
      version: latest.version,
      previous: current.version,
      base: null,
      compared: null,
    });
    return true;
  });
}
