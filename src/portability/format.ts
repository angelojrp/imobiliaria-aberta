import { type Static, type TSchema, Type } from "typebox";
import {
  ATTRIBUTE_VALUE_TYPES,
  COMMON_CONDITIONS,
  IPTU_PERIODS,
  LOCATION_PRECISIONS,
  OFFER_PURPOSES,
  OFFER_STATUSES,
  PHOTO_FOCUSES,
  PROPERTY_TYPES,
  RENT_CONDITIONS,
  SALE_CONDITIONS,
} from "../catalog/model.js";
import { CONTACT_LISTS } from "../contacts/funnels.js";
import { DEMAND_STATUSES, DEMAND_VISIBILITIES } from "../demands/model.js";
import { IMAGE_FORMATS } from "../media/images.js";
import { STORAGE_KEY_PATTERN } from "../media/storage.js";
import { MESSAGE_SITUATIONS } from "../messages/model.js";
import { AUTHORIZATION_WAIVERS } from "../owners/model.js";
import { APPEARANCES } from "../site/settings.js";
import { TERM_ORIGINS } from "../terms/model.js";

/**
 * Formato da exportação dos dados do site (#25, ADR-012). Estes schemas são a
 * fonte única: a exportação monta os registros por eles, a importação confere
 * cada registro com eles e o JSON Schema de docs/api/site-export/ sai daqui
 * (npm run export:schema).
 *
 * O pacote é um ZIP com:
 * - manifest.json: formato, versão e contagens;
 * - data.json: identidade, equipe, bairros, campos adicionais, imóveis (com os
 *   links de vídeo e tour desde a 1.2), demandas (1.1), termos (1.6), modelos
 *   de mensagem (1.8), etapas do atendimento (1.9), em cada imóvel, o corretor
 *   parceiro (1.10) e, em cada oferta, a escolha de não mostrar o preço (1.11);
 *   na identidade, o id do tema do site (1.12); em cada foto de imóvel, o
 *   enquadramento na capa (1.13). Desde a 1.14, as demandas vão só com os
 *   critérios, e os três campos do cliente, sempre vazios. A 1.15 traz, em cada
 *   imóvel, a marca que tira o aviso de anúncio sem autorização;
 * - media/<chave>: os arquivos originais das imagens citadas no data.json.
 *
 * Versionamento: MAJOR.MINOR. Um campo novo e opcional sobe o MINOR, e uma
 * instalação lê qualquer MINOR do seu MAJOR (o que ela não conhece fica de
 * fora). Tirar um campo, mudar o tipo ou o sentido sobe o MAJOR, e a instalação
 * mais antiga recusa o pacote pedindo para atualizar.
 */
export const EXPORT_FORMAT = "imobiliaria-aberta/site-export";
/**
 * Formato dos pacotes exportados antes da troca do nome (#327, ADR-015): a
 * importação continua aceitando. Uma instalação anterior à #327 não reconhece
 * o formato novo.
 */
export const LEGACY_EXPORT_FORMAT = "open-real-estate/site-export";
/** Formatos que a importação aceita. */
export const IMPORT_FORMATS: readonly string[] = [EXPORT_FORMAT, LEGACY_EXPORT_FORMAT];
export const EXPORT_VERSION = "1.15";
export const EXPORT_MAJOR = 1;

/** Nomes das entradas do ZIP. */
export const MANIFEST_ENTRY = "manifest.json";
export const DATA_ENTRY = "data.json";
export const MEDIA_PREFIX = "media/";

const Nullable = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);
const Enum = <const T extends string[]>(values: readonly [...T], description: string) =>
  Type.Enum(values, { description });
const Uuid = (description: string) => Type.String({ format: "uuid", description });
const DateTime = (description: string) => Type.String({ format: "date-time", description });
const Text = (description: string) => Type.String({ description });
const Count = (description: string) => Type.Integer({ minimum: 0, description });
const Cents = (description: string) => Type.Integer({ minimum: 0, description });

/** Caminho de uma imagem dentro do pacote: media/ e a chave do armazenamento. */
export const MEDIA_FILE_PATTERN = `^media/${STORAGE_KEY_PATTERN.slice(1)}`;

export const ExportImage = Type.Object(
  {
    file: Type.String({
      pattern: MEDIA_FILE_PATTERN,
      description: "Caminho do arquivo original no pacote (media/<uuid>.<jpg|png|webp>).",
    }),
    format: Enum(IMAGE_FORMATS, "Formato conferido pelo conteúdo: jpeg, png ou webp."),
    width: Type.Integer({ minimum: 1, description: "Largura em pixels." }),
    height: Type.Integer({ minimum: 1, description: "Altura em pixels." }),
  },
  { additionalProperties: false, description: "Imagem guardada no pacote." },
);

export const ExportPropertyPhoto = Type.Object(
  {
    ...ExportImage.properties,
    focus: Type.Optional(
      Enum(
        PHOTO_FOCUSES,
        "Parte à vista quando a foto é cortada na capa: top (topo), center (centro) ou bottom (base). Desde a versão 1.13; ausente = centro.",
      ),
    ),
  },
  { additionalProperties: false, description: "Foto do imóvel guardada no pacote." },
);

export const ExportSite = Type.Object(
  {
    name: Text("Nome comercial."),
    cities: Type.Array(Text("Cidade de atuação."), {
      description: "Cidades de atuação, na ordem do cabeçalho.",
    }),
    color: Text("Cor principal, #rrggbb."),
    whatsapp: Nullable(Text("WhatsApp do site, só dígitos com o DDI 55.")),
    instagram: Nullable(Text("Endereço https do Instagram.")),
    facebook: Nullable(Text("Endereço https do Facebook.")),
    youtube: Nullable(Text("Endereço https do YouTube.")),
    tagline: Nullable(Text("Chamada da página inicial.")),
    aboutText: Nullable(Text('Texto "Nossa história" da página Sobre.')),
    activeSince: Nullable(Type.Integer({ description: "Ano de início das atividades." })),
    creci: Nullable(Text("Registro no CRECI do site.")),
    email: Nullable(Text("E-mail de contato.")),
    phone: Nullable(Text("Telefone, só dígitos com o DDI 55.")),
    address: Nullable(Text("Endereço do escritório, numa linha.")),
    hours: Nullable(Text("Horário de atendimento, até 3 linhas.")),
    appearance: Enum(APPEARANCES, "Aparência do site: auto, clara ou escura."),
    theme: Type.Optional(
      Nullable(
        Text(
          "Id do tema do site; null = o Reto, o padrão. O tema em si não vai no pacote. Desde a versão 1.12.",
        ),
      ),
    ),
    defaultState: Nullable(Text("Sigla da UF padrão do formulário do imóvel.")),
    searchConsoleCode: Nullable(Text("Código de verificação do Search Console.")),
    logo: Nullable(ExportImage),
    portrait: Nullable(ExportImage),
    cover: Nullable(ExportImage),
    aboutPhoto: Nullable(ExportImage),
  },
  { additionalProperties: false, description: "Identidade do site (painel › Identidade do site)." },
);

export const ExportTeamMember = Type.Object(
  {
    id: Uuid("Identificador da pessoa, mantido na importação."),
    name: Text("Nome."),
    role: Text("Função; vazia quando não informada."),
    creci: Nullable(Text("CRECI da pessoa.")),
    whatsapp: Text("WhatsApp, só dígitos com o DDI 55."),
    instagram: Nullable(Text("Endereço https do Instagram.")),
    isPublic: Type.Boolean({ description: "Aparece na página Equipe do site." }),
    photo: Nullable(ExportImage),
  },
  {
    additionalProperties: false,
    description: "Pessoa da Equipe, na ordem da página. Sem a ligação com o acesso ao painel.",
  },
);

export const ExportNeighborhood = Type.Object(
  {
    id: Uuid("Identificador no site de origem, citado pelos imóveis."),
    cityCode: Type.Integer({ description: "Código do município no IBGE (7 dígitos)." }),
    name: Text("Nome do bairro ou localidade."),
    slug: Text("Endereço da página do bairro no site de origem (/bairros/<slug>)."),
    description: Text("Texto do corretor sobre o bairro; vazio se não escrito."),
    previousSlugs: Type.Optional(
      Type.Array(Type.String(), {
        description: "Endereços antigos do bairro, que levam ao atual. Desde a versão 1.3.",
      }),
    ),
  },
  { additionalProperties: false, description: "Bairro da lista do dono (#176)." },
);

export const ExportAttribute = Type.Object(
  {
    id: Uuid("Identificador no site de origem, citado pelos valores dos imóveis."),
    propertyType: Enum(PROPERTY_TYPES, "Tipo de imóvel a que o campo pertence."),
    label: Text("Nome do campo."),
    valueType: Enum(ATTRIBUTE_VALUE_TYPES, "Formato do valor: text ou number."),
    unit: Text("Unidade do número; vazia quando não se aplica."),
    isPublic: Type.Boolean({ description: "Aparece no anúncio do site." }),
  },
  { additionalProperties: false, description: "Campo adicional por tipo de imóvel (ADR-007)." },
);

const CONDITIONS = [...SALE_CONDITIONS, ...RENT_CONDITIONS, ...COMMON_CONDITIONS] as const;

export const ExportOffer = Type.Object(
  {
    id: Uuid("Identificador da oferta, mantido na importação."),
    purpose: Enum(
      OFFER_PURPOSES,
      "Finalidade: sale (venda), rent (aluguel) ou seasonal (temporada, desde a versão 1.5).",
    ),
    priceCents: Cents(
      "Preço em centavos de real: total na venda, mensal no aluguel, a diária mínima na temporada.",
    ),
    hidePrice: Type.Optional(
      Type.Boolean({
        description:
          'O anúncio diz "Preço sob consulta", e o valor fica só no painel. Desde a versão 1.11; ausente = o preço aparece.',
      }),
    ),
    condoFeeCents: Nullable(Cents("Condomínio mensal em centavos.")),
    iptuCents: Nullable(Cents("IPTU em centavos, no período de iptuPeriod.")),
    iptuPeriod: Enum(IPTU_PERIODS, "Período do IPTU: month ou year."),
    conditions: Type.Object(
      Object.fromEntries(
        CONDITIONS.map((code) => [code, Type.Boolean({ description: `Condição ${code}.` })]),
      ) as Record<(typeof CONDITIONS)[number], ReturnType<typeof Type.Boolean>>,
      {
        additionalProperties: false,
        description: "Condições marcadas; só as da finalidade da oferta valem.",
      },
    ),
    status: Enum(OFFER_STATUSES, "Estado: draft, published ou withdrawn."),
    publishedAt: Nullable(DateTime("Última publicação.")),
    available: Type.Boolean({ description: "Disponível para negócio." }),
    availabilityCheckedAt: Nullable(DateTime("Última confirmação da disponibilidade.")),
    shareOnMarketplace: Type.Boolean({
      description:
        "Ponto de partida: a oferta entra nos marketplaces do site que importa. A seleção de cada conexão não vai no pacote.",
    }),
    shareOnPortals: Type.Boolean({
      description:
        "Ponto de partida: a oferta entra nos portais do site que importa. A seleção de cada portal não vai no pacote.",
    }),
    shareWithAgents: Type.Optional(
      Type.Boolean({
        description: "Liberada para agentes de IA. Desde a versão 1.4; ausente = liberada.",
      }),
    ),
    maxGuests: Type.Optional(
      Nullable(
        Type.Integer({
          minimum: 1,
          description:
            "Máximo de hóspedes da temporada. Desde a versão 1.5; null ou ausente fora da temporada.",
        }),
      ),
    ),
    minNights: Type.Optional(
      Nullable(
        Type.Integer({
          minimum: 1,
          description: "Mínimo de noites da temporada. Desde a versão 1.5; null = não informado.",
        }),
      ),
    ),
    cleaningFeeCents: Type.Optional(
      Nullable(
        Cents(
          "Taxa de limpeza da temporada em centavos. Desde a versão 1.5; null = não informada.",
        ),
      ),
    ),
    seasonalRules: Type.Optional(
      Text('"Valores e regras" da temporada. Desde a versão 1.5; vazio ou ausente = nada.'),
    ),
    createdAt: DateTime("Cadastro da oferta."),
    updatedAt: DateTime("Última alteração da oferta."),
  },
  { additionalProperties: false, description: "Oferta de venda, aluguel ou temporada do imóvel." },
);

export const ExportAttributeValue = Type.Object(
  {
    attributeId: Uuid("Campo adicional (attributes[].id)."),
    value: Type.Union([Type.String(), Type.Integer({ minimum: 0 })], {
      description: "Texto ou número inteiro, conforme o formato do campo.",
    }),
  },
  { additionalProperties: false },
);

export const ExportLocation = Type.Object(
  {
    cityCode: Nullable(Type.Integer({ description: "Código do município no IBGE." })),
    cityText: Text("Município digitado antes da lista do IBGE; vazio quando cityCode existe."),
    neighborhoodId: Nullable(Uuid("Bairro da lista (neighborhoods[].id).")),
    neighborhoodText: Text("Bairro digitado antes da lista; vazio quando neighborhoodId existe."),
    reference: Text("Referência para chegar ao imóvel; vazia se não informada."),
    latitude: Nullable(Text("Latitude em graus decimais, com ponto.")),
    longitude: Nullable(Text("Longitude em graus decimais, com ponto.")),
    postalCode: Nullable(Text("CEP com 8 dígitos, sem hífen.")),
    precision: Enum(LOCATION_PRECISIONS, "Quanto da localização o anúncio mostra."),
  },
  {
    additionalProperties: false,
    description: "Localização completa, inclusive o que o anúncio não mostra.",
  },
);

export const ExportPartner = Type.Object(
  {
    name: Text("Nome do corretor parceiro. Dado pessoal."),
    creci: Nullable(Text("CRECI do parceiro.")),
    phone: Nullable(Text("Telefone, só dígitos com o DDI 55. Dado pessoal.")),
    shareBp: Nullable(
      Type.Integer({
        minimum: 1,
        maximum: 10_000,
        description: "Parte da comissão que fica com o parceiro, em pontos-base (5000 = 50%).",
      }),
    ),
    notes: Text("Observação interna; vazia se não escrita."),
  },
  {
    additionalProperties: false,
    description:
      "Corretor parceiro do imóvel (#528), desde a versão 1.10. Só do painel: nunca aparece no site.",
  },
);

export const ExportProperty = Type.Object(
  {
    id: Uuid("Identificador do imóvel, mantido na importação (endereço /imoveis/<id>)."),
    type: Enum(PROPERTY_TYPES, "Tipo do imóvel."),
    subtype: Nullable(Text("Subtipo do tipo; null para o padrão.")),
    title: Text("Título do anúncio."),
    description: Text("Descrição do anúncio."),
    bedrooms: Nullable(Count("Quartos.")),
    bathrooms: Nullable(Count("Banheiros.")),
    parkingSpaces: Nullable(Count("Vagas de garagem.")),
    builtArea: Nullable(Type.Number({ minimum: 0, description: "Área útil ou construída, m²." })),
    landArea: Nullable(Type.Number({ minimum: 0, description: "Área do terreno, m²." })),
    location: ExportLocation,
    videoUrl: Type.Optional(
      Nullable(Text("Link do vídeo do anúncio (#173), desde a versão 1.2; null sem vídeo.")),
    ),
    tourUrl: Type.Optional(
      Nullable(Text("Link do tour 360° do anúncio (#173), desde a versão 1.2; null sem tour.")),
    ),
    seoTitle: Text("Título para o Google; vazio para o gerado."),
    seoDescription: Text("Descrição para o Google; vazia para a gerada."),
    responsibleMemberId: Nullable(Uuid("Pessoa da Equipe responsável (team[].id).")),
    createdAt: DateTime("Cadastro do imóvel."),
    updatedAt: DateTime("Última alteração do imóvel."),
    offers: Type.Array(ExportOffer, { description: "Ofertas, no máximo uma por finalidade." }),
    attributeValues: Type.Array(ExportAttributeValue, {
      description: "Valores preenchidos dos campos adicionais.",
    }),
    photos: Type.Array(ExportPropertyPhoto, {
      description: "Fotos na ordem da galeria; a primeira é a principal.",
    }),
    partner: Type.Optional(Nullable(ExportPartner)),
    authorizationWaiver: Type.Optional(
      Nullable(
        Enum(
          AUTHORIZATION_WAIVERS,
          "Marca que tira o aviso de anúncio sem autorização do proprietário (#577), desde a versão 1.15: external (a autorização está fora do sistema) ou own (imóvel próprio); null ou ausente = sem marca. Só do painel: nunca aparece no site.",
        ),
      ),
    ),
  },
  { additionalProperties: false, description: "Imóvel com as ofertas, os valores e as fotos." },
);

export const ExportDemand = Type.Object(
  {
    id: Uuid("Identificador no site de origem, mantido na importação."),
    purpose: Enum(
      OFFER_PURPOSES,
      "sale (compra), rent (aluguel) ou seasonal (temporada, desde a versão 1.5).",
    ),
    propertyType: Nullable(Enum(PROPERTY_TYPES, "Tipo procurado; null = qualquer tipo.")),
    cityCode: Type.Integer({ description: "Código do município no IBGE (7 dígitos)." }),
    neighborhoodId: Nullable(
      Uuid("Bairro da lista (id em neighborhoods do pacote); null = qualquer bairro."),
    ),
    minPriceCents: Nullable(Cents("Valor mínimo em centavos (compra: total; aluguel: por mês).")),
    maxPriceCents: Nullable(Cents("Valor máximo em centavos (compra: total; aluguel: por mês).")),
    minBedrooms: Type.Optional(
      Nullable(Count("Quartos mínimos. Desde a versão 1.7; null ou ausente não restringe.")),
    ),
    minParkingSpaces: Type.Optional(
      Nullable(Count("Vagas mínimas. Desde a versão 1.7; null ou ausente não restringe.")),
    ),
    minArea: Type.Optional(
      Nullable(
        Type.Number({
          minimum: 0,
          description:
            "Área mínima em m² (do terreno em terreno e rural, útil nos demais). Desde a versão 1.7; null ou ausente não restringe.",
        }),
      ),
    ),
    clientName: Text(
      "Nome do cliente. Sempre vazio desde a versão 1.14; um pacote anterior pode trazê-lo. Dado pessoal.",
    ),
    clientContact: Text(
      "Telefone ou e-mail do cliente. Sempre vazio desde a versão 1.14; um pacote anterior pode trazê-lo. Dado pessoal.",
    ),
    notes: Text(
      "Observações sobre o cliente. Sempre vazias desde a versão 1.14; um pacote anterior pode trazê-las. Dado pessoal.",
    ),
    visibility: Enum(
      DEMAND_VISIBILITIES,
      "private (só no painel) ou marketplace (pode ir ao marketplace, sem os dados do cliente).",
    ),
    status: Enum(DEMAND_STATUSES, "active (ativa) ou closed (encerrada)."),
    createdAt: DateTime("Cadastro."),
    updatedAt: DateTime("Última alteração."),
    closedAt: Nullable(DateTime("Encerramento; null enquanto ativa.")),
  },
  {
    additionalProperties: false,
    description:
      "Demanda de compra ou aluguel (#28, ADR-013), desde a versão 1.1. Desde a 1.14, só com os critérios (#574). Sem quem cadastrou: no site novo, só o dono e o assistente a veem.",
  },
);

export const ExportTerm = Type.Object(
  {
    kind: Text(
      "Tipo: contact (pedido do anúncio), alert (alerta de imóvel novo), owner-lead (pedido do proprietário) ou privacy (página /privacidade). Um tipo novo não muda o formato.",
    ),
    version: Text("Identificador da versão: <tipo>-v<n> (projeto) ou <tipo>-local-<n> (dono)."),
    origin: Enum(
      TERM_ORIGINS,
      "project (texto inicial do projeto) ou owner (publicado pelo dono).",
    ),
    text: Text("Texto publicado, com os campos que o sistema preenche, como {prazo}."),
    baseVersion: Nullable(
      Text(
        "Versão do projeto que serviu de base à do dono; na que está em vigor, a que o dono tinha à vista ao publicar.",
      ),
    ),
    publishedAt: DateTime("Publicação."),
    inForce: Type.Boolean({ description: "É a versão que o site de origem mostra." }),
  },
  {
    additionalProperties: false,
    description:
      "Versão de um termo (ADR-011, #482), desde a versão 1.6. Sem quem publicou. A importação só grava as do dono: as do projeto vêm com o sistema.",
  },
);

export const ExportMessageTemplate = Type.Object(
  {
    situation: Enum(
      MESSAGE_SITUATIONS,
      "first_reply (primeiro retorno), visit_confirmation (confirmação de visita), after_visit (depois da visita), new_listing (imóvel novo) ou follow_up (retomada).",
    ),
    memberId: Nullable(Uuid("Pessoa da Equipe dona do modelo (team[].id); null = modelo do site.")),
    text: Text("Texto com os campos entre chaves e os trechos opcionais entre colchetes."),
  },
  {
    additionalProperties: false,
    description:
      "Modelo de mensagem do WhatsApp mudado no painel (#494), desde a versão 1.8. Os iniciais não vão no pacote.",
  },
);

export const ExportContactList = Type.Object(
  {
    list: Enum(
      CONTACT_LISTS,
      "sale (etapas do funil de venda), rent (locação, com a temporada), owner (captação) ou lost_reason (motivos da perda, dos três funis).",
    ),
    items: Type.Array(
      Type.Object(
        {
          code: Text(
            "Código, que não muda com o nome: o de uma etapa ou motivo inicial (talking, visit_scheduled, proposal; price, sold, gave_up, other_broker, no_reply) ou o criado pelo dono (s_ ou r_ e 8 dígitos hexadecimais).",
          ),
          label: Text("Nome mostrado no painel."),
          active: Type.Boolean({ description: "false: desativado, fora das escolhas novas." }),
        },
        { additionalProperties: false },
      ),
      {
        description:
          "Na ordem do painel. As etapas fixas (new, closed e lost) não vão: são iguais em todo site.",
      },
    ),
  },
  {
    additionalProperties: false,
    description:
      "Etapas de um funil ou motivos da perda mudados pelo dono (#491), desde a versão 1.9. A lista que segue a inicial não vai no pacote.",
  },
);

export const ExportData = Type.Object(
  {
    site: Nullable(ExportSite),
    team: Type.Array(ExportTeamMember),
    neighborhoods: Type.Array(ExportNeighborhood),
    attributes: Type.Array(ExportAttribute),
    properties: Type.Array(ExportProperty),
    demands: Type.Optional(Type.Array(ExportDemand, { description: "Desde a versão 1.1." })),
    terms: Type.Optional(Type.Array(ExportTerm, { description: "Desde a versão 1.6." })),
    messageTemplates: Type.Optional(
      Type.Array(ExportMessageTemplate, { description: "Desde a versão 1.8." }),
    ),
    contactLists: Type.Optional(
      Type.Array(ExportContactList, { description: "Desde a versão 1.9." }),
    ),
  },
  { additionalProperties: false, description: "Conteúdo de data.json." },
);

/**
 * Casca do data.json conferida antes dos registros: cada registro é conferido
 * à parte, para um registro ruim ser pulado sem recusar o pacote.
 */
export const ExportEnvelope = Type.Object({
  site: Type.Unknown(),
  team: Type.Array(Type.Unknown()),
  neighborhoods: Type.Array(Type.Unknown()),
  attributes: Type.Array(Type.Unknown()),
  properties: Type.Array(Type.Unknown()),
  demands: Type.Optional(Type.Array(Type.Unknown())),
  terms: Type.Optional(Type.Array(Type.Unknown())),
  messageTemplates: Type.Optional(Type.Array(Type.Unknown())),
  contactLists: Type.Optional(Type.Array(Type.Unknown())),
});

export const ExportManifest = Type.Object(
  {
    format: Type.Union([Type.Literal(EXPORT_FORMAT), Type.Literal(LEGACY_EXPORT_FORMAT)], {
      description: `Identifica o pacote: "${EXPORT_FORMAT}" (o que a exportação grava) ou o anterior, "${LEGACY_EXPORT_FORMAT}" (só lido).`,
    }),
    version: Type.String({
      pattern: "^[0-9]+\\.[0-9]+$",
      description: "Versão do formato, MAJOR.MINOR.",
    }),
    appVersion: Text("Versão da Imobiliária Aberta que exportou."),
    exportedAt: DateTime("Momento da exportação."),
    siteName: Text("Nome do site exportado."),
    counts: Type.Object(
      {
        properties: Count("Imóveis."),
        offers: Count("Ofertas."),
        photos: Count("Fotos dos imóveis."),
        team: Count("Pessoas da Equipe."),
        neighborhoods: Count("Bairros."),
        attributes: Count("Campos adicionais."),
        demands: Type.Optional(Count("Demandas (desde a versão 1.1).")),
        terms: Type.Optional(Count("Versões de termos (desde a versão 1.6).")),
        messageTemplates: Type.Optional(Count("Modelos de mensagem (desde a versão 1.8).")),
        contactLists: Type.Optional(
          Count("Funis e lista de motivos mudados (desde a versão 1.9)."),
        ),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false, description: "Conteúdo de manifest.json." },
);

export type ExportImage = Static<typeof ExportImage>;
export type ExportSite = Static<typeof ExportSite>;
export type ExportTeamMember = Static<typeof ExportTeamMember>;
export type ExportNeighborhood = Static<typeof ExportNeighborhood>;
export type ExportAttribute = Static<typeof ExportAttribute>;
export type ExportOffer = Static<typeof ExportOffer>;
export type ExportPartner = Static<typeof ExportPartner>;
export type ExportProperty = Static<typeof ExportProperty>;
export type ExportDemand = Static<typeof ExportDemand>;
export type ExportTerm = Static<typeof ExportTerm>;
export type ExportContactList = Static<typeof ExportContactList>;
export type ExportMessageTemplate = Static<typeof ExportMessageTemplate>;
export type ExportData = Static<typeof ExportData>;
export type ExportManifest = Static<typeof ExportManifest>;

/** JSON Schema publicado em docs/api/site-export/ (npm run export:schema). */
export function exportJsonSchema() {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: `Exportação da Imobiliária Aberta ${EXPORT_VERSION}`,
    description:
      "Pacote ZIP com manifest.json (Manifest), data.json (Data) e media/<chave> com as imagens. Gerado por npm run export:schema a partir de src/portability/format.ts.",
    $defs: { Manifest: ExportManifest, Data: ExportData },
  };
}
