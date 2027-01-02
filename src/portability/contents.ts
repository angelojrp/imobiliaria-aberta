import type { ExportData } from "./format.js";

/**
 * O que a exportação leva e o que deixa de fora (#531, ADR-012 §4): a lista que a
 * tela /painel/dados mostra ao dono. test/backup.test.ts a confere contra um
 * pacote de verdade e contra as tabelas do banco: campo novo no data.json ou
 * tabela nova só passam depois de declarados aqui.
 */

export interface ContentItem {
  id: string;
  /** Texto mostrado ao dono. */
  label: string;
  /** Tabelas do banco de onde o item sai. */
  tables: readonly string[];
}

export interface IncludedItem extends ContentItem {
  /** Campos do data.json que levam o item. */
  data: readonly (keyof typeof ExportData.properties)[];
}

export const EXPORT_INCLUDES: readonly IncludedItem[] = [
  {
    id: "identidade",
    label: "Identidade do site: nome, cor, tema escolhido, contatos, textos e imagens",
    data: ["site"],
    tables: [],
  },
  {
    id: "equipe",
    label: "Equipe, com os contatos e as fotos de cada pessoa",
    data: ["team"],
    tables: ["team_members"],
  },
  {
    id: "imoveis",
    label:
      "Imóveis, com o endereço exato, as ofertas (inclusive rascunhos e retiradas), as fotos originais e o corretor parceiro anotado no imóvel",
    data: ["properties"],
    tables: ["properties", "offers", "property_photos", "property_attribute_values"],
  },
  {
    id: "bairros",
    label: "Bairros e campos adicionais",
    data: ["neighborhoods", "attributes"],
    tables: ["neighborhoods", "neighborhood_slugs", "property_attributes"],
  },
  {
    id: "demandas",
    label:
      "O que cada cliente procura para comprar ou alugar: tipo, região, faixa de preço e tamanho, sem dizer quem é o cliente",
    data: ["demands"],
    tables: ["demands"],
  },
  {
    id: "termos",
    label: "Textos de autorização dos formulários e de privacidade",
    data: ["terms"],
    tables: ["terms"],
  },
  {
    id: "mensagens",
    label: "Modelos de mensagem, etapas do atendimento e motivos de perda",
    data: ["messageTemplates", "contactLists"],
    tables: ["message_templates"],
  },
];

export const EXPORT_EXCLUDES: readonly ContentItem[] = [
  {
    id: "proprietarios",
    label: "Proprietários dos imóveis e a autorização para vender ou alugar",
    tables: ["property_owners", "owner_report_links"],
  },
  { id: "fichas", label: "Fichas de cliente", tables: ["customers"] },
  {
    id: "clientes-procurando",
    label: "Nome, contato e observações dos clientes que estão em Clientes procurando",
    // A demanda vai, só com os critérios, no item "demandas".
    tables: [],
  },
  { id: "historico", label: "Histórico do atendimento", tables: ["service_history"] },
  { id: "tarefas", label: "Tarefas do atendimento", tables: ["service_tasks"] },
  {
    id: "contatos",
    label: "Contatos recebidos, pedidos de proprietários, visitas e inscritos em alertas",
    tables: ["contacts", "owner_leads", "visits", "search_alerts", "search_alert_notifications"],
  },
  {
    id: "selecoes",
    label: "Seleções de imóveis enviadas a clientes",
    tables: ["property_selections", "property_selection_items"],
  },
  {
    id: "parceiro-do-atendimento",
    label: "Corretor parceiro anotado num contato ou numa ficha de cliente",
    // A do imóvel vai, dentro do item "imoveis".
    tables: ["partnerships"],
  },
  {
    id: "acessos",
    label: "Acessos ao painel: cada site cria os seus",
    tables: ["users", "sessions", "accounts", "verifications", "passkeys", "panel_invites"],
  },
  {
    id: "chaves",
    label: "E-mail de envio e chaves do marketplace, dos portais, da agenda e das redes sociais",
    tables: [
      "marketplace_credentials",
      "marketplace_authorizations",
      "portal_feed_keys",
      "calendar_feeds",
    ],
  },
  {
    id: "divulgacao",
    label: "Postagens nas redes sociais e a escolha de ofertas de cada portal ou marketplace",
    tables: ["social_posts", "destination_offers", "feed_offer_changes"],
  },
  {
    id: "temas",
    label: "Arquivos dos temas de fora do projeto: copie a pasta do tema para o outro site",
    tables: [],
  },
  {
    id: "instalacao",
    label:
      "Estatísticas, avisos no celular e ajustes deste site, como o prazo de resposta e os horários de visita",
    tables: [
      "offer_daily_stats",
      "offer_monthly_stats",
      "offer_availability_checks",
      "weekly_digests",
      "contact_alert_preferences",
      "push_subscriptions",
      "news_reads",
      "visit_schedules",
    ],
  },
];

/**
 * Tabelas fora das duas listas: as de referência, iguais em toda instalação, e
 * app_settings, que mistura a identidade (vai) com os ajustes do site (ficam).
 */
export const UNLISTED_TABLES: readonly string[] = ["states", "cities", "app_settings"];
