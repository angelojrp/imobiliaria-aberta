import {
  bigint,
  boolean,
  datetime,
  decimal,
  index,
  int,
  mysqlTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import type {
  LocationPrecision,
  OfferPurpose,
  OfferStatus,
  PropertyType,
} from "../catalog/model.js";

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

/** Papéis do painel: dono administra tudo; assistente gerencia imóveis e fotos. */
export const ROLES = ["owner", "assistant"] as const;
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
    /** Área útil ou construída, em m². */
    builtArea: int("built_area", { unsigned: true }),
    /** Área do terreno, em m². */
    landArea: int("land_area", { unsigned: true }),
    /** Município. Vazio só em imóveis cadastrados antes da localização (#17). */
    city: varchar("city", { length: 100 }).notNull().default(""),
    /** Bairro ou localidade (distrito, povoado, comunidade); vazio se não informado. */
    neighborhood: varchar("neighborhood", { length: 100 }).notNull().default(""),
    /** Referência para chegar ao imóvel (rua, ponto conhecido); vazia se não informada. */
    reference: varchar("reference", { length: 200 }).notNull().default(""),
    /** Ponto opcional, em graus decimais; latitude e longitude vêm juntas ou nenhuma. */
    latitude: decimal("latitude", { precision: 9, scale: 6 }),
    longitude: decimal("longitude", { precision: 9, scale: 6 }),
    /** Precisão exibida no site (src/catalog/model.ts); começa na menor, o município. */
    locationPrecision: varchar("location_precision", { length: 20 })
      .$type<LocationPrecision>()
      .notNull()
      .default("city"),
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
    status: varchar("status", { length: 12 }).$type<OfferStatus>().notNull(),
    /** Última publicação; null enquanto rascunho. */
    publishedAt: datetime("published_at", { fsp: 3 }),
    /** Disponível para negócio; a indisponível não aparece no site mesmo publicada. */
    available: boolean("available").notNull().default(true),
    /** Última vez que alguém do painel confirmou ou negou a disponibilidade; null se nunca. */
    availabilityCheckedAt: datetime("availability_checked_at", { fsp: 3 }),
    createdAt: datetime("created_at", { fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull(),
  },
  (table) => [
    uniqueIndex("offers_property_purpose_idx").on(table.propertyId, table.purpose),
    index("offers_status_published_at_idx").on(table.status, table.publishedAt),
  ],
);
