import { randomBytes } from "node:crypto";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import type { Config } from "../config.js";
import type { Database } from "../db/client.js";
import { appSettings, users } from "../db/schema.js";
import { newStorageKey } from "../media/keys.js";
import { MediaStorageError } from "../media/s3.js";
import type { MediaStorage } from "../media/storage.js";

/**
 * Verificações de ambiente do instalador. Rodam antes de o primeiro dono ser
 * criado, numa página pública: as mensagens dizem o que corrigir sem expor
 * erros brutos do banco nem caminhos do servidor.
 */

/** ok; warning não bloqueia a instalação; error bloqueia. */
export type CheckStatus = "ok" | "warning" | "error";

export interface EnvironmentCheck {
  id: "node" | "database" | "storage" | "install_code" | "smtp" | "base_url";
  label: string;
  status: CheckStatus;
  message: string;
}

/** Versões mínimas (README e blueprint-infra, hosting_requirements). */
export const MIN_NODE = [22, 12] as const;
export const MIN_MYSQL = [8, 4] as const;
export const MIN_MARIADB = [11, 4] as const;

// Raiz do projeto, válida em src/ (tsx) e em dist/ (build). A hospedagem a recria a cada deploy.
const APP_ROOT = fileURLToPath(new URL("../..", import.meta.url));

type Version = readonly [number, number];

function atLeast([major, minor]: Version, [minMajor, minMinor]: Version): boolean {
  return major > minMajor || (major === minMajor && minor >= minMinor);
}

function parseVersion(value: string): Version | undefined {
  const match = value.match(/^v?(\d+)\.(\d+)/);
  return match ? [Number(match[1]), Number(match[2])] : undefined;
}

const show = ([major, minor]: Version) => `${major}.${minor}`;

export function checkNode(version: string): EnvironmentCheck {
  const label = "Versão do Node.js";
  const parsed = parseVersion(version);
  if (parsed && atLeast(parsed, MIN_NODE)) {
    return { id: "node", label, status: "ok", message: `Node.js ${version}.` };
  }
  return {
    id: "node",
    label,
    status: "error",
    message: `O site precisa do Node.js ${show(MIN_NODE)} ou superior, e a hospedagem está usando a versão ${version}. Escolha o Node.js 22 ou 24 no painel da hospedagem e publique de novo.`,
  };
}

/** Confere a versão informada por SELECT VERSION() (MySQL ou MariaDB). */
export function databaseVersionSupported(version: string): {
  product: "MySQL" | "MariaDB";
  supported: boolean;
} {
  const product = /mariadb/i.test(version) ? "MariaDB" : "MySQL";
  const parsed = parseVersion(version);
  const minimum = product === "MariaDB" ? MIN_MARIADB : MIN_MYSQL;
  return { product, supported: parsed !== undefined && atLeast(parsed, minimum) };
}

function errorCode(error: unknown): string | undefined {
  let current: unknown = error;
  // O Drizzle embrulha o erro do driver em cause.
  for (let depth = 0; depth < 4 && current; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Mensagem acionável para um erro de conexão ou de consulta ao banco. */
export function databaseErrorMessage(code: string | undefined): string {
  switch (code) {
    case "ER_ACCESS_DENIED_ERROR":
    case "ER_DBACCESS_DENIED_ERROR":
      return "O banco recusou o usuário ou a senha. Confira o usuário, a senha e o nome do banco em DATABASE_URL e se o usuário tem acesso a esse banco.";
    case "ER_BAD_DB_ERROR":
      return "O banco informado em DATABASE_URL não existe. Crie o banco no painel da hospedagem ou corrija o nome.";
    case "ECONNREFUSED":
    case "ENOTFOUND":
    case "EAI_AGAIN":
    case "ETIMEDOUT":
    case "EHOSTUNREACH":
      return "Não foi possível conectar ao servidor do banco. Confira o endereço e a porta em DATABASE_URL: na hospedagem, use 127.0.0.1 e a porta 3306, e não localhost.";
    case "ER_NO_SUCH_TABLE":
      return "O banco está sem as tabelas do site. Deixe MIGRATE_ON_START=true (o padrão) e reinicie a aplicação para criá-las.";
    default:
      return "O banco respondeu com erro. Confira DATABASE_URL e veja o log da aplicação no painel da hospedagem.";
  }
}

const RESTART_HINT =
  "Depois de corrigir, reinicie a aplicação no painel da hospedagem: as tabelas são criadas na inicialização.";

/**
 * Confere conexão, versão e tabelas. Com migrationFailed (as migrações falharam
 * na inicialização), o banco só fica liberado depois de reiniciar a aplicação.
 */
export async function checkDatabase(
  db: Database,
  { migrationFailed = false }: { migrationFailed?: boolean } = {},
): Promise<EnvironmentCheck> {
  const label = "Banco de dados";
  const result = await probeDatabase(db);
  if (!migrationFailed) return result;
  if (result.status === "error") return { ...result, message: `${result.message} ${RESTART_HINT}` };
  return {
    id: "database",
    label,
    status: "error",
    message:
      "O banco responde agora, mas as tabelas não foram criadas ou atualizadas na inicialização. Reinicie a aplicação no painel da hospedagem. Se o problema continuar, veja o log da aplicação.",
  };
}

async function probeDatabase(db: Database): Promise<EnvironmentCheck> {
  const label = "Banco de dados";
  try {
    const [rows] = (await db.execute(sql`SELECT VERSION() AS version`)) as unknown as [
      { version: string }[],
    ];
    const version = String(rows[0]?.version ?? "");
    const { product, supported } = databaseVersionSupported(version);
    const parsed = parseVersion(version);
    const shown = parsed ? show(parsed) : "desconhecida";
    if (!supported) {
      const minimum = product === "MariaDB" ? MIN_MARIADB : MIN_MYSQL;
      return {
        id: "database",
        label,
        status: "error",
        message: `O site precisa do ${product} ${show(minimum)} ou superior, e o banco informa a versão ${shown}. Escolha MySQL ${show(MIN_MYSQL)} ou MariaDB ${show(MIN_MARIADB)} (ou superior) no painel da hospedagem.`,
      };
    }
    // As tabelas existem? Sem elas, as migrações não rodaram.
    await db.select({ key: appSettings.key }).from(appSettings).limit(1);
    await db.select({ id: users.id }).from(users).limit(1);
    return { id: "database", label, status: "ok", message: `${product} ${shown}.` };
  } catch (error) {
    return {
      id: "database",
      label,
      status: "error",
      message: databaseErrorMessage(errorCode(error)),
    };
  }
}

/**
 * Caminho real, com links simbólicos resolvidos. Para um caminho que ainda não
 * existe, resolve o ancestral existente mais próximo e junta o resto: a pasta
 * criada depois fica onde o link aponta.
 */
export async function canonicalPath(path: string): Promise<string> {
  const absolute = resolve(path);
  const pending: string[] = [];
  let current = absolute;
  for (;;) {
    try {
      return join(await realpath(current), ...pending.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return absolute;
      pending.push(basename(current));
      current = parent;
    }
  }
}

function isInside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

const STORAGE_HINT =
  "Crie uma pasta fora da pasta da aplicação e da pasta pública do site (por exemplo, dentro da pasta inicial da sua conta) e informe o caminho completo em MEDIA_DIR.";

function storageErrorMessage(code: string | undefined): string {
  switch (code) {
    case "EACCES":
    case "EPERM":
      return `A aplicação não tem permissão para gravar em MEDIA_DIR. Escolha uma pasta da sua conta. ${STORAGE_HINT}`;
    case "ENOSPC":
    case "EDQUOT":
      return "O disco da hospedagem está cheio. Libere espaço ou amplie o plano.";
    case "EROFS":
      return `MEDIA_DIR fica num disco somente leitura. ${STORAGE_HINT}`;
    case "ENOTDIR":
    case "EEXIST":
      return `MEDIA_DIR aponta para um arquivo, e não para uma pasta. ${STORAGE_HINT}`;
    default:
      return `Não foi possível gravar em MEDIA_DIR. ${STORAGE_HINT}`;
  }
}

/**
 * Confere se MEDIA_DIR (as fotos) aceita gravação e fica fora da pasta da
 * aplicação, que a hospedagem recria a cada deploy (ADR-002). Em produção, o
 * caminho relativo ou dentro da aplicação é erro; fora dela, só aviso, porque o
 * padrão (storage/media) serve ao ambiente local.
 */
export async function checkStorage(
  mediaDir: string,
  { production, appRoot = APP_ROOT }: { production: boolean; appRoot?: string },
): Promise<EnvironmentCheck> {
  const id = "storage";
  const label = "Gravação em disco";
  if (production && !isAbsolute(mediaDir)) {
    // loadConfig já recusa; a verificação repete para não depender dela.
    return {
      id,
      label,
      status: "error",
      message: `MEDIA_DIR precisa ser um caminho completo, começando por /. ${STORAGE_HINT}`,
    };
  }
  // Comparação com links simbólicos resolvidos: um link fora da aplicação que
  // aponta para dentro dela não pode passar.
  const dir = await canonicalPath(mediaDir);
  const roots = await Promise.all([canonicalPath(appRoot), canonicalPath(process.cwd())]);
  const insideApp = roots.some((root) => isInside(root, dir));
  if (production && insideApp) {
    return {
      id,
      label,
      status: "error",
      message: `MEDIA_DIR fica dentro da pasta da aplicação, que é apagada a cada nova publicação: as fotos se perderiam. ${STORAGE_HINT}`,
    };
  }
  const probe = join(dir, `.teste-de-gravacao-${randomBytes(6).toString("hex")}`);
  try {
    await mkdir(dir, { recursive: true, mode: 0o750 });
    await writeFile(probe, "ok", { flag: "wx" });
    if ((await readFile(probe, "utf8")) !== "ok") throw new Error("conteúdo diferente");
    await rm(probe, { force: true });
  } catch (error) {
    await rm(probe, { force: true }).catch(() => undefined);
    return { id, label, status: "error", message: storageErrorMessage(errorCode(error)) };
  }
  if (!isAbsolute(mediaDir) || insideApp) {
    return {
      id,
      label,
      status: "warning",
      message: `A pasta das fotos aceita gravação, mas fica dentro da pasta da aplicação. Serve para testes; em produção, ela é apagada a cada nova publicação. ${STORAGE_HINT}`,
    };
  }
  return { id, label, status: "ok", message: "A pasta das fotos aceita gravação." };
}

const BUCKET_HINT =
  "Confira as variáveis S3_* no painel da hospedagem e reinicie a aplicação. O roteiro de instalação explica cada uma.";

/** O que corrigir, pelo código do serviço; nunca o endereço, o bucket nem a chave. */
function bucketErrorMessage(error: unknown, step: "write" | "read" | "missing"): string {
  if (!(error instanceof MediaStorageError)) {
    return `Não foi possível usar o bucket. ${BUCKET_HINT}`;
  }
  const { status, code, timeout } = error.failure;
  if (timeout) {
    return `O serviço de armazenamento não respondeu dentro do prazo. Confira S3_ENDPOINT e se o servidor alcança o serviço. ${BUCKET_HINT}`;
  }
  if (status === undefined) {
    return `Não foi possível falar com o serviço de armazenamento. Confira S3_ENDPOINT (endereço com https://, sem o bucket). ${BUCKET_HINT}`;
  }
  switch (code) {
    case "NoSuchBucket":
      return `O bucket não existe nesse serviço. Crie o bucket (privado) ou corrija S3_BUCKET. ${BUCKET_HINT}`;
    case "InvalidAccessKeyId":
    case "SignatureDoesNotMatch":
      return `O serviço recusou a chave de acesso. Confira S3_ACCESS_KEY_ID e S3_SECRET_ACCESS_KEY. ${BUCKET_HINT}`;
    case "AuthorizationHeaderMalformed":
    case "PermanentRedirect":
    case "IllegalLocationConstraintException":
      return `O bucket fica em outra região. Corrija S3_REGION ou S3_ENDPOINT. ${BUCKET_HINT}`;
  }
  if (status >= 300 && status < 400) {
    return `O serviço mandou a chamada para outro endereço: o bucket pode ficar em outra região. Corrija S3_REGION ou S3_ENDPOINT. ${BUCKET_HINT}`;
  }
  if (status === 403 && step === "missing") {
    return `A chave de acesso grava e lê, mas não pode listar o bucket: sem essa permissão, o serviço não diz quando um arquivo não existe. Dê à chave a permissão de listar o bucket. ${BUCKET_HINT}`;
  }
  if (status === 403) {
    const action = step === "write" ? "gravar" : "ler e apagar";
    return `A chave de acesso não tem permissão para ${action} no bucket. Ela precisa gravar, ler, apagar e listar. ${BUCKET_HINT}`;
  }
  return `O serviço de armazenamento respondeu com erro (HTTP ${status}${code ? `, ${code}` : ""}). ${BUCKET_HINT}`;
}

/**
 * Com MEDIA_STORAGE=s3 (#448), a verificação grava, lê e apaga um arquivo de
 * teste no bucket, pelo mesmo armazenamento das mídias, e confere que o arquivo
 * apagado deixa de existir. A mensagem diz o que corrigir sem expor o endereço,
 * o bucket nem as credenciais.
 */
export async function checkBucket(storage: MediaStorage): Promise<EnvironmentCheck> {
  const id = "storage";
  const label = "Gravação no bucket";
  const key = newStorageKey("jpg");
  const content = Buffer.from(`teste de gravação ${randomBytes(6).toString("hex")}`);
  let step: "write" | "read" | "missing" = "write";
  try {
    await storage.put(key, content);
    step = "read";
    const read = await storage.get(key);
    if (!read?.equals(content)) {
      return {
        id,
        label,
        status: "error",
        message: `O arquivo gravado no bucket voltou diferente na leitura. ${BUCKET_HINT}`,
      };
    }
    await storage.delete(key);
    step = "missing";
    if (await storage.has(key)) {
      return {
        id,
        label,
        status: "error",
        message: `O arquivo apagado continua no bucket. Confira se a chave de acesso pode apagar arquivos. ${BUCKET_HINT}`,
      };
    }
  } catch (error) {
    if (step !== "write") await storage.delete(key).catch(() => undefined);
    return { id, label, status: "error", message: bucketErrorMessage(error, step) };
  }
  return {
    id,
    label,
    status: "ok",
    message: "O bucket aceita gravar, ler e apagar as mídias.",
  };
}

export function checkInstallCode(installCode: string | undefined): EnvironmentCheck {
  const label = "Código de instalação";
  if (installCode) {
    return { id: "install_code", label, status: "ok", message: "INSTALL_CODE definido." };
  }
  return {
    id: "install_code",
    label,
    status: "error",
    message:
      "Defina a variável de ambiente INSTALL_CODE no painel da hospedagem, com pelo menos 12 caracteres, e reinicie a aplicação. Só quem souber o código consegue criar o acesso de dono.",
  };
}

/**
 * E-mail de envio ausente: recomendação, nunca erro (ADR-003). O dono entra com
 * passkey; sem e-mail, não há link de acesso nem recuperação por e-mail.
 */
export function checkEmail(production: boolean): EnvironmentCheck {
  const local = production ? "" : " No ambiente local, o e-mail com o link aparece no log.";
  return {
    id: "smtp",
    label: "E-mail de envio (recomendado)",
    status: "warning",
    message: `E-mail de envio não configurado. A instalação segue: você entra com a digital ou o rosto (passkey). Sem e-mail, não há link de acesso nem recuperação por e-mail; configure na última etapa da instalação ou depois, em Painel › Configurações › E-mails e avisos.${local}`,
  };
}

type CheckConfig = Pick<Config, "NODE_ENV" | "BASE_URL" | "INSTALL_CODE" | "MEDIA_DIR"> &
  Partial<Pick<Config, "MEDIA_STORAGE">>;

export interface EnvironmentInput {
  db: Database;
  config: CheckConfig;
  /** Armazenamento das mídias; com MEDIA_STORAGE=s3, a verificação grava no bucket por ele. */
  storage?: MediaStorage;
  /** Host da requisição (com porta, se houver), para comparar com BASE_URL. */
  requestHost?: string;
  /** O e-mail de envio está configurado (Mailer.isConfigured). */
  emailConfigured: boolean;
  /** As migrações falharam na inicialização. */
  migrationFailed?: boolean;
  nodeVersion?: string;
  appRoot?: string;
}

/** Todas as verificações, na ordem em que aparecem na página. */
export async function checkEnvironment({
  db,
  config,
  storage,
  requestHost,
  emailConfigured,
  migrationFailed = false,
  nodeVersion = process.versions.node,
  appRoot,
}: EnvironmentInput): Promise<EnvironmentCheck[]> {
  const production = config.NODE_ENV === "production";
  const checks: EnvironmentCheck[] = [
    checkNode(nodeVersion),
    await checkDatabase(db, { migrationFailed }),
    config.MEDIA_STORAGE === "s3" && storage
      ? await checkBucket(storage)
      : await checkStorage(config.MEDIA_DIR, { production, ...(appRoot ? { appRoot } : {}) }),
    checkInstallCode(config.INSTALL_CODE),
  ];
  if (!emailConfigured) checks.push(checkEmail(production));
  const expectedHost = new URL(config.BASE_URL).host;
  if (requestHost && requestHost.toLowerCase() !== expectedHost.toLowerCase()) {
    checks.push({
      id: "base_url",
      label: "Endereço do site",
      status: "warning",
      message: `Você abriu o instalador por um endereço diferente de BASE_URL (${config.BASE_URL}). O link de acesso e as passkeys usam BASE_URL: abra o site por esse endereço ou corrija a variável antes de continuar.`,
    });
  }
  return checks;
}

export function hasBlockingError(checks: EnvironmentCheck[]): boolean {
  return checks.some((check) => check.status === "error");
}
