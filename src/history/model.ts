/**
 * Vocabulário do histórico do atendimento (#498, ADR-011). Os códigos (em inglês)
 * vão para o banco; os rótulos, para as telas.
 */

/** Retornos registrados com um toque. "Não atendeu" também é uma tentativa de retorno. */
export const RETURN_KINDS = ["called", "messaged", "no_answer"] as const;
export type ReturnKind = (typeof RETURN_KINDS)[number];

/** O que uma pessoa registra: conta como interação da ficha de cliente. */
export const PERSON_KINDS = ["note", ...RETURN_KINDS] as const;
export type PersonKind = (typeof PERSON_KINDS)[number];

/**
 * O que o sistema registra sozinho: a mudança de etapa e a troca de responsável
 * (`unassigned`: a ficha ficou sem corretor). O pedido e a visita não entram aqui:
 * são lidos dos próprios registros.
 */
export type SystemKind = "stage" | "assigned" | "unassigned";
export type HistoryKind = PersonKind | SystemKind;

/** Rótulos dos botões e das linhas do histórico. */
export const RETURN_LABELS: Record<ReturnKind, string> = {
  called: "Liguei",
  messaged: "Mandei mensagem",
  no_answer: "Não atendeu",
};

/** Retornos que respondem à pessoa: tiram o contato de Novo, como o "Responder no WhatsApp". */
export const ANSWER_KINDS: readonly HistoryKind[] = ["called", "messaged"];

const isOneOf =
  <T extends string>(list: readonly T[]) =>
  (value: string): value is T =>
    (list as readonly string[]).includes(value);
export const isReturnKind = isOneOf(RETURN_KINDS);
export const isPersonKind = isOneOf(PERSON_KINDS);

/** Tamanho de uma nota (texto livre, ADR-011 §1). */
export const NOTE_MAX = 1000;

/** Mensagens fixas da nota recusada: nada digitado é refletido nelas. */
export const NOTE_MESSAGES = {
  empty: "Escreva a nota antes de salvar.",
  tooLong: `A nota pode ter até ${NOTE_MAX} caracteres.`,
} as const;

/** Confere a nota digitada. */
export function parseNote(value: string): { note: string } | { error: string } {
  const note = value.trim().replace(/\r\n?/g, "\n");
  if (!note) return { error: NOTE_MESSAGES.empty };
  return [...note].length > NOTE_MAX ? { error: NOTE_MESSAGES.tooLong } : { note };
}
