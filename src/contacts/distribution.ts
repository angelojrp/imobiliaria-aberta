import { and, asc, count, eq, gte, inArray, isNotNull } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings, contacts, offers, properties, teamMembers } from "../db/schema.js";
import { normalizeWhatsapp } from "../site/settings.js";
import type { TeamMember, Transaction } from "../site/team.js";

/**
 * Quem recebe os contatos do site (#168). O pedido do formulário (#166) fica
 * atribuído a um corretor da Equipe:
 *
 * 1. imóvel com responsável: o responsável, sempre;
 * 2. imóvel sem responsável e rodízio ligado: o próximo da fila, sem fila de
 *    espera nem metas;
 * 3. imóvel sem responsável e número do site: ninguém (null).
 *
 * O pedido do proprietário (#210) ainda não tem imóvel: segue as regras 2 e 3.
 *
 * O botão de WhatsApp do anúncio é um link, sem registro do toque: o rodízio
 * vale para os pedidos do formulário, e o botão de um anúncio sem responsável
 * segue no número do site.
 */

/** Chaves em app_settings: a regra escolhida pelo dono e a última pessoa da fila. */
export const DISTRIBUTION_KEY = "contacts.distribution";
export const ROTATION_LAST_KEY = "contacts.rotation_last";
/** Linha que só serve de trava: serializa a entrada dos pedidos (lockIntake). */
export const INTAKE_LOCK_KEY = "contacts.intake_lock";

/** Número do site recebe, ou rodízio entre os corretores marcados. */
export const DISTRIBUTIONS = ["site", "rotation"] as const;
export type Distribution = (typeof DISTRIBUTIONS)[number];

export const DISTRIBUTION_LABELS: Record<Distribution, string> = {
  site: "Número da imobiliária",
  rotation: "Rodízio entre os corretores marcados",
};

export function isDistribution(value: string): value is Distribution {
  return (DISTRIBUTIONS as readonly string[]).includes(value);
}

/** Pessoa que cabe na fila: marcada, visível no site e com WhatsApp válido. */
export function isEligible(member: TeamMember): boolean {
  return member.inRotation && member.isPublic && normalizeWhatsapp(member.whatsapp) !== null;
}

/**
 * Próxima pessoa da fila. `team` vem na ordem da Equipe; o ponteiro (`lastId`)
 * é a última pessoa que recebeu. Segue a ordem a partir dela e pula quem não
 * cabe na fila (desmarcado, oculto ou sem WhatsApp); se a última saiu da Equipe
 * ou ainda não há ponteiro, começa pela primeira da lista. Null sem ninguém.
 */
export function nextInQueue(team: TeamMember[], lastId: string | null): TeamMember | null {
  const start = lastId === null ? -1 : team.findIndex((member) => member.id === lastId);
  for (let step = 1; step <= team.length; step++) {
    const member = team[(start + step + team.length) % team.length];
    if (member && isEligible(member)) return member;
  }
  return null;
}

/** Lê uma chave; `forUpdate` lê o valor mais recente e o trava até o fim da transação. */
async function readSetting(
  db: Database | Transaction,
  key: string,
  forUpdate = false,
): Promise<string | null> {
  const query = db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .limit(1);
  const [row] = await (forUpdate ? (query as typeof query).for("update") : query);
  return row?.value ?? null;
}

async function writeSetting(db: Database | Transaction, key: string, value: string) {
  await db.insert(appSettings).values({ key, value }).onDuplicateKeyUpdate({ set: { value } });
}

/**
 * Primeira coisa da transação que grava um pedido: toma a trava única dos
 * pedidos. Sem ela, duas transações lendo o mesmo intervalo de `contacts` com
 * FOR UPDATE (a conferência da repetição em 24 h) e depois inserindo se
 * travam uma na outra (deadlock). Com ela, os pedidos entram um por vez, e a
 * vez do rodízio lê o ponteiro já confirmado pelo pedido anterior. O formulário
 * tem limite de envios, então a fila é curta.
 */
export async function lockIntake(tx: Transaction): Promise<void> {
  await tx
    .insert(appSettings)
    .values({ key: INTAKE_LOCK_KEY, value: "1" })
    .onDuplicateKeyUpdate({ set: { value: "1" } });
}

/** Regra em vigor; sem escolha do dono (ou com valor inválido), o número do site. */
export async function getDistribution(db: Database | Transaction): Promise<Distribution> {
  const value = await readSetting(db, DISTRIBUTION_KEY);
  return value !== null && isDistribution(value) ? value : "site";
}

/** Toda a Equipe na ordem, travada até o fim da transação. */
function lockedTeam(tx: Transaction): Promise<TeamMember[]> {
  return tx
    .select()
    .from(teamMembers)
    .orderBy(asc(teamMembers.position), asc(teamMembers.createdAt))
    .for("update");
}

/**
 * Escolhe quem atende um pedido novo, dentro da transação que o grava (que já
 * tomou lockIntake, então os pedidos não correm juntos). No rodízio, trava a
 * Equipe antes de ler e mexer no ponteiro: uma mudança na tela (marcar,
 * desmarcar, excluir) só vale inteira, antes ou depois do pedido.
 */
export async function chooseAssignee(
  tx: Transaction,
  offerId: string | null,
): Promise<string | null> {
  if (offerId !== null) {
    const [property] = await tx
      .select({ responsibleMemberId: properties.responsibleMemberId })
      .from(offers)
      .innerJoin(properties, eq(offers.propertyId, properties.id))
      .where(eq(offers.id, offerId))
      .limit(1);
    if (property?.responsibleMemberId) return property.responsibleMemberId;
  }
  if ((await getDistribution(tx)) !== "rotation") return null;
  const team = await lockedTeam(tx);
  // Depois da trava da Equipe, a regra e o ponteiro são lidos de novo, já confirmados.
  if ((await readSetting(tx, DISTRIBUTION_KEY, true)) !== "rotation") return null;
  const next = nextInQueue(team, await readSetting(tx, ROTATION_LAST_KEY, true));
  if (!next) return null;
  await writeSetting(tx, ROTATION_LAST_KEY, next.id);
  return next.id;
}

/**
 * Salva a tela: a regra e quem está marcado no rodízio. Ids que não são da
 * Equipe são ignorados. Devolve false se a regra for inválida.
 */
export async function saveDistribution(
  db: Database,
  distribution: string,
  markedIds: string[],
): Promise<boolean> {
  if (!isDistribution(distribution)) return false;
  await db.transaction(async (tx) => {
    const team = await lockedTeam(tx);
    const marked = new Set(markedIds);
    const now = new Date();
    for (const member of team) {
      const wanted = marked.has(member.id);
      if (member.inRotation === wanted) continue;
      await tx
        .update(teamMembers)
        .set({ inRotation: wanted, updatedAt: now })
        .where(eq(teamMembers.id, member.id));
    }
    await writeSetting(tx, DISTRIBUTION_KEY, distribution);
  });
  return true;
}

/**
 * Início do mês no horário de Brasília (UTC-3, sem horário de verão desde 2019),
 * como instante UTC: os contatos do mês de cada corretor contam daqui em diante.
 */
export function monthStart(now: Date): Date {
  const local = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1, 3));
}

/** Contatos atribuídos a cada pessoa desde `since`, inclusive os já anonimizados. */
export async function countAssigned(
  db: Database,
  memberIds: string[],
  since: Date,
): Promise<Map<string, number>> {
  if (memberIds.length === 0) return new Map();
  const rows = await db
    .select({ memberId: contacts.assignedMemberId, total: count() })
    .from(contacts)
    .where(
      and(
        isNotNull(contacts.assignedMemberId),
        inArray(contacts.assignedMemberId, memberIds),
        gte(contacts.createdAt, since),
      ),
    )
    .groupBy(contacts.assignedMemberId);
  return new Map(rows.map((row) => [row.memberId as string, Number(row.total)]));
}

/** Linha da tela: a pessoa, se cabe na fila e os contatos dela no mês. */
export interface RotationRow {
  member: TeamMember;
  /** Marcada, visível no site e com WhatsApp válido. */
  eligible: boolean;
  /** Atribuídos a ela neste mês, por rodízio ou por ser a responsável do imóvel. */
  monthContacts: number;
  /** A próxima da fila (só com o rodízio ligado). */
  next: boolean;
}

/** Dados da tela "Quem recebe os contatos do site". */
export interface DistributionOverview {
  distribution: Distribution;
  rows: RotationRow[];
  /** Rodízio ligado, mas ninguém na fila: os pedidos ficam sem atribuição. */
  emptyQueue: boolean;
}

export async function distributionOverview(
  db: Database,
  now: Date = new Date(),
): Promise<DistributionOverview> {
  const [distribution, last, team] = await Promise.all([
    getDistribution(db),
    readSetting(db, ROTATION_LAST_KEY),
    db.select().from(teamMembers).orderBy(asc(teamMembers.position), asc(teamMembers.createdAt)),
  ]);
  const totals = await countAssigned(
    db,
    team.map((member) => member.id),
    monthStart(now),
  );
  const next = distribution === "rotation" ? nextInQueue(team, last) : null;
  return {
    distribution,
    emptyQueue: distribution === "rotation" && next === null,
    rows: team.map((member) => ({
      member,
      eligible: isEligible(member),
      monthContacts: totals.get(member.id) ?? 0,
      next: next?.id === member.id,
    })),
  };
}

/** Quem retorna o pedido: nome e WhatsApp (só dígitos) da pessoa atribuída. */
export interface AssignedContact {
  name: string;
  phone: string;
}

/**
 * Pessoa atribuída ao pedido, para o e-mail de confirmação dizer quem retorna e
 * de qual WhatsApp: só se aparece no site e tem número válido. Sem ela, o
 * e-mail segue a regra de antes (responsável visível ou número do site).
 */
export async function assignedContact(
  db: Database,
  memberId: string | null,
): Promise<AssignedContact | undefined> {
  if (!memberId) return undefined;
  const [member] = await db
    .select({ name: teamMembers.name, whatsapp: teamMembers.whatsapp })
    .from(teamMembers)
    .where(and(eq(teamMembers.id, memberId), eq(teamMembers.isPublic, true)))
    .limit(1);
  const phone = member ? normalizeWhatsapp(member.whatsapp) : null;
  return member && phone ? { name: member.name, phone } : undefined;
}
