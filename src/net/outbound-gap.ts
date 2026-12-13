import { and, eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";

/**
 * Intervalo entre envios que não podem ser ligados um ao outro (ADR-014,
 * ADR-025 §5): a lista pública identifica o site, e as estatísticas são
 * anônimas. Dois pedidos do mesmo servidor com segundos de diferença ligariam
 * uma coisa à outra.
 *
 * Peça neutra: guarda só a hora da última saída, sem dizer qual foi, e não
 * conhece quem a usa. Quem chega antes da hora espera o próximo acesso ao site.
 */
export const OUTBOUND_GAP_KEY = "outbound.last_at";
export const OUTBOUND_GAP_MS = 60 * 60 * 1000;

/**
 * Reserva a saída, logo antes do envio. Devolve a hora gravada, ou null se
 * ainda não pode sair ou se outro processo reservou antes (escrita condicional).
 *
 * `own` é a hora devolvida na última reserva de quem chama: se ela ainda for a
 * última saída, nada de outro saiu no meio, e não há o que separar.
 */
export async function claimOutbound(
  db: Database,
  at: Date,
  own: string | null = null,
): Promise<string | null> {
  const next = at.toISOString();
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, OUTBOUND_GAP_KEY));
  if (!row) {
    const [result] = await db
      .insert(appSettings)
      .ignore()
      .values({ key: OUTBOUND_GAP_KEY, value: next });
    return result.affectedRows === 1 ? next : null;
  }
  if (row.value !== own) {
    // Também espera se o relógio voltou um pouco; uma hora muito à frente não trava para sempre.
    const distance = Math.abs(at.getTime() - Date.parse(row.value));
    if (distance < OUTBOUND_GAP_MS) return null;
  }
  const [result] = await db
    .update(appSettings)
    .set({ value: next })
    .where(and(eq(appSettings.key, OUTBOUND_GAP_KEY), eq(appSettings.value, row.value)));
  return result.affectedRows === 1 ? next : null;
}
