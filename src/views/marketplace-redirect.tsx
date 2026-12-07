import type { FastifyReply } from "fastify";
import { Layout } from "./layout.js";

/**
 * Leva o navegador à autorização do marketplace (#37) depois do POST de
 * "Entrar com Google" ou "Vincular".
 *
 * Não usa um redirecionamento: o navegador aplica o `form-action` da CSP a
 * toda a cadeia de redirecionamentos de um formulário, e o marketplace manda
 * a pessoa adiante para o Google, numa origem que a CSP não conhece. A
 * resposta é uma página do próprio site com o cabeçalho `Refresh`, que abre a
 * autorização numa navegação nova, fora do formulário; o link é o caminho
 * para quem tem o refresh desligado.
 */
export async function sendMarketplaceRedirect(reply: FastifyReply, url: string) {
  const html = await (
    <Layout title="Abrindo o marketplace">
      <main class="auth">
        <div class="box auth-card stack">
          <h1>Abrindo o marketplace</h1>
          <p class="small t2">Se a página não abrir sozinha, use o link abaixo.</p>
          <a class="btn btn-primary btn-block" href={url} data-marketplace-continue>
            Continuar no marketplace
          </a>
        </div>
      </main>
    </Layout>
  );
  return reply
    .header("cache-control", "no-store")
    .header("refresh", `0;url=${url}`)
    .type("text/html; charset=utf-8")
    .send(html);
}
