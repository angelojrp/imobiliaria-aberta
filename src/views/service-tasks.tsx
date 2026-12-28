import type { PropsWithChildren } from "@kitajs/html";
import { dayTimeText } from "../agenda/time.js";
import { FREE_TEXT_GUIDANCE } from "../contacts/model.js";
import {
  isOverdue,
  TASK_PARAMS,
  TASK_TEXT_MAX,
  type TaskFormErrors,
  type TaskFormInput,
  type TaskParam,
  type TaskRecordKind,
  type TaskTarget,
} from "../service-tasks/model.js";
import type { AssigneeChoice, TaskSummary } from "../service-tasks/tasks.js";
import { CsrfField, FieldError, invalidAttrs } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip, type Confirmation } from "./panel.js";
import { MoreLink, PENDING_LIMIT } from "./pending.js";

/** Telas das tarefas do atendimento (#499). Só o painel usa: o texto pode ter dados pessoais. */

export const SERVICE_TASKS_PATH = "/painel/atendimento/tarefas";
export const taskUrl = (id: string) => `${SERVICE_TASKS_PATH}/${id}`;

/** Página do registro da tarefa. */
export const taskRecordUrl = ({ kind, id }: TaskTarget): string =>
  ({
    contact: `/painel/contatos/${id}`,
    customer: `/painel/clientes/${id}`,
    property: `/painel/imoveis/${id}`,
  })[kind];

export const newTaskUrl = ({ kind, id }: TaskTarget): string => {
  const params = Object.keys(TASK_PARAMS) as TaskParam[];
  return `${SERVICE_TASKS_PATH}/nova?${params.find((param) => TASK_PARAMS[param] === kind)}=${id}`;
};

export const TASK_RECORD_LABELS: Record<TaskRecordKind, string> = {
  contact: "Contato",
  customer: "Ficha de cliente",
  property: "Imóvel",
};

/** O lembrete depende de alguém abrir o site: a tela avisa antes de a pessoa contar com ele. */
export const REMINDER_DELAY =
  "O lembrete sai no primeiro acesso ao site depois da hora marcada. Num site com poucos acessos, ele pode atrasar.";

export const ERASE_TASK: Confirmation = {
  title: "Apagar esta tarefa?",
  text: "A tarefa some agora, também do histórico, e não volta.",
  confirmLabel: "Apagar tarefa",
};

/** "Contato · Ana Souza"; só o tipo, para quem não vê o registro. */
const recordText = ({ record, recordName }: TaskSummary): string =>
  [TASK_RECORD_LABELS[record.kind], recordName].filter(Boolean).join(" · ");

export function TaskStateChip({ task, now }: { task: TaskSummary; now: Date }): JSX.Element {
  if (task.completedAt) {
    return (
      <Chip tone="ok" icon="check-circle">
        Concluída
      </Chip>
    );
  }
  return isOverdue(task, now) ? (
    <Chip tone="warn" icon="alert">
      Atrasada
    </Chip>
  ) : (
    ""
  );
}

/** "Concluir", de volta à tela em que o botão está. */
export function CompleteTaskForm({
  task,
  csrf,
  back,
  primary = false,
}: {
  task: TaskSummary;
  csrf: string;
  back: "inicio" | "registro" | "tarefa";
  primary?: boolean;
}): JSX.Element {
  return (
    <form method="post" action={`${taskUrl(task.id)}/concluir`}>
      <CsrfField token={csrf} />
      <input type="hidden" name="voltar" value={back} />
      <button
        type="submit"
        class={`btn ${primary ? "btn-primary" : "btn-secondary btn-sm"}`}
        aria-label={`Concluir: ${task.text}`}
      >
        <Icon name="check" size={18} />
        Concluir
      </button>
    </form>
  );
}

function TaskItem({
  task,
  now,
  showRecord,
  children,
}: PropsWithChildren<{ task: TaskSummary; now: Date; showRecord: boolean }>): JSX.Element {
  return (
    <li class="pending-item">
      <span class="stack pending-text">
        <a class="pending-title" href={taskUrl(task.id)} safe>
          {task.text}
        </a>
        <span class="small t2" safe>
          {`${dayTimeText(task.dueAt)} · ${task.assigneeName ?? "Sem responsável"}`}
        </span>
        {showRecord ? (
          <span class="small t2" safe>
            {recordText(task)}
          </span>
        ) : (
          ""
        )}
        <span class="row">
          <TaskStateChip task={task} now={now} />
        </span>
      </span>
      {children}
    </li>
  );
}

/** "Tarefas" no contato, na ficha e no imóvel: as abertas e, recolhidas, as concluídas. */
export function TasksSection({
  target,
  tasks,
  now,
  csrf,
}: {
  target: TaskTarget;
  tasks: TaskSummary[];
  now: Date;
  csrf: string;
}): JSX.Element {
  const open = tasks.filter((task) => !task.completedAt);
  const done = tasks.filter((task) => task.completedAt).reverse();
  // Na ficha entram também as tarefas dos contatos ligados a ela.
  const elsewhere = (task: TaskSummary) => task.record.id !== target.id;
  return (
    <section class="box stack lead-detail" id="tarefas" aria-labelledby="tarefas-h">
      <div class="pending-h">
        <h2 id="tarefas-h">Tarefas</h2>
        <a class="btn btn-secondary btn-sm" href={newTaskUrl(target)}>
          <Icon name="plus" size={18} />
          Nova tarefa
        </a>
      </div>
      {open.length === 0 ? (
        <p class="small t2">Nenhuma tarefa aberta.</p>
      ) : (
        <ul class="pending-list">
          {open.map((task) => (
            <TaskItem task={task} now={now} showRecord={elsewhere(task)}>
              <CompleteTaskForm task={task} csrf={csrf} back="registro" />
            </TaskItem>
          ))}
        </ul>
      )}
      {done.length > 0 ? (
        <details>
          <summary class="small" safe>{`Concluídas (${done.length})`}</summary>
          <ul class="pending-list">
            {done.map((task) => (
              <TaskItem task={task} now={now} showRecord={elsewhere(task)} />
            ))}
          </ul>
        </details>
      ) : (
        ""
      )}
    </section>
  );
}

/** Valor de `?ver=` no Início e âncora do bloco das tarefas. */
export const DUE_TASKS = "tarefas";

/**
 * Pendência "Tarefas de hoje e atrasadas" do Início: as da pessoa e as que ficaram sem
 * responsável. Não depende de o lembrete ter saído.
 */
export function DueTasksPending({
  items,
  now,
  csrf,
  all = false,
}: {
  items: TaskSummary[];
  now: Date;
  csrf: string;
  /** Mostra todas, sem o limite. */
  all?: boolean;
}): JSX.Element {
  if (items.length === 0) return "";
  const shown = all ? items : items.slice(0, PENDING_LIMIT);
  return (
    <section class="box stack pending" id={DUE_TASKS} aria-labelledby="pendencia-tarefas">
      <div class="pending-h">
        <h2 id="pendencia-tarefas">Tarefas de hoje e atrasadas</h2>
        <span class="chip chip-warn" safe>
          {String(items.length)}
        </span>
      </div>
      <ul class="pending-list">
        {shown.map((task) => (
          <TaskItem task={task} now={now} showRecord>
            <CompleteTaskForm task={task} csrf={csrf} back="inicio" />
          </TaskItem>
        ))}
      </ul>
      {shown.length < items.length ? (
        <MoreLink
          href={`/painel?ver=${DUE_TASKS}#${DUE_TASKS}`}
          count={items.length - shown.length}
          label="tarefas"
        />
      ) : (
        ""
      )}
    </section>
  );
}

/** Formulário de criar e de editar. Com uma pessoa só para escolher, o campo não aparece. */
export function TaskForm({
  action,
  cancelHref,
  csrf,
  kind,
  values,
  errors = {},
  assignees,
  submitLabel,
}: {
  action: string;
  cancelHref: string;
  csrf: string;
  kind: TaskRecordKind;
  values: TaskFormInput;
  errors?: TaskFormErrors | undefined;
  assignees: AssigneeChoice[];
  submitLabel: string;
}): JSX.Element {
  const first = (["text", "day", "time", "assignee"] as const).find((field) => errors[field]);
  return (
    <form class="box pn-form lead-detail" method="post" action={action}>
      <CsrfField token={csrf} />
      <div class="field">
        <label class="label" for="tarefa-texto">
          O que fazer
        </label>
        <input
          class="input"
          id="tarefa-texto"
          name="texto"
          maxlength={String(TASK_TEXT_MAX)}
          required
          autocomplete="off"
          value={values.text}
          autofocus={first === undefined || first === "text"}
          aria-invalid={errors.text ? "true" : undefined}
          aria-describedby={`tarefa-texto-dica${errors.text ? " tarefa-texto-erro" : ""}`}
        />
        <span class="hint" id="tarefa-texto-dica">
          {kind === "property"
            ? "Não anote dados de cliente aqui: a tarefa fica com o imóvel, sem prazo para sair. Para uma pessoa, crie a tarefa no contato ou na ficha dela."
            : FREE_TEXT_GUIDANCE}
        </span>
        <FieldError id="tarefa-texto-erro" message={errors.text} />
      </div>
      <div class="visit-when">
        <div class="field">
          <label class="label" for="tarefa-dia">
            Dia
          </label>
          <input
            class="input"
            type="date"
            id="tarefa-dia"
            name="dia"
            required
            value={values.day}
            autofocus={first === "day"}
            {...invalidAttrs("tarefa-dia-erro", errors.day)}
          />
          <FieldError id="tarefa-dia-erro" message={errors.day} />
        </div>
        <div class="field">
          <label class="label" for="tarefa-hora">
            Hora
          </label>
          <input
            class="input"
            type="time"
            id="tarefa-hora"
            name="hora"
            required
            value={values.time}
            autofocus={first === "time"}
            {...invalidAttrs("tarefa-hora-erro", errors.time)}
          />
          <FieldError id="tarefa-hora-erro" message={errors.time} />
        </div>
      </div>
      {assignees.length > 1 ? (
        <div class="field">
          <label class="label" for="tarefa-quem">
            Quem faz
          </label>
          <select
            class="select"
            id="tarefa-quem"
            name="quem"
            autofocus={first === "assignee"}
            {...invalidAttrs("tarefa-quem-erro", errors.assignee)}
          >
            {assignees.some(({ id }) => id === values.assignee) ? (
              ""
            ) : (
              <option value="">Escolha a pessoa</option>
            )}
            {assignees.map(({ id, name }) => (
              <option value={id} selected={id === values.assignee} safe>
                {name}
              </option>
            ))}
          </select>
          <FieldError id="tarefa-quem-erro" message={errors.assignee} />
        </div>
      ) : (
        ""
      )}
      <p class="small t2" data-reminder-delay>
        {REMINDER_DELAY}
      </p>
      <div class="row">
        <button class="btn btn-primary" type="submit" safe>
          {submitLabel}
        </button>
        <a class="btn btn-secondary" href={cancelHref}>
          Cancelar
        </a>
      </div>
    </form>
  );
}
