/**
 * Vocabulário das tarefas periódicas (#502). Uma tarefa nova entra em TASKS com
 * o nome e o intervalo, e é registrada em src/app.ts.
 */

const MINUTE_MS = 60 * 1000;

export interface TaskDefinition {
  /** Nome mostrado ao dono em "Tarefas agendadas". */
  label: string;
  /** Intervalo mínimo entre duas rodadas sem nada novo a fazer. */
  intervalMs: number;
  /**
   * Quem impede a repetição entre processos:
   * - `task`: a trava e o intervalo gravados pela tarefa (src/tasks/runs.ts);
   * - `item`: a própria tarefa reserva cada item no banco e programa a rodada
   *   seguinte; o registro só guarda o resultado.
   */
  claim: "task" | "item";
}

export const TASKS = {
  retention: {
    label: "Limpeza dos dados com prazo de guarda",
    intervalMs: 60 * MINUTE_MS,
    claim: "task",
  },
  "weekly-digest": {
    label: "Resumo semanal por e-mail",
    intervalMs: 15 * MINUTE_MS,
    claim: "task",
  },
  alerts: {
    label: "Alertas de imóvel novo",
    intervalMs: 15 * MINUTE_MS,
    claim: "task",
  },
  "task-reminders": {
    label: "Lembretes das tarefas do atendimento",
    intervalMs: MINUTE_MS,
    claim: "item",
  },
  "marketplace-notices": {
    label: "Avisos aos marketplaces",
    intervalMs: MINUTE_MS,
    claim: "item",
  },
  "social-posts": {
    label: "Postagens nas redes sociais",
    intervalMs: MINUTE_MS,
    claim: "item",
  },
  "install-stats": {
    label: "Estatísticas anônimas",
    intervalMs: 10 * MINUTE_MS,
    claim: "task",
  },
  "agency-directory": {
    label: "Aviso à lista de imobiliárias",
    intervalMs: 10 * MINUTE_MS,
    claim: "task",
  },
} as const satisfies Record<string, TaskDefinition>;

export type TaskId = keyof typeof TASKS;

/** Linha de app_settings com a trava e o resultado de cada tarefa (src/tasks/runs.ts). */
export const TASK_STATE_KEYS = {
  retention: "tasks.state.retention",
  "weekly-digest": "tasks.state.weekly-digest",
  alerts: "tasks.state.alerts",
  "task-reminders": "tasks.state.task-reminders",
  "marketplace-notices": "tasks.state.marketplace-notices",
  "social-posts": "tasks.state.social-posts",
  "install-stats": "tasks.state.install-stats",
  "agency-directory": "tasks.state.agency-directory",
} as const satisfies Record<TaskId, string>;

/** Último disparo externo aceito, com o id da chave: trocar a chave recomeça a contagem. */
export const TASKS_LAST_CALL_SETTING = "tasks.last_call";

/** Endereço do disparo externo: só POST, com a chave no cabeçalho Authorization. */
export const TASKS_RUN_PATH = "/tarefas/executar";
/** Intervalo recomendado do disparo externo. */
export const TRIGGER_INTERVAL_MINUTES = 5;
/** Sem disparo por este tempo, a tela avisa que ele parou de chegar. */
export const TRIGGER_LATE_MS = 60 * MINUTE_MS;
