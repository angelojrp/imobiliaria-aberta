import { randomUUID } from "node:crypto";
import { and, asc, count, eq, inArray, isNull } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { properties, teamMembers } from "../db/schema.js";
import { IMAGE_EXTENSIONS, type ImageFormat, type SanitizedImage } from "../media/images.js";
import { type MediaStorage, newStorageKey } from "../media/storage.js";
import { deleteWithVariants, PORTRAIT_VARIANTS } from "../media/variants.js";
import { normalizeSocialUrl, normalizeWhatsapp } from "./settings.js";

/**
 * Equipe de corretores do site (#67): cadastro, ordem, foto e leitura pública.
 * Separada dos usuários do painel. A foto é um retrato 1:1 com as variantes de
 * 400 e 800 px (PORTRAIT_VARIANTS), sem metadados.
 */

export const MEMBER_NAME_MAX = 120;
export const MEMBER_ROLE_MAX = 80;
export const MEMBER_CRECI_MAX = 30;
/** Máximo de pessoas na equipe. */
export const MAX_TEAM_MEMBERS = 50;
/** Pessoas visíveis a partir das quais a página /equipe entra no menu. */
export const TEAM_PAGE_MIN = 2;

/** Variantes da foto de cada pessoa. */
export const MEMBER_PHOTO_VARIANTS = PORTRAIT_VARIANTS;

const CRECI_REGEX = /^[\p{L}\p{N} ./-]+$/u;

export type TeamMember = typeof teamMembers.$inferSelect;

/** Foto de uma pessoa, no formato usado pelas views. */
export interface MemberPhoto {
  key: string;
  format: ImageFormat;
  width: number;
  height: number;
}

export function memberPhoto(member: TeamMember): MemberPhoto | undefined {
  if (!member.photoKey || !member.photoFormat || !member.photoWidth || !member.photoHeight) {
    return undefined;
  }
  return {
    key: member.photoKey,
    format: member.photoFormat,
    width: member.photoWidth,
    height: member.photoHeight,
  };
}

/** Partículas de nome que não viram inicial. */
const NAME_PARTICLES = new Set(["da", "das", "de", "do", "dos", "e"]);

/**
 * Iniciais de quem não enviou foto (#612): a primeira letra do primeiro e do
 * último nome, sem contar partículas. Com um nome só, uma letra.
 */
export function memberInitials(name: string): string {
  const letters = name
    .normalize("NFC")
    .split(/\s+/)
    .filter((word) => !NAME_PARTICLES.has(word.toLocaleLowerCase("pt-BR")))
    .flatMap((word) => word.match(/[\p{L}\p{N}]/u)?.[0] ?? []);
  const picked = letters.length > 1 ? [letters[0], letters[letters.length - 1]] : letters;
  return picked.join("").toLocaleUpperCase("pt-BR");
}

/** Campos do formulário, como digitados. */
export type MemberInput = Record<
  "name" | "role" | "creci" | "whatsapp" | "instagram" | "isPublic",
  string
>;
export type MemberErrors = Partial<Record<keyof MemberInput, string>>;

export interface MemberData {
  name: string;
  role: string;
  creci: string | null;
  whatsapp: string;
  instagram: string | null;
  isPublic: boolean;
}

const collapse = (value: string) => value.replace(/\s+/g, " ").trim();

/** Campos que o corretor edita no próprio perfil (#139). */
export type ContactInput = Pick<MemberInput, "creci" | "whatsapp" | "instagram">;
export type ContactData = Pick<MemberData, "creci" | "whatsapp" | "instagram">;

/** Confere CRECI, WhatsApp e Instagram; devolve os dados limpos ou uma mensagem por campo. */
export function parseMemberContact(
  input: ContactInput,
): { ok: true; contact: ContactData } | { ok: false; errors: MemberErrors } {
  const errors: MemberErrors = {};
  const creci = collapse(input.creci);
  if (creci && (creci.length > MEMBER_CRECI_MAX || !CRECI_REGEX.test(creci))) {
    errors.creci = `Informe o CRECI com até ${MEMBER_CRECI_MAX} caracteres: letras, números, ponto, barra e hífen.`;
  }
  const whatsapp = normalizeWhatsapp(input.whatsapp);
  if (!whatsapp) errors.whatsapp = "Informe o WhatsApp com DDD, por exemplo (DD) 99999-0000.";
  let instagram: string | null = null;
  if (input.instagram.trim()) {
    instagram = normalizeSocialUrl("instagram", input.instagram);
    if (!instagram)
      errors.instagram = "Informe o endereço do Instagram (https://instagram.com/...).";
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, contact: { creci: creci || null, whatsapp: whatsapp as string, instagram } };
}

/** Confere o formulário de uma pessoa; devolve os dados limpos ou uma mensagem por campo. */
export function parseMember(
  input: MemberInput,
): { ok: true; member: MemberData } | { ok: false; errors: MemberErrors } {
  const errors: MemberErrors = {};
  const name = collapse(input.name);
  if (!name || name.length > MEMBER_NAME_MAX) {
    errors.name = `Informe o nome (até ${MEMBER_NAME_MAX} caracteres).`;
  }
  const role = collapse(input.role);
  if (role.length > MEMBER_ROLE_MAX) {
    errors.role = `A função pode ter até ${MEMBER_ROLE_MAX} caracteres.`;
  }
  const contact = parseMemberContact(input);
  if (!contact.ok) Object.assign(errors, contact.errors);
  if (!contact.ok || Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, member: { name, role, ...contact.contact, isPublic: input.isPublic === "1" } };
}

/**
 * Confere de novo o que vai para o site: o banco pode ter sido editado à mão.
 * WhatsApp ou Instagram fora do formato ficam de fora.
 */
function publicView(member: TeamMember): TeamMember {
  return {
    ...member,
    whatsapp: normalizeWhatsapp(member.whatsapp) ?? "",
    instagram: member.instagram ? normalizeSocialUrl("instagram", member.instagram) : null,
  };
}

/** Toda a equipe, na ordem, para o painel. */
export async function listTeam(db: Database): Promise<TeamMember[]> {
  return db
    .select()
    .from(teamMembers)
    .orderBy(asc(teamMembers.position), asc(teamMembers.createdAt));
}

/** Pessoas visíveis no site, na ordem, com WhatsApp válido. */
export async function listPublicTeam(db: Database): Promise<TeamMember[]> {
  const rows = await db
    .select()
    .from(teamMembers)
    .where(eq(teamMembers.isPublic, true))
    .orderBy(asc(teamMembers.position), asc(teamMembers.createdAt));
  return rows.map(publicView).filter((member) => member.whatsapp);
}

/** Quantas pessoas aparecem no site (para o menu). */
export async function countPublicTeam(db: Database): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(teamMembers)
    .where(eq(teamMembers.isPublic, true));
  return row?.total ?? 0;
}

export async function findMember(db: Database, id: string): Promise<TeamMember | null> {
  const [row] = await db.select().from(teamMembers).where(eq(teamMembers.id, id)).limit(1);
  return row ?? null;
}

/** Transação aberta por db.transaction, para gravar junto com outra tabela. */
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Acrescenta uma pessoa no fim da lista, dentro de uma transação já aberta,
 * opcionalmente ligada a um acesso de corretor (#139). Null se a equipe já
 * estiver no limite. O id só vem de fora na importação (#25), que o mantém.
 */
export async function insertMember(
  tx: Transaction,
  data: MemberData,
  userId: string | null = null,
  id: string = randomUUID(),
): Promise<string | null> {
  const rows = await tx
    .select({ id: teamMembers.id, position: teamMembers.position })
    .from(teamMembers)
    .for("update");
  if (rows.length >= MAX_TEAM_MEMBERS) return null;
  const now = new Date();
  const last = rows.reduce((max, row) => Math.max(max, row.position), 0);
  await tx.insert(teamMembers).values({
    id,
    ...data,
    userId,
    position: last + 1,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

/** Acrescenta uma pessoa no fim da lista. Null se a equipe já estiver no limite. */
export async function createMember(db: Database, data: MemberData): Promise<string | null> {
  return db.transaction((tx) => insertMember(tx, data));
}

/**
 * Liga uma pessoa da Equipe a um acesso de corretor (#139). False se a pessoa
 * não existir ou já estiver ligada a outro acesso: um acesso, uma pessoa.
 */
export async function linkMemberToUser(
  tx: Transaction,
  memberId: string,
  userId: string,
): Promise<boolean> {
  const [result] = await tx
    .update(teamMembers)
    .set({ userId, updatedAt: new Date() })
    .where(and(eq(teamMembers.id, memberId), isNull(teamMembers.userId)));
  return result.affectedRows > 0;
}

/** Pessoa da Equipe ligada a um acesso, ou null (#139). */
export async function memberIdOfUser(db: Database, userId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(eq(teamMembers.userId, userId))
    .limit(1);
  return row?.id ?? null;
}

/** Pessoas ainda sem acesso ao painel, para o convite de corretor (#139). */
export async function listUnlinkedMembers(db: Database): Promise<TeamMember[]> {
  return db
    .select()
    .from(teamMembers)
    .where(isNull(teamMembers.userId))
    .orderBy(asc(teamMembers.position), asc(teamMembers.createdAt));
}

/**
 * A pessoa responsável aparece no anúncio e no feed do marketplace (nome,
 * CRECI, WhatsApp e visibilidade): mudar ou excluir a pessoa muda a data de
 * alteração dos imóveis dela, para o aviso de mudança (#375) e o sitemap.
 */
async function touchPropertiesOf(tx: Transaction, memberId: string, now: Date): Promise<void> {
  await tx
    .update(properties)
    .set({ updatedAt: now })
    .where(eq(properties.responsibleMemberId, memberId));
}

/**
 * Salva CRECI, WhatsApp e Instagram de uma pessoa: o que o corretor edita no
 * próprio perfil (#139). Nome, função, ordem e visibilidade ficam com o dono.
 */
export async function updateMemberContact(
  db: Database,
  id: string,
  contact: ContactData,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const [result] = await tx
      .update(teamMembers)
      .set({ ...contact, updatedAt: now })
      .where(eq(teamMembers.id, id));
    if (result.affectedRows === 0) return false;
    await touchPropertiesOf(tx, id, now);
    return true;
  });
}

/** Salva os dados de uma pessoa. False se ela não existir. */
export async function updateMember(db: Database, id: string, data: MemberData): Promise<boolean> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const [result] = await tx
      .update(teamMembers)
      .set({ ...data, updatedAt: now })
      .where(eq(teamMembers.id, id));
    if (result.affectedRows === 0) return false;
    await touchPropertiesOf(tx, id, now);
    return true;
  });
}

export type MemberMove = "up" | "down";

/** Sobe ou desce uma posição, renumerando a lista de 1 a n. */
export async function moveMember(
  db: Database,
  id: string,
  move: MemberMove,
): Promise<"moved" | "unchanged" | "not-found"> {
  return db.transaction(async (tx) => {
    const list = await tx
      .select({ id: teamMembers.id, position: teamMembers.position })
      .from(teamMembers)
      .orderBy(asc(teamMembers.position), asc(teamMembers.createdAt))
      .for("update");
    const from = list.findIndex((item) => item.id === id);
    if (from === -1) return "not-found" as const;
    const to = move === "up" ? from - 1 : from + 1;
    if (to < 0 || to >= list.length) return "unchanged" as const;
    const ordered = [...list];
    const [item] = ordered.splice(from, 1);
    ordered.splice(to, 0, item as (typeof list)[number]);
    const now = new Date();
    for (const [index, row] of ordered.entries()) {
      if (row.position === index + 1) continue;
      await tx
        .update(teamMembers)
        .set({ position: index + 1, updatedAt: now })
        .where(eq(teamMembers.id, row.id));
    }
    return "moved" as const;
  });
}

/** Exclui a pessoa e a foto (com as variantes). False se ela não existir. */
export async function deleteMember(
  db: Database,
  storage: MediaStorage,
  id: string,
): Promise<boolean> {
  const member = await findMember(db, id);
  if (!member) return false;
  // A exclusão limpa o responsável dos imóveis (ON DELETE SET NULL) sem mudar a data.
  await db.transaction(async (tx) => {
    await touchPropertiesOf(tx, id, new Date());
    await tx.delete(teamMembers).where(eq(teamMembers.id, id));
  });
  if (member.photoKey) await deleteWithVariants(storage, member.photoKey, MEMBER_PHOTO_VARIANTS);
  return true;
}

/** Troca a foto da pessoa; apaga a antiga com as variantes. False se ela não existir. */
export async function setMemberPhoto(
  db: Database,
  storage: MediaStorage,
  id: string,
  image: SanitizedImage,
): Promise<boolean> {
  const member = await findMember(db, id);
  if (!member) return false;
  const key = newStorageKey(IMAGE_EXTENSIONS[image.format]);
  await storage.put(key, image.data);
  try {
    await db
      .update(teamMembers)
      .set({
        photoKey: key,
        photoFormat: image.format,
        photoWidth: image.width,
        photoHeight: image.height,
        updatedAt: new Date(),
      })
      .where(eq(teamMembers.id, id));
  } catch (error) {
    await storage.delete(key);
    throw error;
  }
  if (member.photoKey) await deleteWithVariants(storage, member.photoKey, MEMBER_PHOTO_VARIANTS);
  return true;
}

/** Tira a foto da pessoa. False se não havia foto. */
export async function removeMemberPhoto(
  db: Database,
  storage: MediaStorage,
  id: string,
): Promise<boolean> {
  const member = await findMember(db, id);
  if (!member?.photoKey) return false;
  await db
    .update(teamMembers)
    .set({
      photoKey: null,
      photoFormat: null,
      photoWidth: null,
      photoHeight: null,
      updatedAt: new Date(),
    })
    .where(eq(teamMembers.id, id));
  await deleteWithVariants(storage, member.photoKey, MEMBER_PHOTO_VARIANTS);
  return true;
}

/** Foto de uma pessoa pela chave: só visível no site, ou qualquer uma para o painel. */
export async function findMemberPhoto(
  db: Database,
  keys: string[],
  onlyPublic: boolean,
): Promise<MemberPhoto | null> {
  const [member] = await db
    .select()
    .from(teamMembers)
    .where(
      onlyPublic
        ? and(inArray(teamMembers.photoKey, keys), eq(teamMembers.isPublic, true))
        : inArray(teamMembers.photoKey, keys),
    )
    .limit(1);
  return member ? (memberPhoto(member) ?? null) : null;
}
