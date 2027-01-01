import type { PhotoFocus } from "../catalog/model.js";
import type { ImageFormat } from "../media/images.js";
import {
  LOGO_VARIANTS,
  type PHOTO_VARIANTS,
  PHOTO_WIDTHS,
  PORTRAIT_VARIANTS,
  variantKey,
  variantSize,
} from "../media/variants.js";

// O @kitajs/html não declara o atributo sizes de <img>.
declare global {
  namespace JSX {
    interface HtmlImageTag {
      sizes?: undefined | string;
    }
  }
}

/**
 * Endereços das versões reduzidas para as páginas (ADR-008 §8). Os nomes das
 * variantes vêm de src/media/variants.ts; a variante é gerada na primeira vez
 * que o navegador a pede.
 */

interface Original {
  storageKey: string;
  width: number;
  height: number;
}

const uuidOf = (key: string) => key.slice(0, key.indexOf("."));

/** Endereço de uma variante de foto do imóvel, sob o prefixo da rota (/fotos ou o do painel). */
export function photoVariantUrl(
  prefix: string,
  photo: Original,
  name: keyof typeof PHOTO_VARIANTS,
) {
  return `${prefix}/${uuidOf(photo.storageKey)}-${name}.jpg`;
}

export interface ResponsiveImage {
  src: string;
  srcset: string;
  width: string;
  height: string;
}

/**
 * src, srcset e dimensões de uma foto. Só lista larguras distintas: uma foto
 * de 1000 px tem as variantes 480, 800 e 1000 (a de 1200 não amplia).
 * `width` é a largura de exibição esperada, para o src e os atributos.
 */
export function responsivePhoto(prefix: string, photo: Original, width = 800): ResponsiveImage {
  const seen = new Set<number>();
  const entries: { url: string; width: number }[] = [];
  for (const target of PHOTO_WIDTHS) {
    const actual = Math.min(target, photo.width);
    if (seen.has(actual)) continue;
    seen.add(actual);
    entries.push({ url: photoVariantUrl(prefix, photo, String(target) as "480"), width: actual });
  }
  const src = entries.find((entry) => entry.width >= width) ?? entries[entries.length - 1];
  const height = Math.max(1, Math.round((width * photo.height) / photo.width));
  return {
    src: src?.url ?? "",
    srcset: entries.map((entry) => `${entry.url} ${entry.width}w`).join(", "),
    width: String(width),
    height: String(height),
  };
}

/**
 * Classe do <img> cortado por object-fit: cover, conforme a parte à vista
 * escolhida no painel (#615). O centro é o padrão do CSS e não leva classe.
 */
export const focusClass = (focus: PhotoFocus | undefined): string | undefined =>
  focus === "top" || focus === "bottom" ? `focus-${focus}` : undefined;

/** Imagem de compartilhamento (Open Graph) de uma foto, 1200 × 630. */
export function photoOgUrl(prefix: string, photo: Original): string {
  return photoVariantUrl(prefix, photo, "og");
}

interface SiteImageLike {
  key: string;
  format: ImageFormat;
  width: number;
  height: number;
}

/** Logotipo com 128 px de altura e as dimensões de exibição para a altura pedida. */
export function logoImage(prefix: string, image: SiteImageLike, displayHeight: number) {
  const spec = LOGO_VARIANTS.h128;
  const size = variantSize(spec, image.width, image.height);
  return {
    src: `${prefix}/${variantKey(image.key, "h128", spec, image.format)}`,
    width: String(Math.max(1, Math.round((displayHeight * size.width) / size.height))),
    height: String(displayHeight),
  };
}

/** Retrato quadrado: 400 px, com o de 800 px para telas densas. */
export function portraitImage(prefix: string, image: SiteImageLike, displaySize: number) {
  const url = (name: keyof typeof PORTRAIT_VARIANTS) =>
    `${prefix}/${variantKey(image.key, name, PORTRAIT_VARIANTS[name], image.format)}`;
  const small = variantSize(PORTRAIT_VARIANTS["400"], image.width, image.height).width;
  const large = variantSize(PORTRAIT_VARIANTS["800"], image.width, image.height).width;
  return {
    src: url("400"),
    srcset:
      large > small
        ? `${url("400")} ${small}w, ${url("800")} ${large}w`
        : `${url("400")} ${small}w`,
    width: String(displaySize),
    height: String(displaySize),
  };
}
