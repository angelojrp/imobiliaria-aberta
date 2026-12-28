import { FREE_TEXT_GUIDANCE } from "../contacts/model.js";
import type { TimelineItem } from "../history/history.js";
import {
  NOTE_MAX,
  type PersonKind,
  RETURN_KINDS,
  RETURN_LABELS,
  type ReturnKind,
} from "../history/model.js";
import { CsrfField, FieldError, formatDate } from "./forms.js";
import { Icon, type IconName } from "./icons.js";
import { type Confirmation, ConfirmLink } from "./panel.js";

/** Histórico do atendimento (#498), no contato e na ficha de cliente. Só o painel usa. */

const RETURN_ICONS: Record<ReturnKind, IconName> = {
  called: "phone",
  messaged: "chat",
  no_answer: "x-circle",
};

const ITEM_ICONS: Record<TimelineItem["kind"], IconName> = {
  ...RETURN_ICONS,
  note: "edit",
  stage: "tag",
  assigned: "user",
  unassigned: "user",
  request: "mail",
  visit: "calendar",
  visit_done: "check-circle",
  customer: "user",
  demand: "search",
  task: "clock",
  task_done: "check-circle",
};

/** Linhas à vista; as mais antigas ficam em "Ver mais", que abre sem JavaScript. */
const SHOWN = 10;

/** Pergunta antes de apagar uma nota ou um retorno. */
export const eraseEntryConfirmation = (kind: PersonKind): Confirmation =>
  kind === "note"
    ? {
        title: "Apagar esta nota?",
        text: "O texto some agora e não volta.",
        confirmLabel: "Apagar nota",
      }
    : {
        title: "Apagar este retorno?",
        text: "O registro some agora e não volta. Ele deixa de contar como último retorno.",
        confirmLabel: "Apagar retorno",
      };

const isNote = (item: TimelineItem) => item.kind === "note";

function Timeline({
  items,
  url,
  csrf,
}: {
  items: TimelineItem[];
  url: string;
  csrf: string;
}): JSX.Element {
  return (
    <ol class="history">
      {items.map((item) => (
        <li class="history-item">
          <Icon name={ITEM_ICONS[item.kind]} size={18} />
          <div class="history-text">
            <b safe>{item.title}</b>
            {item.link ? (
              <a class="small" href={item.link.href} safe>
                {item.link.label}
              </a>
            ) : (
              ""
            )}
            {item.note ? (
              <p class="pre" safe>
                {item.note}
              </p>
            ) : (
              ""
            )}
            <span class="small t2">
              <time datetime={item.at.toISOString()} safe>
                {formatDate(item.at)}
              </time>
              {item.authorName ? <span safe>{` · ${item.authorName}`}</span> : ""}
            </span>
          </div>
          {item.removableId ? (
            <ConfirmLink
              {...eraseEntryConfirmation(isNote(item) ? "note" : "called")}
              href={`${url}/historico/${item.removableId}/apagar`}
              action={`${url}/historico/${item.removableId}/apagar`}
              csrf={csrf}
              label="Apagar"
              ariaLabel={`Apagar: ${item.title}, ${formatDate(item.at)}`}
              iconOnly
            />
          ) : (
            ""
          )}
        </li>
      ))}
    </ol>
  );
}

/** A nota recusada, para devolver o que foi digitado. */
export interface RefusedNote {
  value: string;
  error: string;
}

/**
 * "Histórico": os três retornos de um toque, a nota e a linha do tempo. Tudo por
 * formulário, sem JavaScript.
 */
export function HistorySection({
  url,
  csrf,
  items,
  refused,
  hint,
}: {
  /** Endereço do contato ou da ficha. */
  url: string;
  csrf: string;
  items: TimelineItem[];
  refused?: RefusedNote | undefined;
  /** O que registrar aqui muda. */
  hint: string;
}): JSX.Element {
  const older = items.slice(SHOWN);
  return (
    <section class="box stack lead-detail" id="historico" aria-labelledby="historico-h">
      <h2 id="historico-h">Histórico</h2>
      <form
        class="history-returns"
        method="post"
        action={`${url}/retorno`}
        aria-label="Registrar retorno"
      >
        <CsrfField token={csrf} />
        {RETURN_KINDS.map((kind) => (
          <button class="btn btn-secondary btn-sm" type="submit" name="tipo" value={kind}>
            <Icon name={RETURN_ICONS[kind]} size={18} />
            <span safe>{RETURN_LABELS[kind]}</span>
          </button>
        ))}
      </form>
      <p class="small t2" safe>
        {hint}
      </p>
      <form class="stack" method="post" action={`${url}/nota`}>
        <CsrfField token={csrf} />
        <div class="field">
          <label class="label" for="historico-nota">
            Nota
          </label>
          <textarea
            class="textarea"
            id="historico-nota"
            name="texto"
            rows="3"
            maxlength={String(NOTE_MAX)}
            required
            aria-invalid={refused ? "true" : undefined}
            aria-describedby={`historico-nota-dica${refused ? " historico-nota-erro" : ""}`}
            safe
          >
            {refused?.value ?? ""}
          </textarea>
          <span class="hint" id="historico-nota-dica">
            {FREE_TEXT_GUIDANCE}
          </span>
          <FieldError id="historico-nota-erro" message={refused?.error} />
        </div>
        <div class="row">
          <button class="btn btn-secondary btn-sm" type="submit">
            Salvar nota
          </button>
        </div>
      </form>
      <Timeline items={items.slice(0, SHOWN)} url={url} csrf={csrf} />
      {older.length > 0 ? (
        <details>
          <summary class="small" safe>{`Ver mais (${older.length})`}</summary>
          <Timeline items={older} url={url} csrf={csrf} />
        </details>
      ) : (
        ""
      )}
    </section>
  );
}
