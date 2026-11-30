import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import * as schema from "./schema.js";

export function createDb(databaseUrl: string) {
  // Poucas conexões: hospedagem compartilhada costuma limitar conexões por usuário.
  // Conexões ociosas fecham em 10 s, antes do wait_timeout curto (20 s) visto em
  // hospedagem compartilhada, para o pool não entregar uma conexão já encerrada.
  const pool = mysql.createPool({
    uri: databaseUrl,
    connectionLimit: 5,
    maxIdle: 1,
    idleTimeout: 10_000,
    // Datas em UTC, qualquer que seja o fuso do servidor da hospedagem.
    timezone: "Z",
  });
  const db = drizzle(pool, { schema, mode: "default" });
  return { db, close: () => pool.end() };
}

export type Database = ReturnType<typeof createDb>["db"];
