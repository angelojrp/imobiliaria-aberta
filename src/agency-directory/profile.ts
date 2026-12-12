import { Value } from "typebox/value";
import { cityIndex, matchLegacyCity } from "../catalog/places.js";
import type { Database } from "../db/client.js";
import type { SiteIdentity } from "../site/settings.js";
import { AgencyProfile, DIRECTORY_VERSION } from "./contract.js";

/** O que falta para o site poder aparecer na lista. */
export type MissingData = "site" | "name" | "creci" | "cities";

export interface AgencyDraft {
  /** O documento que o site publica; null se faltar um dado obrigatório. */
  profile: AgencyProfile | null;
  missing: MissingData[];
  /** Cidades da identidade sem município na lista do IBGE: ficam de fora. */
  unmatchedCities: string[];
}

/**
 * Monta, da identidade do site, o documento da lista (ADR-025 §3). É a única
 * função que o monta: o endereço público e a prévia do aceite usam a mesma.
 * Cada campo é copiado um a um; nada da identidade passa por espalhamento, para
 * um dado novo nunca entrar no documento sem querer.
 */
export async function buildAgencyProfile(
  db: Database,
  identity: SiteIdentity,
  siteOrigin: string,
): Promise<AgencyDraft> {
  const index = await cityIndex(db);
  const cities = new Map<number, AgencyProfile["cities"][number]>();
  const unmatchedCities: string[] = [];
  for (const text of identity.cities) {
    const city = matchLegacyCity(text, index, identity.defaultState);
    if (!city) {
      unmatchedCities.push(text);
      continue;
    }
    cities.set(city.ibgeCode, {
      ibgeCode: city.ibgeCode,
      name: city.name,
      state: city.stateCode as AgencyProfile["cities"][number]["state"],
    });
  }
  // Antes da instalação, o nome é o SITE_NAME da configuração, e não o da imobiliária.
  const name = identity.configured ? identity.name.replace(/\s+/g, " ").trim() : "";
  const creci = identity.creci ?? "";

  const missing: MissingData[] = [];
  if (!Value.Check(AgencyProfile.properties.site, siteOrigin)) missing.push("site");
  if (!Value.Check(AgencyProfile.properties.name, name)) missing.push("name");
  if (!Value.Check(AgencyProfile.properties.creci, creci)) missing.push("creci");
  if (cities.size === 0) missing.push("cities");

  const profile: AgencyProfile = {
    version: DIRECTORY_VERSION,
    site: siteOrigin,
    name,
    creci,
    cities: [...cities.values()],
  };
  // A conferência do documento inteiro é a última barreira: fora do contrato, não sai.
  const valid = missing.length === 0 && Value.Check(AgencyProfile, profile);
  return { profile: valid ? profile : null, missing, unmatchedCities };
}
