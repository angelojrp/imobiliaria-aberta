import { randomBytes } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { normalizeSearchText, type OfferPurpose } from "../catalog/model.js";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";
import {
  CONTACT_STATUS_LABELS,
  type ContactKind,
  type ContactStatus,
  ENDED_CONTACT_STATUSES,
  LOST_REASON_LABELS,
  LOST_REASONS,
  type LostReason,
} from "./model.js";

/**
 * Funis do atendimento (#491): as etapas do meio de cada funil e os motivos da
 * perda, que o dono renomeia, acrescenta, reordena e desativa. A chegada, o
 * fechamento e a perda são fixas: o prazo de guarda e os números dependem delas.
 *
 * O funil não é gravado no contato: vem do pedido (funnelOf). Cada lista fica
 * numa chave de app_settings só quando difere da inicial. Etapa e motivo nunca
 * são excluídos, só desativados, e o código não muda com o nome: os contatos
 * antigos e as contagens continuam valendo.
 */

export const FUNNELS = ["sale", "rent", "owner"] as const;
export type Funnel = (typeof FUNNELS)[number];

export const FUNNEL_LABELS: Record<Funnel, string> = {
  sale: "Venda",
  rent: "Locação",
  owner: "Captação",
};

/** Listas que o dono edita: as etapas de cada funil e os motivos da perda. */
export const CONTACT_LISTS = [...FUNNELS, "lost_reason"] as const;
export type ContactList = (typeof CONTACT_LISTS)[number];

/** Etapa ou motivo, na ordem em que aparece. */
export interface ListItem<Code extends string = string> {
  code: Code;
  label: string;
  /** Desativado: não recebe contatos novos, mas os antigos continuam nele. */
  active: boolean;
}
export type Stage = ListItem<ContactStatus>;
export type Reason = ListItem<LostReason>;

export interface ContactConfig {
  /** Só as etapas do meio; a lista inteira do funil é a de funnelStages. */
  stages: Record<Funnel, Stage[]>;
  reasons: Reason[];
}

/** Etapas ativas de um funil, contando a chegada, o fechamento e a perda. */
export const MAX_STAGES = 8;
export const MAX_REASONS = 10;
/** Itens guardados numa lista, com os desativados. */
const MAX_STORED = 30;
export const ITEM_LABEL_MIN = 2;
export const ITEM_LABEL_MAX = 30;

const item = <Code extends string>(code: Code, label: string): ListItem<Code> => ({
  code,
  label,
  active: true,
});
const fixed = (code: "new" | "closed" | "lost"): Stage => item(code, CONTACT_STATUS_LABELS[code]);

/** Etapas fixas, na ordem: a chegada vem antes das do meio, e as outras, depois. */
export const FIXED_STAGES: readonly Stage[] = [fixed("new"), fixed("closed"), fixed("lost")];

const DEFAULT_STAGES: readonly Stage[] = (["talking", "visit_scheduled", "proposal"] as const).map(
  (code) => item(code, CONTACT_STATUS_LABELS[code]),
);
const DEFAULT_REASONS: readonly Reason[] = LOST_REASONS.map((code) =>
  item(code, LOST_REASON_LABELS[code]),
);

const isStageList = (list: ContactList): list is Funnel => list !== "lost_reason";
const defaultsOf = (list: ContactList): readonly ListItem[] =>
  isStageList(list) ? DEFAULT_STAGES : DEFAULT_REASONS;

/** Itens do meio que podem ficar ativos numa lista. */
export const maxActive = (list: ContactList): number =>
  isStageList(list) ? MAX_STAGES - FIXED_STAGES.length : MAX_REASONS;

/** Configuração inicial, a de quem nunca mudou nada. */
export const DEFAULT_CONFIG: ContactConfig = {
  stages: { sale: [...DEFAULT_STAGES], rent: [...DEFAULT_STAGES], owner: [...DEFAULT_STAGES] },
  reasons: [...DEFAULT_REASONS],
};

/** Funil do contato: o do proprietário é captação; aluguel e temporada são locação. */
export function funnelOf(kind: ContactKind, purpose: OfferPurpose | null): Funnel {
  if (kind === "owner") return "owner";
  return purpose === "sale" ? "sale" : "rent";
}

/** Todas as etapas do funil, na ordem, com as fixas e as desativadas. */
export function funnelStages(config: ContactConfig, funnel: Funnel): Stage[] {
  const [arrival, ...ended] = FIXED_STAGES;
  return [...(arrival ? [arrival] : []), ...config.stages[funnel], ...ended];
}

/** Etapa do contato; um código sem nome guardado ainda aparece, como etapa desativada. */
export function stageOf(
  config: ContactConfig,
  contact: { funnel: Funnel; status: ContactStatus },
): Stage {
  return (
    funnelStages(config, contact.funnel).find((stage) => stage.code === contact.status) ?? {
      code: contact.status,
      label: "Em andamento",
      active: false,
    }
  );
}

/** A etapa ainda tem o nome inicial: o próximo passo sugerido para ela continua valendo. */
export function hasDefaultLabel({ code, label }: ListItem): boolean {
  return [...FIXED_STAGES, ...DEFAULT_STAGES, ...DEFAULT_REASONS].some(
    (known) => known.code === code && known.label === label,
  );
}

/** Etapa para onde vai o contato respondido: a primeira ativa depois da chegada. */
export function repliedStage(config: ContactConfig, funnel: Funnel): ContactStatus {
  return config.stages[funnel].find((stage) => stage.active)?.code ?? "talking";
}

/** Marcar uma visita adianta o contato até "visit_scheduled", se a etapa está ativa e à frente. */
export function visitAdvances(
  config: ContactConfig,
  funnel: Funnel,
  status: ContactStatus,
): boolean {
  if (ENDED_CONTACT_STATUSES.includes(status)) return false;
  const stages = funnelStages(config, funnel);
  const visit = stages.findIndex((stage) => stage.code === "visit_scheduled" && stage.active);
  return stages.findIndex((stage) => stage.code === status) < visit;
}

/** Nome do motivo: quem quer anunciar (#210) fecha com outro corretor, não compra. */
export function lostReasonLabel(
  config: ContactConfig,
  code: LostReason,
  kind?: ContactKind,
): string {
  const reason = config.reasons.find((entry) => entry.code === code);
  if (!reason) return "Outro motivo";
  return kind === "owner" && code === "other_broker" && hasDefaultLabel(reason)
    ? "Fechou com outro corretor"
    : reason.label;
}

/** Nome no meio de uma frase: "Preço" vira "preço", e "FGTS negado" fica como está. */
export function inSentence(label: string): string {
  return label.replace(/^\p{Lu}(?!\p{Lu})/u, (letter) => letter.toLocaleLowerCase("pt-BR"));
}

/** Aba ou coluna: a mesma etapa, pelo nome, nos funis mostrados. */
export interface StageGroup {
  /** Identifica a aba na URL. */
  key: string;
  label: string;
  /** Ativa em pelo menos um dos funis. */
  active: boolean;
  /** Uma etapa por funil, no máximo: o nome não se repete no mesmo funil. */
  stages: { funnel: Funnel; code: ContactStatus; active: boolean }[];
}

/** Nome das etapas iniciais na URL (`?situacao=`), anterior aos funis. */
const STAGE_KEYS: Record<string, string> = {
  new: "novos",
  talking: "conversa",
  visit_scheduled: "visita",
  proposal: "proposta",
  closed: "fechados",
  lost: "perdidos",
};

/**
 * Etapas dos funis pedidos, com as de mesmo nome juntas. Sem nada mudado, os três
 * funis dão as seis etapas de sempre.
 */
export function stageGroups(
  config: ContactConfig,
  funnels: readonly Funnel[] = FUNNELS,
): StageGroup[] {
  const groups: StageGroup[] = [];
  for (const funnel of funnels) {
    let next = 0;
    for (const { code, label, active } of funnelStages(config, funnel)) {
      const name = normalizeSearchText(label);
      const index = groups.findIndex((group) => normalizeSearchText(group.label) === name);
      const found = groups[index];
      if (found) {
        found.stages.push({ funnel, code, active });
        found.active ||= active;
        next = Math.max(next, index + 1);
        continue;
      }
      const base = STAGE_KEYS[code] ?? code;
      const key = groups.some((group) => group.key === base) ? `${funnel}-${base}` : base;
      groups.splice(next, 0, { key, label, active, stages: [{ funnel, code, active }] });
      next++;
    }
  }
  return groups;
}

// ── Gravação ────────────────────────────────────────────────────────────────

type Reader = Pick<Database, "select">;

const settingKey = (list: ContactList) => `contacts.list.${list}`;
/** Linha que só serve de trava: duas mudanças ao mesmo tempo esperam uma pela outra. */
const LOCK_KEY = "contacts.list_lock";

const CODE_PATTERNS = { stage: /^s_[0-9a-f]{8}$/, reason: /^r_[0-9a-f]{8}$/ };

/**
 * Lista lida do banco ou de um pacote; null se não servir. Um item inicial que
 * falte volta desativado, porque há contatos que podem estar nele.
 */
function parseList(list: ContactList, value: unknown): ListItem[] | null {
  if (!Array.isArray(value)) return null;
  const defaults = defaultsOf(list);
  const pattern = CODE_PATTERNS[isStageList(list) ? "stage" : "reason"];
  const items: ListItem[] = [];
  for (const entry of value as Partial<ListItem>[]) {
    const { code, label, active } = entry ?? {};
    if (typeof code !== "string" || typeof label !== "string" || typeof active !== "boolean") {
      return null;
    }
    if (!pattern.test(code) && !defaults.some((known) => known.code === code)) return null;
    if (items.some((known) => known.code === code)) return null;
    items.push({ code, label: cleanLabel(label), active });
  }
  const missing = defaults.filter((known) => !items.some(({ code }) => code === known.code));
  return [...items, ...missing.map((known) => ({ ...known, active: false }))];
}

function parseStored(list: ContactList, value: string | undefined): ListItem[] | null {
  if (value === undefined) return null;
  try {
    return parseList(list, JSON.parse(value));
  } catch {
    return null;
  }
}

async function readStored(db: Reader): Promise<Map<ContactList, ListItem[]>> {
  const rows = await db
    .select({ key: appSettings.key, value: appSettings.value })
    .from(appSettings)
    .where(inArray(appSettings.key, CONTACT_LISTS.map(settingKey)));
  return new Map(
    CONTACT_LISTS.flatMap((list) => {
      const items = parseStored(list, rows.find((row) => row.key === settingKey(list))?.value);
      return items ? [[list, items] as const] : [];
    }),
  );
}

/** Funis e motivos em vigor. */
export async function readContactConfig(db: Reader): Promise<ContactConfig> {
  const stored = await readStored(db);
  const stages = (funnel: Funnel) => (stored.get(funnel) ?? [...DEFAULT_STAGES]) as Stage[];
  return {
    stages: { sale: stages("sale"), rent: stages("rent"), owner: stages("owner") },
    reasons: (stored.get("lost_reason") ?? [...DEFAULT_REASONS]) as Reason[],
  };
}

/** Itens que o dono edita numa lista. */
export const listItems = (config: ContactConfig, list: ContactList): ListItem[] =>
  isStageList(list) ? config.stages[list] : config.reasons;

const cleanLabel = (label: string) => label.replace(/\s+/g, " ").trim();

/** Por que a lista não pode ser gravada, ou null. */
export function listError(list: ContactList, items: readonly ListItem[]): string | null {
  const stage = isStageList(list);
  if (
    items.some(({ label }) => {
      const { length } = [...label];
      return length < ITEM_LABEL_MIN || length > ITEM_LABEL_MAX;
    })
  ) {
    return `Use um nome de ${ITEM_LABEL_MIN} a ${ITEM_LABEL_MAX} caracteres.`;
  }
  const names = [...(stage ? FIXED_STAGES : []), ...items].map(({ label }) =>
    normalizeSearchText(label),
  );
  if (new Set(names).size < names.length) {
    return stage
      ? "Este funil já tem uma etapa com esse nome, ativa ou desativada."
      : "Já existe um motivo com esse nome, ativo ou desativado.";
  }
  const active = items.filter((entry) => entry.active).length;
  if (active === 0) {
    return stage
      ? "Deixe pelo menos uma etapa ativa entre a chegada e o fechamento."
      : "Deixe pelo menos um motivo ativo.";
  }
  if (active > maxActive(list)) {
    return stage
      ? `O funil pode ter até ${MAX_STAGES} etapas ativas. Desative uma antes.`
      : `A lista pode ter até ${MAX_REASONS} motivos ativos. Desative um antes.`;
  }
  if (items.length > MAX_STORED) {
    return "A lista está cheia. Reative um item desativado e mude o nome dele.";
  }
  return null;
}

const sameList = (one: readonly ListItem[], other: readonly ListItem[]) =>
  one.length === other.length &&
  one.every((entry, index) => {
    const pair = other[index];
    return entry.code === pair?.code && entry.label === pair.label && entry.active === pair.active;
  });

/** Grava a lista; igual à inicial, não guarda cópia, para seguir as próximas mudanças. */
async function writeList(
  tx: Pick<Database, "insert" | "delete">,
  list: ContactList,
  items: readonly ListItem[],
): Promise<void> {
  const key = settingKey(list);
  if (sameList(items, defaultsOf(list))) {
    await tx.delete(appSettings).where(eq(appSettings.key, key));
    return;
  }
  const value = JSON.stringify(items.map(({ code, label, active }) => ({ code, label, active })));
  await tx.insert(appSettings).values({ key, value }).onDuplicateKeyUpdate({ set: { value } });
}

const lockLists = (tx: Pick<Database, "insert">) =>
  tx
    .insert(appSettings)
    .values({ key: LOCK_KEY, value: "1" })
    .onDuplicateKeyUpdate({ set: { value: sql`${appSettings.value}` } });

/** Mudança numa lista; o código é o do item. */
export type ListEdit =
  | { action: "add"; label: string }
  | { action: "rename"; code: string; label: string }
  | { action: "up" | "down" | "enable" | "disable"; code: string };

function applyEdit(
  list: ContactList,
  items: readonly ListItem[],
  edit: ListEdit,
): ListItem[] | null {
  if (edit.action === "add") {
    const code = `${isStageList(list) ? "s" : "r"}_${randomBytes(4).toString("hex")}`;
    return [...items, { code, label: cleanLabel(edit.label), active: true }];
  }
  const index = items.findIndex(({ code }) => code === edit.code);
  const current = items[index];
  if (!current) return null;
  const next = [...items];
  if (edit.action === "rename") next[index] = { ...current, label: cleanLabel(edit.label) };
  else if (edit.action === "up" || edit.action === "down") {
    const target = edit.action === "up" ? index - 1 : index + 1;
    const other = next[target];
    if (other) {
      next[target] = current;
      next[index] = other;
    }
  } else next[index] = { ...current, active: edit.action === "enable" };
  return next;
}

export type EditResult = { ok: true } | { ok: false; error: string | "not-found" };

/** Aplica uma mudança do dono, conferida com a lista que está no banco. */
export async function editContactList(
  db: Database,
  list: ContactList,
  edit: ListEdit,
): Promise<EditResult> {
  return db.transaction(async (tx) => {
    await lockLists(tx);
    const items = listItems(await readContactConfig(tx), list);
    const next = applyEdit(list, items, edit);
    if (!next) return { ok: false, error: "not-found" };
    const error = listError(list, next);
    if (error) return { ok: false, error };
    await writeList(tx, list, next);
    return { ok: true };
  });
}

/** Listas mudadas pelo dono, para a exportação. */
export async function listStoredContactLists(db: Reader) {
  return [...(await readStored(db))].map(([list, items]) => ({ list, items }));
}

/**
 * Grava a lista de um pacote (#25), se a daqui ainda é a inicial. Devolve
 * "existing" se o dono já a mudou, ou o motivo da recusa.
 */
export async function importContactList(
  db: Database,
  list: ContactList,
  raw: unknown,
): Promise<"added" | "existing" | { error: string }> {
  const items = parseList(list, raw);
  const error = items ? listError(list, items) : "dados fora do formato.";
  if (!items || error) return { error: error ?? "dados fora do formato." };
  return db.transaction(async (tx) => {
    await lockLists(tx);
    if ((await readStored(tx)).has(list)) return "existing";
    await writeList(tx, list, items);
    return "added";
  });
}
