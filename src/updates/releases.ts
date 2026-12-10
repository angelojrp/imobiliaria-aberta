import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";

/**
 * Versão instalada: o campo version do package.json, que fica na raiz da
 * aplicação (um nível acima de src/ e de dist/). Lido uma vez, sem await.
 */
export const INSTALLED_VERSION = readInstalledVersion();

function readInstalledVersion(): string {
  try {
    const raw = readFileSync(new URL("../../package.json", import.meta.url), "utf8");
    const version = (JSON.parse(raw) as { version?: unknown }).version;
    return typeof version === "string" ? version : "desconhecida";
  } catch {
    return "desconhecida";
  }
}

/** Versão no formato X.Y.Z, com "v" opcional na frente. Pré-releases são recusadas. */
const VERSION_REGEX = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;

type Triple = [number, number, number];

export function parseVersion(value: string): Triple | null {
  const match = VERSION_REGEX.exec(value.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Negativo se a < b, zero se iguais, positivo se a > b. */
export function compareVersions(a: Triple, b: Triple): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

const formatVersion = (v: Triple) => v.join(".");

/** Versão publicada, já validada. */
export interface Release {
  /** X.Y.Z, sem o "v". */
  version: string;
  /** Página https das notas da versão. */
  url: string;
  /** As notas têm um título "Segurança": a versão corrige falha de segurança. */
  security: boolean;
}

/** Notas com um título Markdown "Segurança" (qualquer nível) marcam correção de segurança. */
const SECURITY_HEADING = /^#{1,6}[ \t]+Segurança\b/imu;

/** Máximo de versões guardadas do resultado da consulta. */
const MAX_RELEASES = 20;

/**
 * Converte a resposta da consulta (lista de releases, no formato da API pública
 * do repositório) em versões válidas. Ignora rascunhos, pré-releases, tags fora
 * do formato vX.Y.Z e páginas que não sejam https.
 */
export function parseReleases(payload: unknown): Release[] {
  if (!Array.isArray(payload)) throw new Error("Resposta não é uma lista de versões.");
  const releases: Release[] = [];
  for (const item of payload) {
    if (typeof item !== "object" || item === null) continue;
    const entry = item as Record<string, unknown>;
    if (entry.draft === true || entry.prerelease === true) continue;
    if (typeof entry.tag_name !== "string" || typeof entry.html_url !== "string") continue;
    const version = parseVersion(entry.tag_name);
    const url = httpsUrl(entry.html_url);
    if (!version || !url) continue;
    const body = typeof entry.body === "string" ? entry.body : "";
    releases.push({
      version: formatVersion(version),
      url,
      security: SECURITY_HEADING.test(body),
    });
    if (releases.length >= MAX_RELEASES) break;
  }
  return releases;
}

/**
 * Endereço https normalizado (aspas e sinais de menor/maior viram %xx), ou null.
 * O link vai para o painel do dono, então só https e sem usuário/senha.
 */
function httpsUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Situação das atualizações mostrada no painel. */
export interface UpdateStatus {
  installed: string;
  /** Versões mais novas que a instalada, da mais nova para a mais antiga. */
  newer: Release[];
  /** Alguma versão mais nova corrige falha de segurança. */
  security: boolean;
  /** Última consulta (com ou sem sucesso); undefined se nunca consultou ou está desligada. */
  checkedAt: Date | undefined;
  /** A última consulta falhou. */
  failed: boolean;
  /** Consulta desligada (UPDATE_CHECK_URL vazio). */
  disabled: boolean;
}

/** Resultado guardado em app_settings, para sobreviver à suspensão do processo. */
interface StoredCheck {
  checkedAt: string;
  ok: boolean;
  releases: Release[];
}

export const UPDATE_CHECK_KEY = "updates.check";

/** Intervalo entre consultas bem-sucedidas e depois de uma falha. */
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const RETRY_INTERVAL_MS = 60 * 60 * 1000;
/** Tempo máximo de espera pela resposta, para não segurar o painel. */
export const CHECK_TIMEOUT_MS = 3000;
/** Tamanho máximo da resposta aceita. */
const MAX_RESPONSE_BYTES = 1024 * 1024;

export interface UpdateCheckerOptions {
  db: Database;
  /** Endereço da lista de versões; vazio desliga a consulta. */
  url: string;
  log: FastifyBaseLogger;
  installed?: string;
  fetch?: typeof fetch;
  now?: () => Date;
}

export interface UpdateChecker {
  /** Consulta a lista se o resultado guardado venceu e devolve a situação. */
  status(): Promise<UpdateStatus>;
}

export function createUpdateChecker(options: UpdateCheckerOptions): UpdateChecker {
  const {
    db,
    url,
    log,
    installed = INSTALLED_VERSION,
    fetch: fetchFn = fetch,
    now = () => new Date(),
  } = options;
  const installedVersion = parseVersion(installed);
  // Uma consulta por vez: dois acessos simultâneos ao painel esperam a mesma.
  let inFlight: Promise<StoredCheck> | undefined;

  async function readStored(): Promise<StoredCheck | undefined> {
    const [row] = await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, UPDATE_CHECK_KEY));
    if (!row) return undefined;
    try {
      const parsed = JSON.parse(row.value) as StoredCheck;
      if (typeof parsed.checkedAt !== "string" || !Array.isArray(parsed.releases)) return undefined;
      // Revalida o que está no banco antes de virar link no painel.
      const releases = parsed.releases.filter(
        (release) =>
          typeof release.version === "string" &&
          parseVersion(release.version) !== null &&
          typeof release.url === "string" &&
          httpsUrl(release.url) === release.url &&
          typeof release.security === "boolean",
      );
      return { checkedAt: parsed.checkedAt, ok: parsed.ok === true, releases };
    } catch {
      return undefined;
    }
  }

  async function fetchReleases(): Promise<Release[]> {
    const response = await fetchFn(url, {
      headers: {
        accept: "application/vnd.github+json, application/json",
        "user-agent": `imobiliaria-aberta/${installed}`,
      },
      redirect: "error",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Consulta de versões respondeu ${response.status}.`);
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) throw new Error("Resposta de versões grande demais.");
    return parseReleases(JSON.parse(text));
  }

  async function refresh(previous: StoredCheck | undefined): Promise<StoredCheck> {
    let stored: StoredCheck;
    try {
      stored = { checkedAt: now().toISOString(), ok: true, releases: await fetchReleases() };
    } catch (error) {
      log.warn({ err: error }, "Não foi possível consultar as versões publicadas.");
      // Mantém as versões já conhecidas: o aviso não some porque a consulta falhou.
      stored = { checkedAt: now().toISOString(), ok: false, releases: previous?.releases ?? [] };
    }
    const value = JSON.stringify(stored);
    await db
      .insert(appSettings)
      .values({ key: UPDATE_CHECK_KEY, value })
      .onDuplicateKeyUpdate({ set: { value } });
    return stored;
  }

  function isStale(stored: StoredCheck): boolean {
    const age = now().getTime() - new Date(stored.checkedAt).getTime();
    if (!Number.isFinite(age) || age < 0) return true;
    return age >= (stored.ok ? CHECK_INTERVAL_MS : RETRY_INTERVAL_MS);
  }

  return {
    async status() {
      const base = { installed, newer: [], security: false, checkedAt: undefined, failed: false };
      if (url === "") return { ...base, disabled: true };
      let stored = await readStored();
      if (!stored || isStale(stored)) {
        inFlight ??= refresh(stored).finally(() => {
          inFlight = undefined;
        });
        stored = await inFlight;
      }
      const newer = installedVersion
        ? stored.releases
            .filter((release) => {
              const version = parseVersion(release.version);
              return version !== null && compareVersions(version, installedVersion) > 0;
            })
            .sort((a, b) => {
              const va = parseVersion(a.version) as Triple;
              const vb = parseVersion(b.version) as Triple;
              return compareVersions(vb, va);
            })
        : [];
      return {
        ...base,
        newer,
        security: newer.some((release) => release.security),
        checkedAt: new Date(stored.checkedAt),
        failed: !stored.ok,
        disabled: false,
      };
    },
  };
}

/**
 * Endereço do assistente de atualização, com o domínio do site e a versão
 * instalada na URL (`?atualizar&dominio=…&de=vX.Y.Z`). Nenhum outro dado vai
 * junto. Devolve null com o assistente desligado (URL vazia) ou quando o
 * domínio ou a versão não são válidos.
 */
export function updateWizardLink(
  wizardUrl: string,
  baseUrl: string,
  installed: string,
): string | null {
  if (!wizardUrl || !parseVersion(installed)) return null;
  let domain: string;
  try {
    domain = new URL(baseUrl).hostname;
    const target = new URL(wizardUrl);
    if (target.protocol !== "https:" || !domain) return null;
    return `${target.origin}${target.pathname}?atualizar&dominio=${encodeURIComponent(domain)}&de=v${installed.trim().replace(/^v/, "")}`;
  } catch {
    return null;
  }
}
