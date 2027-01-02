import type { FastifyInstance } from "fastify";
import type { Database } from "../../db/client.js";
import type { RetentionCase } from "../../retention/model.js";
import {
  demandGraceNotices,
  loadRetentionOverview,
  retentionNotices,
} from "../../retention/overview.js";
import type { SiteSettings } from "../../site/settings.js";
import { DIRECTORY_PANEL_PATH } from "../../views/agency-directory.js";
import { Icon, type IconName } from "../../views/icons.js";
import { PanelHead, PanelPage, panelShell } from "../../views/panel.js";
import { RETENTION_PATH, RetentionSettings } from "../../views/retention.js";
import { SOCIAL_PANEL_PATH } from "../../views/social.js";
import { TASKS_PANEL_PATH } from "../../views/tasks.js";
import { TERMS_PATH } from "../../views/terms.js";
import { requireOwner } from "./context.js";
import { FUNNELS_PATH } from "./funnels.js";
import { MESSAGES_PATH } from "./messages.js";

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
    href: FUNNELS_PATH,
    icon: "list",
    label: "Etapas do atendimento",
    text: "Etapas de venda, locação e captação, e motivos de perda",
  },
  {
    href: MESSAGES_PATH,
    icon: "chat",
    label: "Modelos de mensagem",
    text: "Textos prontos para o WhatsApp",
  },
  {
    href: "/painel/email",
    icon: "mail",
    label: "E-mails e avisos",
    text: "E-mail que o site usa para enviar mensagens e prazo de reconfirmação dos imóveis",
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
    href: TERMS_PATH,
    icon: "shield",
    label: "Termos e privacidade",
    text: "Textos de autorização dos formulários e a página de privacidade",
  },
  {
    href: RETENTION_PATH,
    icon: "clock",
    label: "Prazos de guarda",
    text: "Quando o site apaga os dados de contatos, visitas e fichas de cliente",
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
  {
    db,
    site,
    directory,
    invalidRetention,
  }: {
    db: Database;
    site: SiteSettings;
    directory: boolean;
    invalidRetention: readonly RetentionCase[];
  },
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

  // Prazos de guarda (#483): só para leitura. Quem os define é a variável de ambiente.
  app.get("/prazos", async (request, reply) => {
    const now = new Date();
    const [identity, overview, grace] = await Promise.all([
      site.identity(),
      loadRetentionOverview(db, invalidRetention, now),
      demandGraceNotices(db, now),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const html = await (
      <PanelPage shell={shell} title="Prazos de guarda" current="configuracoes">
        <PanelHead
          title="Prazos de guarda"
          back={{ href: "/painel/configuracoes", label: "Configurações" }}
        />
        <RetentionSettings
          overview={overview}
          notices={[...retentionNotices(overview), ...grace]}
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });
}
