import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";

/**
 * Aceite do dono para aparecer na lista pública de imobiliárias (ADR-025 §2).
 * Fica em app_settings, fora da exportação: o site que recebe uma importação
 * decide por conta própria.
 *
 * Sem linha = desligado. O aceite vale só para a versão do texto e para as duas
 * origens com que foi dado (a do site e a do serviço da lista).
 */
export const DIRECTORY_CONSENT_KEY = "agency_directory.consent";

/** Mudou o texto, muda a versão, e o aceite anterior deixa de valer. */
export const DIRECTORY_CONSENT_VERSION = "agency-directory-v1";
export const DIRECTORY_CONSENT_TEXT =
  "Autorizo a publicação do nome, do CRECI, das cidades de atuação e do endereço deste site na lista pública de imobiliárias. Posso sair quando quiser, e os dados são apagados da lista em até 24 horas.";

/** Os dois endereços para os quais o aceite vale. */
export interface DirectoryOrigins {
  /** Origem do site (BASE_URL). */
  site: string;
  /** Origem do serviço da lista (AGENCY_DIRECTORY_URL). */
  service: string;
}

export interface DirectoryConsent extends DirectoryOrigins {
  version: string;
  acceptedAt: string;
  /** Id do dono que aceitou. */
  acceptedBy: string;
}

/** As origens em uso; null com AGENCY_DIRECTORY_URL vazia (lista desligada). */
export function directoryOrigins(baseUrl: string, serviceUrl: string): DirectoryOrigins | null {
  if (serviceUrl === "") return null;
  return { site: new URL(baseUrl).origin, service: new URL(serviceUrl).origin };
}

/** Lê o aceite; um valor fora da forma vale como desligado. */
export async function readDirectoryConsent(db: Database): Promise<DirectoryConsent | null> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, DIRECTORY_CONSENT_KEY));
  if (!row) return null;
  try {
    const { version, acceptedAt, acceptedBy, site, service } = JSON.parse(
      row.value,
    ) as Partial<DirectoryConsent>;
    if (
      typeof version === "string" &&
      typeof acceptedAt === "string" &&
      typeof acceptedBy === "string" &&
      typeof site === "string" &&
      typeof service === "string"
    ) {
      return { version, acceptedAt, acceptedBy, site, service };
    }
  } catch {
    // Valor corrompido: desligado.
  }
  return null;
}

/** O aceite vale para o texto atual e para estes endereços. */
export function consentCovers(
  consent: DirectoryConsent | null,
  origins: DirectoryOrigins,
): boolean {
  return (
    consent !== null &&
    consent.version === DIRECTORY_CONSENT_VERSION &&
    consent.site === origins.site &&
    consent.service === origins.service
  );
}

/** Grava o aceite. Quem chama confere que é o dono. */
export async function saveDirectoryConsent(
  db: Pick<Database, "insert">,
  { site, service }: DirectoryOrigins,
  acceptedBy: string,
  now: Date,
): Promise<void> {
  const consent: DirectoryConsent = {
    version: DIRECTORY_CONSENT_VERSION,
    acceptedAt: now.toISOString(),
    acceptedBy,
    site,
    service,
  };
  const value = JSON.stringify(consent);
  await db
    .insert(appSettings)
    .values({ key: DIRECTORY_CONSENT_KEY, value })
    .onDuplicateKeyUpdate({ set: { value } });
}

/** Desliga: o endereço público do site passa a responder 404 na hora. Diz se havia aceite. */
export async function removeDirectoryConsent(db: Pick<Database, "delete">): Promise<boolean> {
  const [result] = await db.delete(appSettings).where(eq(appSettings.key, DIRECTORY_CONSENT_KEY));
  return result.affectedRows > 0;
}
