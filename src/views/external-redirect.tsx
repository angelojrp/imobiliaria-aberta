import type { FastifyReply } from "fastify";
import { Layout } from "./layout.js";

/** Textos da página de passagem. */
export interface ExternalRedirectTexts {
  title: string;
  action: string;
}

/** Entrar pelo provedor de identidade e vincular a conta dele (#37, #330, #414). */
export const identityProviderRedirect = (name: string): ExternalRedirectTexts => ({
  title: `Abrindo a entrada com ${name}`,
  action: "Continuar",
});

/** Início da conexão pelo painel (#333): leva o dono ao marketplace. */
export const MARKETPLACE_REDIRECT: ExternalRedirectTexts = {
  title: "Abrindo o marketplace",
  action: "Continuar no marketplace",
};

/**
 * Leva o navegador a uma autorização de fora do site depois do POST de
 * "Entrar com Google", "Vincular conta Google" ou do início da conexão com um
 * marketplace pelo painel (#333).
 *
 * Não usa um redirecionamento: o navegador aplica o `form-action` da CSP a
 * toda a cadeia de redirecionamentos de um formulário, e o provedor manda a
 * pessoa adiante (para o Google, por exemplo), numa origem que a CSP não
 * conhece. A resposta é uma página do próprio site com o cabeçalho `Refresh`,
 * que abre a autorização numa navegação nova, fora do formulário; o link é o
 * caminho para quem tem o refresh desligado.
 */
export async function sendExternalRedirect(
  reply: FastifyReply,
  url: string,
  texts: ExternalRedirectTexts,
) {
  const html = await (
    <Layout title={texts.title}>
      <main class="auth">
        <div class="box auth-card stack">
          <h1 safe>{texts.title}</h1>
          <p class="small t2">Se a página não abrir sozinha, use o link abaixo.</p>
          <a class="btn btn-primary btn-block" href={url} data-external-continue safe>
            {texts.action}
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
