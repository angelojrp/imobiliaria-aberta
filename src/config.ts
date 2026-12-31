import { isAbsolute, relative, resolve } from "node:path";
import { envSchema } from "env-schema";
import { type Static, Type } from "typebox";
import type { S3Settings } from "./media/s3.js";
import { PROJECT_PAGE_URL } from "./project.js";
import {
  parseRetentionMonths,
  RETENTION,
  RETENTION_CASES,
  type RetentionCase,
  type RetentionMonths,
} from "./retention/model.js";

/** Prazo de guarda em meses, com o padrão e os limites do caso (src/retention/model.ts). */
const retentionMonths = (kind: RetentionCase) => {
  const { default: months, min, max } = RETENTION[kind];
  return Type.Integer({ default: months, minimum: min, maximum: max });
};

/**
 * Endereços do serviço do projeto que recebe as estatísticas anônimas (ADR-014) e mantém
 * a lista pública de imobiliárias (ADR-025). Padrão só em produção: veja loadConfig.
 */
export const PROJECT_SERVICE_URLS = {
  STATS_URL: "https://rede.imobiliariaaberta.com.br/v1/install-stats",
  AGENCY_DIRECTORY_URL: "https://rede.imobiliariaaberta.com.br/v1/agency-directory",
} as const;

/**
 * Configuração da instalação, lida de variáveis de ambiente.
 * Toda variável nova entra aqui, no .env.example e, com a explicação completa, em
 * config/variables.json: sem ela, a CI falha (make variables-check).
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
  // Nome exibido antes da instalação; depois vale o nome comercial gravado pelo instalador.
  SITE_NAME: Type.String({ default: "Imobiliária Aberta", minLength: 1, maxLength: 120 }),

  // Endereço público do site, sem barra no fim. As passkeys ficam vinculadas a este domínio.
  BASE_URL: Type.String({ pattern: "^https?://[^/?#]+$" }),
  // Segredo das sessões e do CSRF. Gere com pelo menos 32 caracteres aleatórios.
  AUTH_SECRET: Type.String({ minLength: 32 }),
  // Código que o instalador exige para criar o primeiro dono. Sem ele, o instalador fica fechado.
  INSTALL_CODE: Type.Optional(Type.String({ minLength: 12 })),
  // Proxies confiáveis para obter o IP do visitante (cabeçalho X-Forwarded-For):
  // vazio = nenhum; "true" = qualquer um; ou lista de IPs/CIDRs separados por vírgula.
  TRUST_PROXY: Type.String({ default: "" }),

  // E-mail de envio (opcional): SMTP autenticado para o link de acesso e a recuperação.
  // Porta 465 usa TLS direto; 587 exige STARTTLS. Sem os quatro valores, nada é enviado.
  SMTP_HOST: Type.Optional(Type.String({ minLength: 1 })),
  SMTP_PORT: Type.Integer({ default: 587, minimum: 1, maximum: 65535 }),
  SMTP_USER: Type.Optional(Type.String({ minLength: 1 })),
  SMTP_PASSWORD: Type.Optional(Type.String({ minLength: 1 })),
  SMTP_FROM: Type.Optional(Type.String({ minLength: 3 })),

  // Diretório gravável das fotos, fora da pasta de deploy (recriada a cada deploy).
  // Em produção, caminho absoluto obrigatório; o padrão relativo serve ao ambiente local.
  // O instalador confere se ele aceita gravação.
  MEDIA_DIR: Type.String({ default: "storage/media", minLength: 1 }),

  // Pasta dos temas de fora (ADR-030), uma subpasta por tema. Vazio: só os temas do projeto.
  // Sem conferência aqui: um caminho não aceito não impede o site de subir. Quem confere, e
  // guarda o motivo para a tela, é src/themes/reader.ts.
  THEMES_DIR: Type.String({ default: "" }),
  // Trava de quem hospeda (ADR-030 §4): com false, o painel não instala, não atualiza e não
  // remove temas, e o servidor recusa as três ações. A escolha do tema continua com o dono.
  THEMES_INSTALL: Type.Boolean({ default: true }),

  // Onde ficam as mídias (#448): disk, o padrão, em MEDIA_DIR; ou s3, num serviço compatível
  // com S3, com as variáveis S3_* abaixo. Vazio vale disk. Só as mídias vão para o S3.
  MEDIA_STORAGE: Type.Union([Type.Literal("disk"), Type.Literal("s3")], { default: "disk" }),
  // Endereço do serviço, sem o bucket (o bucket vai no caminho). https:// fora de uma rede interna.
  S3_ENDPOINT: Type.String({ default: "", pattern: "^(https?://[^\\s?#@]+)?$" }),
  // Região do bucket; serviços que não usam região costumam aceitar us-east-1 ou auto.
  S3_REGION: Type.String({ default: "", pattern: "^[A-Za-z0-9_-]*$" }),
  S3_BUCKET: Type.String({ default: "", pattern: "^([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])?$" }),
  // Credenciais de uma chave de acesso só deste bucket (gravar, ler, apagar e listar).
  S3_ACCESS_KEY_ID: Type.String({ default: "" }),
  S3_SECRET_ACCESS_KEY: Type.String({ default: "" }),
  // Pasta das mídias no bucket, para mais de uma instalação usar o mesmo bucket sem misturar
  // arquivos. Segmentos de letras, números, ponto, hífen e sublinhado, separados por barra.
  S3_PREFIX: Type.String({
    default: "",
    pattern: "^([A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)*)?$",
  }),

  // Lista das versões publicadas, consultada no máximo uma vez por dia quando o dono
  // abre o painel, para avisar sobre versões novas. Vazio desliga a consulta.
  UPDATE_CHECK_URL: Type.String({
    default: "https://api.github.com/repos/angelojrp/imobiliaria-aberta/releases?per_page=20",
    pattern: "^(https://[^\\s]+)?$",
  }),

  // Feed de Novidades do projeto (ADR-014): avisos de segurança, versões e dicas no
  // painel, buscados no máximo uma vez por dia, sem nenhum dado do site. Vazio desliga.
  // Começa vazio até o serviço do projeto estar no ar.
  NEWS_FEED_URL: Type.String({ default: "", pattern: "^(https://[^\\s]+)?$" }),

  // Estatísticas anônimas da instalação (ADR-014): envio semanal, só depois da escolha
  // "Informar" do dono, com a lista fechada de campos. Vazio desliga o envio e a pergunta,
  // qualquer que seja a escolha. Sem a variável, vale o serviço do projeto em produção, e
  // vazio em desenvolvimento e nos testes.
  STATS_URL: Type.String({
    default: PROJECT_SERVICE_URLS.STATS_URL,
    pattern: "^(https://[^\\s]+)?$",
  }),
  // Serviço da lista pública de imobiliárias (ADR-025). O site só publica os dados dele com o
  // aceite do dono; vazio desliga a lista, qualquer que seja a escolha. O padrão segue a
  // regra de STATS_URL.
  AGENCY_DIRECTORY_URL: Type.String({
    default: PROJECT_SERVICE_URLS.AGENCY_DIRECTORY_URL,
    pattern: "^(https://[^\\s?#]+)?$",
  }),
  // Forma de instalação, gravada pelo assistente (automatic ou guided) ou pelo roteiro
  // manual (manual). Vai nas estatísticas anônimas; ausente, vazia ou com outro valor,
  // vai "unknown". Um valor errado não impede a aplicação de iniciar: é só um rótulo.
  INSTALL_METHOD: Type.Optional(Type.String()),

  // Endereço do provedor de identidade (emissor OpenID Connect) para "Entrar com Google"
  // (#37, #330). Vazio desliga a opção, a menos que MARKETPLACE_URL, o nome antigo, esteja
  // preenchido. O acesso local (passkey e e-mail) não depende dele.
  IDENTITY_PROVIDER_URL: Type.String({ default: "", pattern: "^(https?://[^\\s?#]+)?$" }),
  // Nome antigo de IDENTITY_PROVIDER_URL, aceito durante a transição, com aviso no log. Não
  // conecta marketplaces (a conexão pelo redirecionamento da #206 saiu na #333): só dá, na
  // atualização, a origem da conexão que ela deixou.
  MARKETPLACE_URL: Type.String({ default: "", pattern: "^(https?://[^\\s?#]+)?$" }),
  // Nome do provedor de identidade no botão e nos textos da entrada (#414).
  IDENTITY_PROVIDER_NAME: Type.String({ default: "Google", maxLength: 60 }),
  // Entrar só pelo provedor de identidade (#414): a passkey, o link por e-mail e o /instalar
  // ficam fechados. Sem provedor, ninguém entra: a configuração incompleta não abre outra porta.
  IDENTITY_PROVIDER_ONLY: Type.Boolean({ default: false }),
  // Primeiro dono de uma instalação nova com IDENTITY_PROVIDER_ONLY: e-mail, identificador
  // da conta no provedor (o `sub`) e nome. Num site já instalado, não mudam nada.
  IDENTITY_PROVIDER_OWNER_EMAIL: Type.String({
    default: "",
    maxLength: 255,
    pattern: "^([^\\s@<>\"']+@[^\\s@<>\"']+)?$",
  }),
  IDENTITY_PROVIDER_OWNER_SUB: Type.String({ default: "", maxLength: 255 }),
  IDENTITY_PROVIDER_OWNER_NAME: Type.String({ default: "Dono", maxLength: 120 }),

  // Prazo de guarda dos contatos, dos pedidos de proprietários e das visitas (#483,
  // ADR-011), em meses. Um valor inválido vale o padrão, com aviso ao dono: veja loadConfig.
  CONTACT_RETENTION_MONTHS: retentionMonths("contact"),
  // Prazo de guarda das fichas de cliente (#487, ADR-011), em meses, com a mesma regra.
  CUSTOMER_RETENTION_MONTHS: retentionMonths("customer"),

  // Página do assistente de atualização, aberta pelo link do aviso de versão nova.
  // O link leva só o domínio do site e a versão instalada. Vazio desliga o link.
  UPDATE_WIZARD_URL: Type.String({
    default: `${PROJECT_PAGE_URL}wizard/`,
    pattern: "^(https://[^\\s?#]+)?$",
  }),

  // Experimento de WebMCP (#295): a página inicial registra a busca como ferramenta no
  // navegador que aceitar. Só vale com o acesso de agentes ligado pelo dono (ADR-018).
  WEBMCP_EXPERIMENTAL: Type.Boolean({ default: false }),

  // Site de demonstração do projeto (ADR-017): apaga o banco e carrega os dados fictícios
  // de demo/, de tempos em tempos, e abre o painel por perfis fictícios (#224). Só para o site do projeto: fica
  // fora do .env.example, para não aparecer aos corretores nas notas de cada versão.
  DEMO_MODE: Type.Boolean({ default: false }),
  // Token do endpoint POST /demonstracao/restaurar (#224): restaura na hora, por um
  // cron ou pelo mantenedor. Só vale com DEMO_MODE; sem ele, o endpoint responde 404.
  DEMO_RESTORE_TOKEN: Type.Optional(Type.String({ minLength: 32 })),
});

export type Config = Static<typeof ConfigSchema> & {
  /** Casos cuja variável de prazo de guarda não serve: valem o padrão, com pendência ao dono. */
  invalidRetention: RetentionCase[];
};

/** Prazo de guarda configurado de cada caso, em meses. */
export function configuredRetention(config: Config): RetentionMonths {
  return {
    contact: config.CONTACT_RETENTION_MONTHS,
    customer: config.CUSTOMER_RETENTION_MONTHS,
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // env: false porque o env-schema juntaria o process.env de novo, com as booleanas vazias.
  const given = withoutEmptyBooleans({ ...process.env, ...env });
  const invalidRetention = dropInvalidRetention(given);
  const config: Config = {
    ...envSchema<Static<typeof ConfigSchema>>({
      schema: ConfigSchema,
      data: given,
      env: false,
      dotenv: false,
    }),
    invalidRetention,
  };
  // Desenvolvimento e testes só falam com o serviço do projeto se a variável pedir: um
  // aceite de teste não pode virar um site na lista nem uma instalação nos totais.
  if (config.NODE_ENV !== "production") {
    if (given.STATS_URL === undefined) config.STATS_URL = "";
    if (given.AGENCY_DIRECTORY_URL === undefined) config.AGENCY_DIRECTORY_URL = "";
  }
  if (config.NODE_ENV === "production" && !config.BASE_URL.startsWith("https://")) {
    throw new Error("BASE_URL precisa usar https:// em produção.");
  }
  for (const name of ["IDENTITY_PROVIDER_URL", "MARKETPLACE_URL"] as const) {
    const value = config[name];
    if (config.NODE_ENV === "production" && value !== "" && !value.startsWith("https://")) {
      throw new Error(`${name} precisa usar https:// em produção.`);
    }
  }
  if (config.IDENTITY_PROVIDER_ONLY && config.DEMO_MODE) {
    throw new Error("IDENTITY_PROVIDER_ONLY não vale no site de demonstração (DEMO_MODE).");
  }
  if (config.MEDIA_STORAGE === "s3") {
    // Com as mídias no S3, MEDIA_DIR não é usado: só a configuração do bucket conta.
    s3Settings(config);
  } else if (config.NODE_ENV === "production") {
    checkProductionMediaDir(config.MEDIA_DIR);
  }
  return config;
}

/** Variáveis do S3 que não podem faltar com MEDIA_STORAGE=s3 (S3_PREFIX é opcional). */
const S3_REQUIRED = [
  "S3_ENDPOINT",
  "S3_REGION",
  "S3_BUCKET",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
] as const;

type S3Config = Partial<Pick<Config, (typeof S3_REQUIRED)[number] | "S3_PREFIX">>;

/**
 * Configuração do bucket a partir das variáveis S3_*. Com alguma faltando, o
 * erro diz quais: a aplicação não inicia com a configuração incompleta.
 */
export function s3Settings(config: S3Config): S3Settings {
  const missing = S3_REQUIRED.filter((name) => !config[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`MEDIA_STORAGE=s3 precisa também de ${missing.join(", ")}.`);
  }
  return {
    endpoint: (config.S3_ENDPOINT as string).trim(),
    region: (config.S3_REGION as string).trim(),
    bucket: (config.S3_BUCKET as string).trim(),
    accessKeyId: (config.S3_ACCESS_KEY_ID as string).trim(),
    secretAccessKey: (config.S3_SECRET_ACCESS_KEY as string).trim(),
    prefix: config.S3_PREFIX ?? "",
  };
}

/**
 * Tira de `env` os prazos de guarda que não servem, para valer o padrão, e devolve
 * os casos deles. Um erro de digitação não derruba o site nem apaga nada na hora:
 * se o padrão for menor que o prazo que valia, corre a carência (ADR-011). A
 * variável vazia vale o padrão, sem aviso.
 */
function dropInvalidRetention(env: NodeJS.ProcessEnv): RetentionCase[] {
  return RETENTION_CASES.filter((kind) => {
    const { variable } = RETENTION[kind];
    const value = env[variable] ?? "";
    const months = parseRetentionMonths(kind, value);
    if (months !== undefined) {
      env[variable] = String(months);
      return false;
    }
    delete env[variable];
    return value.trim() !== "";
  });
}

/** Variáveis de escolha que, criadas sem valor no painel, valem o padrão. */
const EMPTY_MEANS_DEFAULT = new Set(["MEDIA_STORAGE"]);

/** Uma variável booleana (ou de escolha) criada sem valor no painel da hospedagem vale o padrão. */
function withoutEmptyBooleans(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const values = { ...env };
  for (const [name, schema] of Object.entries(ConfigSchema.properties)) {
    const choice = Type.IsBoolean(schema) || EMPTY_MEANS_DEFAULT.has(name);
    if (choice && values[name]?.trim() === "") delete values[name];
  }
  return values;
}

/**
 * Em produção, as fotos precisam ficar fora da pasta da aplicação: cada deploy
 * recria essa pasta e apagaria os arquivos (ADR-002).
 */
function checkProductionMediaDir(dir: string): void {
  if (!isAbsolute(dir)) {
    throw new Error(
      "MEDIA_DIR precisa ser um caminho absoluto em produção, fora da pasta de deploy.",
    );
  }
  const inside = relative(process.cwd(), resolve(dir));
  if (process.cwd() !== "/" && !inside.startsWith("..") && !isAbsolute(inside)) {
    throw new Error("MEDIA_DIR não pode ficar dentro da pasta da aplicação: o deploy a recria.");
  }
}

/** Valor de trustProxy do Fastify a partir de TRUST_PROXY. */
export function trustProxySetting(value: string): boolean | string[] {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "false") return false;
  if (trimmed === "true") return true;
  return trimmed
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}
