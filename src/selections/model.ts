import { Type } from "typebox";
import type { FieldErrors, FormValues } from "../catalog/forms.js";

/**
 * Seleção de imóveis enviada ao cliente por link (#493): vocabulário, limites
 * e formulário. A seleção não guarda o cliente nem a demanda de onde partiu.
 */

/** Endereço da página pública; a chave vai na querystring, que o log descarta. */
export const SELECTION_PATH = "/selecao";

/** Validade do link, em dias, contada da criação ou da renovação. */
export const SELECTION_LINK_DAYS = 30;

export const SELECTION_TITLE_MAX = 80;
export const SELECTION_INTRO_MAX = 500;
export const SELECTION_ITEMS_MAX = 30;

/** Formato da chave: 32 bytes em base64url, sem preenchimento. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isSelectionKeyFormat(value: string): boolean {
  return KEY_PATTERN.test(value);
}

/** Endereço https da página da seleção. */
export function selectionUrl(baseUrl: string, key: string): string {
  const url = new URL(SELECTION_PATH, baseUrl);
  url.searchParams.set("chave", key);
  return url.href;
}

export const SelectionText = {
  title: Type.String({ maxLength: SELECTION_TITLE_MAX * 2 }),
  intro: Type.String({ maxLength: SELECTION_INTRO_MAX * 4 }),
};

/** Os imóveis marcados; o Fastify transforma um só valor em lista. */
export const SelectionPropertyIds = Type.Array(Type.String({ format: "uuid" }), { maxItems: 500 });

export interface SelectionInput {
  title: string;
  intro: string;
}

/** Valida título e texto; as mensagens são fixas. */
export function parseSelectionText(
  values: FormValues,
): { ok: true; value: SelectionInput } | { ok: false; errors: FieldErrors } {
  const title = (values.title ?? "").replace(/\s+/g, " ").trim();
  const intro = (values.intro ?? "").replace(/\r\n?/g, "\n").trim();
  const errors: FieldErrors = {};
  if (!title) errors.title = "Informe o título.";
  else if (title.length > SELECTION_TITLE_MAX) {
    errors.title = `Use até ${SELECTION_TITLE_MAX} caracteres.`;
  }
  if (intro.length > SELECTION_INTRO_MAX) {
    errors.intro = `Use até ${SELECTION_INTRO_MAX} caracteres.`;
  }
  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: true, value: { title, intro } };
}
