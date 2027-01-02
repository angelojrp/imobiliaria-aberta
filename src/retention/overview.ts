import { countVisitsErasedByReduction } from "../agenda/visits.js";
import { countErasedByReduction } from "../contacts/contacts.js";
import { countCustomersErasedByReduction } from "../customers/customers.js";
import type { Database } from "../db/client.js";
import { countDemandsErasedByReduction, countDemandsInGrace } from "../demands/retention.js";
import { monthsLabel } from "../terms/model.js";
import {
  GRACE_DAYS,
  monthsInForce,
  RETENTION,
  RETENTION_CASES,
  type RetentionCase,
} from "./model.js";
import { readRetention } from "./settings.js";

/**
 * O que o dono vê dos prazos de guarda (#483): a tela de prazos em
 * Configurações, as pendências do Início e as do resumo semanal. Só contagens,
 * sem nenhum dado do titular.
 */

/** Registros de cada caso que uma redução para `months` apaga em `at`. */
const ERASED: Record<RetentionCase, (db: Database, months: number, at: Date) => Promise<number>> = {
  contact: async (db, months, at) =>
    (await countErasedByReduction(db, months, at)) +
    (await countVisitsErasedByReduction(db, months, at)) +
    (await countDemandsErasedByReduction(db, months, at)),
  // Só as fichas: cada uma leva os contatos e as visitas ligados, que o rótulo do caso cita.
  customer: countCustomersErasedByReduction,
};

export interface RetentionOverview {
  kind: RetentionCase;
  /** Prazo em vigor nos termos e nos registros novos. */
  months: number;
  /** Prazo que a limpeza aplica; maior que `months` durante a carência. */
  applied: number;
  /** Redução em carência: quando a limpeza a aplica e quantos registros ela apaga. */
  reduction: { at: Date; erased: number } | null;
  /** O valor da variável não serve, e vale o padrão. */
  invalid: boolean;
}

export async function loadRetentionOverview(
  db: Database,
  invalid: readonly RetentionCase[],
  now: Date,
): Promise<RetentionOverview[]> {
  return Promise.all(
    RETENTION_CASES.map(async (kind) => {
      const state = await readRetention(db, kind);
      const { applied, reduction } = state;
      return {
        kind,
        months: monthsInForce(state),
        applied,
        reduction: reduction
          ? {
              at: reduction.at,
              erased: await ERASED[kind](
                db,
                reduction.months,
                reduction.at > now ? reduction.at : now,
              ),
            }
          : null,
        invalid: invalid.includes(kind),
      };
    }),
  );
}

const dayFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeZone: "America/Sao_Paulo",
});

function erasedText(erased: number): string {
  if (erased === 0) return "Pelos registros de hoje, nenhum sai por causa da mudança.";
  return erased === 1
    ? "Nesse dia, a limpeza apaga 1 registro por causa da mudança, e isso não tem volta."
    : `Nesse dia, a limpeza apaga ${erased} registros por causa da mudança, e isso não tem volta.`;
}

/** Pendência do dono sobre um prazo: o que houve e o que fazer. */
export interface RetentionNotice {
  title: string;
  text: string;
}

/** Pendências do dono: variável que não serve e redução em carência. */
export function retentionNotices(overview: readonly RetentionOverview[]): RetentionNotice[] {
  return overview.flatMap(({ kind, months, applied, reduction, invalid }) => {
    const { variable, label, min, max, default: fallback } = RETENTION[kind];
    const notices: RetentionNotice[] = [];
    if (invalid) {
      notices.push({
        title: `O valor de ${variable} não serve`,
        text: `Use um número inteiro de ${min} a ${max}, em meses. Até lá, vale o padrão de ${monthsLabel(fallback)}. Corrija a variável na hospedagem e reinicie o site.`,
      });
    }
    if (reduction) {
      notices.push({
        title: `Prazo de guarda menor a partir de ${dayFormat.format(reduction.at)}`,
        text: `${label}: de ${monthsLabel(applied)} para ${monthsLabel(months)}. ${erasedText(reduction.erased)} Os registros antigos ficam no prazo anterior por ${GRACE_DAYS} dias. Para cancelar, volte a variável ${variable} para ${applied} e reinicie o site antes dessa data.`,
      });
    }
    return notices;
  });
}

/**
 * Pendência do dono sobre as procuras que já existiam quando o prazo delas passou a
 * valer, ou que vieram com os dados do cliente num pacote antigo (#574): quantas perdem
 * esses dados no fim da carência, e quando.
 */
export async function demandGraceNotices(db: Database, now: Date): Promise<RetentionNotice[]> {
  return (await countDemandsInGrace(db, now)).map(({ at, total }) => {
    const demands =
      total === 1
        ? "1 procura antiga, que já passou do prazo de guarda, e a encerra"
        : `${total} procuras antigas, que já passaram do prazo de guarda, e as encerra`;
    return {
      title: `Clientes procurando: dados antigos saem em ${dayFormat.format(at)}`,
      text: `Nesse dia, a limpeza apaga o nome, o contato e as observações de ${demands}. Isso não tem volta. Para manter uma procura ativa, abra-a em Clientes procurando e toque em "Ainda procura", ou ligue-a a uma ficha de cliente.`,
    };
  });
}

/** Todas as pendências do dono sobre prazos de guarda, para o Início e o resumo semanal. */
export async function loadRetentionNotices(
  db: Database,
  invalid: readonly RetentionCase[],
  now: Date,
): Promise<RetentionNotice[]> {
  return [
    ...retentionNotices(await loadRetentionOverview(db, invalid, now)),
    ...(await demandGraceNotices(db, now)),
  ];
}
