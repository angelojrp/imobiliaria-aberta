import { type Static, type TSchema, Type } from "typebox";
import {
  COMMON_CONDITIONS,
  IPTU_PERIODS,
  LOCATION_PRECISIONS,
  PROPERTY_TYPES,
  RENT_CONDITIONS,
  SALE_CONDITIONS,
  SHARED_PURPOSES,
} from "../catalog/model.js";

/**
 * Contrato do feed do marketplace (ADR-004, #27). Estes schemas são a fonte
 * única: o Fastify serializa a resposta por eles (o que não está aqui não sai)
 * e o OpenAPI de docs/api/ é gerado a partir deles (src/marketplace/openapi.ts).
 *
 * Versionamento: o caminho leva o MAJOR (/v1) e o corpo, MAJOR.MINOR. Um campo
 * novo e opcional sobe o MINOR; tirar um campo, mudar o tipo ou o sentido
 * exige /v2, servido ao lado do /v1 enquanto houver instalações antigas.
 */
export const FEED_VERSION = "1.1";
export const FEED_PATH = "/api/marketplace/v1/offers";
/** Consultas por minuto aceitas de uma mesma chave (ou de um IP, sem chave). */
export const FEED_RATE_LIMIT_PER_MINUTE = 60;

const Nullable = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);
const Enum = <const T extends string[]>(values: readonly [...T], description: string) =>
  Type.Enum(values, { description });
const DateTime = (description: string) => Type.String({ format: "date-time", description });
const Uuid = (description: string) => Type.String({ format: "uuid", description });
const Cents = (description: string) => Type.Integer({ minimum: 0, description });
const Count = (description: string) => Nullable(Type.Integer({ minimum: 0, description }));
const Area = (description: string) => Nullable(Type.Number({ minimum: 0, description }));
const Whatsapp = (description: string) => Type.String({ description });

const CONDITIONS = [...SALE_CONDITIONS, ...RENT_CONDITIONS, ...COMMON_CONDITIONS] as const;

export const FeedPhoto = Type.Object(
  {
    url: Type.String({ format: "uri", description: "Endereço público da foto no site." }),
    position: Type.Integer({ minimum: 1, description: "Ordem na galeria; 1 é a foto principal." }),
    width: Type.Integer({ minimum: 1, description: "Largura em pixels." }),
    height: Type.Integer({ minimum: 1, description: "Altura em pixels." }),
  },
  { additionalProperties: false },
);

export const FeedAttribute = Type.Object(
  {
    label: Type.String({ description: "Nome do campo, escrito pelo dono do site." }),
    value: Type.Union([Type.String(), Type.Integer()], {
      description: "Valor: texto curto ou número inteiro.",
    }),
    unit: Nullable(Type.String({ description: "Unidade do número (ex.: m), se houver." })),
  },
  {
    additionalProperties: false,
    description:
      "Campo adicional público do tipo do imóvel (ADR-007). Sem equivalente no VRSync nem no RESO.",
  },
);

export const FeedOffer = Type.Object(
  {
    id: Uuid("Identificador da oferta; estável enquanto ela existir."),
    propertyId: Uuid(
      "Identificador do imóvel. Venda e aluguel do mesmo imóvel são duas ofertas com o mesmo propertyId.",
    ),
    url: Type.String({
      format: "uri",
      description: "Página do anúncio no site, com a oferta em destaque.",
    }),
    purpose: Enum(SHARED_PURPOSES, "Finalidade: sale (venda) ou rent (aluguel mensal)."),
    priceCents: Cents("Preço em centavos de real: total na venda, mensal no aluguel."),
    currency: Type.Literal("BRL", { description: "Moeda de todos os valores: sempre real." }),
    condoFeeCents: Nullable(Cents("Condomínio mensal em centavos; null se não informado.")),
    iptu: Nullable(
      Type.Object(
        {
          amountCents: Cents("Valor do IPTU em centavos, no período informado."),
          period: Enum(IPTU_PERIODS, "Período do valor: month (mensal) ou year (anual)."),
        },
        { additionalProperties: false, description: "IPTU como informado; null se não informado." },
      ),
    ),
    conditions: Type.Array(
      Enum(
        CONDITIONS,
        "Condição marcada pelo corretor. Venda: acceptsFinancing, acceptsFgts, acceptsExchange. Aluguel: acceptsPets, furnished, suretyInsurance, securityDeposit. As duas: documentsOk.",
      ),
      {
        description:
          "Só as condições marcadas e válidas para a finalidade. Ausente significa não informado, nunca uma negativa.",
      },
    ),
    property: Type.Object(
      {
        type: Enum(PROPERTY_TYPES, "Tipo: house, apartment, land, commercial ou rural."),
        title: Type.String({ minLength: 1, maxLength: 120, description: "Título do anúncio." }),
        description: Type.String({ maxLength: 5000, description: "Descrição; pode ser vazia." }),
        bedrooms: Count("Quartos."),
        bathrooms: Count("Banheiros."),
        parkingSpaces: Count("Vagas de garagem."),
        builtArea: Area("Área útil ou construída, em m², com até uma casa decimal."),
        landArea: Area("Área do terreno, em m², com até uma casa decimal."),
      },
      { additionalProperties: false },
    ),
    location: Type.Object(
      {
        precision: Enum(
          LOCATION_PRECISIONS,
          "Quanto o corretor autorizou mostrar: city, neighborhood, reference ou point. Os campos acima dela vêm null.",
        ),
        cityCode: Nullable(
          Type.Integer({ description: "Código do IBGE do município; null em cadastro antigo." }),
        ),
        city: Type.String({ description: "Município." }),
        state: Nullable(Type.String({ pattern: "^[A-Z]{2}$", description: "Sigla da UF." })),
        neighborhood: Nullable(Type.String({ description: "Bairro, se autorizado." })),
        reference: Nullable(
          Type.String({
            description: "Referência em texto livre (rua, ponto conhecido), se autorizada.",
          }),
        ),
        latitude: Nullable(
          Type.Number({ minimum: -90, maximum: 90, description: "Só com precisão point." }),
        ),
        longitude: Nullable(
          Type.Number({ minimum: -180, maximum: 180, description: "Só com precisão point." }),
        ),
      },
      {
        additionalProperties: false,
        description: "Localização já cortada na precisão autorizada. Nunca há rua e número.",
      },
    ),
    photos: Type.Array(FeedPhoto, { description: "Galeria na ordem do anúncio; pode ser vazia." }),
    attributes: Type.Array(FeedAttribute),
    responsible: Nullable(
      Type.Object(
        {
          name: Type.String({ description: "Nome do corretor responsável." }),
          creci: Nullable(Type.String({ description: "Registro no CRECI." })),
          whatsapp: Whatsapp("WhatsApp só com dígitos, com o DDI 55."),
        },
        {
          additionalProperties: false,
          description: "Corretor responsável pelo imóvel, se estiver visível no site.",
        },
      ),
    ),
    publishedAt: DateTime("Última publicação da oferta."),
    availabilityCheckedAt: Nullable(
      DateTime("Última confirmação da disponibilidade pelo corretor; null se nunca."),
    ),
    updatedAt: DateTime("Mudança mais recente da oferta, do imóvel, das fotos ou dos campos."),
  },
  { additionalProperties: false },
);

export const FeedAdvertiser = Type.Object(
  {
    name: Type.String({ description: "Nome comercial do site." }),
    url: Type.String({ format: "uri", description: "Endereço do site." }),
    creci: Nullable(Type.String({ description: "Registro no CRECI da empresa ou do corretor." })),
    whatsapp: Nullable(Whatsapp("WhatsApp do site, só com dígitos e o DDI 55.")),
    email: Nullable(Type.String({ format: "email", description: "E-mail de contato do site." })),
  },
  { additionalProperties: false, description: "Quem anuncia: os contatos públicos do site." },
);

export const Feed = Type.Object(
  {
    version: Type.String({
      pattern: "^1\\.[0-9]+$",
      description: "Versão do contrato (MAJOR.MINOR). O MINOR só acrescenta campos opcionais.",
    }),
    generatedAt: DateTime("Momento da resposta."),
    installationVersion: Type.Optional(
      Nullable(
        Type.String({
          description:
            "Versão da Imobiliária Aberta instalada no site (X.Y.Z), para saber se a instalação está atualizada; null quando desconhecida. Desde a 1.1, opcional como todo campo de um MINOR.",
        }),
      ),
    ),
    advertiser: FeedAdvertiser,
    offers: Type.Array(FeedOffer, {
      description:
        "Todas as ofertas publicadas, disponíveis e marcadas para divulgação, das mais recentes às mais antigas. Oferta que sai da lista deve sair do marketplace.",
    }),
  },
  { additionalProperties: false },
);

export const FeedError = Type.Object(
  {
    error: Type.Literal("invalid_token", {
      description: "Chave ausente, desconhecida ou revogada. Remova as ofertas deste site.",
    }),
  },
  { additionalProperties: false },
);

export type FeedOfferData = Static<typeof FeedOffer>;
export type FeedData = Static<typeof Feed>;

/**
 * Feed v2 (ADR-023, #372): página por cursor, busca por ids e o mesmo item de
 * oferta do v1.1. Substitui o v1 sem período de convivência, porque o v1 não
 * está em uso em produção; até a #373, os dois convivem no código e só o v1 é
 * servido.
 *
 * Versionamento: o caminho leva o MAJOR (/v2) e o corpo, MAJOR.MINOR ("2.0").
 * Campo novo e opcional sobe o MINOR; mudança incompatível abre /v3.
 */
export const FEED_V2_VERSION = "2.0";
export const FEED_V2_PATH = "/api/marketplace/v2/offers";
export const FEED_V2_LOOKUP_PATH = "/api/marketplace/v2/offers/lookup";
/** Tamanho da página sem `limit`, e o maior aceito. */
export const FEED_V2_DEFAULT_LIMIT = 100;
export const FEED_V2_MAX_LIMIT = 500;
/** Ids aceitos num pedido da busca por ids. */
export const FEED_V2_MAX_LOOKUP_IDS = 100;
/** Tamanho máximo do cursor, opaco para o marketplace. */
export const FEED_V2_MAX_CURSOR_LENGTH = 512;
/** Intervalo máximo recomendado entre duas leituras completas (reconciliação). */
export const RECOMMENDED_RECONCILIATION_HOURS = 6;

const FeedV2Version = Type.String({
  pattern: "^2\\.[0-9]+$",
  description: "Versão do contrato (MAJOR.MINOR). O MINOR só acrescenta campos opcionais.",
});
const InstallationVersion = Nullable(
  Type.String({
    description:
      "Versão da Imobiliária Aberta instalada no site (X.Y.Z), para saber se a instalação está atualizada; null quando desconhecida.",
  }),
);

export const FeedCursor = Type.String({
  minLength: 1,
  maxLength: FEED_V2_MAX_CURSOR_LENGTH,
  pattern: "^[A-Za-z0-9_-]+$",
  description:
    "Cursor opaco da próxima página: devolva-o como veio, sem interpretar. Não expira, mas pode deixar de valer depois de uma atualização da instalação (400 invalid_cursor).",
});

export const FeedPage = Type.Object(
  {
    version: FeedV2Version,
    generatedAt: DateTime("Momento da resposta desta página."),
    installationVersion: InstallationVersion,
    advertiser: FeedAdvertiser,
    offers: Type.Array(FeedOffer, {
      maxItems: FEED_V2_MAX_LIMIT,
      description:
        "Ofertas publicadas, disponíveis e marcadas para divulgação, em ordem crescente de id, a partir do cursor. A ausência de uma oferta numa página não significa nada; só a leitura completa, até nextCursor null, permite retirar o que não veio.",
    }),
    nextCursor: Nullable(FeedCursor),
  },
  {
    additionalProperties: false,
    description:
      "Uma página do feed. nextCursor null marca a última página; uma página pode vir vazia.",
  },
);

export const FeedLookup = Type.Object(
  {
    version: FeedV2Version,
    generatedAt: DateTime("Momento da resposta."),
    installationVersion: InstallationVersion,
    advertiser: FeedAdvertiser,
    offers: Type.Array(FeedOffer, {
      maxItems: FEED_V2_MAX_LOOKUP_IDS,
      description:
        "As ofertas pedidas que estão publicadas, disponíveis e marcadas para divulgação, em ordem crescente de id e cada uma uma vez. Um id pedido que não volta foi retirado, ficou indisponível, deixou de ser divulgado ou não existe: retire-o do marketplace.",
    }),
  },
  { additionalProperties: false, description: "Resposta da busca por ids." },
);

export const FEED_V2_ERRORS = ["invalid_token", "invalid_request", "invalid_cursor"] as const;

export const FeedV2Error = Type.Object(
  {
    error: Type.Enum([...FEED_V2_ERRORS], {
      description:
        "invalid_token (401): chave ausente, desconhecida ou revogada; retire as ofertas do site. invalid_request (400): limit, ids ou cursor fora do formato. invalid_cursor (400): cursor que não vale mais; recomece a leitura completa do início.",
    }),
    error_description: Type.Optional(
      Type.String({
        description: "Texto para quem depura, em português; não o mostre ao usuário.",
      }),
    ),
  },
  { additionalProperties: false },
);

export type FeedPageData = Static<typeof FeedPage>;
export type FeedLookupData = Static<typeof FeedLookup>;
export type FeedV2ErrorData = Static<typeof FeedV2Error>;
