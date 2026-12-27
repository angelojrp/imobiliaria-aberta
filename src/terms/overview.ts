import { countAcceptedAlerts } from "../alerts/alerts.js";
import { countAcceptedContacts } from "../contacts/contacts.js";
import { countAcceptedCustomers } from "../customers/customers.js";
import type { Database } from "../db/client.js";
import { TERMS, type TermKind } from "./model.js";
import { readTerm, type TermState } from "./terms.js";

/**
 * O que o dono vê dos termos (#484): todos eles na tela "Termos e privacidade", as
 * pendências do Início e as do resumo semanal. Dos registros, só contagens.
 */

/** Todos os termos, na ordem de TERMS: um tipo novo aparece sozinho. */
export const loadTerms = (db: Database): Promise<TermState[]> =>
  Promise.all((Object.keys(TERMS) as TermKind[]).map((kind) => readTerm(db, kind)));

/** Registros guardados que aceitaram a versão. O identificador já diz o tipo do termo. */
export async function countAccepted(db: Database, version: string, now: Date): Promise<number> {
  const totals = await Promise.all([
    countAcceptedContacts(db, version, now),
    countAcceptedAlerts(db, version, now),
    countAcceptedCustomers(db, version, now),
  ]);
  return totals.reduce((sum, total) => sum + total, 0);
}

/** Pendência do dono: há um texto inicial novo para comparar com o dele. */
export interface TermNotice {
  kind: TermKind;
  title: string;
  text: string;
  /** Versão do projeto a comparar. */
  latest: string;
}

export function termNotices(states: readonly TermState[]): TermNotice[] {
  return states
    .filter((state) => state.outdated)
    .map(({ kind, current, shown, latest }) => ({
      kind,
      title: `Texto inicial novo: ${TERMS[kind].label}`,
      text:
        shown === current.text
          ? "O sistema trouxe um texto inicial novo. O seu continua em vigor. Compare os dois e decida se quer mudar o seu."
          : "O sistema trouxe um texto inicial novo. O seu continua em vigor, e as seções novas já aparecem no fim dele. Compare os dois e decida se quer mudar o seu.",
      latest: latest.version,
    }));
}
