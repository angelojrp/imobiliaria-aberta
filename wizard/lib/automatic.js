// @ts-check
// Execução das etapas de um adaptador automático (ADR-009). As etapas rodam em
// ordem; a concluída fica marcada no progresso e não roda de novo, a não ser
// que peça (needsRerun). Uma falha para a execução e marca a etapa: "Tentar de
// novo" recomeça dela. "Desfazer" percorre as etapas na ordem inversa.

/** Falha de uma etapa, com a orientação para o corretor. */
export class StepError extends Error {
  /**
   * @param {string} message o que aconteceu
   * @param {{ hint?: string, retry?: boolean }} [options] o que fazer; `retry` false
   *   quando tentar de novo não adianta sem mudar a escolha
   */
  constructor(message, { hint = "", retry = true } = {}) {
    super(message);
    this.name = "StepError";
    this.hint = hint;
    this.retry = retry;
  }
}

/**
 * @typedef {import("../providers/contract.js").AutomaticStep} AutomaticStep
 * @typedef {import("../providers/contract.js").AutoContext} AutoContext
 * @typedef {import("../providers/contract.js").AutoProgress} AutoProgress
 * @typedef {"todo" | "running" | "done" | "failed"} StepStatus
 * @typedef {(id: string, status: StepStatus, detail: string) => void} OnStep
 */

/** @param {AutoProgress} progress */
export function doneIds(progress) {
  return progress.done ? progress.done.split(",").filter(Boolean) : [];
}

/**
 * @param {AutoProgress} progress
 * @param {string} id
 */
export function isDone(progress, id) {
  return doneIds(progress).includes(id);
}

/**
 * @param {AutoProgress} progress
 * @param {string} id
 * @param {boolean} done
 */
function setDone(progress, id, done) {
  const ids = doneIds(progress).filter((item) => item !== id);
  if (done) ids.push(id);
  progress.done = ids.join(",");
}

/**
 * Ao retomar numa página nova, desmarca as etapas concluídas que precisam
 * rodar de novo (por exemplo, a que grava os segredos).
 * @param {AutomaticStep[]} steps
 * @param {AutoContext} ctx
 */
export function prepareResume(steps, ctx) {
  for (const step of steps) {
    if (isDone(ctx.progress, step.id) && step.needsRerun?.(ctx)) {
      setDone(ctx.progress, step.id, false);
    }
  }
  ctx.save();
}

/**
 * Roda as etapas que faltam, em ordem. Lança a falha da primeira que não der
 * certo, já marcada em `progress.failed`.
 * @param {AutomaticStep[]} steps
 * @param {AutoContext} ctx
 * @param {OnStep} onStep
 */
export async function runSteps(steps, ctx, onStep) {
  for (const step of steps) {
    if (isDone(ctx.progress, step.id)) {
      onStep(step.id, "done", "");
      continue;
    }
    onStep(step.id, "running", "");
    ctx.progress.failed = "";
    ctx.save();
    const started = ctx.now();
    ctx.log(`==> ${step.title}`);
    try {
      const detail = await step.run(ctx);
      setDone(ctx.progress, step.id, true);
      ctx.save();
      ctx.log(
        `    concluída em ${formatDuration(ctx.now() - started)}${detail ? `: ${detail}` : ""}`,
      );
      onStep(step.id, "done", detail);
    } catch (error) {
      ctx.progress.failed = step.id;
      ctx.save();
      const message = error instanceof Error ? error.message : String(error);
      ctx.log(`    falhou: ${message}`);
      onStep(step.id, "failed", message);
      throw error;
    }
  }
}

/**
 * Desfaz, na ordem inversa, as etapas que começaram (concluídas ou a que
 * falhou). Cada etapa decide o que é dela pelas marcas do progresso. Continua
 * nas seguintes quando uma falha e devolve o que aconteceu em cada uma.
 * @param {AutomaticStep[]} steps
 * @param {AutoContext} ctx
 * @returns {Promise<{ id: string, ok: boolean, message: string }[]>}
 */
export async function undoSteps(steps, ctx) {
  const started = new Set([...doneIds(ctx.progress), ctx.progress.failed].filter(Boolean));
  /** @type {{ id: string, ok: boolean, message: string }[]} */
  const results = [];
  for (const step of [...steps].reverse()) {
    if (!step.undo || !started.has(step.id)) continue;
    ctx.log(`==> Desfazer: ${step.title}`);
    try {
      const message = await step.undo(ctx);
      if (message) {
        ctx.log(`    ${message}`);
        results.push({ id: step.id, ok: true, message });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.log(`    falhou: ${message}`);
      results.push({ id: step.id, ok: false, message: `${step.title}: ${message}` });
    }
  }
  return results;
}

/** @param {number} ms */
export function formatDuration(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
}
