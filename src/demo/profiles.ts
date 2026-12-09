import type { Role } from "../db/schema.js";

/**
 * Perfis do painel da demonstração (#224, ADR-017 §2): três contas fictícias,
 * de identificador fixo, que a restauração recria. São as únicas contas que a
 * restauração aceita no banco: qualquer outra a faz recusar o banco inteiro.
 */
export interface DemoProfile {
  /** Endereço da entrada: /demonstracao/entrar/<slug>. */
  slug: "dono" | "assistente" | "corretor";
  role: Role;
  /** Nome do papel, no título do cartão. */
  title: string;
  userId: string;
  name: string;
  email: string;
  /** O que a pessoa faz no dia a dia, no cartão da página de entrada. */
  summary: string;
  /** Rótulo do botão do cartão. */
  action: string;
  /** Pessoa da Equipe ligada ao acesso (só o corretor, #139). */
  memberId: string | null;
}

/** Ana Exemplo, da Equipe de demo/data.json: o corretor vê os imóveis dela. */
export const DEMO_BROKER_MEMBER_ID = "64a396a6-6832-4a47-8669-60c64f6f29e1";

export const DEMO_PROFILES: readonly DemoProfile[] = [
  {
    slug: "dono",
    title: "Dono",
    role: "owner",
    userId: "0d3e0000-0000-4000-8000-000000000001",
    name: "Carla Exemplo",
    email: "dono@imobiliaria-exemplo.test",
    summary: "Vê tudo: imóveis, contatos, equipe, aparência do site e números.",
    action: "Entrar como dono",
    memberId: null,
  },
  {
    slug: "assistente",
    title: "Assistente",
    role: "assistant",
    userId: "0d3e0000-0000-4000-8000-000000000002",
    name: "Davi Exemplo",
    email: "assistente@imobiliaria-exemplo.test",
    summary: "Cuida dos imóveis, dos contatos e da agenda, sem as configurações do dono.",
    action: "Entrar como assistente",
    memberId: null,
  },
  {
    slug: "corretor",
    title: "Corretor",
    role: "broker",
    userId: "0d3e0000-0000-4000-8000-000000000003",
    name: "Ana Exemplo",
    email: "corretor@imobiliaria-exemplo.test",
    summary: "Vê os imóveis e os contatos pelos quais responde.",
    action: "Entrar como corretor",
    memberId: DEMO_BROKER_MEMBER_ID,
  },
];

export const DEMO_USER_IDS: readonly string[] = DEMO_PROFILES.map((profile) => profile.userId);

export function demoProfileBySlug(slug: string): DemoProfile | undefined {
  return DEMO_PROFILES.find((profile) => profile.slug === slug);
}

export function demoProfileByUser(userId: string): DemoProfile | undefined {
  return DEMO_PROFILES.find((profile) => profile.userId === userId);
}
