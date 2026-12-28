import type { safeFetchJson, safePostJson } from "../net/safe-fetch.js";

/**
 * Interface única dos integradores de redes sociais (ADR-028 §1, #464).
 *
 * Integrador é o serviço, contratado pelo dono, que tem o aplicativo aprovado
 * pela rede social e publica pela própria API. Cada um é um adaptador em
 * `src/social/integrators/<id>/`. O painel só conhece esta interface.
 *
 * Um serviço sem adaptador entra pelo contrato público (#466): o adaptador
 * `compatible` serve a todos, e cada um leva os próprios dados em `service`.
 */

/** Chamadas HTTP protegidas que os adaptadores recebem. */
export interface IntegratorHttp {
  /** safeFetchJson; os testes passam um integrador simulado. */
  safeFetch: typeof safeFetchJson;
  /** safePostJson, para os envios. */
  safePost: typeof safePostJson;
  production: boolean;
}

/** Apresentação conferida de um serviço compatível, como o dono a viu ao autorizar. */
export interface CompatibleService {
  /** Endereço que o dono informou, reduzido à origem. */
  origin: string;
  name: string;
  /** Endereço base da API, na mesma origem. */
  api: string;
  links: Integrator["links"];
}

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
  /**
   * Por que o integrador não publica sozinho nesta conta, mesmo autorizada:
   * `personal`, conta pessoal do Instagram; `locked`, bloqueada no integrador,
   * em geral pelo limite do plano.
   */
  blocker?: "personal" | "locked";
  /** Limites que o integrador informa para esta conta; null se ele não os disse. */
  limits: PostLimits | null;
}

/** O que a rede social aceita numa postagem de fotos com legenda. */
export interface PostLimits {
  /** Caracteres da legenda. */
  captionMax: number;
  photosMax: number;
  photoMaxBytes: number;
  /** Proporção da foto: largura dividida pela altura. */
  minRatio: number;
  maxRatio: number;
}

/** Situação de uma foto enviada; só a `ready` entra numa postagem. */
export type PhotoState = "ready" | "processing" | "failed";

/** Situação da postagem no integrador. */
export type PostState =
  /** Só no envio em duas etapas: criada, sem publicação em andamento. */
  | { state: "draft" }
  | { state: "publishing" }
  | { state: "failed" }
  /** `url`: endereço na rede social, quando o integrador já o tem. */
  | { state: "published"; url: string | null };

/** Uma foto a enviar, em JPEG. */
export interface PhotoUpload {
  projectId: string;
  /** Nome do arquivo no envio; nunca o nome original. */
  name: string;
  file: Buffer;
  /** Repetir a chave com o mesmo arquivo devolve a mesma foto. */
  idempotencyKey: string;
}

/**
 * - `invalid-key`: chave errada, vencida ou revogada;
 * - `missing-permission`: a chave não tem uma permissão de que o site precisa;
 * - `plan-required`: a conta no integrador está sem plano ativo;
 * - `rejected`: o integrador leu o pedido e o recusou (conteúdo ou conta);
 * - `limit-reached`: o limite de pedidos ou de postagens do plano acabou. O pedido
 *   não foi atendido, e repetir mais tarde pode dar certo;
 * - `unavailable`: sem resposta ou resposta fora do formato.
 *   Não diz nada sobre a chave, e o estado gravado não muda. Num envio, também
 *   não diz se o pedido foi atendido: só dá para repetir com o mesmo
 *   identificador.
 */
export type IntegratorErrorCode =
  | ConnectionErrorCode
  | "rejected"
  | "limit-reached"
  | "unavailable";
/** Falhas que dizem algo sobre a chave ou a conta no integrador. */
export type ConnectionErrorCode = "invalid-key" | "missing-permission" | "plan-required";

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
  /**
   * Nome da pasta do adaptador ou, num serviço compatível, um id por origem.
   * Aparece no banco e no log; o do adaptador, também na URL do painel.
   */
  readonly id: string;
  /** Nome do serviço, só para a tela do painel (ADR-028 §2). */
  readonly name: string;
  /** Só nos serviços compatíveis: o endereço que o dono autorizou. */
  readonly service?: CompatibleService;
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
  /**
   * Guia de uso em docs/guides/, fora do painel (#550). Só nos adaptadores
   * citados (ADR-029): sem ele, a tela não mostra o link.
   */
  readonly guide?: string;
  /** Restrições só deste serviço, além das que a tela diz para todos. */
  readonly notes?: readonly string[];
  /** Como a chave começa, para a dica do campo. */
  readonly keyHint: string;
  /** O texto tem o formato de uma chave deste integrador (sem chamar a API). */
  isKey(text: string): boolean;
  /** Confere a chave e as permissões; falha com {@link IntegratorError}. */
  checkKey(key: string): Promise<void>;
  /** Contas do Instagram que a chave alcança; falha com {@link IntegratorError}. */
  listAccounts(key: string): Promise<SocialAccount[]>;

  // Envio (#465). As funções que gravam no integrador só são chamadas por
  // src/social/connection.ts, para uma postagem com a aprovação gravada.

  /** Limites da rede quando a conta não os informa. */
  readonly limits: PostLimits;
  /** Tamanho da legenda como o serviço o conta; sem a função, um por caractere. */
  captionLength?(caption: string): number;
  /** Envia uma foto; falha com {@link IntegratorError}. */
  uploadPhoto(key: string, photo: PhotoUpload): Promise<{ id: string; state: PhotoState }>;
  photoState(key: string, id: string): Promise<PhotoState>;
  /**
   * Corpo exato do pedido que publica, na hora, uma postagem de fotos. Quem
   * chama o grava antes do envio e o repete igual em toda nova tentativa.
   */
  postBody(post: {
    accountId: string;
    projectId: string;
    caption: string;
    photoIds: readonly string[];
  }): string;
  /**
   * Publica; devolve o identificador da postagem no integrador. Num serviço de
   * duas etapas ({@link publishPost}), só cria o rascunho, que não é público.
   */
  createPost(key: string, body: string, idempotencyKey: string): Promise<{ id: string }>;
  /**
   * Só no serviço que não aceita um identificador do pedido, mas recusa publicar
   * duas vezes a mesma postagem (ADR-028 §4): publica o rascunho de `createPost`.
   * `rejected` não diz se a postagem saiu num pedido anterior: quem chama
   * consulta a situação.
   */
  publishPost?(key: string, id: string): Promise<void>;
  postState(key: string, id: string): Promise<PostState>;
}
