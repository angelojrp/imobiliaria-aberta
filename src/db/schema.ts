import {
  type AnyMySqlColumn,
  bigint,
  boolean,
  char,
  date,
  datetime,
  decimal,
  index,
  int,
  mysqlTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  tinyint,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import type {
  AttributeValueType,
  IptuPeriod,
  LocationPrecision,
  OfferPurpose,
  OfferStatus,
  PropertySubtype,
  PropertyType,
} from "../catalog/model.js";
import type { DemandStatus, DemandVisibility } from "../demands/model.js";
import type { ImageFormat } from "../media/images.js";
import type { TrafficSource } from "../stats/model.js";

/** Configurações da instalação definidas pelo painel (ex.: dados do instalador). */
export const appSettings = mysqlTable("app_settings", {
  key: varchar("key", { length: 100 }).primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow().onUpdateNow(),
});

// ─────────────────────────────────────────────────────────────────────────────
// Autenticação (ADR-003). Tabelas lidas e gravadas pelo Better Auth, pelo
// adaptador Drizzle: os nomes das propriedades seguem os campos do Better Auth
// (camelCase); as colunas usam snake_case. Datas em datetime(3), sem conversão
// de fuso pelo banco.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Papéis do painel: dono administra tudo; assistente gerencia todos os imóveis
 * e fotos; corretor (#139) mantém só os imóveis que cadastrou ou dos quais a
 * pessoa da Equipe ligada a ele é a responsável (src/catalog/access.ts).
 */
export const ROLES = ["owner", "assistant", "broker"] as const;
export type Role = (typeof ROLES)[number];

/** Pessoas com acesso ao painel. */
export const users = mysqlTable("users", {
  id: varchar("id", { length: 36 }).primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  role: varchar("role", { length: 20 }).$type<Role>().notNull(),
  createdAt: datetime("created_at", { fsp: 3 }).notNull(),
  updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
});

/** Sessões do painel, revogáveis: apagar a linha encerra a sessão. */
export const sessions = mysqlTable(
  "sessions",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    token: varchar("token", { length: 255 }).notNull().unique(),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: datetime("expires_at", { fsp: 3 }).notNull(),
    ipAddress: varchar("ip_address", { length: 64 }),
    userAgent: text("user_agent"),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

/** Contas vinculadas (exigida pelo Better Auth; sem senha nem login social no MVP). */
export const accounts = mysqlTable(
  "accounts",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    accountId: varchar("account_id", { length: 255 }).notNull(),
    providerId: varchar("provider_id", { length: 100 }).notNull(),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: datetime("access_token_expires_at", { fsp: 3 }),
    refreshTokenExpiresAt: datetime("refresh_token_expires_at", { fsp: 3 }),
    scope: text("scope"),
    password: text("password"),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
  },
  (table) => [index("accounts_user_id_idx").on(table.userId)],
);

/** Valores de uso único: links de acesso (como hash) e desafios de passkey. */
export const verifications = mysqlTable(
  "verifications",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    identifier: varchar("identifier", { length: 255 }).notNull(),
    value: text("value").notNull(),
    expiresAt: datetime("expires_at", { fsp: 3 }).notNull(),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
  },
  (table) => [index("verifications_identifier_idx").on(table.identifier)],
);

/** Passkeys cadastradas, uma por aparelho ou gerenciador de senhas. */
export const passkeys = mysqlTable(
  "passkeys",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    name: varchar("name", { length: 255 }),
    publicKey: text("public_key").notNull(),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialID: varchar("credential_id", { length: 255 }).notNull(),
    counter: int("counter").notNull(),
    deviceType: varchar("device_type", { length: 32 }).notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: varchar("transports", { length: 255 }),
    aaguid: varchar("aaguid", { length: 36 }),
    createdAt: datetime("created_at", { fsp: 3 }),
  },
  (table) => [
    index("passkeys_user_id_idx").on(table.userId),
    index("passkeys_credential_id_idx").on(table.credentialID),
  ],
);

/**
 * Resumo semanal por e-mail (#156), um por pessoa com acesso ao painel. Sem
 * linha, vale o padrão do papel (ligado só para o dono). last_sent_week é a
 * segunda-feira (AAAA-MM-DD) da semana do último envio: o envio reivindica a
 * semana com um UPDATE condicional antes de mandar, para nunca duplicar.
 */
export const weeklyDigests = mysqlTable("weekly_digests", {
  userId: varchar("user_id", { length: 36 })
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Escolha da pessoa; null segue o padrão do papel. */
  enabled: boolean("enabled"),
  lastSentWeek: date("last_sent_week", { mode: "string" }),
  updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
});

/**
 * Credenciais de somente leitura do feed do marketplace (ADR-004, #27). Guarda
 * só o SHA-256 da chave, mostrada ao dono uma única vez. No máximo uma ativa
 * (revoked_at null); revogar grava a data e a próxima consulta é recusada.
 */
export const marketplaceCredentials = mysqlTable(
  "marketplace_credentials",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    /** SHA-256 da chave, em hexadecimal. */
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    /** Últimos caracteres da chave, para o dono reconhecê-la na tela. */
    tokenHint: varchar("token_hint", { length: 8 }).notNull(),
    /** Dono que gerou a chave; null depois que o acesso dele é removido. */
    createdByUserId: varchar("created_by_user_id", { length: 36 }).references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    /** Última consulta aceita, gravada no máximo a cada alguns minutos. */
    lastUsedAt: datetime("last_used_at", { fsp: 3 }),
    revokedAt: datetime("revoked_at", { fsp: 3 }),
  },
  (table) => [index("marketplace_credentials_revoked_at_idx").on(table.revokedAt)],
);

/**
 * Endereço do feed dos portais (VRSync, #174). A chave do endereço não é
 * guardada: ela é o HMAC do id da linha ativa com uma chave derivada do
 * AUTH_SECRET (src/portals/keys.ts). Trocar a chave revoga a linha e cria
 * outra; há no máximo uma ativa.
 */
export const portalFeedKeys = mysqlTable(
  "portal_feed_keys",
  {
    /** UUID aleatório: a entrada do HMAC que dá a chave do endereço. */
    id: varchar("id", { length: 36 }).primaryKey(),
    /** Dono que ligou o feed ou trocou a chave; null depois que o acesso dele é removido. */
    createdByUserId: varchar("created_by_user_id", { length: 36 }).references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    /** Última leitura aceita, gravada no máximo a cada alguns minutos. */
    lastReadAt: datetime("last_read_at", { fsp: 3 }),
    revokedAt: datetime("revoked_at", { fsp: 3 }),
  },
  (table) => [index("portal_feed_keys_revoked_at_idx").on(table.revokedAt)],
);

// ─────────────────────────────────────────────────────────────────────────────
// Localidades (#163). UFs e municípios da lista oficial do IBGE, carregados por
// migração a partir de data/ibge/*.csv (scripts/ibge-localidades.ts). São
// tabelas de referência: o painel só lê; uma mudança do IBGE entra por uma
// migração nova, que atualiza o nome pela chave (o código do IBGE).
// ─────────────────────────────────────────────────────────────────────────────

/** Unidades da Federação: sigla, código do IBGE (2 dígitos) e nome. */
export const states = mysqlTable("states", {
  /** Sigla da UF, como "BA". */
  code: char("code", { length: 2 }).primaryKey(),
  ibgeCode: tinyint("ibge_code", { unsigned: true }).notNull().unique(),
  name: varchar("name", { length: 40 }).notNull(),
});

/** Municípios: código do IBGE (7 dígitos), nome oficial e UF. */
export const cities = mysqlTable(
  "cities",
  {
    ibgeCode: int("ibge_code", { unsigned: true }).primaryKey(),
    name: varchar("name", { length: 60 }).notNull(),
    stateCode: char("state_code", { length: 2 })
      .notNull()
      .references(() => states.code),
  },
  (table) => [index("cities_state_name_idx").on(table.stateCode, table.name)],
);

/**
 * Bairros e localidades (#176): a lista que o dono mantém, por município. O
 * imóvel aponta para um deles; a página pública do bairro (/bairros/:slug) usa
 * o slug, único no site. O nome é único no município (conferido na aplicação,
 * sem diferença de acento ou caixa, porque as colações variam entre os bancos).
 */
export const neighborhoods = mysqlTable(
  "neighborhoods",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    cityCode: int("city_code", { unsigned: true })
      .notNull()
      .references(() => cities.ibgeCode),
    name: varchar("name", { length: 100 }).notNull(),
    /** Endereço da página pública, gerado do nome (e do município, se o nome se repetir). */
    slug: varchar("slug", { length: 160 }).notNull(),
    /** Texto curto do corretor sobre o bairro; vazio se não escrito. */
    description: varchar("description", { length: 600 }).notNull().default(""),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
  },
  (table) => [
    uniqueIndex("neighborhoods_slug_idx").on(table.slug),
    index("neighborhoods_city_idx").on(table.cityCode),
  ],
);

// ─────────────────────────────────────────────────────────────────────────────
// Catálogo (ADR-006). Um imóvel (properties) guarda o que descreve o bem; cada
// oferta (offers) guarda a finalidade, o preço e o estado de publicação. Um
// imóvel tem no máximo uma oferta por finalidade. Os códigos de tipo, finalidade
// e estado ficam em src/catalog/model.ts.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Imóveis cadastrados no painel: tipo, título, descrição, características e
 * localização. location_precision diz quanto da localização o site pode mostrar.
 */
export const properties = mysqlTable(
  "properties",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    type: varchar("type", { length: 20 }).$type<PropertyType>().notNull(),
    title: varchar("title", { length: 120 }).notNull(),
    description: text("description").notNull(),
    bedrooms: smallint("bedrooms", { unsigned: true }),
    bathrooms: smallint("bathrooms", { unsigned: true }),
    parkingSpaces: smallint("parking_spaces", { unsigned: true }),
    /** Área útil ou construída, em m², com até uma casa decimal. */
    builtArea: decimal("built_area", { precision: 10, scale: 1, mode: "number" }),
    /** Área do terreno, em m², com até uma casa decimal. */
    landArea: decimal("land_area", { precision: 10, scale: 1, mode: "number" }),
    /**
     * Município da lista do IBGE (#163): a fonte do nome e da UF exibidos. Null
     * só em imóveis anteriores cujo texto não casou com um município: o painel
     * pede para confirmar, e o anúncio continua com o texto antigo (city).
     */
    cityCode: int("city_code", { unsigned: true }).references(() => cities.ibgeCode),
    /**
     * Município digitado antes da #163 (texto livre). Só vale enquanto city_code
     * é null; salvar o imóvel com um município da lista o apaga.
     */
    city: varchar("city", { length: 100 }).notNull().default(""),
    /**
     * Bairro ou localidade da lista do dono (#176); null se não informado ou
     * enquanto o texto antigo não foi ligado. Sem cascata: bairro com imóvel
     * não é excluído.
     */
    neighborhoodId: varchar("neighborhood_id", { length: 36 }).references(
      (): AnyMySqlColumn => neighborhoods.id,
    ),
    /**
     * Bairro digitado antes da #176 (texto livre). Só vale enquanto
     * neighborhood_id é null; linkLegacyNeighborhoods o leva para a lista.
     */
    neighborhood: varchar("neighborhood", { length: 100 }).notNull().default(""),
    /** Referência para chegar ao imóvel (rua, ponto conhecido); vazia se não informada. */
    reference: varchar("reference", { length: 200 }).notNull().default(""),
    /** Ponto opcional, em graus decimais; latitude e longitude vêm juntas ou nenhuma. */
    latitude: decimal("latitude", { precision: 9, scale: 6 }),
    longitude: decimal("longitude", { precision: 9, scale: 6 }),
    /**
     * CEP em 8 dígitos, sem hífen (#174); null se não informado. Exigido pelos
     * portais (VRSync), que o recebem quando o anúncio mostra o bairro; o site o
     * mostra só a partir da precisão "reference" (publicLocation).
     */
    postalCode: char("postal_code", { length: 8 }),
    /**
     * Subtipo do imóvel (#174; PROPERTY_SUBTYPES em src/catalog/model.ts), do
     * tipo atual; null = o padrão do tipo. Classifica o anúncio nos portais.
     */
    subtype: varchar("subtype", { length: 30 }).$type<PropertySubtype>(),
    /** Precisão exibida no site (src/catalog/model.ts); começa na menor, o município. */
    locationPrecision: varchar("location_precision", { length: 20 })
      .$type<LocationPrecision>()
      .notNull()
      .default("city"),
    /**
     * Título e descrição para o Google (#152), escritos pelo corretor; vazios
     * quando ele prefere o texto gerado do título, do preço e dos dados.
     */
    seoTitle: varchar("seo_title", { length: 70 }).notNull().default(""),
    seoDescription: varchar("seo_description", { length: 160 }).notNull().default(""),
    /**
     * Corretor da equipe responsável pelo imóvel (#71), opcional. O WhatsApp do
     * anúncio vai para essa pessoa enquanto ela estiver visível no site; excluir a
     * pessoa limpa o campo, e o anúncio volta ao WhatsApp do site.
     */
    responsibleMemberId: varchar("responsible_member_id", { length: 36 }).references(
      (): AnyMySqlColumn => teamMembers.id,
      { onDelete: "set null" },
    ),
    /**
     * Quem cadastrou o imóvel pelo painel (#139). Null nos imóveis cadastrados
     * antes e depois que o acesso dessa pessoa é removido (ON DELETE SET NULL).
     */
    createdByUserId: varchar("created_by_user_id", { length: 36 }).references(
      (): AnyMySqlColumn => users.id,
      { onDelete: "set null" },
    ),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
  },
  (table) => [index("properties_updated_at_idx").on(table.updatedAt)],
);

/** Ofertas de venda ou aluguel de um imóvel; só as publicadas aparecem no site. */
export const offers = mysqlTable(
  "offers",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    propertyId: varchar("property_id", { length: 36 })
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    purpose: varchar("purpose", { length: 10 }).$type<OfferPurpose>().notNull(),
    /** Preço em centavos de real: valor total na venda, mensal no aluguel. */
    priceCents: bigint("price_cents", { mode: "number", unsigned: true }).notNull(),
    /**
     * Custos mensais (#153), em centavos como o preço. Null = não informado;
     * sem condomínio e sem IPTU, o anúncio não mostra o bloco de custos.
     */
    condoFeeCents: bigint("condo_fee_cents", { mode: "number", unsigned: true }),
    /** IPTU no período de iptu_period ("month" ou "year"); o anúncio mostra por mês. */
    iptuCents: bigint("iptu_cents", { mode: "number", unsigned: true }),
    iptuPeriod: varchar("iptu_period", { length: 5 })
      .$type<IptuPeriod>()
      .notNull()
      .default("month"),
    /**
     * Condições marcadas pelo corretor (#153; src/catalog/model.ts). As de venda
     * e as de aluguel só valem para a finalidade da oferta; desmarcada = false.
     */
    acceptsFinancing: boolean("accepts_financing").notNull().default(false),
    acceptsFgts: boolean("accepts_fgts").notNull().default(false),
    acceptsExchange: boolean("accepts_exchange").notNull().default(false),
    acceptsPets: boolean("accepts_pets").notNull().default(false),
    furnished: boolean("furnished").notNull().default(false),
    suretyInsurance: boolean("surety_insurance").notNull().default(false),
    securityDeposit: boolean("security_deposit").notNull().default(false),
    documentsOk: boolean("documents_ok").notNull().default(false),
    status: varchar("status", { length: 12 }).$type<OfferStatus>().notNull(),
    /** Última publicação; null enquanto rascunho. */
    publishedAt: datetime("published_at", { fsp: 3 }),
    /** Disponível para negócio; a indisponível não aparece no site mesmo publicada. */
    available: boolean("available").notNull().default(true),
    /** Última vez que alguém do painel confirmou ou negou a disponibilidade; null se nunca. */
    availabilityCheckedAt: datetime("availability_checked_at", { fsp: 3 }),
    /**
     * Divulgada no feed do marketplace (ADR-004, #27) enquanto publicada e
     * disponível. Padrão: todas; só o dono desmarca, em /painel/marketplace.
     */
    shareOnMarketplace: boolean("share_on_marketplace").notNull().default(true),
    /**
     * Enviada ao feed dos portais (VRSync, #174) enquanto publicada, disponível
     * e sem pendência. Padrão: todas; só o dono desmarca, em /painel/portais.
     */
    shareOnPortals: boolean("share_on_portals").notNull().default(true),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
  },
  (table) => [
    uniqueIndex("offers_property_purpose_idx").on(table.propertyId, table.purpose),
    index("offers_status_published_at_idx").on(table.status, table.publishedAt),
  ],
);

// ─────────────────────────────────────────────────────────────────────────────
// Estatísticas dos anúncios (ADR-010, #154). Só contadores agregados por oferta,
// dia (ou mês) e origem: nenhuma coluna guarda IP, user-agent, referer, cookie
// ou qualquer identificador de quem visitou.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Contadores do dia (fuso de src/stats/model.ts). Uma linha por oferta, dia e
 * origem, criada ou somada por INSERT … ON DUPLICATE KEY UPDATE a cada evento.
 * Depois de STATS_DAILY_RETENTION_DAYS, os dias viram totais mensais.
 */
export const offerDailyStats = mysqlTable(
  "offer_daily_stats",
  {
    offerId: varchar("offer_id", { length: 36 })
      .notNull()
      .references(() => offers.id, { onDelete: "cascade" }),
    /** Dia, como AAAA-MM-DD. */
    day: date("day", { mode: "string" }).notNull(),
    /** Origem da visita (TRAFFIC_SOURCES). */
    source: varchar("source", { length: 10 }).$type<TrafficSource>().notNull(),
    views: int("views", { unsigned: true }).notNull().default(0),
    whatsappClicks: int("whatsapp_clicks", { unsigned: true }).notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.offerId, table.day, table.source] }),
    index("offer_daily_stats_day_idx").on(table.day),
  ],
);

/** Totais mensais dos dias consolidados; month é o primeiro dia do mês (AAAA-MM-01). */
export const offerMonthlyStats = mysqlTable(
  "offer_monthly_stats",
  {
    offerId: varchar("offer_id", { length: 36 })
      .notNull()
      .references(() => offers.id, { onDelete: "cascade" }),
    month: date("month", { mode: "string" }).notNull(),
    source: varchar("source", { length: 10 }).$type<TrafficSource>().notNull(),
    views: int("views", { unsigned: true }).notNull().default(0),
    whatsappClicks: int("whatsapp_clicks", { unsigned: true }).notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.offerId, table.month, table.source] }),
    index("offer_monthly_stats_month_idx").on(table.month),
  ],
);

// ─────────────────────────────────────────────────────────────────────────────
// Campos adicionais por tipo de imóvel (ADR-007). A definição (property_attributes)
// vale para todos os imóveis de um tipo; o valor (property_attribute_values) fica
// por imóvel, numa coluna conforme o formato do campo. Os campos comuns continuam
// nas colunas de properties.
// ─────────────────────────────────────────────────────────────────────────────

/** Campos adicionais definidos pelo dono, um conjunto por tipo de imóvel. */
export const propertyAttributes = mysqlTable(
  "property_attributes",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    propertyType: varchar("property_type", { length: 20 }).$type<PropertyType>().notNull(),
    label: varchar("label", { length: 60 }).notNull(),
    /** Formato do valor (texto ou número); não muda depois de criado. */
    valueType: varchar("value_type", { length: 10 }).$type<AttributeValueType>().notNull(),
    /** Unidade mostrada depois do número (ex.: "m"); vazia quando não se aplica. */
    unit: varchar("unit", { length: 20 }).notNull(),
    /** Só campos com is_public = true aparecem no site; padrão: só no painel. */
    isPublic: boolean("is_public").notNull().default(false),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
  },
  (table) => [
    uniqueIndex("property_attributes_type_label_idx").on(table.propertyType, table.label),
  ],
);

/**
 * Valor de um campo adicional num imóvel. Campo em branco = sem linha. A chave
 * estrangeira para o campo não tem cascata: um campo com valores não é excluído.
 */
export const propertyAttributeValues = mysqlTable(
  "property_attribute_values",
  {
    propertyId: varchar("property_id", { length: 36 })
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    attributeId: varchar("attribute_id", { length: 36 })
      .notNull()
      .references(() => propertyAttributes.id),
    /** Preenchido nos campos de texto. */
    textValue: varchar("text_value", { length: 200 }),
    /** Preenchido nos campos de número. */
    numberValue: int("number_value", { unsigned: true }),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.propertyId, table.attributeId] }),
    index("property_attribute_values_attribute_idx").on(table.attributeId),
  ],
);

/**
 * Fotos de um imóvel (ADR-006: as fotos pertencem ao imóvel, não à oferta).
 * A posição 1 é a foto principal. O arquivo fica no armazenamento de mídia
 * (src/media/storage.ts) sob storage_key, gerada pela aplicação; o nome enviado
 * pelo navegador não é guardado.
 */
export const propertyPhotos = mysqlTable(
  "property_photos",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    propertyId: varchar("property_id", { length: 36 })
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    /** Chave no armazenamento: UUID aleatório + extensão do formato. */
    storageKey: varchar("storage_key", { length: 64 }).notNull().unique(),
    /** Formato conferido pelo conteúdo (src/media/images.ts). */
    format: varchar("format", { length: 10 }).$type<ImageFormat>().notNull(),
    width: int("width", { unsigned: true }).notNull(),
    height: int("height", { unsigned: true }).notNull(),
    byteSize: int("byte_size", { unsigned: true }).notNull(),
    /** Ordem na galeria, a partir de 1; a 1 é a principal. */
    position: smallint("position", { unsigned: true }).notNull(),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
  },
  (table) => [index("property_photos_property_position_idx").on(table.propertyId, table.position)],
);

/**
 * Equipe de corretores mostrada no site (/equipe, issue #67). Separada dos
 * usuários do painel: nem todo assistente aparece no site, e nem todo corretor
 * da equipe acessa o painel. Um acesso de corretor (#139) é ligado a uma
 * pessoa por user_id: um acesso, uma pessoa. A foto fica no armazenamento de
 * mídia, como as do imóvel, com chave gerada pela aplicação.
 */
export const teamMembers = mysqlTable(
  "team_members",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    /** Função, ex.: "Locação residencial"; vazia quando não informada. */
    role: varchar("role", { length: 80 }).notNull(),
    creci: varchar("creci", { length: 30 }),
    /** WhatsApp só com dígitos e o DDI 55, como o do site. */
    whatsapp: varchar("whatsapp", { length: 15 }).notNull(),
    instagram: varchar("instagram", { length: 300 }),
    photoKey: varchar("photo_key", { length: 64 }).unique(),
    photoFormat: varchar("photo_format", { length: 10 }).$type<ImageFormat>(),
    photoWidth: int("photo_width", { unsigned: true }),
    photoHeight: int("photo_height", { unsigned: true }),
    /** Ordem na página, a partir de 1. */
    position: smallint("position", { unsigned: true }).notNull(),
    /** Só quem tem is_public = true aparece no site. */
    isPublic: boolean("is_public").notNull().default(true),
    /**
     * Acesso de corretor ligado a esta pessoa (#139), opcional e único. Remover
     * o acesso limpa o campo; a pessoa continua na Equipe e no site.
     */
    userId: varchar("user_id", { length: 36 })
      .unique()
      .references((): AnyMySqlColumn => users.id, { onDelete: "set null" }),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
  },
  (table) => [index("team_members_position_idx").on(table.position)],
);

// ─────────────────────────────────────────────────────────────────────────────
// Demandas de compra ou aluguel (#28, ADR-012). Ficam no painel; os dados do
// cliente (nome, contato, observações) nunca saem da instalação, e só a demanda
// ativa com visibility = "marketplace" pode ser compartilhada (src/demands/).
// ─────────────────────────────────────────────────────────────────────────────

/** Intenção de compra ou aluguel de um cliente: finalidade, tipo, região e faixa de preço. */
export const demands = mysqlTable(
  "demands",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    /** "sale" (compra) ou "rent" (aluguel), os códigos da oferta. */
    purpose: varchar("purpose", { length: 10 }).$type<OfferPurpose>().notNull(),
    /** Tipo de imóvel procurado; null = qualquer tipo. */
    propertyType: varchar("property_type", { length: 20 }).$type<PropertyType>(),
    /** Município da lista do IBGE (#163). */
    cityCode: int("city_code", { unsigned: true })
      .notNull()
      .references(() => cities.ibgeCode),
    /** Bairro da lista do dono (#176); null = qualquer bairro. Excluir o bairro limpa o campo. */
    neighborhoodId: varchar("neighborhood_id", { length: 36 }).references(() => neighborhoods.id, {
      onDelete: "set null",
    }),
    /** Faixa de preço em centavos (venda: total; aluguel: por mês); null = sem limite. */
    minPriceCents: bigint("min_price_cents", { mode: "number", unsigned: true }),
    maxPriceCents: bigint("max_price_cents", { mode: "number", unsigned: true }),
    /** Dados do cliente: só no painel e na exportação, nunca compartilhados. */
    clientName: varchar("client_name", { length: 120 }).notNull().default(""),
    clientContact: varchar("client_contact", { length: 120 }).notNull().default(""),
    notes: text("notes").notNull(),
    /** "private" (padrão, só no painel) ou "marketplace" (ADR-012). */
    visibility: varchar("visibility", { length: 12 })
      .$type<DemandVisibility>()
      .notNull()
      .default("private"),
    /** "active" ou "closed". */
    status: varchar("status", { length: 10 }).$type<DemandStatus>().notNull().default("active"),
    /** Quem cadastrou: o corretor (#139) só vê as próprias. Null depois que o acesso sai. */
    createdByUserId: varchar("created_by_user_id", { length: 36 }).references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
    /** Quando foi encerrada; null enquanto ativa. */
    closedAt: datetime("closed_at", { fsp: 3 }),
  },
  (table) => [
    index("demands_status_updated_idx").on(table.status, table.updatedAt),
    index("demands_created_by_idx").on(table.createdByUserId),
  ],
);
