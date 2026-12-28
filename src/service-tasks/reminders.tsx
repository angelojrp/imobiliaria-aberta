import { and, eq, isNull, lte } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { dayTimeText } from "../agenda/time.js";
import type { Mailer, MailMessage } from "../auth/mailer.js";
import { absolute, Fact, INK } from "../contacts/confirmation.js";
import { EmailButton, emailShell } from "../contacts/email-shell.js";
import type { ContactKind } from "../contacts/model.js";
import type { Database } from "../db/client.js";
import {
  contactAlertPreferences,
  contacts,
  offers,
  properties,
  serviceTasks,
  users,
} from "../db/schema.js";
import type { PushMessage, PushService } from "../push/service.js";
import type { SiteIdentity, SiteSettings } from "../site/settings.js";
import { TASKS } from "../tasks/model.js";
import { type TaskGuard, unguarded } from "../tasks/runs.js";
import { TASK_REMINDER_SECTION, type TaskTarget } from "./model.js";
import { activeRecord, taskProperty } from "./tasks.js";

/**
 * Lembrete das tarefas (#499, ADR-011 e ADR-022). Sai no primeiro acesso ao site depois
 * da hora marcada, para quem ficou com a tarefa, nos dois canais que já existem: a
 * notificação nos aparelhos ativados e o e-mail, que cada pessoa pode desligar.
 *
 * Os dois dizem só o horário, o tipo do registro e o título do imóvel. O texto da tarefa
 * também fica de fora: é livre e pode ter o nome ou o telefone do cliente.
 */

/** A preferência em Minha conta, citada no rodapé do lembrete. */
const TASK_REMINDER_SETTINGS_PATH = `/painel/seguranca#${TASK_REMINDER_SECTION}`;

// ── Preferência ─────────────────────────────────────────────────────────────

/** A pessoa recebe o lembrete por e-mail? Sem escolha gravada, sim. */
export async function readTaskReminderPreference(db: Database, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ email: contactAlertPreferences.taskEmail })
    .from(contactAlertPreferences)
    .where(eq(contactAlertPreferences.userId, userId))
    .limit(1);
  return row?.email ?? true;
}

/** Grava a escolha da pessoa; vale só para ela e não muda o aviso de contato novo. */
export async function writeTaskReminderPreference(
  db: Database,
  userId: string,
  taskEmail: boolean,
): Promise<void> {
  const now = new Date();
  await db
    .insert(contactAlertPreferences)
    .values({ userId, taskEmail, updatedAt: now })
    .onDuplicateKeyUpdate({ set: { taskEmail, updatedAt: now } });
}

// ── Mensagem ────────────────────────────────────────────────────────────────

/** O que o lembrete pode dizer da tarefa: nada escrito por quem a criou nem do cliente. */
export interface ReminderSubject {
  taskId: string;
  dueAt: Date;
  record: TaskTarget["kind"];
  /** Tipo do pedido, na tarefa de um contato. */
  contactKind: ContactKind | null;
  /** Imóvel da tarefa ou do anúncio do contato; null na ficha e no pedido do proprietário. */
  propertyTitle: string | null;
}

const taskPath = (id: string) => `/painel/atendimento/tarefas/${id}`;

/** "Contato · Casa com quintal", "Pedido de proprietário", "Ficha de cliente" ou o imóvel. */
function about({ record, contactKind, propertyTitle }: ReminderSubject): string {
  if (record === "customer") return "Ficha de cliente";
  const kind =
    record === "property"
      ? "Imóvel"
      : contactKind === "owner"
        ? "Pedido de proprietário"
        : "Contato";
  return propertyTitle ? `${kind} · ${propertyTitle}` : kind;
}

/** A notificação: aparece na tela bloqueada, e o toque abre a tarefa, que pede login. */
export function buildTaskPush(subject: ReminderSubject): PushMessage {
  return {
    title: `Tarefa para ${dayTimeText(subject.dueAt)}`,
    body: about(subject),
    path: taskPath(subject.taskId),
    tag: `tarefa-${subject.taskId}`,
  };
}

/** Assunto, texto e HTML do lembrete. */
export async function buildTaskEmail({
  identity,
  baseUrl,
  subject,
}: {
  identity: SiteIdentity;
  baseUrl: string;
  subject: ReminderSubject;
}): Promise<Omit<MailMessage, "to">> {
  const title = "Lembrete de tarefa";
  const when = dayTimeText(subject.dueAt);
  const link = absolute(baseUrl, taskPath(subject.taskId));
  const settings = absolute(baseUrl, TASK_REMINDER_SETTINGS_PATH);
  const facts: [string, string][] = [
    ["Quando", when],
    ["Sobre", about(subject)],
  ];
  const why = `Você recebeu este lembrete porque uma tarefa do painel de ${identity.name} está com você. O que fazer e os dados do cliente ficam só no painel, que pede login.`;
  const text = [
    `${title} em ${identity.name}.`,
    "",
    ...facts.map(([label, value]) => `${label}: ${value}`),
    "",
    `Ver tarefa: ${link}`,
    "",
    "--",
    why,
    `Para deixar de receber este lembrete, desligue-o em Minha conta: ${settings}`,
  ].join("\n");
  const html = await emailShell({
    identity,
    baseUrl,
    title,
    body: (
      <>
        <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">Lembrete de tarefa</h1>
        <table role="presentation" cellpadding="0" cellspacing="0">
          {facts.map(([label, value]) => (
            <Fact label={label} value={value} />
          ))}
        </table>
        <p style="margin:20px 0 0">
          <EmailButton href={link} label="Ver tarefa" accent={identity.color} />
        </p>
      </>
    ),
    footer: (
      <>
        <p style="margin:0 0 8px" safe>
          {why}
        </p>
        <p style="margin:0">
          <a href={settings} style={`color:${INK}`}>
            Desligar este lembrete em Minha conta
          </a>
        </p>
      </>
    ),
  });
  return { subject: `${title} · ${when}`, text, html };
}

// ── Envio ───────────────────────────────────────────────────────────────────

export interface TaskReminderDeps {
  db: Database;
  mailer: Mailer;
  push: Pick<PushService, "notifyUsers">;
  site: SiteSettings;
  log: FastifyBaseLogger;
  baseUrl: string;
}

/**
 * Reivindica o lembrete: grava reminded_at só se ele ainda não saiu e a tarefa continua
 * aberta, vencida e com a mesma pessoa. Dois acessos ao mesmo tempo, até em processos
 * diferentes, disputam a mesma linha, e só um recebe affectedRows = 1.
 */
async function claimReminder(db: Database, id: string, userId: string, now: Date) {
  const [result] = await db
    .update(serviceTasks)
    .set({ remindedAt: now })
    .where(
      and(
        eq(serviceTasks.id, id),
        eq(serviceTasks.assigneeUserId, userId),
        isNull(serviceTasks.remindedAt),
        isNull(serviceTasks.completedAt),
        lte(serviceTasks.dueAt, now),
      ),
    );
  return result.affectedRows === 1;
}

/**
 * Manda os lembretes vencidos e devolve quantos saíram. O lembrete é reivindicado mesmo
 * sem e-mail de envio nem aparelho: ligar um canal depois não despeja os antigos, e a
 * tarefa está nas pendências de qualquer jeito. Uma falha não é repetida: melhor perder
 * um lembrete que mandar dois. `onFailure` recebe o erro de cada e-mail que não saiu.
 */
export async function sendTaskReminders(
  deps: TaskReminderDeps,
  now: Date,
  onFailure: (error: unknown) => void = () => undefined,
): Promise<number> {
  const { db, mailer, push, site, baseUrl, log } = deps;
  const due = await db
    .select({
      taskId: serviceTasks.id,
      dueAt: serviceTasks.dueAt,
      contactId: serviceTasks.contactId,
      customerId: serviceTasks.customerId,
      contactKind: contacts.kind,
      propertyTitle: properties.title,
      userId: users.id,
      email: users.email,
      emailChoice: contactAlertPreferences.taskEmail,
    })
    .from(serviceTasks)
    .innerJoin(users, eq(serviceTasks.assigneeUserId, users.id))
    .leftJoin(contactAlertPreferences, eq(contactAlertPreferences.userId, users.id))
    .leftJoin(contacts, eq(serviceTasks.contactId, contacts.id))
    .leftJoin(offers, eq(contacts.offerId, offers.id))
    .leftJoin(properties, taskProperty())
    .where(
      and(
        isNull(serviceTasks.remindedAt),
        isNull(serviceTasks.completedAt),
        lte(serviceTasks.dueAt, now),
        activeRecord(now),
      ),
    )
    .orderBy(serviceTasks.dueAt);
  let sent = 0;
  for (const { userId, email, emailChoice, contactId, customerId, ...row } of due) {
    if (!(await claimReminder(db, row.taskId, userId, now))) continue;
    sent += 1;
    const record = contactId ? "contact" : customerId ? "customer" : "property";
    const subject: ReminderSubject = { ...row, record };
    // Não lança: registra só o status ou o código da falha.
    await push.notifyUsers([userId], buildTaskPush(subject));
    if (emailChoice === false || !mailer.isConfigured()) continue;
    try {
      const message = await buildTaskEmail({ identity: await site.identity(), baseUrl, subject });
      await mailer.send({ to: email, ...message });
    } catch (error) {
      const { code } = (error ?? {}) as { code?: unknown };
      log.warn(
        { code: typeof code === "string" ? code : "EUNKNOWN" },
        "lembrete de tarefa não enviado por e-mail",
      );
      onFailure(error);
    }
  }
  if (sent > 0) log.info(`lembretes de tarefa: ${sent}`);
  return sent;
}

const REMINDER_CHECK_MS = TASKS["task-reminders"].intervalMs;

/**
 * Tarefa periódica `task-reminders` (#502): o acesso ao site e o disparo externo a chamam
 * pelo registro (app.tasks), sem segurar nenhuma resposta. As tarefas são marcadas
 * em minutos cheios, então basta conferir uma vez por minuto: o primeiro acesso depois da
 * hora sempre confere. Quem impede o envio duplicado é o banco (claimReminder).
 */
export class TaskReminderDispatcher {
  private checkedMinute = -1;
  private running: Promise<unknown> | null = null;

  constructor(
    private readonly deps: TaskReminderDeps,
    private readonly clock: () => Date = () => new Date(),
    private readonly guard: TaskGuard = unguarded,
  ) {}

  trigger(): void {
    if (this.running) return;
    const now = this.clock();
    const minute = Math.floor(now.getTime() / REMINDER_CHECK_MS);
    if (minute === this.checkedMinute) return;
    this.checkedMinute = minute;
    this.running = this.guard(now, async (run) => {
      await sendTaskReminders(this.deps, now, run.fail);
    })
      .catch((error: unknown) => {
        const { name } = (error ?? {}) as { name?: string };
        this.deps.log.warn({ error: name }, "lembretes de tarefa: falha ao preparar o envio");
      })
      .finally(() => {
        this.running = null;
      });
  }

  /** Espera o envio em andamento, se houver (fechamento da aplicação e testes). */
  async idle(): Promise<void> {
    await this.running;
  }
}
