import type { Integrator } from "../../integrator.js";

/**
 * Roteiro de ligação do Buffer. Os passos da chave vêm da central de ajuda,
 * lidos na #468 em 2026-12-26. Os nomes entre aspas são os da tela do serviço.
 */

const APP = "https://publish.buffer.com";

/** Permissões de que o site precisa, com o nome que o serviço dá a cada uma. */
export const PERMISSIONS = {
  account: "account:read",
  posts: "posts:read",
  createPosts: "posts:write",
  media: "assets:write",
} as const;

/** Guia de uso, do cadastro à primeira postagem. */
export const GUIDE =
  "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/guides/postar-nas-redes-buffer.md";

export const LINKS: Integrator["links"] = {
  service: "https://buffer.com/pricing",
  keys: `${APP}/settings/api`,
  accounts: APP,
  terms: "https://buffer.com/legal",
  privacy: "https://buffer.com/legal#privacy-policy",
};

/** Restrições próprias deste serviço, além das que valem para todos (ADR-028 §7). */
export const NOTES: readonly string[] = [
  "Toda chave vence, no máximo em um ano. Quando vencer, é preciso criar outra e colar aqui.",
  "O plano gratuito limita o número de canais e de pedidos que o site pode fazer.",
  "Se a internet cair no meio de um envio, um rascunho pode sobrar no Buffer. Ele não é publicado, e você pode apagá-lo lá.",
  "Se a chave vazar, os termos do serviço dão 24 horas para avisar o Buffer.",
];

export const STEPS: Integrator["steps"] = [
  {
    title: "Crie a conta",
    items: [
      "Cadastre-se com o seu e-mail e confirme o endereço pela mensagem que chega.",
      "O plano gratuito já permite ligar o site.",
    ],
    link: { href: LINKS.service, label: "Ver os planos e criar a conta" },
  },
  {
    title: "Ligue o Instagram",
    items: [
      "Na sua conta, ligue um canal novo e escolha o Instagram.",
      "Entre com o perfil da imobiliária e autorize.",
      "O perfil precisa ser comercial ou de criador de conteúdo. Numa conta pessoal, o serviço só manda um lembrete no celular, e o site não consegue postar.",
    ],
    link: { href: LINKS.accounts, label: "Abrir o Buffer" },
  },
  {
    title: "Crie a chave com quatro permissões",
    items: [
      "Abra “Settings”, depois “API”. Em “Personal Access”, toque em “+ New Key”.",
      "Dê um nome, como “Site da imobiliária”, e marque só as quatro permissões abaixo.",
      "Na validade, escolha 1 ano.",
      "Copie a chave na hora: ela aparece uma única vez.",
      "Se a conta não deixar criar mais uma chave, gere de novo a que existe. A anterior para de valer.",
    ],
    link: { href: LINKS.keys, label: "Abrir as chaves" },
    permissions: { keep: Object.values(PERMISSIONS), uncheck: ["Todas as outras"] },
  },
];
