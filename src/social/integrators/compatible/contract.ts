import { type Static, Type } from "typebox";

/**
 * Contrato público dos integradores de redes sociais (ADR-028 §8, #466): o que
 * um serviço precisa responder para o dono o ligar por "Outro serviço
 * compatível". Estes schemas são a fonte única: os JSON Schema de
 * docs/api/social-integrator/ saem daqui (npm run social-integrator:schema).
 *
 * As respostas do serviço são abertas (campo desconhecido é ignorado), para um
 * campo novo e opcional não exigir outra versão. O pedido de publicação, que
 * sai da instalação, é fechado: leva só o que o dono aprovou.
 */
export const INTEGRATOR_CONTRACT_VERSION = "1";

/** Onde o serviço se descreve, na origem que o dono informa. */
export const SERVICE_DOCUMENT_PATH = "/.well-known/imobiliaria-aberta-social-integrator";

/** Tamanho máximo de qualquer resposta do serviço, em bytes. */
export const SERVICE_MAX_BYTES = 256 * 1024;
/** Tempo máximo de uma consulta e de um envio. */
export const READ_TIMEOUT_MS = 5_000;
export const SEND_TIMEOUT_MS = 30_000;

/** Chave de acesso: caracteres visíveis do ASCII, sem espaço. */
export const SERVICE_KEY = /^[\x21-\x7e]{16,300}$/;

/** Tamanho máximo do endereço base da API. */
export const SERVICE_API_MAX = 300;

const Version = Type.Literal(INTEGRATOR_CONTRACT_VERSION, { description: "Versão do contrato." });

/** Uma linha, sem espaço nas pontas. */
const Line = (maxLength: number, description: string) =>
  Type.String({ minLength: 1, maxLength, pattern: "^\\S(.*\\S)?$", description });

const HttpsUrl = (description: string) =>
  Type.String({ pattern: "^https://[^\\s]+$", maxLength: 500, description });

/** Identificador do serviço, seguro no caminho de um endereço. */
const Id = (description: string) =>
  Type.String({ pattern: "^[A-Za-z0-9][A-Za-z0-9._~-]{0,99}$", description });

export const ServiceDocument = Type.Object(
  {
    version: Version,
    name: Line(60, "Nome do serviço, mostrado ao dono junto do endereço. Texto simples."),
    api: Type.String({
      pattern: "^https://[^\\s?#]*[^\\s?#/]$",
      maxLength: SERVICE_API_MAX,
      description:
        "Endereço base da API, sem barra no fim, na mesma origem deste documento. As chamadas acrescentam /accounts, /photos e /posts.",
    }),
    links: Type.Object(
      {
        service: HttpsUrl("Página do serviço, com o preço."),
        accounts: HttpsUrl("Onde o dono liga a conta da rede social."),
        keys: HttpsUrl("Onde o dono cria e revoga as chaves."),
        terms: HttpsUrl("Termos de serviço."),
        privacy: HttpsUrl("Política de privacidade."),
      },
      { description: "Páginas públicas, que o painel abre em outra aba." },
    ),
  },
  { description: "Como o serviço se apresenta ao dono antes de ele autorizar." },
);
export type ServiceDocument = Static<typeof ServiceDocument>;

export const AccountLimits = Type.Object(
  {
    captionMax: Type.Integer({ minimum: 1, description: "Caracteres da legenda." }),
    photosMax: Type.Integer({ minimum: 1, description: "Fotos por postagem." }),
    photoMaxBytes: Type.Integer({ minimum: 1_048_576, description: "Tamanho da foto, em bytes." }),
    minRatio: Type.Number({
      exclusiveMinimum: 0,
      maximum: 1,
      description: "Menor proporção da foto: largura dividida pela altura.",
    }),
    maxRatio: Type.Number({ minimum: 1, description: "Maior proporção da foto." }),
  },
  { description: "O que a conta aceita. Sem este campo, valem os limites do guia." },
);

export const Account = Type.Object(
  {
    id: Id("Identificador da conta no serviço."),
    network: Type.String({
      minLength: 1,
      maxLength: 40,
      description: "Rede social: instagram. O site ignora as contas de outras redes.",
    }),
    name: Line(100, "Nome do perfil, sem @, para o dono reconhecer."),
    active: Type.Boolean({
      description:
        "false: a rede social não aceita mais a autorização, e o dono precisa refazê-la.",
    }),
    group: Type.Optional(Line(100, "Projeto ou espaço de trabalho da conta no serviço.")),
    limits: Type.Optional(AccountLimits),
  },
  { description: "Conta da rede social ligada no serviço." },
);

export const AccountList = Type.Object(
  {
    version: Version,
    accounts: Type.Array(Account, {
      maxItems: 200,
      description: "Todas as contas que a chave alcança, com as que perderam a autorização.",
    }),
  },
  { description: "Contas em que a chave pode publicar. Também prova que a chave vale." },
);

export const PHOTO_STATES = ["ready", "processing", "failed"] as const;
export const Photo = Type.Object(
  {
    id: Id("Identificador da foto no serviço."),
    state: Type.Enum(PHOTO_STATES, {
      description:
        "ready: pode entrar numa postagem; processing: ainda não; failed: não pode ser usada.",
    }),
  },
  { description: "Foto recebida pelo serviço." },
);

export const PostRequest = Type.Object(
  {
    version: Version,
    account: Id("Conta em que a postagem sai."),
    caption: Type.String({ minLength: 1, description: "Legenda, com quebras de linha." }),
    photos: Type.Array(Id("Foto já enviada e pronta."), {
      minItems: 1,
      maxItems: 10,
      uniqueItems: true,
      description: "Fotos, na ordem em que saem.",
    }),
  },
  {
    additionalProperties: false,
    description: "Postagem que o dono já aprovou no painel do site. O serviço publica na hora.",
  },
);

export const POST_STATES = ["publishing", "published", "failed"] as const;
export const Post = Type.Object(
  {
    id: Id("Identificador da postagem no serviço."),
    state: Type.Enum(POST_STATES, {
      description:
        "publishing: a caminho; published: a rede social publicou; failed: é certo que não saiu nem vai sair.",
    }),
    url: Type.Optional(
      Type.Union([HttpsUrl("Endereço da postagem na rede social."), Type.Null()], {
        description: "Link da postagem publicada, assim que o serviço o tiver.",
      }),
    ),
  },
  { description: "Situação da postagem no serviço." },
);

/** Documentos publicados em docs/api/social-integrator/, com o nome do arquivo. */
export const INTEGRATOR_DOCUMENTS = {
  service: {
    schema: ServiceDocument,
    title: "Apresentação do serviço",
    where: `Resposta de GET <endereço>${SERVICE_DOCUMENT_PATH}.`,
  },
  accounts: {
    schema: AccountList,
    title: "Contas ligadas",
    where: "Resposta de GET <api>/accounts.",
  },
  photo: {
    schema: Photo,
    title: "Foto enviada",
    where: "Resposta de POST <api>/photos e de GET <api>/photos/<id>.",
  },
  "post-request": {
    schema: PostRequest,
    title: "Pedido de publicação",
    where: "Corpo do POST em <api>/posts.",
  },
  post: {
    schema: Post,
    title: "Situação da postagem",
    where: "Resposta de POST <api>/posts e de GET <api>/posts/<id>.",
  },
} as const;
export type IntegratorDocument = keyof typeof INTEGRATOR_DOCUMENTS;

/** JSON Schema publicado de um documento do contrato. */
export function integratorJsonSchema(name: IntegratorDocument) {
  const { schema, title, where } = INTEGRATOR_DOCUMENTS[name];
  const { description, ...rest } = JSON.parse(JSON.stringify(schema));
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: `${title} · integrador de redes sociais ${INTEGRATOR_CONTRACT_VERSION}`,
    description: `${description} ${where} Gerado por npm run social-integrator:schema a partir de src/social/integrators/compatible/contract.ts.`,
    ...rest,
  };
}

/** Nome do arquivo do JSON Schema em docs/api/social-integrator/. */
export const integratorSchemaFile = (name: IntegratorDocument) =>
  `${name}-v${INTEGRATOR_CONTRACT_VERSION}.schema.json`;
