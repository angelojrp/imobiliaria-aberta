import { TASKS, TASKS_RUN_PATH, type TaskId, TRIGGER_INTERVAL_MINUTES } from "../tasks/model.js";
import type { TaskState } from "../tasks/runs.js";
import type { TriggerView } from "../tasks/trigger-key.js";
import { CsrfField, formatDate, Section } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip, type Confirmation, ConfirmLink } from "./panel.js";

/** Tela "Tarefas agendadas" das Configurações (#502). */
export const TASKS_PANEL_PATH = "/painel/tarefas";
export const TASKS_KEY_PATH = `${TASKS_PANEL_PATH}/chave`;
export const TASKS_REMOVE_PATH = `${TASKS_PANEL_PATH}/desligar`;
export const replaceKeyPath = (keyId: string) => `${TASKS_KEY_PATH}/${keyId}/trocar`;

/** Guia com os três caminhos do agendador. */
const GUIDE_URL =
  "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/guides/scheduled-tasks.md";
/** O que o comando mostra depois que a chave deixou de aparecer. */
const KEY_PLACEHOLDER = "SUA-CHAVE";

/**
 * Comando para o agendador da hospedagem ou do servidor. Não escreve nada quando
 * dá certo, para o agendador não mandar e-mail a cada disparo.
 */
export function triggerCommand(baseUrl: string, key = KEY_PLACEHOLDER): string {
  const url = new URL(TASKS_RUN_PATH, baseUrl).href;
  return `curl -fsS -m 60 -o /dev/null -X POST -H "Authorization: Bearer ${key}" ${url}`;
}

export const REPLACE_KEY_CONFIRMATION: Confirmation = {
  title: "Trocar a chave?",
  text: "A chave atual deixa de valer na hora. O agendador só volta a funcionar quando você colocar a chave nova nele.",
  confirmLabel: "Trocar a chave",
  icon: "refresh",
};

export const REMOVE_KEY_CONFIRMATION: Confirmation = {
  title: "Desligar o disparo externo?",
  text: "A chave é apagada e o endereço deixa de responder. As tarefas continuam, quando alguém acessa o site. Apague também o agendamento, para ele não chamar à toa.",
  confirmLabel: "Desligar",
  icon: "close",
};

function CopyField({
  id,
  label,
  value,
  copied,
}: {
  id: string;
  label: string;
  value: string;
  copied: string;
}): JSX.Element {
  return (
    <div class="field">
      <label class="label" for={id} safe>
        {label}
      </label>
      <p class="row" data-copy data-copied={copied}>
        <input
          id={id}
          class="input"
          readonly
          value={value}
          size="60"
          autocomplete="off"
          spellcheck="false"
        />
      </p>
    </div>
  );
}

/** A chave recém-gerada, mostrada uma única vez, já dentro do comando. */
export function NewTriggerKey({ value, baseUrl }: { value: string; baseUrl: string }): JSX.Element {
  return (
    <Section title="Sua chave" id="chave-nova">
      <div class="alert alert-warn" role="status">
        <Icon name="alert" />
        <span>
          <b>Copie agora.</b> A chave não aparece de novo. Se perder, troque por outra.
        </span>
      </div>
      <CopyField
        id="comando-com-chave"
        label="Comando pronto, com a chave"
        value={triggerCommand(baseUrl, value)}
        copied="Comando copiado."
      />
      <CopyField id="chave-tarefas" label="Só a chave" value={value} copied="Chave copiada." />
    </Section>
  );
}

function TriggerChip({ trigger, late }: { trigger: TriggerView | null; late: boolean }) {
  if (!trigger) {
    return (
      <Chip tone="line" icon="info">
        Desligado
      </Chip>
    );
  }
  if (late) {
    return (
      <Chip tone="warn" icon="alert">
        {trigger.lastCallAt ? "Parou de chegar" : "Ainda não chegou"}
      </Chip>
    );
  }
  return trigger.lastCallAt ? (
    <Chip tone="ok" icon="check-circle">
      Funcionando
    </Chip>
  ) : (
    <Chip tone="line" icon="clock">
      Esperando o primeiro disparo
    </Chip>
  );
}

/** Situação do disparo externo e as ações da chave. */
export function TriggerSituation({
  trigger,
  late,
  hasNewKey,
  baseUrl,
  csrf,
}: {
  trigger: TriggerView | null;
  /** Sem disparo há mais que TRIGGER_LATE_MS. */
  late: boolean;
  /** O comando com a chave já está na tela: o modelo dele só confundiria. */
  hasNewKey: boolean;
  baseUrl: string;
  csrf: string;
}): JSX.Element {
  return (
    <>
      <p class="row" data-trigger={trigger ? (late ? "late" : "on") : "off"}>
        <TriggerChip trigger={trigger} late={late} />
        <span class="t2">
          {trigger
            ? trigger.lastCallAt
              ? `Último disparo em ${formatDate(trigger.lastCallAt)}.`
              : `Chave gerada em ${formatDate(trigger.createdAt)}. Nenhum disparo até agora.`
            : "As tarefas rodam só quando alguém acessa o site."}
        </span>
      </p>
      {late ? (
        <p>
          Confira se o agendamento ainda existe na hospedagem ou no servidor, e se ele usa a chave
          atual. Enquanto isso, as tarefas rodam quando alguém acessa o site.
        </p>
      ) : (
        ""
      )}
      {trigger ? (
        <>
          {hasNewKey ? (
            ""
          ) : (
            <CopyField
              id="comando"
              label={`Comando (troque ${KEY_PLACEHOLDER} pela chave que você guardou)`}
              value={triggerCommand(baseUrl)}
              copied="Comando copiado."
            />
          )}
          <p class="row">
            <ConfirmLink
              {...REPLACE_KEY_CONFIRMATION}
              href={replaceKeyPath(trigger.id)}
              action={replaceKeyPath(trigger.id)}
              csrf={csrf}
              label="Trocar a chave"
            />
            <ConfirmLink
              {...REMOVE_KEY_CONFIRMATION}
              href={TASKS_REMOVE_PATH}
              action={TASKS_REMOVE_PATH}
              csrf={csrf}
              label="Desligar"
            />
          </p>
        </>
      ) : (
        <form method="post" action={TASKS_KEY_PATH} class="inline">
          <CsrfField token={csrf} />
          <button type="submit" class="btn btn-primary">
            Gerar a chave
          </button>
        </form>
      )}
    </>
  );
}

/** O que é, em poucas frases, para quem nunca ouviu falar de agendador. */
export function TasksIntro(): JSX.Element {
  return (
    <>
      <p>
        O site faz algumas tarefas sozinho, como mandar o resumo semanal. Sem ajuda, elas esperam
        alguém acessar o site. Para saírem na hora certa mesmo num dia sem visitas, um agendador
        precisa chamar o site a cada <span safe>{String(TRIGGER_INTERVAL_MINUTES)}</span> minutos.
      </p>
      <p class="small t2">
        É opcional. O agendador pode ser o da sua hospedagem, o do seu servidor ou um serviço que
        faz chamadas periódicas.{" "}
        <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer">
          Veja como configurar
        </a>
        .
      </p>
    </>
  );
}

function TaskResult({ state }: { state: TaskState | undefined }): JSX.Element {
  if (!state?.finishedAt) {
    return (
      <Chip tone="line" icon="clock">
        Ainda não rodou
      </Chip>
    );
  }
  return state.ok ? (
    <Chip tone="ok" icon="check-circle">
      Certo
    </Chip>
  ) : (
    <Chip tone="err" icon="x-circle">
      Falhou
    </Chip>
  );
}

/** Uma falha já superada por uma rodada certa some da tela depois disto. */
const OLD_FAILURE_MS = 7 * 24 * 60 * 60 * 1000;

const showsFailure = ({ ok, failedAt }: TaskState, now: Date) =>
  failedAt !== null && (ok === false || now.getTime() - Date.parse(failedAt) < OLD_FAILURE_MS);

/** O que acontece depois da falha. A postagem espera o dono, e o lembrete não sai em dobro. */
function afterFailure(id: TaskId): string {
  if (id === "social-posts") {
    return "A postagem que espera uma decisão sua aparece no Início do painel.";
  }
  if (id === "task-reminders") {
    return "O lembrete não é enviado de novo; a tarefa continua no Início de quem está com ela.";
  }
  return "O site tenta de novo sozinho; o registro do servidor tem os detalhes.";
}

/** Uma linha por tarefa ligada, com a última rodada e a última falha. */
export function TaskList({
  ids,
  states,
  now,
}: {
  ids: readonly TaskId[];
  states: ReadonlyMap<TaskId, TaskState>;
  now: Date;
}): JSX.Element {
  if (ids.length === 0) return <p>Nenhuma tarefa ligada neste site.</p>;
  return (
    <ul class="stack">
      {ids.map((id) => {
        const state = states.get(id);
        return (
          <li data-task={id} data-ok={state?.ok == null ? undefined : String(state.ok)}>
            <p class="row">
              <b>{TASKS[id].label}</b>
              <TaskResult state={state} />
            </p>
            {state?.finishedAt ? (
              <p
                class="small t2"
                safe
              >{`Última vez em ${formatDate(new Date(state.finishedAt))}.`}</p>
            ) : (
              ""
            )}
            {state?.failedAt && showsFailure(state, now) ? (
              <p class="small t2" safe>
                {`Última falha em ${formatDate(new Date(state.failedAt))} (código ${state.failure ?? "erro"}). ${afterFailure(id)}`}
              </p>
            ) : (
              ""
            )}
          </li>
        );
      })}
    </ul>
  );
}
