import {
  FEED_RATE_LIMIT_PER_MINUTE,
  FEED_V2_DEFAULT_LIMIT,
  FEED_V2_LOOKUP_PATH,
  FEED_V2_MAX_CURSOR_LENGTH,
  FEED_V2_MAX_LIMIT,
  FEED_V2_MAX_LOOKUP_IDS,
  FEED_V2_PATH,
  FEED_V2_VERSION,
  FeedCursor,
  FeedLookup,
  type FeedLookupData,
  type FeedOfferData,
  FeedPage,
  type FeedPageData,
  FeedV2Error,
  type FeedV2ErrorData,
  RECOMMENDED_PHOTO_DOWNLOADS,
  RECOMMENDED_RECONCILIATION_HOURS,
} from "./contract.js";
import {
  AGENTS_SEARCH_CAPABILITY,
  ChangeNotice,
  type ChangeNotice as ChangeNoticeData,
  FEED_NOTIFY_CAPABILITY,
  NOTICE_TIMEOUT_SECONDS,
} from "./protocol.js";

/**
 * Documento OpenAPI 3.1 do feed v2 do marketplace (ADR-023, #372), gerado dos
 * schemas de contract.ts. O arquivo docs/api/marketplace-feed-v2.openapi.json
 * é a saída de `npm run feed:openapi`, e test/marketplace-feed-v2.test.ts falha
 * se ele ficar diferente desta função.
 */

/** Anunciante fictício dos exemplos. */
const EXAMPLE_ADVERTISER = {
  name: "Imobiliária Exemplo",
  url: "https://imobiliaria-exemplo.test/",
  creci: "J-00000",
  whatsapp: "5573999990000",
  email: "contato@imobiliaria-exemplo.test",
};

/**
 * Ofertas fictícias, em ordem crescente de id: venda e aluguel do mesmo
 * apartamento, mais um terreno. São as de uma conexão com a capacidade
 * agents.search; o dono ocultou o aluguel dos agentes (ADR-026).
 */
const EXAMPLE_OFFERS: [FeedOfferData, FeedOfferData, FeedOfferData] = [
  {
    id: "6f1c2a7e-0000-4000-8000-000000000101",
    propertyId: "6f1c2a7e-0000-4000-8000-000000000001",
    url: "https://imobiliaria-exemplo.test/imoveis/6f1c2a7e-0000-4000-8000-000000000001?finalidade=sale",
    purpose: "sale",
    priceCents: 68_000_000,
    currency: "BRL",
    condoFeeCents: 65_000,
    iptu: { amountCents: 180_000, period: "year" },
    conditions: ["acceptsFinancing", "acceptsFgts", "documentsOk"],
    property: {
      type: "apartment",
      title: "Apartamento de 3 quartos perto da praia",
      description:
        "Apartamento ventilado, com varanda, suíte e duas vagas, a cinco minutos a pé da praia.",
      bedrooms: 3,
      bathrooms: 2,
      parkingSpaces: 2,
      builtArea: 92.5,
      landArea: null,
    },
    location: {
      precision: "neighborhood",
      cityCode: 2925303,
      city: "Porto Seguro",
      state: "BA",
      neighborhood: "Centro",
      reference: null,
      latitude: null,
      longitude: null,
    },
    photos: [
      {
        url: "https://imobiliaria-exemplo.test/fotos/0f9e8d7c-6b5a-4f3e-8d1c-0b9a8f7e6d5c.jpg",
        position: 1,
        width: 2048,
        height: 1365,
        variants: [
          {
            url: "https://imobiliaria-exemplo.test/fotos/0f9e8d7c-6b5a-4f3e-8d1c-0b9a8f7e6d5c-160.jpg",
            width: 160,
            height: 107,
          },
          {
            url: "https://imobiliaria-exemplo.test/fotos/0f9e8d7c-6b5a-4f3e-8d1c-0b9a8f7e6d5c-480.jpg",
            width: 480,
            height: 320,
          },
          {
            url: "https://imobiliaria-exemplo.test/fotos/0f9e8d7c-6b5a-4f3e-8d1c-0b9a8f7e6d5c-800.jpg",
            width: 800,
            height: 533,
          },
          {
            url: "https://imobiliaria-exemplo.test/fotos/0f9e8d7c-6b5a-4f3e-8d1c-0b9a8f7e6d5c-1200.jpg",
            width: 1200,
            height: 800,
          },
          {
            url: "https://imobiliaria-exemplo.test/fotos/0f9e8d7c-6b5a-4f3e-8d1c-0b9a8f7e6d5c-1600.jpg",
            width: 1600,
            height: 1066,
          },
        ],
      },
    ],
    attributes: [{ label: "Distância da praia", value: 400, unit: "m" }],
    responsible: null,
    shareWithAgents: true,
    publishedAt: "2026-11-20T13:00:00.000Z",
    availabilityCheckedAt: "2026-12-01T12:00:00.000Z",
    updatedAt: "2026-12-01T12:00:00.000Z",
  },
  {
    id: "6f1c2a7e-0000-4000-8000-000000000102",
    propertyId: "6f1c2a7e-0000-4000-8000-000000000001",
    url: "https://imobiliaria-exemplo.test/imoveis/6f1c2a7e-0000-4000-8000-000000000001?finalidade=rent",
    purpose: "rent",
    priceCents: 320_000,
    currency: "BRL",
    condoFeeCents: 65_000,
    iptu: null,
    conditions: ["furnished", "securityDeposit"],
    property: {
      type: "apartment",
      title: "Apartamento de 3 quartos perto da praia",
      description:
        "Apartamento ventilado, com varanda, suíte e duas vagas, a cinco minutos a pé da praia.",
      bedrooms: 3,
      bathrooms: 2,
      parkingSpaces: 2,
      builtArea: 92.5,
      landArea: null,
    },
    location: {
      precision: "neighborhood",
      cityCode: 2925303,
      city: "Porto Seguro",
      state: "BA",
      neighborhood: "Centro",
      reference: null,
      latitude: null,
      longitude: null,
    },
    photos: [],
    attributes: [],
    responsible: {
      name: "Corretora Exemplo",
      creci: "F-00000",
      whatsapp: "5573988880000",
    },
    shareWithAgents: false,
    publishedAt: "2026-11-25T09:00:00.000Z",
    availabilityCheckedAt: null,
    updatedAt: "2026-11-25T09:00:00.000Z",
  },
  {
    id: "6f1c2a7e-0000-4000-8000-000000000201",
    propertyId: "6f1c2a7e-0000-4000-8000-000000000002",
    url: "https://imobiliaria-exemplo.test/imoveis/6f1c2a7e-0000-4000-8000-000000000002?finalidade=sale",
    purpose: "sale",
    priceCents: 11_990_050,
    currency: "BRL",
    condoFeeCents: null,
    iptu: null,
    conditions: [],
    property: {
      type: "land",
      title: "Terreno plano com 450 m²",
      description: "",
      bedrooms: null,
      bathrooms: null,
      parkingSpaces: null,
      builtArea: null,
      landArea: 450,
    },
    location: {
      precision: "point",
      cityCode: 2925303,
      city: "Porto Seguro",
      state: "BA",
      neighborhood: "Village",
      reference: "Rua Exemplo, perto da praça",
      latitude: -16.4321,
      longitude: -39.0654,
    },
    photos: [],
    attributes: [],
    responsible: null,
    shareWithAgents: true,
    publishedAt: "2026-10-02T18:45:00.000Z",
    availabilityCheckedAt: "2026-11-30T10:15:00.000Z",
    updatedAt: "2026-11-30T10:15:00.000Z",
  },
];

const [APARTMENT_SALE, APARTMENT_RENT, LAND_SALE] = EXAMPLE_OFFERS;
/** Foto com versões reduzidas (desde a 2.1, #387), mostrada sozinha no guia do feed. */
export const FEED_V2_PHOTO_EXAMPLE = APARTMENT_SALE.photos[0];
/** Envelope comum às páginas e à busca, na ordem dos campos do schema. */
const v2Envelope = (generatedAt: string) => ({
  version: FEED_V2_VERSION,
  generatedAt,
  installationVersion: "0.4.0",
  advertiser: EXAMPLE_ADVERTISER,
});

/** Exemplo fictício de cursor: texto opaco, sem formato que o cliente possa ler. */
export const FEED_V2_CURSOR_EXAMPLE = "ZXhlbXBsby1kZS1jdXJzb3Itb3BhY28";

/** Primeira página de uma leitura com limit=2. */
export const FEED_V2_FIRST_PAGE_EXAMPLE: FeedPageData = {
  ...v2Envelope("2026-12-11T14:30:00.000Z"),
  offers: [APARTMENT_SALE, APARTMENT_RENT],
  nextCursor: FEED_V2_CURSOR_EXAMPLE,
};

/** Última página da mesma leitura, pedida com o cursor da primeira. */
export const FEED_V2_LAST_PAGE_EXAMPLE: FeedPageData = {
  ...v2Envelope("2026-12-11T14:30:01.000Z"),
  offers: [LAND_SALE],
  nextCursor: null,
};

/** Busca de três ids: ...0102 foi retirada e ...0301 não existe; só ...0201 volta. */
export const FEED_V2_LOOKUP_IDS_EXAMPLE = [
  APARTMENT_RENT.id,
  LAND_SALE.id,
  "6f1c2a7e-0000-4000-8000-000000000301",
];
export const FEED_V2_LOOKUP_EXAMPLE: FeedLookupData = {
  ...v2Envelope("2026-12-11T15:02:00.000Z"),
  offers: [LAND_SALE],
};

export const FEED_V2_ERROR_EXAMPLES = {
  invalidLimit: {
    error: "invalid_request",
    error_description: `limit precisa ser um número inteiro de 1 a ${FEED_V2_MAX_LIMIT}.`,
  },
  invalidCursor: {
    error: "invalid_cursor",
    error_description: "O cursor não vale mais. Recomece a leitura completa do início.",
  },
  invalidIds: {
    error: "invalid_request",
    error_description: `ids precisa ter de 1 a ${FEED_V2_MAX_LOOKUP_IDS} ids no formato UUID, separados por vírgula.`,
  },
  invalidToken: { error: "invalid_token" },
} satisfies Record<string, FeedV2ErrorData>;

/** Exemplos fictícios do aviso de mudança, um por tipo (docs/api/marketplace/examples/). */
export const CHANGE_NOTICE_EXAMPLES = {
  "offers-changed": {
    version: "1",
    eventId: "3b0e4c1a-0000-4000-8000-00000000e001",
    type: "offers.changed",
    offerIds: [APARTMENT_RENT.id, LAND_SALE.id],
    occurredAt: "2026-12-11T15:00:00Z",
  },
  "advertiser-changed": {
    version: "1",
    eventId: "3b0e4c1a-0000-4000-8000-00000000e002",
    type: "advertiser.changed",
    occurredAt: "2026-12-11T15:10:00Z",
  },
  "catalog-reset": {
    version: "1",
    eventId: "3b0e4c1a-0000-4000-8000-00000000e003",
    type: "catalog.reset",
    occurredAt: "2026-12-11T16:00:00Z",
  },
  "connection-revoked": {
    version: "1",
    eventId: "3b0e4c1a-0000-4000-8000-00000000e004",
    type: "connection.revoked",
    occurredAt: "2026-12-11T17:00:00Z",
  },
} satisfies Record<string, ChangeNoticeData>;

const NO_STORE = {
  "Cache-Control": { description: "Sempre `no-store`.", schema: { type: "string" } },
};

const V2_UNAUTHORIZED = {
  description:
    "Chave ausente, desconhecida ou revogada, ou conexão desligada pelo dono do site. Retire do marketplace todas as ofertas deste site, inclusive no meio de uma leitura.",
  headers: {
    "WWW-Authenticate": {
      description: 'Sempre `Bearer realm="marketplace", error="invalid_token"`.',
      schema: { type: "string" },
    },
  },
  content: {
    "application/json": { schema: FeedV2Error, example: FEED_V2_ERROR_EXAMPLES.invalidToken },
  },
};

const V2_TOO_MANY = {
  description: `Mais de ${FEED_RATE_LIMIT_PER_MINUTE} pedidos por minuto com a mesma chave, somando páginas e buscas por ids. Espere os segundos de \`Retry-After\`; a leitura em andamento fica incompleta.`,
  headers: {
    "Retry-After": { description: "Segundos até o próximo pedido.", schema: { type: "integer" } },
  },
};

export function feedV2OpenApi() {
  return {
    openapi: "3.1.0",
    info: {
      title: "Feed do marketplace v2 — Imobiliária Aberta",
      version: FEED_V2_VERSION,
      description: [
        "Feed autenticado das ofertas que o dono do site autorizou divulgar (ADR-004, ADR-023). Substitui o v1.",
        "Cada instalação é um site próprio: o endereço do servidor é o do site. O marketplace conectado pelo OAuth lê o endereço do feed em `imobiliaria_aberta.feed_endpoint`, nos metadados da instalação.",
        "A chave é de somente leitura e opaca: trate-a como um texto de até 255 caracteres, sem conferir prefixo nem formato. Ela vai só no cabeçalho `Authorization: Bearer <chave>`, nunca na URL.",
        `Três mecanismos: a **leitura completa**, paginada por cursor, para a reconciliação; a **busca por ids**, para buscar só o que mudou; e o **aviso de mudança** (webhook \`changeNotice\`), que a instalação manda ao marketplace que declarou a capacidade \`${FEED_NOTIFY_CAPABILITY}\`. O aviso é só uma pista: os dados vêm sempre do feed.`,
        `Recomenda-se uma leitura completa ao menos a cada ${RECOMMENDED_RECONCILIATION_HOURS} horas. Sem aviso, esse intervalo é o tempo máximo até um imóvel retirado sair do marketplace.`,
        "Versionamento: o caminho leva o MAJOR; `version`, no corpo, leva MAJOR.MINOR. Um MINOR novo só acrescenta campos opcionais: aceite qualquer `2.x` e ignore campos desconhecidos.",
        `Fotos: desde a 2.1, cada foto pode trazer \`variants\`, versões reduzidas pela largura em JPEG. Sem \`variants\`, ou com a lista vazia, use a \`url\`. As dimensões declaradas são as esperadas: confira o arquivo recebido. O endereço não muda enquanto a foto não muda (foto nova ganha outro endereço e gera \`offers.changed\`), então copie uma vez e só baixe de novo quando o endereço mudar. A variante responde \`404\` quando a original responderia. A variante pode ser gerada no primeiro pedido: baixe no máximo ${RECOMMENDED_PHOTO_DOWNLOADS} fotos ao mesmo tempo por instalação.`,
        `Agentes de IA: desde a 2.2, a oferta pode trazer \`shareWithAgents\`. Só \`true\` permite entregá-la a agentes; \`false\` ou a ausência do campo, não. O campo só vem à conexão cujo último consentimento trouxe a capacidade \`${AGENTS_SEARCH_CAPABILITY}\`. A oferta com \`false\` continua podendo aparecer nas páginas do marketplace.`,
        "Valores em centavos de real; datas em ISO 8601 (UTC); campos sem valor vêm `null`.",
      ].join("\n\n"),
      license: { name: "Apache-2.0", identifier: "Apache-2.0" },
    },
    servers: [
      {
        url: "https://{site}",
        variables: {
          site: { default: "imobiliaria-exemplo.test", description: "Endereço do site." },
        },
      },
    ],
    security: [{ feedKey: [] }],
    paths: {
      [FEED_V2_PATH]: {
        get: {
          operationId: "listOffers",
          summary: "Leitura completa, paginada por cursor",
          description: [
            "Uma página das ofertas publicadas, disponíveis e marcadas para divulgação, em ordem crescente de id. Comece sem `cursor` e siga `nextCursor` até ele vir `null`.",
            "Uma oferta que existe do começo ao fim da leitura vem exatamente uma vez, mesmo com edições durante a leitura. Uma oferta criada ou retirada durante a leitura pode vir ou não; o aviso ou a leitura seguinte a acerta.",
            "Só depois da última página o marketplace pode retirar as ofertas que não vieram, e só as que não confirmou desde o início da leitura. Uma leitura interrompida (erro, `429`, prazo, `invalid_cursor`) não retira nada.",
            "Cada página traz o bloco `advertiser`; vale o da página mais recente.",
          ].join("\n\n"),
          parameters: [
            {
              name: "limit",
              in: "query",
              required: false,
              description: `Ofertas por página, de 1 a ${FEED_V2_MAX_LIMIT}; sem o parâmetro, ${FEED_V2_DEFAULT_LIMIT}. Pode mudar de uma página para outra.`,
              schema: {
                type: "integer",
                minimum: 1,
                maximum: FEED_V2_MAX_LIMIT,
                default: FEED_V2_DEFAULT_LIMIT,
              },
            },
            {
              name: "cursor",
              in: "query",
              required: false,
              description: `O \`nextCursor\` da página anterior, como veio (até ${FEED_V2_MAX_CURSOR_LENGTH} caracteres). Sem o parâmetro, a primeira página.`,
              schema: FeedCursor,
            },
          ],
          responses: {
            "200": {
              description: "Uma página do feed.",
              headers: NO_STORE,
              content: {
                "application/json": {
                  schema: FeedPage,
                  examples: {
                    firstPage: {
                      summary: "Primeira página, com limit=2",
                      value: FEED_V2_FIRST_PAGE_EXAMPLE,
                    },
                    lastPage: {
                      summary: "Última página (nextCursor null)",
                      value: FEED_V2_LAST_PAGE_EXAMPLE,
                    },
                  },
                },
              },
            },
            "400": {
              description:
                "`limit` fora de 1 a 500 ou não inteiro, ou `cursor` fora do formato (`invalid_request`); ou cursor que não vale mais, por exemplo depois de uma atualização da instalação (`invalid_cursor`): recomece a leitura completa do início.",
              content: {
                "application/json": {
                  schema: FeedV2Error,
                  examples: {
                    invalidLimit: { value: FEED_V2_ERROR_EXAMPLES.invalidLimit },
                    invalidCursor: { value: FEED_V2_ERROR_EXAMPLES.invalidCursor },
                  },
                },
              },
            },
            "401": V2_UNAUTHORIZED,
            "429": V2_TOO_MANY,
          },
        },
      },
      [FEED_V2_LOOKUP_PATH]: {
        get: {
          operationId: "lookupOffers",
          summary: "Busca por ids",
          description: [
            `Até ${FEED_V2_MAX_LOOKUP_IDS} ofertas pelo id, com o mesmo filtro do feed: publicadas, disponíveis e marcadas para divulgação. Use-a com os ids de um aviso \`offers.changed\`.`,
            "Um id pedido que não volta foi retirado, ficou indisponível, deixou de ser divulgado ou não existe: retire a oferta do marketplace. Ids repetidos são aceitos, e cada oferta volta uma vez.",
          ].join("\n\n"),
          parameters: [
            {
              name: "ids",
              in: "query",
              required: true,
              description: `De 1 a ${FEED_V2_MAX_LOOKUP_IDS} ids de oferta, como o feed os entrega, separados por vírgula.`,
              style: "form",
              explode: false,
              schema: {
                type: "array",
                minItems: 1,
                maxItems: FEED_V2_MAX_LOOKUP_IDS,
                items: { type: "string", format: "uuid" },
              },
              example: FEED_V2_LOOKUP_IDS_EXAMPLE,
            },
          ],
          responses: {
            "200": {
              description: "As ofertas pedidas que continuam divulgadas.",
              headers: NO_STORE,
              content: {
                "application/json": { schema: FeedLookup, example: FEED_V2_LOOKUP_EXAMPLE },
              },
            },
            "400": {
              description: `\`ids\` ausente, vazio, com mais de ${FEED_V2_MAX_LOOKUP_IDS} itens ou com um item fora do formato UUID.`,
              content: {
                "application/json": {
                  schema: FeedV2Error,
                  example: FEED_V2_ERROR_EXAMPLES.invalidIds,
                },
              },
            },
            "401": V2_UNAUTHORIZED,
            "429": V2_TOO_MANY,
          },
        },
      },
    },
    webhooks: {
      changeNotice: {
        post: {
          operationId: "receiveChangeNotice",
          summary: "Aviso de mudança (instalação → marketplace)",
          description: [
            `A instalação manda o aviso ao \`imobiliaria_aberta.webhook_endpoint\` do documento do cliente, só se o último consentimento trouxe esse endereço e a capacidade \`${FEED_NOTIFY_CAPABILITY}\`. Conexões manuais não recebem aviso.`,
            "O aviso é só uma pista: nunca publique nem retire nada com base nele. `offers.changed`: busque os ids pela busca por ids. `advertiser.changed`: leia uma página do feed (por exemplo, `limit=1`). `catalog.reset`: faça a leitura completa. `connection.revoked`: leia o feed e só retire as ofertas se ele responder `401`.",
            "Confira o `connection_token` do cabeçalho em tempo constante, descarte avisos repetidos pelo `eventId` e processe depois de responder.",
          ].join("\n\n"),
          security: [{ connectionToken: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: ChangeNotice,
                examples: Object.fromEntries(
                  Object.entries(CHANGE_NOTICE_EXAMPLES).map(([name, value]) => [name, { value }]),
                ),
              },
            },
          },
          responses: {
            "2XX": {
              description: `Recebido. Responda em até ${NOTICE_TIMEOUT_SECONDS} segundos, antes de buscar os dados; o corpo é ignorado.`,
            },
            default: {
              description:
                "Qualquer outra resposta, redirecionamento, erro de rede ou prazo vencido é falha: a instalação tenta de novo mais tarde, com as mudanças acumuladas desde o último aviso entregue.",
            },
          },
        },
      },
    },
    components: {
      securitySchemes: {
        feedKey: {
          type: "http",
          scheme: "bearer",
          description:
            "Chave do feed no cabeçalho `Authorization: Bearer <chave>`. Nunca é aceita na URL.",
        },
        connectionToken: {
          type: "http",
          scheme: "bearer",
          description:
            "No aviso de mudança, a instalação manda o `connection_token` que o marketplace entregou no `/oauth/token`. O aviso nunca leva a chave do feed.",
        },
      },
    },
  };
}
