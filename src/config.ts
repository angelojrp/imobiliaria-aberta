import { envSchema } from "env-schema";
import { type Static, Type } from "typebox";

/**
 * Configuração da instalação, lida de variáveis de ambiente.
 * Toda variável nova entra aqui e no .env.example.
 */
export const ConfigSchema = Type.Object({
  NODE_ENV: Type.Union(
    [Type.Literal("development"), Type.Literal("test"), Type.Literal("production")],
    { default: "production" },
  ),
  HOST: Type.String({ default: "0.0.0.0" }),
  PORT: Type.Integer({ default: 3000, minimum: 1, maximum: 65535 }),
  LOG_LEVEL: Type.String({ default: "info" }),
  DATABASE_URL: Type.String({ pattern: "^mysql://" }),
  MIGRATE_ON_START: Type.Boolean({ default: true }),
  SITE_NAME: Type.String({ default: "Open Real Estate", minLength: 1, maxLength: 120 }),
});

export type Config = Static<typeof ConfigSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return envSchema<Config>({ schema: ConfigSchema, data: env, dotenv: false });
}
