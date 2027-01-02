/**
 * Prazos de guarda definidos por variável de ambiente (#483, ADR-011, emenda da
 * #481 §§4 e 5): casos, limites e o que acontece quando o prazo muda. Sem banco.
 */

interface RetentionDefinition {
  /** Variável de ambiente com o prazo, em meses. */
  variable: string;
  /** De quem são os dados, nas telas do dono. */
  label: string;
  /** De quando o prazo conta, nas telas do dono: "6 meses depois do ...". */
  countsFrom: string;
  /** Prazo sem a variável. */
  default: number;
  min: number;
  max: number;
}

/**
 * Casos com prazo por variável. Um caso novo acrescenta uma linha aqui e a
 * variável no ConfigSchema: a conferência, a carência, a pendência do dono e a
 * tela de prazos já valem para ele. A contagem dos registros que uma redução
 * apaga fica em overview.ts, e a limpeza, em src/contacts/retention.ts.
 */
export const RETENTION = {
  contact: {
    variable: "CONTACT_RETENTION_MONTHS",
    label: "Contatos, pedidos de proprietários, visitas e procuras sem ficha",
    countsFrom: "fim do atendimento, da visita ou da última alteração",
    default: 6,
    min: 6,
    max: 60,
  },
  /** Ficha de cliente (#487): vale também para os contatos e as visitas ligados a ela. */
  customer: {
    variable: "CUSTOMER_RETENTION_MONTHS",
    label: "Fichas de cliente, com os contatos e as visitas ligados",
    countsFrom: "último atendimento",
    default: 24,
    min: 6,
    max: 60,
  },
} as const satisfies Record<string, RetentionDefinition>;

export type RetentionCase = keyof typeof RETENTION;
export const RETENTION_CASES = Object.keys(RETENTION) as RetentionCase[];

/** Prazo configurado de cada caso, em meses. */
export type RetentionMonths = Record<RetentionCase, number>;

/** Prazo a partir do texto da variável; undefined se não for um inteiro dentro dos limites. */
export function parseRetentionMonths(kind: RetentionCase, value: string): number | undefined {
  const text = value.trim();
  if (!/^\d{1,3}$/.test(text)) return undefined;
  const months = Number(text);
  const { min, max } = RETENTION[kind];
  return months >= min && months <= max ? months : undefined;
}

/** Dias entre a redução do prazo e a primeira limpeza com o prazo novo. */
export const GRACE_DAYS = 30;

export interface RetentionState {
  /** Prazo que a limpeza e as consultas aplicam aos registros. */
  applied: number;
  /** Redução em carência: o prazo novo e quando ele passa a ser o aplicado. */
  reduction: { months: number; at: Date } | null;
}

/** Prazo em vigor: o que os termos mostram e os registros novos guardam. */
export const monthsInForce = (state: RetentionState): number =>
  state.reduction?.months ?? state.applied;

/**
 * Estado depois de conferir o prazo configurado; o mesmo objeto se nada mudou.
 * O aumento vale na hora, porque cada registro guarda o próprio prazo. A redução
 * espera a carência; outro valor menor a recomeça, mesmo que a anterior já tenha
 * vencido sem ser aplicada, e um valor igual ou maior que o aplicado a cancela.
 */
export function nextRetentionState(
  state: RetentionState,
  months: number,
  now: Date,
): RetentionState {
  const { applied, reduction } = state;
  if (months >= applied) {
    return months === applied && !reduction ? state : { applied: months, reduction: null };
  }
  if (reduction?.months === months) {
    return now >= reduction.at ? { applied: months, reduction: null } : state;
  }
  return {
    applied,
    reduction: { months, at: new Date(now.getTime() + GRACE_DAYS * 24 * 60 * 60 * 1000) },
  };
}
