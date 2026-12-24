/**
 * Interface única dos integradores de redes sociais (ADR-028 §1, #464).
 *
 * Integrador é o serviço, contratado pelo dono, que tem o aplicativo aprovado
 * pela rede social e publica pela própria API. Cada um é um adaptador em
 * `src/social/integrators/<id>/`. O painel só conhece esta interface.
 */

/** Conta do Instagram ligada no integrador. */
export interface SocialAccount {
  /** Identificador da conta no integrador. */
  id: string;
  /** Nome do perfil, para o dono reconhecer. */
  name: string;
  /** Agrupamento da conta no integrador (projeto, espaço de trabalho). */
  project: { id: string; name: string };
  /** false: a autorização caiu, e a conta precisa ser ligada de novo no integrador. */
  active: boolean;
}

/**
 * - `invalid-key`: chave errada, vencida ou revogada;
 * - `missing-permission`: a chave não tem uma permissão de que o site precisa;
 * - `plan-required`: a conta no integrador está sem plano ativo;
 * - `unavailable`: sem resposta, limite de pedidos ou resposta fora do formato.
 *   Não diz nada sobre a chave: o estado gravado não muda.
 */
export type IntegratorErrorCode =
  | "invalid-key"
  | "missing-permission"
  | "plan-required"
  | "unavailable";

/** Falha de uma chamada ao integrador. Nunca leva a chave nem o texto da resposta. */
export class IntegratorError extends Error {
  override readonly name = "IntegratorError";

  constructor(
    readonly code: IntegratorErrorCode,
    /** Permissões que faltam, com o nome que a tela do integrador mostra. */
    readonly permissions: readonly string[] = [],
  ) {
    super(`integrador: ${code}`);
  }
}

export interface IntegratorLink {
  href: string;
  label: string;
}

/** Um passo do roteiro de ligação, em texto simples. */
export interface IntegratorStep {
  title: string;
  items: readonly string[];
  link?: IntegratorLink;
  /** Só no passo da chave: o que deixar marcado e o que desmarcar. */
  permissions?: { keep: readonly string[]; uncheck: readonly string[] };
}

export interface Integrator {
  /** Nome da pasta do adaptador; aparece na URL do painel, no banco e no log. */
  readonly id: string;
  /** Nome do serviço, só para a tela do painel (ADR-028 §2). */
  readonly name: string;
  readonly links: {
    /** Página do serviço, com o preço. */
    service: string;
    /** Onde o dono cria e revoga as chaves. */
    keys: string;
    /** Onde o dono liga a conta do Instagram de novo. */
    accounts: string;
    terms: string;
    privacy: string;
  };
  readonly steps: readonly IntegratorStep[];
  /** Como a chave começa, para a dica do campo. */
  readonly keyHint: string;
  /** O texto tem o formato de uma chave deste integrador (sem chamar a API). */
  isKey(text: string): boolean;
  /** Confere a chave e as permissões; falha com {@link IntegratorError}. */
  checkKey(key: string): Promise<void>;
  /** Contas do Instagram que a chave alcança; falha com {@link IntegratorError}. */
  listAccounts(key: string): Promise<SocialAccount[]>;
}
