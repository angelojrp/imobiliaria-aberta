import type { FastifyRequest } from "fastify";
import type { Auth } from "./auth.js";
import { authHeaders } from "./fastify.js";
import { PANEL_PATH } from "./return-to.js";
import { normalizeEmail } from "./users.js";

/**
 * Pede ao Better Auth um link de acesso de uso único. O e-mail só sai se a
 * pessoa já tiver acesso (ver sendMagicLink em auth.ts). Falha de envio vai
 * para o log, sem o endereço, e não muda a resposta ao visitante.
 */
export async function sendAccessLink(
  auth: Auth,
  request: FastifyRequest,
  email: string,
  /** Página do painel para depois do login, já conferida por safeReturnTo. */
  target: string = PANEL_PATH,
): Promise<boolean> {
  try {
    await auth.api.signInMagicLink({
      body: { email: normalizeEmail(email), callbackURL: target },
      headers: authHeaders(request),
    });
    return true;
  } catch (error) {
    // Só o tipo e o código: a mensagem do SMTP pode trazer o endereço do destinatário.
    const { name, code } = error as { name?: string; code?: string };
    request.log.error({ error: name, code }, "falha ao enviar o link de acesso");
    return false;
  }
}
