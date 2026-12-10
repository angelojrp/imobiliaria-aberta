import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appSettings } from "../db/schema.js";

/**
 * Acesso dos agentes de IA (ADR-018, #30), desligado até o dono ligar em
 * /painel/agentes. Fica em app_settings, fora da exportação: o site que recebe
 * uma importação decide por conta própria. Sem linha = desligado.
 */
export const AGENT_ACCESS_KEY = "agents.enabled";
const ENABLED = "1";

export async function agentAccessEnabled(db: Database): Promise<boolean> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, AGENT_ACCESS_KEY));
  return row?.value === ENABLED;
}

/** Liga ou desliga; vale já na consulta seguinte, sem cache. */
export async function setAgentAccess(db: Database, enabled: boolean): Promise<void> {
  if (!enabled) {
    await db.delete(appSettings).where(eq(appSettings.key, AGENT_ACCESS_KEY));
    return;
  }
  await db
    .insert(appSettings)
    .values({ key: AGENT_ACCESS_KEY, value: ENABLED })
    .onDuplicateKeyUpdate({ set: { value: ENABLED } });
}
