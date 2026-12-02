/**
 * Tarefas disparadas por uma requisição que não devem atrasar a resposta, como
 * o envio de um e-mail (#167). Uma tarefa que falha nunca derruba a aplicação:
 * quem a escreve trata o próprio erro. O desligamento espera as pendentes, e os
 * testes esperam por `settled()`.
 */
export interface BackgroundTasks {
  /** Dispara a tarefa sem esperar por ela. */
  run(task: () => Promise<void>): void;
  /** Resolve quando não restar nenhuma tarefa pendente. */
  settled(): Promise<void>;
}

export function createBackgroundTasks(): BackgroundTasks {
  const pending = new Set<Promise<void>>();
  return {
    run(task) {
      const promise: Promise<void> = task()
        .catch(() => undefined)
        .finally(() => pending.delete(promise));
      pending.add(promise);
    },
    async settled() {
      while (pending.size > 0) await Promise.all([...pending]);
    },
  };
}
