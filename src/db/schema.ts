import { mysqlTable, text, timestamp, varchar } from "drizzle-orm/mysql-core";

/** Configurações da instalação definidas pelo painel (ex.: dados do instalador). */
export const appSettings = mysqlTable("app_settings", {
  key: varchar("key", { length: 100 }).primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow().onUpdateNow(),
});
