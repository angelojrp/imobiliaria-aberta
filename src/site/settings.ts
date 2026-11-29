import { inArray } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";

/** Cor inicial sugerida no instalador e usada antes da instalação. */
export const DEFAULT_COLOR = "#1f5f8b";

/** Cor em hexadecimal com seis dígitos (#rrggbb): o único formato aceito. */
export const COLOR_PATTERN = "^#[0-9a-fA-F]{6}$";
const COLOR_REGEX = new RegExp(COLOR_PATTERN);

/** Chaves da identidade do site na tabela app_settings. */
export const SITE_KEYS = {
  name: "site.name",
  city: "site.city",
  color: "site.color",
} as const;

/** Identidade do site exibida nas páginas. */
export interface SiteIdentity {
  /** Nome comercial; antes da instalação, o SITE_NAME da configuração. */
  name: string;
  /** Cidade de atuação, se informada. */
  city: string | undefined;
  /** Cor principal, sempre no formato #rrggbb. */
  color: string;
  /** true depois que o instalador gravou a identidade. */
  configured: boolean;
}

export function isValidColor(value: string): boolean {
  return COLOR_REGEX.test(value);
}

/** Linhas de app_settings para a identidade informada no instalador. */
export function identityRows(identity: { name: string; city: string; color: string }) {
  return [
    { key: SITE_KEYS.name, value: identity.name.trim() },
    { key: SITE_KEYS.city, value: identity.city.trim() },
    { key: SITE_KEYS.color, value: identity.color.toLowerCase() },
  ];
}

/** Lê a identidade do site no banco, com o nome padrão para o que faltar. */
export async function loadSiteIdentity(db: Database, defaultName: string): Promise<SiteIdentity> {
  const rows = await db
    .select({ key: appSettings.key, value: appSettings.value })
    .from(appSettings)
    .where(inArray(appSettings.key, Object.values(SITE_KEYS)));
  const value = (key: string) => rows.find((row) => row.key === key)?.value || undefined;
  const name = value(SITE_KEYS.name);
  const color = value(SITE_KEYS.color);
  return {
    name: name ?? defaultName,
    city: value(SITE_KEYS.city),
    // Validada de novo na leitura: a cor vai para uma folha de estilo.
    color: color && isValidColor(color) ? color.toLowerCase() : DEFAULT_COLOR,
    configured: name !== undefined,
  };
}

/** Acesso à identidade do site para as rotas. */
export interface SiteSettings {
  identity(): Promise<SiteIdentity>;
}

export function createSiteSettings(db: Database, defaultName: string): SiteSettings {
  return { identity: () => loadSiteIdentity(db, defaultName) };
}

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** Cor do texto (branco ou quase preto) com mais contraste sobre a cor informada. */
export function contrastColor(hex: string): string {
  const dark = "#111111";
  const light = luminance(hex);
  const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return ratio(light, 1) >= ratio(light, luminance(dark)) ? "#ffffff" : dark;
}
