import type { FastifyBaseLogger } from "fastify";
import type { TaskId } from "./model.js";
import { failureCode } from "./runs.js";

/**
 * Registro único das tarefas periódicas (#502). O acesso ao site (hook
 * onResponse) e o disparo externo (POST /tarefas/executar) passam pelas mesmas
 * funções: cada tarefa decide se já está na hora, e a trava no banco impede que
 * duas rodadas dela aconteçam juntas.
 *
 * Contrato de uma tarefa: declarar nome e intervalo em src/tasks/model.ts, rodar
 * dentro do guarda (src/tasks/runs.ts) e ser idempotente. Rodar de novo, depois
 * de uma falha ou de um processo encerrado no meio, não pode repetir o efeito.
 */
export interface PeriodicTask {
  id: TaskId;
  /** Começa uma rodada se estiver na hora; nunca espera por ela. */
  trigger(): void;
  /** Espera a rodada em andamento, se houver. */
  idle(): Promise<void>;
}

/**
 * Espera máxima do disparo externo pelas tarefas. A resposta demorada mantém o
 * processo ativo na hospedagem que o suspende, sem passar do tempo-limite comum
 * dos serviços de chamadas periódicas (30 s).
 */
export const TASKS_WAIT_MS = 25_000;

export class TaskRegistry {
  private readonly tasks: PeriodicTask[] = [];
  private calling: Promise<void> | null = null;

  constructor(
    private readonly log: FastifyBaseLogger,
    private readonly waitMs = TASKS_WAIT_MS,
  ) {}

  register(task: PeriodicTask): void {
    if (this.tasks.some(({ id }) => id === task.id)) {
      throw new Error(`Tarefa periódica registrada duas vezes: ${task.id}`);
    }
    this.tasks.push(task);
  }

  /** Tarefas ligadas nesta instalação, na ordem do registro. */
  get ids(): TaskId[] {
    return this.tasks.map(({ id }) => id);
  }

  /** Começa as tarefas que estiverem na hora. Uma que falha não impede as outras. */
  trigger(): void {
    for (const task of this.tasks) {
      try {
        task.trigger();
      } catch (error) {
        this.log.warn({ task: task.id, error: failureCode(error) }, "tarefas: falha ao começar");
      }
    }
  }

  /**
   * Disparo externo: começa as tarefas e espera por elas até TASKS_WAIT_MS; as que
   * passarem disso continuam. Devolve false se o disparo anterior ainda não acabou.
   */
  async call(): Promise<boolean> {
    if (this.calling) return false;
    this.trigger();
    const calling = Promise.allSettled(this.tasks.map((task) => task.idle()))
      .then(() => undefined)
      .finally(() => {
        this.calling = null;
      });
    this.calling = calling;
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.waitMs);
    });
    await Promise.race([calling, limit]);
    clearTimeout(timer);
    return true;
  }
}
