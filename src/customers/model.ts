import { dateToBrasilia, isDay } from "../agenda/time.js";
import { NAME_MAX, NAME_MIN, parsePerson } from "../contacts/model.js";
import type { LinkKind } from "./conditions.js";

/**
 * Formulário da ficha de cliente (#487, ADR-011, emenda da #486): só o necessário
 * para continuar o atendimento. CPF, endereço e renda não têm campo.
 */

export { NAME_MAX };

/** Tamanho das observações da ficha (texto livre, ADR-011 §1). */
export const CUSTOMER_NOTES_MAX = 2000;

/** Nome que as telas dão a uma demanda, contato ou visita cuja ficha a pessoa não vê. */
export const HIDDEN_CUSTOMER = "Cliente com ficha";

/** Dados da pessoa como chegaram, para devolver a tela com o que foi digitado. */
export interface CustomerFields {
  name: string;
  phone: string;
  email: string;
  notes: string;
}

/** Campos da tela "Criar ficha" como chegaram. */
export interface CustomerFormInput extends CustomerFields {
  /** Pessoa da Equipe responsável; vazio: ninguém. O corretor não escolhe. */
  assignee: string;
  /** Dia em que a pessoa concordou ("2026-12-27"). */
  consentOn: string;
}

export type CustomerFormErrors = Partial<
  Record<"name" | "phone" | "email" | "notes" | "assignee" | "consentOn" | "consent", string>
>;

/** Mensagens fixas: nada digitado é refletido nelas. */
export const CUSTOMER_FORM_MESSAGES = {
  name: `Informe o nome da pessoa (de ${NAME_MIN} a ${NAME_MAX} letras).`,
  phone: "Informe o telefone com DDD, por exemplo (11) 90000-0000.",
  email: "Confira o e-mail ou deixe o campo em branco.",
  notes: `As observações podem ter até ${CUSTOMER_NOTES_MAX} caracteres.`,
  assignee: "Escolha uma pessoa da lista.",
  consentOn: "Informe o dia em que a pessoa concordou. Não pode ser um dia futuro.",
  consent: "Marque que a pessoa foi informada deste texto e concordou. Sem isso, não crie a ficha.",
} as const;

/** Dados da pessoa conferidos. */
export interface CustomerData {
  name: string;
  phone: string;
  email: string | null;
  notes: string;
}

/** Confere os dados da pessoa; a mensagem de cada campo recusado vai para `errors`. */
export function parseCustomerData(
  input: CustomerFields,
  errors: CustomerFormErrors,
): CustomerData | null {
  const refused: CustomerFormErrors = {};
  const { name, phone, email } = parsePerson(input, refused);
  const notes = input.notes.trim().replace(/\r\n/g, "\n");
  if ([...notes].length > CUSTOMER_NOTES_MAX) refused.notes = CUSTOMER_FORM_MESSAGES.notes;
  for (const field of Object.keys(refused) as (keyof CustomerFormErrors)[]) {
    errors[field] = CUSTOMER_FORM_MESSAGES[field];
  }
  return phone === null || Object.keys(refused).length > 0 ? null : { name, phone, email, notes };
}

/** O dia da concordância existe e não é futuro, no calendário de Brasília? */
export function isConsentDay(value: string, now: Date): boolean {
  return isDay(value) && value <= dateToBrasilia(now).day;
}

/** Parâmetro do endereço de cada registro que pode virar ficha: `/nova?contato=…`. */
export const LINK_PARAMS = {
  contato: "contact",
  demanda: "demand",
  visita: "visit",
} as const satisfies Record<string, LinkKind>;
export type LinkParam = keyof typeof LINK_PARAMS;

export const LINK_PARAM_OF: Record<LinkKind, LinkParam> = {
  contact: "contato",
  demand: "demanda",
  visit: "visita",
};
