import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import * as schema from "./schema.js";

export function createDb(databaseUrl: string) {
  // Poucas conexões: hospedagem compartilhada costuma limitar conexões por usuário.
  const pool = mysql.createPool({ uri: databaseUrl, connectionLimit: 5 });
  const db = drizzle(pool, { schema, mode: "default" });
  return { db, close: () => pool.end() };
}

export type Database = ReturnType<typeof createDb>["db"];
