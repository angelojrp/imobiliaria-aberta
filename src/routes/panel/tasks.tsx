import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { Database } from "../../db/client.js";
import type { SiteSettings } from "../../site/settings.js";
import { TRIGGER_LATE_MS } from "../../tasks/model.js";
import type { TaskRegistry } from "../../tasks/registry.js";
import { readTaskStates } from "../../tasks/runs.js";
import {
  generateTriggerKey,
  readTrigger,
  removeTriggerKey,
  type TriggerView,
} from "../../tasks/trigger-key.js";
import { Notice, type NoticeMessage, noticeFor, okKeep, Section, warn } from "../../views/forms.js";
import {
  type Confirmation,
  ConfirmContent,
  PanelHead,
  PanelPage,
  panelShell,
  SETTINGS_BACK,
} from "../../views/panel.js";
import {
  NewTriggerKey,
  REMOVE_KEY_CONFIRMATION,
  REPLACE_KEY_CONFIRMATION,
  replaceKeyPath,
  TASKS_PANEL_PATH,
  TASKS_REMOVE_PATH,
  TaskList,
  TasksIntro,
  TriggerSituation,
} from "../../views/tasks.js";
import { assetUrl } from "../assets.js";
import { requireOwner } from "./context.js";
import { COPY_SCRIPT } from "./google.js";

const NOTICES: Record<string, NoticeMessage> = {
  desligado: okKeep("Disparo externo desligado. A chave foi apagada."),
  mudou: warn("A chave já tinha mudado, e nada foi feito agora. Confira a situação abaixo."),
};

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);
const KeyParams = Type.Object({ id: Type.String({ maxLength: 36 }) });

/** Sem disparo há mais que o limite, contado da chave quando nenhum chegou. */
const isLate = ({ lastCallAt, createdAt }: TriggerView, now: Date) =>
  now.getTime() - (lastCallAt ?? createdAt).getTime() > TRIGGER_LATE_MS;

/**
 * Tela "Tarefas agendadas" (/painel/tarefas, #502), só do dono: a chave do
 * disparo externo, o último disparo e o resultado de cada tarefa. A chave sai só
 * na resposta que a gerou; recarregar essa resposta não gera outra.
 */
export const taskPanelRoutes: FastifyPluginAsyncTypebox<{
  db: Database;
  site: SiteSettings;
  baseUrl: string;
  tasks: TaskRegistry;
}> = async (app, { db, site, baseUrl, tasks }) => {
  app.addHook("onRequest", requireOwner);

  async function render(
    request: FastifyRequest,
    reply: FastifyReply,
    { notice, newKey }: { notice?: NoticeMessage | undefined; newKey?: string } = {},
  ) {
    const [identity, trigger, states] = await Promise.all([
      site.identity(),
      readTrigger(db),
      readTaskStates(db, tasks.ids),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const now = new Date();
    const html = await (
      <PanelPage
        shell={shell}
        title="Tarefas agendadas"
        current="configuracoes"
        scripts={[assetUrl(COPY_SCRIPT)]}
      >
        <PanelHead title="Tarefas agendadas" back={SETTINGS_BACK} />
        <Notice notice={notice} />
        {newKey ? <NewTriggerKey value={newKey} baseUrl={baseUrl} /> : ""}
        <Section title="Como funciona">
          <TasksIntro />
        </Section>
        <Section title="Disparo externo" id="disparo">
          <TriggerSituation
            trigger={trigger}
            late={trigger !== null && isLate(trigger, now)}
            hasNewKey={newKey !== undefined}
            baseUrl={baseUrl}
            csrf={shell.csrf}
          />
        </Section>
        <Section title="Tarefas" id="tarefas">
          <TaskList ids={tasks.ids} states={states} now={now} />
        </Section>
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  }

  async function confirm(
    request: FastifyRequest,
    reply: FastifyReply,
    confirmation: Confirmation,
    action: string,
  ) {
    const shell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title={confirmation.title} current="configuracoes">
        <ConfirmContent
          {...confirmation}
          action={action}
          csrf={shell.csrf}
          cancelHref={TASKS_PANEL_PATH}
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  }

  const changed = (reply: FastifyReply) => reply.redirect(`${TASKS_PANEL_PATH}?aviso=mudou`, 303);

  app.get("/", { schema: { querystring: Query } }, (request, reply) =>
    render(request, reply, { notice: noticeFor(NOTICES, request.query.aviso) }),
  );

  app.post("/chave", { schema: { body: CsrfBody } }, async (request, reply) => {
    const newKey = await generateTriggerKey(db, null);
    if (!newKey) return changed(reply);
    request.log.info("tarefas: chave do disparo externo gerada");
    return render(request, reply, { newKey });
  });

  app.get("/chave/:id/trocar", { schema: { params: KeyParams } }, async (request, reply) => {
    const trigger = await readTrigger(db);
    if (trigger?.id !== request.params.id) return changed(reply);
    return confirm(request, reply, REPLACE_KEY_CONFIRMATION, replaceKeyPath(trigger.id));
  });

  app.post(
    "/chave/:id/trocar",
    { schema: { params: KeyParams, body: CsrfBody } },
    async (request, reply) => {
      const newKey = await generateTriggerKey(db, request.params.id);
      if (!newKey) return changed(reply);
      request.log.info("tarefas: chave do disparo externo trocada");
      return render(request, reply, { newKey });
    },
  );

  app.get("/desligar", (request, reply) =>
    confirm(request, reply, REMOVE_KEY_CONFIRMATION, TASKS_REMOVE_PATH),
  );

  app.post("/desligar", { schema: { body: CsrfBody } }, async (request, reply) => {
    await removeTriggerKey(db);
    request.log.info("tarefas: disparo externo desligado");
    return reply.redirect(`${TASKS_PANEL_PATH}?aviso=desligado`, 303);
  });
};
