const HOUR_MS = 60 * 60 * 1000;

/**
 * Contador em janela fixa de uma hora, em memória, como o limite por IP: cada
 * processo tem o seu e a reinicialização o zera (ADR-018, #334).
 * A função gasta um pedido e devolve 0, ou os segundos até a janela seguinte.
 */
export function createHourlyQuota(max: number, now: () => number = Date.now): () => number {
  let start = 0;
  let used = 0;
  return () => {
    const time = now();
    if (time - start >= HOUR_MS) {
      start = time;
      used = 0;
    }
    if (used >= max) return Math.ceil((start + HOUR_MS - time) / 1000);
    used += 1;
    return 0;
  };
}
