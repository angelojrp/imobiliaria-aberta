import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import Fastify, { type FastifyServerOptions } from "fastify";
import type { Config } from "./config.js";
import type { Database } from "./db/client.js";
import { healthRoutes } from "./routes/health.js";
import { homeRoutes } from "./routes/home.js";

export interface AppDeps {
  config: Config;
  db: Database;
}

/** Monta a aplicação sem abrir porta; os testes usam app.inject(). */
export async function buildApp({ config, db }: AppDeps, options: FastifyServerOptions = {}) {
  const app = Fastify({
    logger: { level: config.LOG_LEVEL },
    ...options,
  }).withTypeProvider<TypeBoxTypeProvider>();

  await app.register(healthRoutes, { db });
  await app.register(homeRoutes, { siteName: config.SITE_NAME });

  return app;
}
