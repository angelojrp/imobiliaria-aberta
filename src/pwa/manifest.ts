import { createHash } from "node:crypto";
import { encodePng, type LOGO_VARIANTS } from "../media/variants.js";
import { contrastColor, type SiteIdentity } from "../site/settings.js";
import { initialIcon, initialOf } from "./initial.js";

/**
 * Painel instalável (#233, ADR-021): manifesto, ícones e service worker. Só o
 * painel oferece instalação; as páginas públicas não ligam o manifesto.
 */

/** Endereços públicos (sem sessão): o navegador busca o manifesto e os ícones sem cookie. */
export const APP_BASE = "/aplicativo";
export const MANIFEST_PATH = `${APP_BASE}/manifesto.webmanifest`;
export const SERVICE_WORKER_PATH = `${APP_BASE}/sw.js`;

/** Onde o aplicativo abre. */
export const START_URL = "/painel";

/**
 * Escopo do aplicativo e do service worker: a raiz, o único caminho que contém
 * /painel e /entrar (o login não sai do aplicativo). O service worker só
 * responde às navegações desses dois caminhos (assets/painel-sw.js).
 */
export const APP_SCOPE = "/";

/** Fundo da tela de abertura: o --bg do CSS base. */
const SPLASH_BACKGROUND = "#f7f5f1";

/** Ícones do aplicativo: nome no endereço, variante do logotipo, lado e uso. */
export const APP_ICONS = {
  "180": { variant: "i180", size: 180, purpose: "any", height: 0.5 },
  "192": { variant: "i192", size: 192, purpose: "any", height: 0.5 },
  "512": { variant: "i512", size: 512, purpose: "any", height: 0.5 },
  // Dentro da área segura do ícone recortado (círculo de 80 % do lado).
  "mascara-512": { variant: "m512", size: 512, purpose: "maskable", height: 0.4 },
} as const satisfies Record<
  string,
  {
    variant: keyof typeof LOGO_VARIANTS;
    size: number;
    purpose: "any" | "maskable";
    /** Altura da inicial, em fração do lado. */
    height: number;
  }
>;
export type AppIconName = keyof typeof APP_ICONS;
export const APP_ICON_NAMES = Object.keys(APP_ICONS) as AppIconName[];

/** Ícone do iPhone (apple-touch-icon), que não lê os ícones do manifesto. */
export const TOUCH_ICON: AppIconName = "180";

/**
 * Versão dos ícones: muda quando muda o que eles mostram (o logotipo, ou a
 * inicial e a cor). Vai no endereço (?v=) para o aparelho buscar o ícone novo.
 */
export function iconVersion(identity: SiteIdentity): string {
  const source = identity.logo
    ? `logo:${identity.logo.key}`
    : `inicial:${initialOf(identity.name) ?? ""}:${identity.color}`;
  return createHash("sha256").update(source).digest("hex").slice(0, 12);
}

export function iconUrl(identity: SiteIdentity, name: AppIconName): string {
  return `${APP_BASE}/icone-${name}.png?v=${iconVersion(identity)}`;
}

/** Manifesto do aplicativo (Web App Manifest), com o nome e a cor do site. */
export function webManifest(identity: SiteIdentity) {
  return {
    id: START_URL,
    name: identity.name,
    short_name: identity.name,
    description: `Painel de ${identity.name}`,
    lang: "pt-BR",
    dir: "ltr",
    start_url: START_URL,
    scope: APP_SCOPE,
    // Sem a barra do navegador; a barra de status do aparelho continua visível.
    display: "standalone",
    background_color: SPLASH_BACKGROUND,
    theme_color: identity.color,
    icons: APP_ICON_NAMES.filter((name) => name !== TOUCH_ICON).map((name) => ({
      src: iconUrl(identity, name),
      sizes: `${APP_ICONS[name].size}x${APP_ICONS[name].size}`,
      type: "image/png",
      purpose: APP_ICONS[name].purpose,
    })),
  };
}

/** Ícones da inicial já desenhados, pela versão e pelo nome (poucos: um site, quatro tamanhos). */
const drawn = new Map<string, Buffer>();
const DRAWN_MAX = 16;

/** Ícone com a inicial do nome sobre a cor do site, em PNG. */
export function initialIconPng(identity: SiteIdentity, name: AppIconName): Buffer {
  const initial = initialOf(identity.name);
  const key = `${initial ?? ""}|${identity.color}|${name}`;
  const cached = drawn.get(key);
  if (cached) return cached;
  const icon = APP_ICONS[name];
  const png = encodePng(
    initialIcon(initial, {
      size: icon.size,
      height: icon.height,
      background: identity.color,
      ink: contrastColor(identity.color),
    }),
  );
  if (drawn.size >= DRAWN_MAX) drawn.clear();
  drawn.set(key, png);
  return png;
}
