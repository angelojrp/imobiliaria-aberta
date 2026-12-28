import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { and, asc, count, eq, inArray, ne } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  accounts,
  appSettings,
  passkeys,
  type Role,
  sessions,
  teamMembers,
  users,
} from "../db/schema.js";
import { insertMember, linkMemberToUser } from "../site/team.js";
import { IDENTITY_PROVIDER_ID } from "./identity-provider.js";
import { secondEntrySnoozeKey } from "./second-entry.js";

/** Marca gravada quando o instalador cria o primeiro dono; fecha o instalador. */
const INSTALLED_KEY = "owner_created_at";
/** Dono criado pelo instalador, gravado junto com a marca; a retomada só abre a sessão dele. */
const INSTALLED_OWNER_KEY = "owner_id";

export class EmailTakenError extends Error {
  constructor() {
    super("E-mail já cadastrado.");
  }
}

/** A pessoa da Equipe escolhida não existe ou já está ligada a outro acesso (#139). */
export class MemberUnavailableError extends Error {
  constructor() {
    super("Pessoa da Equipe indisponível.");
  }
}

/** A Equipe já está no limite e não cabe a pessoa nova do convite (#139). */
export class TeamFullError extends Error {
  constructor() {
    super("Equipe cheia.");
  }
}

export class AlreadyInstalledError extends Error {
  constructor() {
    super("Instalação já concluída.");
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Compara o código digitado com INSTALL_CODE em tempo constante. */
export function installCodeMatches(expected: string | undefined, typed: string): boolean {
  if (!expected) return false;
  const digest = (value: string) => createHash("sha256").update(value.trim()).digest();
  return timingSafeEqual(digest(expected), digest(typed));
}

export async function isInstalled(db: Database): Promise<boolean> {
  const [row] = await db
    .select({ key: appSettings.key })
    .from(appSettings)
    .where(eq(appSettings.key, INSTALLED_KEY))
    .limit(1);
  return row !== undefined;
}

/** Prazo, depois da criação do dono, em que o /instalar ainda aceita a retomada. */
export const RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Dono que o instalador criou e que ainda não cadastrou a passkey: nas 24 horas
 * seguintes à instalação, enquanto o site não tem nenhuma passkey, o /instalar
 * reabre a sessão do primeiro dono com o código de instalação. Assim a
 * instalação não fica sem saída se a sessão inicial falhar ou a página fechar
 * antes da passkey (#118). Com a primeira passkey, ou passado o prazo, o
 * instalador fecha de vez. O prazo deixa de fora os sites antigos, cujo dono
 * entrava por link de e-mail e pode nunca ter cadastrado passkey.
 */
export async function ownerAwaitingPasskey(
  db: Database,
  now = new Date(),
): Promise<string | undefined> {
  const marks = await db
    .select({ key: appSettings.key, value: appSettings.value })
    .from(appSettings)
    .where(inArray(appSettings.key, [INSTALLED_KEY, INSTALLED_OWNER_KEY]));
  const mark = (key: string) => marks.find((item) => item.key === key)?.value;
  const installedAt = Date.parse(mark(INSTALLED_KEY) ?? "");
  if (!(now.getTime() - installedAt <= RESUME_WINDOW_MS)) return undefined;
  const [anyPasskey] = await db.select({ id: passkeys.id }).from(passkeys).limit(1);
  if (anyPasskey) return undefined;
  // O dono gravado pelo instalador (#147); sem a marca, o dono mais antigo.
  const createdOwner = mark(INSTALLED_OWNER_KEY);
  const [owner] = await db
    .select({ id: users.id })
    .from(users)
    .where(
      createdOwner
        ? and(eq(users.id, createdOwner), eq(users.role, "owner"))
        : eq(users.role, "owner"),
    )
    .orderBy(asc(users.createdAt))
    .limit(1);
  return owner?.id;
}

function isDuplicateKey(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause ?? error;
  return (cause as { code?: string }).code === "ER_DUP_ENTRY";
}

interface NewUser {
  name: string;
  email: string;
  role: Role;
}

function userRow({ name, email, role }: NewUser) {
  const now = new Date();
  return {
    id: randomUUID(),
    name: name.trim(),
    email: normalizeEmail(email),
    role,
    emailVerified: false,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Cria o primeiro dono e grava as configurações iniciais (ex.: identidade do
 * site) na mesma transação. A marca de instalação tem chave primária fixa: duas
 * instalações simultâneas não criam dois donos, porque a segunda falha na marca.
 */
export async function installOwner(
  db: Database,
  owner: Omit<NewUser, "role">,
  settings: { key: string; value: string }[] = [],
  /**
   * `sub` da conta do dono no provedor de identidade (#414): ele nasce vinculado
   * e com o e-mail confirmado por quem provisiona. Sem a confirmação, a entrada
   * pelo link, depois de desligado o modo, apagaria o vínculo (Better Auth,
   * revokeUnprovenAccountAccess).
   */
  providerSub?: string,
): Promise<string> {
  const row = userRow({ ...owner, role: "owner" });
  if (providerSub) row.emailVerified = true;
  try {
    await db.transaction(async (tx) => {
      await tx.insert(appSettings).values({ key: INSTALLED_KEY, value: new Date().toISOString() });
      await tx.insert(users).values(row);
      await tx.insert(appSettings).values({ key: INSTALLED_OWNER_KEY, value: row.id });
      if (providerSub) {
        await tx.insert(accounts).values({
          id: randomUUID(),
          providerId: IDENTITY_PROVIDER_ID,
          accountId: providerSub,
          userId: row.id,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        });
      }
      if (settings.length > 0) await tx.insert(appSettings).values(settings);
    });
  } catch (error) {
    if (isDuplicateKey(error)) throw new AlreadyInstalledError();
    throw error;
  }
  return row.id;
}

/** Convida uma pessoa para o painel (ação do dono). */
export async function createUser(db: Database, user: NewUser): Promise<string> {
  const row = userRow(user);
  try {
    await db.insert(users).values(row);
  } catch (error) {
    if (isDuplicateKey(error)) throw new EmailTakenError();
    throw error;
  }
  return row.id;
}

/** Pessoa da Equipe do corretor convidado: uma que já existe ou uma nova, com o WhatsApp. */
export type BrokerMember = { memberId: string } | { whatsapp: string };

/**
 * Convida um corretor (#139) e liga o acesso a uma pessoa da Equipe, na mesma
 * transação: uma que já existe e ainda não tem acesso, ou uma nova, criada com
 * o nome do convite e visível no site. Um acesso, uma pessoa.
 */
export async function inviteBroker(
  db: Database,
  broker: Omit<NewUser, "role">,
  member: BrokerMember,
): Promise<string> {
  const row = userRow({ ...broker, role: "broker" });
  try {
    await db.transaction(async (tx) => {
      await tx.insert(users).values(row);
      if ("memberId" in member) {
        if (!(await linkMemberToUser(tx, member.memberId, row.id))) {
          throw new MemberUnavailableError();
        }
        return;
      }
      const data = {
        name: row.name,
        role: "",
        creci: null,
        whatsapp: member.whatsapp,
        instagram: null,
        isPublic: true,
      };
      if (!(await insertMember(tx, data, row.id))) throw new TeamFullError();
    });
  } catch (error) {
    if (isDuplicateKey(error)) throw new EmailTakenError();
    throw error;
  }
  return row.id;
}

/**
 * Usuários com a quantidade de passkeys e de sessões ativas, se têm conta do
 * provedor de identidade vinculada (`linked`) e, do corretor, a pessoa da Equipe.
 * `invited`: nunca entrou (o link de acesso confirma o e-mail, e a passkey exige
 * ter entrado), então o convite ainda vale reenviar.
 */
export async function listUsers(db: Database) {
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      emailVerified: users.emailVerified,
      memberName: teamMembers.name,
    })
    .from(users)
    .leftJoin(teamMembers, eq(teamMembers.userId, users.id))
    .orderBy(asc(users.createdAt));
  const passkeyCounts = await db
    .select({ userId: passkeys.userId, total: count() })
    .from(passkeys)
    .groupBy(passkeys.userId);
  const sessionCounts = await db
    .select({ userId: sessions.userId, total: count() })
    .from(sessions)
    .groupBy(sessions.userId);
  const linked = new Set(
    (
      await db
        .select({ userId: accounts.userId })
        .from(accounts)
        .where(eq(accounts.providerId, IDENTITY_PROVIDER_ID))
    ).map((item) => item.userId),
  );
  const byUser = (list: { userId: string; total: number }[], id: string) =>
    list.find((item) => item.userId === id)?.total ?? 0;
  return rows.map(({ emailVerified, ...row }) => {
    const counts = {
      passkeys: byUser(passkeyCounts, row.id),
      sessions: byUser(sessionCounts, row.id),
    };
    const invited = !emailVerified && counts.passkeys === 0 && counts.sessions === 0;
    return { ...row, ...counts, invited, linked: linked.has(row.id) };
  });
}

export async function findUser(db: Database, id: string) {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row;
}

export type RemoveUserResult = "removed" | "not-found" | "self" | "not-owner";

/**
 * O dono remove outra pessoa; sessões e passkeys saem junto (chave estrangeira
 * em cascata). As linhas dos donos ficam travadas na transação: dois donos que
 * se removem ao mesmo tempo não deixam a instalação sem dono, porque a segunda
 * remoção vê que quem pediu já não é dono.
 */
export async function removeUser(
  db: Database,
  actorId: string,
  targetId: string,
): Promise<RemoveUserResult> {
  if (actorId === targetId) return "self";
  return db.transaction(async (tx) => {
    const owners = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, "owner"))
      .for("update");
    if (!owners.some((owner) => owner.id === actorId)) return "not-owner";
    const [target] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, targetId))
      .for("update");
    if (!target) return "not-found";
    await tx.delete(users).where(eq(users.id, targetId));
    // Sem chave estrangeira: o adiamento do aviso de entrada (#530) sai junto.
    await tx.delete(appSettings).where(eq(appSettings.key, secondEntrySnoozeKey(targetId)));
    return "removed";
  });
}

export async function listSessions(db: Database, userId: string) {
  return db
    .select({
      id: sessions.id,
      createdAt: sessions.createdAt,
      updatedAt: sessions.updatedAt,
      expiresAt: sessions.expiresAt,
      ipAddress: sessions.ipAddress,
      userAgent: sessions.userAgent,
    })
    .from(sessions)
    .where(eq(sessions.userId, userId))
    .orderBy(asc(sessions.createdAt));
}

/** Encerra uma sessão da própria pessoa. Retorna false se ela não existir. */
export async function revokeSession(db: Database, userId: string, sessionId: string) {
  const [result] = await db
    .delete(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));
  return result.affectedRows > 0;
}

/** Encerra todas as sessões da pessoa, exceto a indicada (se houver). */
export async function revokeSessions(db: Database, userId: string, exceptSessionId?: string) {
  const condition = exceptSessionId
    ? and(eq(sessions.userId, userId), ne(sessions.id, exceptSessionId))
    : eq(sessions.userId, userId);
  await db.delete(sessions).where(condition);
}

export async function listPasskeys(db: Database, userId: string) {
  return db
    .select({
      id: passkeys.id,
      name: passkeys.name,
      deviceType: passkeys.deviceType,
      backedUp: passkeys.backedUp,
      createdAt: passkeys.createdAt,
    })
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .orderBy(asc(passkeys.createdAt));
}

/** Remove uma passkey da própria pessoa. Retorna false se ela não existir. */
export async function deletePasskey(db: Database, userId: string, passkeyId: string) {
  const [result] = await db
    .delete(passkeys)
    .where(and(eq(passkeys.id, passkeyId), eq(passkeys.userId, userId)));
  return result.affectedRows > 0;
}
