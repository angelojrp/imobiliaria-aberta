import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { sql } from "drizzle-orm";
import { Type } from "typebox";
import type { Database } from "../db/client.js";

const HealthResponse = Type.Object(
  {
    status: Type.Union([Type.Literal("ok"), Type.Literal("error")]),
    database: Type.Union([Type.Literal("ok"), Type.Literal("unavailable")]),
  },
  { additionalProperties: false },
);

export interface HealthOptions {
  db: Database;
}

/** Confirma que a aplicação responde e alcança o banco. */
export const healthRoutes: FastifyPluginAsyncTypebox<HealthOptions> = async (app, { db }) => {
  app.get(
    "/healthz",
    { schema: { response: { 200: HealthResponse, 503: HealthResponse } } },
    async (request, reply) => {
      try {
        await db.execute(sql`select 1`);
        return { status: "ok", database: "ok" } as const;
      } catch (error) {
        request.log.error({ err: error }, "banco indisponível");
        return reply.code(503).send({ status: "error", database: "unavailable" });
      }
    },
  );
};
