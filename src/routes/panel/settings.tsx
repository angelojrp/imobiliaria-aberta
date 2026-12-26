import type { FastifyInstance } from "fastify";
import type { SiteSettings } from "../../site/settings.js";
import { DIRECTORY_PANEL_PATH } from "../../views/agency-directory.js";
import { Icon, type IconName } from "../../views/icons.js";
import { PanelHead, PanelPage, panelShell } from "../../views/panel.js";
import { SOCIAL_PANEL_PATH } from "../../views/social.js";
import { TASKS_PANEL_PATH } from "../../views/tasks.js";
import { requireOwner } from "./context.js";

/** Ajustes do dono, com uma frase sobre cada destino. */
interface SettingsItem {
  href: string;
  icon: IconName;
  label: string;
  text: string;
}
const SETTINGS: readonly SettingsItem[] = [
  {
    href: "/painel/site",
    icon: "palette",
    label: "Identidade do site",
    text: "Nome, cor, logotipo, página Sobre e contatos",
  },
  {
    href: "/painel/imoveis/bairros",
    icon: "pin",
    label: "Bairros",
    text: "Lista usada no cadastro e nas páginas de bairro",
  },
  {
    href: "/painel/imoveis/campos",
    icon: "tag",
    label: "Campos adicionais",
    text: "Campos extras de cada tipo de imóvel",
  },
  {
    href: "/painel/site/equipe",
    icon: "users",
    label: "Equipe e usuários",
    text: "Quem aparece no site e quem acessa o painel",
  },
  {
    href: "/painel/site/contatos",
    icon: "chat",
    label: "Distribuição de contatos",
    text: "Quem recebe os pedidos do site",
  },
  {
    href: "/painel/email",
    icon: "mail",
    label: "E-mails e avisos",
    text: "Servidor de envio e prazo de reconfirmação dos imóveis",
  },
  {
    href: SOCIAL_PANEL_PATH,
    icon: "instagram",
    label: "Redes sociais",
    text: "Postar os imóveis no Instagram, com a sua aprovação",
  },
  {
    href: TASKS_PANEL_PATH,
    icon: "clock",
    label: "Tarefas agendadas",
    text: "Fazer o site trabalhar na hora certa, mesmo sem visitas",
  },
  {
    href: "/painel/dados",
    icon: "download",
    label: "Exportar e importar",
    text: "Cópia dos dados e das fotos",
  },
  {
    href: "/painel/estatisticas-anonimas",
    icon: "chart",
    label: "Estatísticas anônimas",
    text: "O que a instalação envia ao projeto",
  },
];

/** Só com o serviço da lista configurado e fora da demonstração (ADR-025). */
const DIRECTORY_ITEM: SettingsItem = {
  href: DIRECTORY_PANEL_PATH,
  icon: "list",
  label: "Aparecer na lista de imobiliárias",
  text: "Link para o seu site na lista pública, só com o seu aceite",
};

/** Página Configurações (/painel/configuracoes, #249), só do dono: leva a cada ajuste. */
export async function settingsPanelRoutes(
  app: FastifyInstance,
  { site, directory }: { site: SiteSettings; directory: boolean },
): Promise<void> {
  app.addHook("onRequest", requireOwner);
  const items = directory ? [...SETTINGS, DIRECTORY_ITEM] : SETTINGS;

  app.get("/", async (request, reply) => {
    const shell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title="Configurações" current="configuracoes">
        <PanelHead title="Configurações" />
        <ul class="shortcuts">
          {items.map((item) => (
            <li>
              <a class="box shortcut" href={item.href}>
                <Icon name={item.icon} size={24} />
                <span>
                  <b safe>{item.label}</b>
                  <span class="small t2" safe>
                    {item.text}
                  </span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });
}
