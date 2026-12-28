import { commissionText, parseCommission } from "../owners/model.js";
import { CRECI_MAX, normalizeWhatsapp, validCreci } from "../site/settings.js";

/**
 * Corretor parceiro (#528, ADR-011): quem divide o negócio e quanto da comissão fica com
 * ele. Dado profissional de terceiro, privado: só o painel lê. Sem cálculo de valores.
 */

/** O registro a que a parceria pertence: ela sai junto com ele. */
export interface PartnerTarget {
  kind: "property" | "contact" | "customer";
  id: string;
}

export const PARTNER_NAME_MIN = 2;
export const PARTNER_NAME_MAX = 120;
export const PARTNER_NOTES_MAX = 300;

/** Campos do formulário como chegaram, para devolver a tela com o que foi digitado. */
export interface PartnerFields {
  name: string;
  creci: string;
  phone: string;
  share: string;
  notes: string;
}

export type PartnerErrors = Partial<Record<keyof PartnerFields, string>>;

/** Parceria conferida, pronta para gravar. */
export interface PartnerData {
  name: string;
  creci: string | null;
  /** Só dígitos, com o DDI 55. */
  phone: string | null;
  /** Parte da comissão que fica com o parceiro, em pontos-base (5000 = 50%). */
  shareBp: number | null;
  notes: string | null;
}

export const BLANK_PARTNER: PartnerFields = {
  name: "",
  creci: "",
  phone: "",
  share: "",
  notes: "",
};

/** Mensagens fixas: nada digitado é refletido nelas. */
export const PARTNER_FORM_MESSAGES = {
  name: `Informe o nome do corretor parceiro (de ${PARTNER_NAME_MIN} a ${PARTNER_NAME_MAX} letras).`,
  creci: `Informe o CRECI com até ${CRECI_MAX} caracteres: letras, números, ponto, barra e hífen.`,
  phone: "Informe um telefone com DDD, por exemplo (11) 90000-0000, ou deixe em branco.",
  share: "Informe o percentual, por exemplo 50 ou 33,5, ou deixe em branco.",
  notes: `A observação pode ter até ${PARTNER_NOTES_MAX} caracteres.`,
} as const satisfies Record<keyof PartnerFields, string>;

const collapse = (value: string) => value.trim().replace(/\s+/g, " ");

/** Confere o formulário. Só o nome é obrigatório. */
export function parsePartner(
  input: PartnerFields,
): { ok: true; value: PartnerData } | { ok: false; errors: PartnerErrors } {
  const errors: PartnerErrors = {};
  const refuse = (field: keyof PartnerFields) => {
    errors[field] = PARTNER_FORM_MESSAGES[field];
  };
  const name = collapse(input.name);
  const length = [...name].length;
  if (length < PARTNER_NAME_MIN || length > PARTNER_NAME_MAX) refuse("name");
  const creci = collapse(input.creci) || null;
  if (creci && !validCreci(creci)) refuse("creci");
  const typedPhone = input.phone.trim();
  const phone = typedPhone ? normalizeWhatsapp(typedPhone) : null;
  if (typedPhone && !phone) refuse("phone");
  const typedShare = input.share.trim();
  const shareBp = typedShare ? parseCommission(typedShare) : null;
  if (typedShare && shareBp === null) refuse("share");
  const notes = input.notes.trim().replace(/\r\n/g, "\n") || null;
  if (notes && [...notes].length > PARTNER_NOTES_MAX) refuse("notes");
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { name, creci, phone: phone ?? null, shareBp, notes } };
}

/** "50%": pontos-base para exibição. */
export const shareText = (shareBp: number): string => `${commissionText(shareBp)}%`;
