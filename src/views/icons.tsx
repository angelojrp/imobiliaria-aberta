import { assetUrl } from "../routes/assets.js";

/** Ícones do sprite assets/icones.svg (um <symbol> por nome). */
export const ICON_NAMES = [
  "menu",
  "search",
  "pin",
  "bed",
  "bath",
  "car",
  "area",
  "land",
  "house",
  "building",
  "store",
  "tree",
  "photo",
  "chat",
  "phone",
  "mail",
  "clock",
  "calendar",
  "map",
  "share",
  "external",
  "download",
  "up",
  "down",
  "chevron-left",
  "chevron-right",
  "chevron-down",
  "refresh",
  "close",
  "plus",
  "edit",
  "trash",
  "eye",
  "eye-off",
  "check",
  "check-circle",
  "x-circle",
  "alert",
  "info",
  "shield",
  "logout",
  "list",
  "chart",
  "tag",
  "palette",
  "settings",
  "user",
  "users",
  "star",
  "instagram",
  "facebook",
  "youtube",
  "play",
] as const;
export type IconName = (typeof ICON_NAMES)[number];

export type IconSize = 16 | 18 | 20 | 24 | 28;

/**
 * Ícone decorativo do sprite, na cor do texto. Para um botão só de ícone, dê
 * aria-label ao botão: o ícone é sempre escondido dos leitores de tela.
 */
export function Icon({ name, size = 20 }: { name: IconName; size?: IconSize }): JSX.Element {
  const cls = size === 20 ? "i" : `i i-${size}`;
  return (
    <svg class={cls} aria-hidden="true" focusable="false">
      <use href={`${assetUrl("/assets/icones.svg")}#${name}`} />
    </svg>
  );
}
