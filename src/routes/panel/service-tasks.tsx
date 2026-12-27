import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { type Static, Type } from "typebox";
import { addDays, dateToBrasilia, dayTimeText } from "../../agenda/time.js";
import { type CatalogActor, canManageProperty } from "../../catalog/access.js";
import { findProperty } from "../../catalog/catalog.js";
import { findContact } from "../../contacts/contacts.js";
import { findCustomer } from "../../customers/customers.js";
import type { Database } from "../../db/client.js";
import {
  parseTask,
  TASK_PARAMS,
  TASK_TEXT_MAX,
  type TaskFormErrors,
  type TaskFormInput,
  type TaskParam,
  type TaskTarget,
} from "../../service-tasks/model.js";
import {
  type AssigneeChoice,
  canEraseTask,
  completeTask,
  createTask,
  eraseTask,
  findTask,
  listAssigneeChoices,
  reopenTask,
  type TaskSummary,
  updateTask,
} from "../../service-tasks/tasks.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  CsrfField,
  err,
  FORM_ERROR,
  formatDate,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
} from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import {
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  type PanelShell,
  panelShell,
} from "../../views/panel.js";
import {
  CompleteTaskForm,
  ERASE_TASK,
  newTaskUrl,
  REMINDER_DELAY,
  TASK_RECORD_LABELS,
  TaskForm,
  TaskStateChip,
  taskRecordUrl,
  taskUrl,
} from "../../views/service-tasks.js";
import { catalogActorOf } from "./context.js";

/**
 * Avisos fixos das tarefas, também para o mapa das telas do contato, da ficha, do imóvel
 * e do Início, para onde as ações voltam.
 */
export const TASK_NOTICES: Record<string, NoticeMessage> = {
  "tarefa-criada": ok("Tarefa criada."),
  "tarefa-salva": ok("Tarefa salva."),
  "tarefa-concluida": ok("Tarefa concluída."),
  "tarefa-reaberta": ok("Tarefa reaberta."),
  "tarefa-apagada": ok("Tarefa apagada."),
  "tarefa-fechada": err("A tarefa já foi concluída. Reabra-a para editar."),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const strict = { additionalProperties: false } as const;
const csrf = { _csrf: Type.Optional(Type.String({ maxLength: 200 })) };
const recordId = Type.Optional(Type.String({ maxLength: 60 }));
const Params = Type.Object({ id: Type.String({ maxLength: 60 }) }, strict);
const NewQuery = Type.Object({ contato: recordId, cliente: recordId, imovel: recordId }, strict);
const NoticeQuery = Type.Object({ aviso: Type.Optional(Type.String({ maxLength: 40 })) }, strict);
/** Com folga: quem confere, com a mensagem ao lado do campo, é parseTask. */
const TaskBody = Type.Object(
  {
    ...csrf,
    texto: Type.Optional(Type.String({ maxLength: TASK_TEXT_MAX * 8 })),
    dia: Type.Optional(Type.String({ maxLength: 20 })),
    hora: Type.Optional(Type.String({ maxLength: 10 })),
    quem: Type.Optional(Type.String({ maxLength: 60 })),
  },
  strict,
);
const CompleteBody = Type.Object(
  { ...csrf, voltar: Type.Optional(Type.String({ maxLength: 10 })) },
  strict,
);
const CsrfBody = Type.Object(csrf, strict);

/** Hora sugerida numa tarefa nova: a manhã de amanhã. */
const DEFAULT_TIME = "09:00";

export interface TaskPanelOptions {
  db: Database;
  site: SiteSettings;
}

/** O registro de uma tarefa nova, com o nome para o título da tela. */
interface TaskRecord {
  target: TaskTarget;
  name: string;
}

/**
 * Tarefas do atendimento (/painel/atendimento/tarefas, #499): criar a partir de um contato, de uma
 * ficha ou de um imóvel, ver, editar, concluir, reabrir e apagar. Dono e assistente veem
 * todas; o corretor, as dele e as dos registros que pode ver (ADR-011 §2). Tarefa ou
 * registro alheio, inexistente, vencido ou com id malformado: o mesmo 404. O log nunca
 * leva o texto.
 */
export const serviceTaskPanelRoutes: FastifyPluginAsyncTypebox<TaskPanelOptions> = async (
  app,
  { db, site },
) => {
  const page = async (
    request: FastifyRequest,
    reply: FastifyReply,
    title: string,
    content: (shell: PanelShell) => JSX.Element,
    code = 200,
  ) => {
    const shell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title={title} current="inicio">
        {content(shell)}
      </PanelPage>
    );
    return reply.code(code).type("text/html; charset=utf-8").send(html);
  };

  const hidden = (request: FastifyRequest, reply: FastifyReply) =>
    page(
      request,
      reply,
      "Tarefa não encontrada",
      () => (
        <>
          <PanelHead title="Tarefa não encontrada" back={{ href: "/painel", label: "Início" }} />
          <p>Esta tarefa não existe ou é de um registro que você não vê.</p>
        </>
      ),
      404,
    );

  const load = async (request: FastifyRequest, id: string, now: Date) =>
    UUID.test(id) ? findTask(db, catalogActorOf(request), id, now) : null;

  /** O registro da URL, pela matriz de acesso de cada módulo. Um, e só um, parâmetro. */
  const loadRecord = async (
    actor: CatalogActor,
    query: Static<typeof NewQuery>,
    now: Date,
  ): Promise<TaskRecord | null> => {
    const given = (Object.keys(TASK_PARAMS) as TaskParam[]).filter((param) => query[param]);
    const [param] = given;
    const id = param && query[param];
    if (!param || !id || given.length > 1 || !UUID.test(id)) return null;
    const target: TaskTarget = { kind: TASK_PARAMS[param], id };
    if (target.kind === "contact") {
      const contact = await findContact(db, actor, id, now);
      return contact ? { target, name: contact.name } : null;
    }
    if (target.kind === "customer") {
      const customer = await findCustomer(db, actor, id, now);
      return customer ? { target, name: customer.name } : null;
    }
    const property = await findProperty(db, id);
    return property && canManageProperty(actor, property) ? { target, name: property.title } : null;
  };

  /** Para onde a pessoa volta: o registro, se ela o vê, ou o Início. */
  const backOf = (task: TaskSummary) =>
    task.recordName === null
      ? { href: "/painel", label: "Início" }
      : { href: taskRecordUrl(task.record), label: TASK_RECORD_LABELS[task.record.kind] };

  const inputOf = (body: Static<typeof TaskBody>, assignees: AssigneeChoice[]): TaskFormInput => ({
    text: body.texto ?? "",
    day: body.dia ?? "",
    time: body.hora ?? "",
    // Com uma pessoa só, o campo nem aparece.
    assignee: assignees.length === 1 ? (assignees[0]?.id ?? "") : (body.quem ?? ""),
  });

  // ── Criar ─────────────────────────────────────────────────────────────────

  const newPage = (
    request: FastifyRequest,
    reply: FastifyReply,
    { target, name }: TaskRecord,
    assignees: AssigneeChoice[],
    values: TaskFormInput,
    errors?: TaskFormErrors,
  ) => {
    const recordUrl = taskRecordUrl(target);
    return page(
      request,
      reply,
      "Nova tarefa",
      (shell) => (
        <>
          <PanelHead
            title="Nova tarefa"
            back={{ href: recordUrl, label: TASK_RECORD_LABELS[target.kind] }}
          />
          <p class="t2" safe>{`${TASK_RECORD_LABELS[target.kind]} · ${name}`}</p>
          <Notice notice={errors ? FORM_ERROR : undefined} />
          <TaskForm
            action={newTaskUrl(target)}
            cancelHref={recordUrl}
            csrf={shell.csrf}
            kind={target.kind}
            values={values}
            errors={errors}
            assignees={assignees}
            submitLabel="Criar tarefa"
          />
        </>
      ),
      errors ? 422 : 200,
    );
  };

  app.get("/nova", { schema: { querystring: NewQuery } }, async (request, reply) => {
    const actor = catalogActorOf(request);
    const now = new Date();
    const record = await loadRecord(actor, request.query, now);
    if (!record) return hidden(request, reply);
    const assignees = await listAssigneeChoices(db, actor, record.target);
    return newPage(request, reply, record, assignees, {
      text: "",
      day: addDays(dateToBrasilia(now).day, 1),
      time: DEFAULT_TIME,
      assignee: actor.userId,
    });
  });

  app.post(
    "/nova",
    { schema: { querystring: NewQuery, body: TaskBody } },
    async (request, reply) => {
      const actor = catalogActorOf(request);
      const now = new Date();
      const record = await loadRecord(actor, request.query, now);
      if (!record) return hidden(request, reply);
      const assignees = await listAssigneeChoices(db, actor, record.target);
      const values = inputOf(request.body, assignees);
      const parsed = parseTask(values, { now, assignees: assignees.map(({ id }) => id) });
      if (!parsed.ok) return newPage(request, reply, record, assignees, values, parsed.errors);
      const id = await createTask(db, record.target, parsed.value, actor.userId, now);
      if (!id) return hidden(request, reply);
      request.log.info(`painel: tarefa ${id} criada`);
      return reply.redirect(`${taskRecordUrl(record.target)}?aviso=tarefa-criada`, 303);
    },
  );

  // ── Ver ───────────────────────────────────────────────────────────────────

  app.get(
    "/:id",
    { schema: { params: Params, querystring: NoticeQuery } },
    async (request, reply) => {
      const now = new Date();
      const task = await load(request, request.params.id, now);
      if (!task) return hidden(request, reply);
      const url = taskUrl(task.id);
      const { completedAt } = task;
      return page(request, reply, "Tarefa", (shell) => (
        <>
          <PanelHead title="Tarefa" back={backOf(task)} />
          <Notice notice={noticeFor(TASK_NOTICES, request.query.aviso)} />
          <section class="box stack lead-detail" aria-label="Tarefa">
            <p>
              <b class="task-text" safe>
                {task.text}
              </b>
            </p>
            <div class="row">
              <TaskStateChip task={task} now={now} />
            </div>
            <dl class="dl">
              <div>
                <dt>Quando</dt>
                <dd safe>{dayTimeText(task.dueAt)}</dd>
              </div>
              <div>
                <dt>Quem faz</dt>
                <dd safe>{task.assigneeName ?? "Sem responsável"}</dd>
              </div>
              <div>
                <dt safe>{TASK_RECORD_LABELS[task.record.kind]}</dt>
                {task.recordName === null ? (
                  <dd>Você não tem acesso a este registro.</dd>
                ) : (
                  <dd>
                    <a href={taskRecordUrl(task.record)} safe>
                      {task.recordName}
                    </a>
                  </dd>
                )}
              </div>
              <div>
                <dt>Criada</dt>
                <dd safe>
                  {[formatDate(task.createdAt), task.authorName].filter(Boolean).join(" · ")}
                </dd>
              </div>
              {completedAt ? (
                <div>
                  <dt>Concluída</dt>
                  <dd safe>
                    {[formatDate(completedAt), task.completedByName].filter(Boolean).join(" · ")}
                  </dd>
                </div>
              ) : (
                ""
              )}
            </dl>
            {completedAt ? "" : <p class="small t2">{REMINDER_DELAY}</p>}
            <div class="row">
              {completedAt ? (
                <form method="post" action={`${url}/reabrir`}>
                  <CsrfField token={shell.csrf} />
                  <button type="submit" class="btn btn-secondary btn-sm">
                    <Icon name="refresh" size={18} />
                    Reabrir
                  </button>
                </form>
              ) : (
                <>
                  <CompleteTaskForm task={task} csrf={shell.csrf} back="tarefa" primary />
                  <a class="btn btn-secondary" href={`${url}/editar`}>
                    <Icon name="edit" size={18} />
                    Editar
                  </a>
                </>
              )}
              {canEraseTask(catalogActorOf(request), task) ? (
                <ConfirmLink
                  {...ERASE_TASK}
                  href={`${url}/apagar`}
                  action={`${url}/apagar`}
                  csrf={shell.csrf}
                  label="Apagar"
                />
              ) : (
                ""
              )}
            </div>
          </section>
        </>
      ));
    },
  );

  // ── Editar ────────────────────────────────────────────────────────────────

  /** Quem a pessoa pode escolher, mais quem já está com a tarefa. */
  const editChoices = async (actor: CatalogActor, task: TaskSummary) => {
    const choices = await listAssigneeChoices(db, actor, task.record);
    const { assigneeUserId: id, assigneeName: name } = task;
    return id && name !== null && !choices.some((choice) => choice.id === id)
      ? [{ id, name }, ...choices]
      : choices;
  };

  const editPage = (
    request: FastifyRequest,
    reply: FastifyReply,
    task: TaskSummary,
    assignees: AssigneeChoice[],
    values: TaskFormInput,
    errors?: TaskFormErrors,
  ) => {
    const url = taskUrl(task.id);
    return page(
      request,
      reply,
      "Editar tarefa",
      (shell) => (
        <>
          <PanelHead title="Editar tarefa" back={{ href: url, label: "Tarefa" }} />
          <Notice notice={errors ? FORM_ERROR : undefined} />
          <TaskForm
            action={`${url}/editar`}
            cancelHref={url}
            csrf={shell.csrf}
            kind={task.record.kind}
            values={values}
            errors={errors}
            assignees={assignees}
            submitLabel="Salvar"
          />
        </>
      ),
      errors ? 422 : 200,
    );
  };

  app.get("/:id/editar", { schema: { params: Params } }, async (request, reply) => {
    const task = await load(request, request.params.id, new Date());
    if (!task) return hidden(request, reply);
    if (task.completedAt) return reply.redirect(`${taskUrl(task.id)}?aviso=tarefa-fechada`, 303);
    const { day, time } = dateToBrasilia(task.dueAt);
    const assignees = await editChoices(catalogActorOf(request), task);
    return editPage(request, reply, task, assignees, {
      text: task.text,
      day,
      time,
      assignee: task.assigneeUserId ?? "",
    });
  });

  app.post(
    "/:id/editar",
    { schema: { params: Params, body: TaskBody } },
    async (request, reply) => {
      const now = new Date();
      const task = await load(request, request.params.id, now);
      if (!task) return hidden(request, reply);
      const assignees = await editChoices(catalogActorOf(request), task);
      const values = inputOf(request.body, assignees);
      const parsed = parseTask(values, {
        now,
        assignees: assignees.map(({ id }) => id),
        current: task.dueAt,
      });
      if (!parsed.ok) return editPage(request, reply, task, assignees, values, parsed.errors);
      const saved = await updateTask(db, task.id, parsed.value);
      return reply.redirect(
        `${taskUrl(task.id)}?aviso=${saved ? "tarefa-salva" : "tarefa-fechada"}`,
        303,
      );
    },
  );

  // ── Concluir, reabrir e apagar ────────────────────────────────────────────

  app.post(
    "/:id/concluir",
    { schema: { params: Params, body: CompleteBody } },
    async (request, reply) => {
      const now = new Date();
      const actor = catalogActorOf(request);
      const task = await load(request, request.params.id, now);
      if (!task || !(await completeTask(db, task, actor.userId, now))) {
        return hidden(request, reply);
      }
      request.log.info(`painel: tarefa ${task.id} concluída`);
      const { voltar } = request.body;
      const back =
        voltar === "inicio"
          ? "/painel"
          : voltar === "registro"
            ? backOf(task).href
            : taskUrl(task.id);
      return reply.redirect(`${back}?aviso=tarefa-concluida`, 303);
    },
  );

  app.post(
    "/:id/reabrir",
    { schema: { params: Params, body: CsrfBody } },
    async (request, reply) => {
      const task = await load(request, request.params.id, new Date());
      if (!task) return hidden(request, reply);
      await reopenTask(db, task.id);
      return reply.redirect(`${taskUrl(task.id)}?aviso=tarefa-reaberta`, 303);
    },
  );

  /** A tarefa que a pessoa vê e pode apagar; null dá o mesmo 404 da tarefa alheia. */
  const loadErasable = async (request: FastifyRequest, id: string) => {
    const task = await load(request, id, new Date());
    return task && canEraseTask(catalogActorOf(request), task) ? task : null;
  };

  app.get("/:id/apagar", { schema: { params: Params } }, async (request, reply) => {
    const task = await loadErasable(request, request.params.id);
    if (!task) return hidden(request, reply);
    const url = taskUrl(task.id);
    return page(request, reply, "Apagar tarefa", (shell) => (
      <ConfirmContent {...ERASE_TASK} action={`${url}/apagar`} csrf={shell.csrf} cancelHref={url} />
    ));
  });

  app.post(
    "/:id/apagar",
    { schema: { params: Params, body: CsrfBody } },
    async (request, reply) => {
      const task = await loadErasable(request, request.params.id);
      if (!task) return hidden(request, reply);
      await eraseTask(db, task.id);
      request.log.info(`painel: tarefa ${task.id} apagada`);
      return reply.redirect(`${backOf(task).href}?aviso=tarefa-apagada`, 303);
    },
  );
};
