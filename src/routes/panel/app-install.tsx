import type { FastifyInstance } from "fastify";
import type { IdentityProviderSetting } from "../../auth/identity-provider.js";
import type { SiteSettings } from "../../site/settings.js";
import { Section } from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { ACCOUNT_BACK, PanelHead, PanelPage, panelShell } from "../../views/panel.js";

/** Tela "Instalar no celular" (#233), aberta por Minha conta. */
export const APP_INSTALL_PATH = "/painel/aplicativo";

export interface AppInstallOptions {
  site: SiteSettings;
  /** Endereço público do site: o aplicativo fica preso a ele. */
  baseUrl: string;
  /** Entrada só pelo provedor (#414): muda como entrar no aplicativo instalado. */
  identityProvider: IdentityProviderSetting;
}

/**
 * Instalar o painel no celular (#233, ADR-021), para todos os papéis: o botão
 * aparece só nos navegadores que oferecem o pedido de instalação
 * (assets/aplicativo.js); o passo a passo do Android e do iPhone vale sempre,
 * inclusive sem JavaScript.
 */
export async function appInstallRoutes(
  app: FastifyInstance,
  { site, baseUrl, identityProvider }: AppInstallOptions,
): Promise<void> {
  app.get("/", async (request, reply) => {
    const identity = await site.identity();
    const shell = panelShell(request, reply, identity.name);
    const address = new URL(baseUrl).host;
    const howToEnter: string = identityProvider.only
      ? `Use a sua conta ${identityProvider.name}.`
      : "Use a digital ou o rosto (passkey), ou peça o e-mail e digite o código que vem nele.";
    const html = (
      <PanelPage shell={shell} title="Instalar no celular" current="conta">
        <PanelHead title="Instalar no celular" back={ACCOUNT_BACK} />
        <p class="t2">
          Com o painel instalado, ele abre por um ícone na tela de início, sem a barra do navegador.
          Não precisa de loja de aplicativos.
        </p>

        <div class="alert alert-ok" role="status" data-app-installed hidden>
          <Icon name="check-circle" />
          <span>O painel já está instalado neste aparelho.</span>
        </div>

        <div class="row">
          <button type="button" class="btn btn-primary" data-app-install hidden>
            <Icon name="download" />
            Instalar o painel
          </button>
        </div>

        <div class="alert alert-warn" role="note">
          <Icon name="alert" />
          <span>
            Instale pelo endereço definitivo do site, <b safe>{address}</b>. O aplicativo fica preso
            ao endereço: se ele mudar, apague o ícone e instale de novo.
          </span>
        </div>

        <Section title="No Android">
          <ol class="how-to">
            <li>
              Abra <b safe>{address}</b>/painel no Chrome.
            </li>
            <li>
              Toque em <b>Instalar o painel</b>, acima, ou no menu <b>⋮</b> e depois em{" "}
              <b>Instalar app</b> (ou <b>Adicionar à tela inicial</b>).
            </li>
            <li>Confirme. O ícone aparece na tela de início com o nome do site.</li>
          </ol>
        </Section>

        <Section title="No iPhone">
          <ol class="how-to">
            <li>
              Abra <b safe>{address}</b>/painel no Safari.
            </li>
            <li>
              Toque em <b>Compartilhar</b> (o quadrado com a seta para cima) e depois em{" "}
              <b>Adicionar à Tela de Início</b>.
            </li>
            <li>
              Deixe <b>Abrir como app</b> ligado, se aparecer, e toque em <b>Adicionar</b>.
            </li>
            <li>
              Abra o painel pelo ícone e entre de novo: o aplicativo não usa a sessão do Safari.{" "}
              <span safe>{howToEnter}</span>
            </li>
          </ol>
        </Section>

        <Section title="Bom saber">
          <ul class="how-to">
            <li>
              As atualizações do site chegam sozinhas: o aplicativo sempre abre a versão mais
              recente.
            </li>
            <li>
              Sem internet, o painel não abre: aparece só o aviso <b>Você está sem conexão</b>. Nada
              do painel fica guardado no aparelho.
            </li>
            <li>Para sair, use Minha conta › Sair, como no navegador.</li>
          </ul>
        </Section>
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(await html);
  });
}
