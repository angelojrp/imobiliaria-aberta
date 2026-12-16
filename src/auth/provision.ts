import { and, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Config } from "../config.js";
import type { Database } from "../db/client.js";
import { accounts, users } from "../db/schema.js";
import { IDENTITY_PROVIDER_ID, identityProviderSetting } from "./identity-provider.js";
import { AlreadyInstalledError, installOwner, isInstalled } from "./users.js";

/**
 * Prepara a instalação que só aceita a entrada pelo provedor de identidade
 * (#414): num site novo, cria o dono já vinculado ao `sub` informado por quem
 * provisiona, sem o /instalar. Num site já instalado, não muda ninguém. Toda
 * configuração incompleta vira erro no log; a tela de entrada diz o mesmo.
 */
export async function provisionProviderOwner(
  config: Config,
  db: Database,
  log: FastifyBaseLogger,
): Promise<void> {
  if (!identityProviderSetting(config).issuer) {
    log.error(
      "IDENTITY_PROVIDER_ONLY está ligada sem IDENTITY_PROVIDER_URL: ninguém entra no painel. Defina o endereço do provedor de identidade ou desligue a opção.",
    );
    return;
  }
  try {
    if (await isInstalled(db)) {
      if (!(await hasLinkedOwner(db))) {
        log.error(
          "IDENTITY_PROVIDER_ONLY está ligada, mas nenhum dono tem conta do provedor vinculada: desligue a opção, entre no painel, vincule a conta em Minha conta e ligue de novo.",
        );
      }
      return;
    }
    const email = config.IDENTITY_PROVIDER_OWNER_EMAIL;
    const sub = config.IDENTITY_PROVIDER_OWNER_SUB.trim();
    if (!email || !sub) {
      log.error(
        "IDENTITY_PROVIDER_ONLY está ligada num site novo, sem dono: defina IDENTITY_PROVIDER_OWNER_EMAIL e IDENTITY_PROVIDER_OWNER_SUB e reinicie a aplicação.",
      );
      return;
    }
    const name = config.IDENTITY_PROVIDER_OWNER_NAME.trim() || "Dono";
    await installOwner(db, { name, email }, [], sub);
    log.info("dono criado pela configuração, vinculado ao provedor de identidade");
  } catch (error) {
    // Outro processo da mesma aplicação criou o dono primeiro.
    if (error instanceof AlreadyInstalledError) return;
    // Só o código: a mensagem da consulta traz o e-mail e o identificador do dono.
    const { code, cause } = error as { code?: string; cause?: { code?: string } };
    log.error({ code: cause?.code ?? code }, "falha ao criar o dono pela configuração; reinicie");
  }
}

async function hasLinkedOwner(db: Database): Promise<boolean> {
  const [row] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(and(eq(accounts.providerId, IDENTITY_PROVIDER_ID), eq(users.role, "owner")))
    .limit(1);
  return row !== undefined;
}
