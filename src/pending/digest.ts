import { and, eq, isNull, ne, or } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Mailer, MailMessage } from "../auth/mailer.js";
import { type CatalogActor, managedPropertiesFilter } from "../catalog/access.js";
import { OFFER_PURPOSE_LABELS } from "../catalog/model.js";
import { countContacts, listStalledContacts } from "../contacts/contacts.js";
import { readStalledDays } from "../contacts/stalled.js";
import { listExpiringCustomers } from "../customers/customers.js";
import type { Database } from "../db/client.js";
import { type Role, users, weeklyDigests } from "../db/schema.js";
import { listExpiringDemands } from "../demands/demands.js";
import { loadInstallationProfile } from "../news/audience.js";
import { NEWS_TYPE_LABELS, type NewsItem } from "../news/contract.js";
import type { NewsFeedService } from "../news/fetch.js";
import { weekNews } from "../news/news.js";
import { AUTHORIZATION_TYPE_LABELS, expiryBadge } from "../owners/model.js";
import {
  type ExpiringAuthorization,
  listExpiringAuthorizations,
  listUnauthorizedListings,
} from "../owners/owners.js";
import type { RetentionCase } from "../retention/model.js";
import { loadRetentionNotices, type RetentionNotice } from "../retention/overview.js";
import { listDueTasks } from "../service-tasks/tasks.js";
import type { SiteSettings } from "../site/settings.js";
import { memberIdOfUser } from "../site/team.js";
import { loadRangeTotals } from "../stats/counters.js";
import { type DayRange, localDay } from "../stats/model.js";
import { TASKS } from "../tasks/model.js";
import { type TaskGuard, unguarded } from "../tasks/runs.js";
import { loadTerms, type TermNotice, termNotices } from "../terms/overview.js";
import { CRECI_FIELD_PATH, creciPending } from "./creci.js";
import { digestEnabled, digestRanges, digestWeek, isDigestDue, plural, shortDay } from "./model.js";
import { loadPending, type PendingGroup, pendingCount, readStaleDays } from "./pending.js";

/**
 * Resumo semanal por e-mail (#156): números da semana fechada (segunda a
 * domingo) e as pendências, para quem o deixou ligado. Disparo no primeiro
 * acesso ao site a partir de segunda às 7h (handbook de infra, §1): sem cron.
 */

// ── Preferência ─────────────────────────────────────────────────────────────

/** A pessoa recebe o resumo? A escolha gravada ou o padrão do papel. */
export async function readDigestPreference(
  db: Database,
  user: { id: string; role: Role },
): Promise<boolean> {
  const [row] = await db
    .select({ enabled: weeklyDigests.enabled })
    .from(weeklyDigests)
    .where(eq(weeklyDigests.userId, user.id))
    .limit(1);
  return digestEnabled(user.role, row?.enabled);
}

/** Grava a escolha da pessoa; vale só para ela. */
export async function writeDigestPreference(
  db: Database,
  userId: string,
  enabled: boolean,
): Promise<void> {
  const now = new Date();
  await db
    .insert(weeklyDigests)
    .values({ userId, enabled, lastSentWeek: null, updatedAt: now })
    .onDuplicateKeyUpdate({ set: { enabled, updatedAt: now } });
}

// ── Texto ───────────────────────────────────────────────────────────────────

const numberFormat = new Intl.NumberFormat("pt-BR");

function change(current: number, previous: number): string {
  if (previous === 0) return current === 0 ? "" : " (na semana anterior, nenhuma)";
  const percent = Math.round(((current - previous) / previous) * 100);
  if (percent === 0) return " (igual à semana anterior)";
  return ` (${percent > 0 ? "+" : "−"}${numberFormat.format(Math.abs(percent))}% em relação à semana anterior)`;
}

/** Quantas linhas de cada grupo entram no e-mail; o resto fica para o painel. */
const ITEMS_PER_GROUP = 10;

export interface DigestContent {
  name: string;
  siteName: string;
  baseUrl: string;
  range: DayRange;
  totals: { views: number; whatsappClicks: number };
  previous: { views: number; whatsappClicks: number };
  groups: PendingGroup[];
  /** Contatos novos sem resposta (#166): só a contagem, nunca nome ou telefone. */
  newContacts: number;
  /** Tarefas de hoje e atrasadas da pessoa (#499): só a contagem, nunca o texto. */
  dueTasks?: number;
  /** Contatos em atendimento parados (#490): só a contagem. */
  stalledContacts?: number;
  /** Fichas de cliente perto de sair (#487): só a contagem, nunca o nome (ADR-011). */
  expiringCustomers?: number;
  /** Procuras perto de perder os dados do cliente (#574): só a contagem (ADR-011). */
  expiringDemands?: number;
  /** Imóveis no ar sem autorização válida registrada (#577): só a contagem. */
  unauthorizedListings?: number;
  /** Autorizações perto de vencer (#171): título do imóvel e validade. */
  authorizations: ExpiringAuthorization[];
  /** O site está no ar sem CRECI (#576), só para o dono. */
  missingCreci?: boolean;
  /** Avisos dos prazos de guarda (#483), só para o dono. */
  retention?: RetentionNotice[];
  /** Textos iniciais novos para comparar (#484), só para o dono. */
  terms?: TermNotice[];
  /** Novidades do projeto da semana (#204), já filtradas para a pessoa: tipo e título. */
  news?: Pick<NewsItem, "type" | "title">[];
}

/** Assunto e texto do resumo. O assunto não leva dado cadastrado, só números fixos. */
export function digestMessage(content: DigestContent): Omit<MailMessage, "to"> {
  const {
    totals,
    previous,
    groups,
    newContacts,
    dueTasks = 0,
    stalledContacts = 0,
    expiringCustomers = 0,
    expiringDemands = 0,
    unauthorizedListings = 0,
    authorizations,
    missingCreci = false,
    retention = [],
    terms = [],
    news = [],
  } = content;
  const count =
    pendingCount(groups) +
    newContacts +
    dueTasks +
    stalledContacts +
    expiringCustomers +
    expiringDemands +
    unauthorizedListings +
    authorizations.length +
    retention.length +
    terms.length +
    (missingCreci ? 1 : 0);
  const lines = [
    `Olá, ${content.name}.`,
    "",
    `Sua semana em ${content.siteName}, de ${shortDay(content.range.start)} a ${shortDay(content.range.end)}:`,
    "",
    `- ${plural(totals.views, "visualização", "visualizações")} dos anúncios${change(totals.views, previous.views)}`,
    `- ${plural(totals.whatsappClicks, "clique", "cliques")} no WhatsApp${change(totals.whatsappClicks, previous.whatsappClicks)}`,
    "",
  ];
  if (count === 0) {
    lines.push("Nenhuma pendência. Bom trabalho!", "");
  } else {
    lines.push(`${plural(count, "pendência", "pendências")}:`, "");
    if (retention.length > 0) {
      lines.push(`Prazos de guarda (${retention.length}):`);
      for (const item of retention) lines.push(`- ${item.title}. ${item.text}`);
      lines.push("");
    }
    if (terms.length > 0) {
      lines.push(`Termos e privacidade (${terms.length}):`);
      for (const item of terms) lines.push(`- ${item.title}. ${item.text}`);
      lines.push("");
    }
    if (missingCreci) {
      lines.push(`Seu site está sem CRECI: preencha em ${content.baseUrl}${CRECI_FIELD_PATH}`, "");
    }
    if (dueTasks > 0) {
      lines.push(
        `Tarefas de hoje e atrasadas (${dueTasks}): veja pelo painel, em ${content.baseUrl}/painel`,
        "",
      );
    }
    if (newContacts > 0) {
      lines.push(
        `Contatos sem resposta (${newContacts}): responda pelo painel, em ${content.baseUrl}/painel/contatos`,
        "",
      );
    }
    if (stalledContacts > 0) {
      lines.push(
        `Contatos parados (${stalledContacts}): veja pelo painel, em ${content.baseUrl}/painel`,
        "",
      );
    }
    if (expiringCustomers > 0) {
      lines.push(
        `Fichas de cliente perto de sair (${expiringCustomers}): veja pelo painel, em ${content.baseUrl}/painel`,
        "",
      );
    }
    if (expiringDemands > 0) {
      lines.push(
        `Procuras perto de perder os dados do cliente (${expiringDemands}): veja pelo painel, em ${content.baseUrl}/painel`,
        "",
      );
    }
    if (unauthorizedListings > 0) {
      lines.push(
        `Publicados sem autorização registrada (${unauthorizedListings}): veja pelo painel, em ${content.baseUrl}/painel`,
        "",
      );
    }
    if (authorizations.length > 0) {
      lines.push(`Autorizações perto de vencer (${authorizations.length}):`);
      for (const item of authorizations.slice(0, ITEMS_PER_GROUP)) {
        lines.push(
          `- ${item.propertyTitle} (${AUTHORIZATION_TYPE_LABELS[item.authType]}): ${expiryBadge(item.daysLeft).text}`,
        );
      }
      if (authorizations.length > ITEMS_PER_GROUP) {
        lines.push(`- e mais ${authorizations.length - ITEMS_PER_GROUP} no painel`);
      }
      lines.push("");
    }
    for (const group of groups) {
      if (group.items.length === 0) continue;
      lines.push(`${group.title} (${group.items.length}):`);
      for (const item of group.items.slice(0, ITEMS_PER_GROUP)) {
        lines.push(`- ${item.title} (${OFFER_PURPOSE_LABELS[item.purpose]}): ${item.detail}`);
      }
      if (group.items.length > ITEMS_PER_GROUP) {
        lines.push(`- e mais ${group.items.length - ITEMS_PER_GROUP} no painel`);
      }
      lines.push("");
    }
  }
  if (news.length > 0) {
    lines.push(`Novidades do projeto na semana (${news.length}):`);
    for (const item of news.slice(0, ITEMS_PER_GROUP)) {
      lines.push(`- ${NEWS_TYPE_LABELS[item.type]}: ${item.title}`);
    }
    if (news.length > ITEMS_PER_GROUP) {
      lines.push(`- e mais ${news.length - ITEMS_PER_GROUP} no painel`);
    }
    lines.push(`Leia no painel: ${content.baseUrl}/painel/novidades`, "");
  }
  lines.push(
    `Abrir o painel: ${content.baseUrl}/painel`,
    "",
    "Você recebe este resumo toda segunda-feira. Para não receber mais, desmarque “Receber o resumo semanal” em Painel › Minha conta.",
  );
  return {
    subject:
      count === 0
        ? "Sua semana no site"
        : `Sua semana no site · ${plural(count, "pendência", "pendências")}`,
    text: lines.join("\n"),
  };
}

// ── Envio ───────────────────────────────────────────────────────────────────

export interface DigestDeps {
  db: Database;
  mailer: Mailer;
  site: SiteSettings;
  baseUrl: string;
  log: FastifyBaseLogger;
  /** Feed de Novidades guardado (#204): os itens da semana entram no resumo. */
  news?: NewsFeedService;
  /** Prazos de guarda cuja variável não serve (#483). */
  invalidRetention?: readonly RetentionCase[];
}

export interface DigestRunResult {
  week: string;
  sent: number;
  /** Motivo de não ter tentado: fora do horário ou sem e-mail de envio. */
  skipped?: "not-due" | "no-mailer";
}

/**
 * Reivindica a semana para a pessoa: grava last_sent_week só se ainda não era
 * essa semana. Duas execuções ao mesmo tempo (dois processos, duas
 * requisições) disputam a mesma linha; só uma recebe affectedRows = 1.
 */
async function claimWeek(db: Database, userId: string, week: string, now: Date) {
  await db
    .insert(weeklyDigests)
    .values({ userId, enabled: null, lastSentWeek: null, updatedAt: now })
    .onDuplicateKeyUpdate({ set: { userId } });
  const [result] = await db
    .update(weeklyDigests)
    .set({ lastSentWeek: week })
    .where(
      and(
        eq(weeklyDigests.userId, userId),
        or(isNull(weeklyDigests.lastSentWeek), ne(weeklyDigests.lastSentWeek, week)),
      ),
    );
  return result.affectedRows === 1;
}

/**
 * Manda o resumo da semana de `now` a quem o tem ligado e ainda não o recebeu.
 * Quem passou a ter acesso nesta semana espera a próxima segunda. Sem e-mail
 * de envio, não reivindica nada: o resumo sai quando o dono configurar.
 * `onFailure` recebe o erro de cada resumo que não saiu.
 */
export async function sendWeeklyDigests(
  deps: DigestDeps,
  now: Date,
  onFailure: (error: unknown) => void = () => undefined,
): Promise<DigestRunResult> {
  const { db, mailer, site, baseUrl, log } = deps;
  const week = digestWeek(now);
  if (!isDigestDue(now)) return { week, sent: 0, skipped: "not-due" };
  if (!mailer.isConfigured()) return { week, sent: 0, skipped: "no-mailer" };

  const candidates = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      enabled: weeklyDigests.enabled,
      lastSentWeek: weeklyDigests.lastSentWeek,
      createdAt: users.createdAt,
    })
    .from(users)
    .leftJoin(weeklyDigests, eq(weeklyDigests.userId, users.id));
  const recipients = candidates.filter(
    (user) =>
      digestEnabled(user.role, user.enabled) &&
      user.lastSentWeek !== week &&
      localDay(user.createdAt) < week,
  );
  if (recipients.length === 0) return { week, sent: 0 };

  const [identity, staleDays, stalledDays, feed] = await Promise.all([
    site.identity(),
    readStaleDays(db),
    readStalledDays(db),
    deps.news ? deps.news.current() : null,
  ]);
  const { current, previous } = digestRanges(week);
  const profile = feed && feed.items.length > 0 ? await loadInstallationProfile(db) : null;
  const retention = await loadRetentionNotices(db, deps.invalidRetention ?? [], now);
  const terms = termNotices(await loadTerms(db));
  const missingCreci = await creciPending(db, identity.creci);
  let sent = 0;
  for (const user of recipients) {
    if (!(await claimWeek(db, user.id, week, now))) continue;
    try {
      const memberId = user.role === "broker" ? await memberIdOfUser(db, user.id) : null;
      const actor: CatalogActor = { userId: user.id, role: user.role, memberId };
      const scope = managedPropertiesFilter(actor);
      const [
        totals,
        previousTotals,
        groups,
        contactTotals,
        stalled,
        authorizations,
        customers,
        demands,
        tasks,
        unauthorized,
      ] = await Promise.all([
        loadRangeTotals(db, { range: current, scope }),
        loadRangeTotals(db, { range: previous, scope }),
        loadPending({ db, scope, now, staleDays }),
        countContacts(db, actor, now),
        listStalledContacts(db, actor, now, stalledDays),
        listExpiringAuthorizations(db, actor, now),
        listExpiringCustomers(db, actor, now),
        listExpiringDemands(db, actor, now),
        listDueTasks(db, actor, now),
        listUnauthorizedListings(db, actor, now),
      ]);
      const message = digestMessage({
        name: user.name,
        siteName: identity.name,
        baseUrl,
        range: current,
        totals,
        previous: previousTotals,
        groups,
        newContacts: contactTotals.new,
        dueTasks: tasks.length,
        stalledContacts: stalled.length,
        expiringCustomers: customers.length,
        expiringDemands: demands.length,
        unauthorizedListings: unauthorized.length,
        authorizations,
        missingCreci: user.role === "owner" && missingCreci,
        retention: user.role === "owner" ? retention : [],
        terms: user.role === "owner" ? terms : [],
        news: feed && profile ? weekNews(feed.items, profile, user.role, current) : [],
      });
      await mailer.send({ to: user.email, ...message });
      sent++;
    } catch (error) {
      // A semana já foi reivindicada: melhor perder um resumo que mandar dois.
      const { name, code } = error as { name?: string; code?: string };
      log.warn({ error: name, code }, "resumo semanal: envio falhou");
      onFailure(error);
    }
  }
  if (sent > 0) log.info(`resumo semanal: ${sent} enviado(s)`);
  return { week, sent };
}

/** Intervalo mínimo entre tentativas quando a semana ainda não fechou (sem e-mail, falha). */
const RETRY_MS = TASKS["weekly-digest"].intervalMs;

/**
 * Dispara o resumo no primeiro acesso da semana, sem segurar a resposta. Guarda
 * em memória a semana concluída: depois dela, as requisições não consultam o
 * banco até a segunda seguinte. A garantia de não duplicar está no banco
 * (claimWeek), não aqui; vários processos podem tentar juntos.
 */
export class WeeklyDigestScheduler {
  private doneWeek: string | null = null;
  private nextAttemptAt = 0;
  private running: Promise<unknown> | null = null;

  constructor(
    private readonly deps: DigestDeps,
    private readonly clock: () => Date = () => new Date(),
    private readonly guard: TaskGuard = unguarded,
  ) {}

  trigger(): void {
    if (this.running) return;
    const now = this.clock();
    if (!isDigestDue(now)) return;
    if (this.doneWeek === digestWeek(now) || now.getTime() < this.nextAttemptAt) return;
    this.nextAttemptAt = now.getTime() + RETRY_MS;
    this.running = this.guard(now, async (run) => {
      const result = await sendWeeklyDigests(this.deps, now, run.fail);
      if (!result.skipped) this.doneWeek = result.week;
    })
      .then((retryAt) => {
        if (retryAt) this.nextAttemptAt = retryAt.getTime();
      })
      .catch((error: unknown) => {
        const { name } = error as { name?: string };
        this.deps.log.warn({ error: name }, "resumo semanal: falha ao preparar o envio");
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
