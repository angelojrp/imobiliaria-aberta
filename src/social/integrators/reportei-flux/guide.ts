import type { Integrator } from "../../integrator.js";

/**
 * Roteiro de ligação do Reportei Flux, conferido na conta de teste da #463 em
 * 2026-12-24. Os nomes entre aspas são os da tela do serviço.
 */

const APP = "https://flux.reportei.com";

/** Permissões de que o site precisa, com o nome da tela de criação da chave. */
export const PERMISSIONS = {
  projects: "Ver os projetos da conta",
  posts: "Ver os posts e o calendário",
  accounts: "Ver as contas conectadas",
  createPosts: "Criar posts",
  media: "Enviar mídias",
} as const;

/** Guia de uso, do cadastro à primeira postagem. */
export const GUIDE =
  "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/guides/postar-nas-redes-reportei-flux.md";

export const LINKS: Integrator["links"] = {
  service: "https://reportei.com/flux/",
  keys: `${APP}/company/edit/api`,
  accounts: APP,
  terms: "https://reportei.com/termos-de-servico/",
  privacy: "https://reportei.com/politica-de-privacidade/",
};

export const STEPS: Integrator["steps"] = [
  {
    title: "Crie a conta",
    items: [
      "Preencha o cadastro. Quem já tem conta Reportei entra com o mesmo e-mail e senha.",
      "O período de teste já permite ligar o site. Depois dele, é preciso ter um plano ativo.",
    ],
    link: { href: `${APP}/signup`, label: "Criar a conta" },
  },
  {
    title: "Crie um projeto e ligue o Instagram",
    items: [
      "Em “Meus projetos”, toque em “Novo projeto”, dê um nome e toque em “Continuar”.",
      "No cartão “Instagram Business”, toque em “Integrar” e escolha “Integrar via Instagram”. Essa opção dispensa a Página do Facebook.",
      "Entre no Instagram, confira se o perfil é o da imobiliária e toque em “Permitir”.",
      "Toque no perfil, confira se ele aparece como “Ativo” e toque em “Finalizar integrações”.",
      "O serviço abre a criação de um post. Pode sair dessa tela.",
    ],
    link: { href: APP, label: "Abrir os projetos" },
  },
  {
    title: "Crie a chave com cinco permissões",
    items: [
      "No menu da conta, abra “Configurações da empresa”, depois “API e MCP”, e toque em “Criar chave”.",
      "As nove permissões já vêm marcadas. Desmarque quatro e deixe só as cinco de que o site precisa.",
      "Confira se o botão diz “Autorizar 5 permissões” e toque nele.",
      "Copie a chave na hora: ela aparece uma única vez.",
      "A chave vale por um ano. Quando ela vencer, este painel avisa.",
    ],
    link: { href: LINKS.keys, label: "Abrir as chaves" },
    permissions: {
      keep: Object.values(PERMISSIONS),
      uncheck: [
        "Ver as aprovações e os comentários",
        "Alterar posts",
        "Excluir posts",
        "Criar aprovações",
      ],
    },
  },
];
