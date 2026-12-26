import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { type Config, loadConfig } from "../config.js";
import { createDb, type Database } from "../db/client.js";
import { users } from "../db/schema.js";
import { createAuth, MAGIC_LINK_TTL_SECONDS } from "./auth.js";
import type { Mailer, MailMessage } from "./mailer.js";
import { normalizeEmail } from "./users.js";

/**
 * Link de acesso do dono gerado no servidor (#459, ADR-003). Depois de uma
 * mudança de hospedagem para outro endereço, a passkey do dono não vale mais:
 * ela é presa ao domínio do BASE_URL. Quem tem acesso ao servidor já tem o
 * banco, então o próprio servidor pode dar ao dono um link de uso único para
 * entrar e cadastrar uma passkey nova, sem e-mail de envio.
 *
 * É o mesmo link do "Receber link por e-mail" (validade de 15 minutos, uso
 * único, página de confirmação antes de gastar o token), só que mostrado no
 * terminal em vez de enviado. Só para quem tem o papel de dono.
 *
 *   docker compose exec app node dist/auth/owner-link.js dono@exemplo.com.br
 *
 * Sem Docker, rode na pasta da aplicação com as variáveis do site no ambiente.
 */

/** Tela em que o dono cadastra a passkey nova e apaga as do endereço antigo. */
export const OWNER_LINK_TARGET = "/painel/seguranca";

export class OwnerLinkError extends Error {}

/** Guarda a mensagem em vez de enviar: o link vai para o terminal. */
class CapturingMailer implements Mailer {
  message: MailMessage | undefined;
  isConfigured(): boolean {
    return true;
  }
  async send(message: MailMessage): Promise<void> {
    this.message = message;
  }
}

/** Log mínimo para o Better Auth fora do servidor: só avisos e erros, no stderr. */
const quietLog = {
  level: "warn",
  fatal: (...args: unknown[]) => console.error(...args),
  error: (...args: unknown[]) => console.error(...args),
  warn: (...args: unknown[]) => console.error(...args),
  info: () => {},
  debug: () => {},
  trace: () => {},
  silent: () => {},
  child() {
    return this;
  },
} as unknown as FastifyBaseLogger;

/** Gera o link de acesso do dono com o e-mail informado. */
export async function createOwnerLink(config: Config, db: Database, email: string): Promise<URL> {
  if (config.IDENTITY_PROVIDER_ONLY) {
    throw new OwnerLinkError(
      "Este site só aceita a entrada pelo provedor de identidade (IDENTITY_PROVIDER_ONLY): o link de acesso não vale aqui.",
    );
  }
  const address = normalizeEmail(email);
  const [owner] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.email, address), eq(users.role, "owner")))
    .limit(1);
  if (!owner) throw new OwnerLinkError("Nenhum dono do site tem esse e-mail.");

  const mailer = new CapturingMailer();
  const auth = createAuth({ config, db, mailer, log: quietLog });
  await auth.api.signInMagicLink({
    body: { email: address, callbackURL: OWNER_LINK_TARGET },
    headers: new Headers(),
  });
  const link = mailer.message?.text
    .split("\n")
    .find((line) => line.startsWith(new URL("/entrar/confirmar", config.BASE_URL).href));
  if (!link) throw new OwnerLinkError("Não foi possível gerar o link de acesso.");
  return new URL(link);
}

async function main(): Promise<void> {
  const email = process.argv[2] ?? "";
  if (!email.includes("@") || process.argv.length !== 3) {
    throw new OwnerLinkError("Uso: node dist/auth/owner-link.js <e-mail do dono>");
  }
  const config = loadConfig();
  const { db, close } = createDb(config.DATABASE_URL);
  try {
    const url = await createOwnerLink(config, db, email);
    console.log(
      [
        "Link de acesso do dono, de uso único:",
        "",
        url.href,
        "",
        `Ele vale por ${MAGIC_LINK_TTL_SECONDS / 60} minutos. Abra no aparelho em que vai cadastrar a passkey,`,
        "entre e, em Segurança, cadastre a passkey nova e apague as do endereço antigo.",
        "Não envie este link a ninguém.",
      ].join("\n"),
    );
  } finally {
    await close();
  }
}

/** Caminho real do script chamado pelo node, ou vazio (node -e, REPL). */
function invokedScript(): string {
  try {
    return process.argv[1] ? realpathSync(process.argv[1]) : "";
  } catch {
    return "";
  }
}

// Só como comando: o make require-check carrega o módulo sem gerar link.
if (invokedScript() === fileURLToPath(import.meta.url)) {
  main().catch((failure: unknown) => {
    console.error(failure instanceof OwnerLinkError ? failure.message : failure);
    process.exitCode = 1;
  });
}
