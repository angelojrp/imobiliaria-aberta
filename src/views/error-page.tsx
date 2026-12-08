import type { SiteIdentity } from "../site/settings.js";
import { Layout } from "./layout.js";
import { PanelHead, PanelPage, type PanelShell } from "./panel.js";
import { PublicPage } from "./site.js";

/** O que a página de erro diz: textos fixos e uma saída, sem detalhe interno. */
export interface ErrorContent {
  title: string;
  text: string;
  action: { href: string; label: string };
}

function ErrorAction({ action }: Pick<ErrorContent, "action">): JSX.Element {
  return (
    <div class="row">
      <a class="btn btn-primary" href={action.href} safe>
        {action.label}
      </a>
    </div>
  );
}

/** Erro no site público, com o cabeçalho e o rodapé. */
export function PublicErrorPage({
  identity,
  content,
}: {
  identity: SiteIdentity;
  content: ErrorContent;
}): JSX.Element {
  return (
    <PublicPage identity={identity} title={`${content.title} · ${identity.name}`} current="">
      <div class="wrap page-body stack not-found">
        <h1 safe>{content.title}</h1>
        <p class="t2" safe>
          {content.text}
        </p>
        <ErrorAction action={content.action} />
      </div>
    </PublicPage>
  );
}

/** Erro dentro do painel, com o menu. */
export function PanelErrorPage({
  shell,
  content,
}: {
  shell: PanelShell;
  content: ErrorContent;
}): JSX.Element {
  return (
    <PanelPage shell={shell} title={content.title} current="mais">
      <PanelHead title={content.title} />
      <div class="stack not-found">
        <p class="t2" safe>
          {content.text}
        </p>
        <ErrorAction action={content.action} />
      </div>
    </PanelPage>
  );
}

/**
 * Erro sem menu: sessão encerrada, falha do servidor, manutenção. Não lê o
 * banco; o nome do site entra quando já foi carregado.
 */
export function PlainErrorPage({
  siteName,
  content,
}: {
  siteName?: string | undefined;
  content: Omit<ErrorContent, "action"> & { action?: ErrorContent["action"] };
}): JSX.Element {
  return (
    <Layout title={siteName ? `${content.title} · ${siteName}` : content.title}>
      <main class="auth">
        <div class="box auth-card">
          {siteName ? (
            <p class="eyebrow" safe>
              {siteName}
            </p>
          ) : (
            ""
          )}
          <h1 safe>{content.title}</h1>
          <p class="t2" safe>
            {content.text}
          </p>
          {content.action ? <ErrorAction action={content.action} /> : ""}
        </div>
      </main>
    </Layout>
  );
}
