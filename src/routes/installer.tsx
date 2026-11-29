import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyRequest } from "fastify";
import { type Static, Type } from "typebox";
import type { Auth } from "../auth/auth.js";
import { sendAccessLink } from "../auth/links.js";
import {
  AlreadyInstalledError,
  installCodeMatches,
  installOwner,
  isInstalled,
} from "../auth/users.js";
import type { Config } from "../config.js";
import type { Database } from "../db/client.js";
import {
  checkEnvironment,
  type EnvironmentCheck,
  hasBlockingError,
} from "../installer/environment.js";
import { COLOR_PATTERN, DEFAULT_COLOR, identityRows, type SiteSettings } from "../site/settings.js";
import { CsrfField } from "../views/forms.js";
import { Icon } from "../views/icons.js";
import { Layout } from "../views/layout.js";

const InstallBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    code: Type.String({ minLength: 1, maxLength: 200 }),
    name: Type.String({ minLength: 1, maxLength: 120, pattern: "\\S" }),
    email: Type.String({ format: "email", maxLength: 255 }),
    siteName: Type.String({ minLength: 1, maxLength: 120, pattern: "\\S" }),
    city: Type.String({ minLength: 1, maxLength: 120, pattern: "\\S" }),
    color: Type.String({ pattern: COLOR_PATTERN }),
  },
  { additionalProperties: false },
);

type InstallValues = Partial<Omit<Static<typeof InstallBody>, "_csrf" | "code">>;

/** Mensagem fixa por campo inválido; nada da requisição é refletido além dos valores digitados. */
const FIELD_ERRORS: Record<string, string> = {
  code: "Informe o código de instalação.",
  name: "Informe seu nome (até 120 caracteres).",
  email: "Informe um e-mail válido.",
  siteName: "Informe o nome comercial do site (até 120 caracteres).",
  city: "Informe a cidade de atuação (até 120 caracteres).",
  color: "Escolha uma cor no formato #rrggbb.",
};

function invalidField(request: FastifyRequest): string {
  const [first] = request.validationError?.validation ?? [];
  const params = (first?.params ?? {}) as { missingProperty?: string };
  const field = params.missingProperty ?? String(first?.instancePath ?? "").replace(/^\//, "");
  return FIELD_ERRORS[field] ?? "Confira os campos do formulário.";
}

/** Valores digitados, para preencher o formulário de novo depois de um erro. */
function typedValues(body: unknown): InstallValues {
  const source = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const values: InstallValues = {};
  for (const key of ["name", "email", "siteName", "city", "color"] as const) {
    const value = source[key];
    if (typeof value === "string") values[key] = value.slice(0, 255);
  }
  return values;
}

export interface InstallerOptions {
  db: Database;
  auth: Auth;
  site: SiteSettings;
  config: Config;
  /** As migrações falharam na inicialização (modo de manutenção). */
  migrationFailed?: boolean;
}

const STATUS_LABELS: Record<EnvironmentCheck["status"], string> = {
  ok: "OK",
  warning: "Atenção",
  error: "Corrigir",
};
/** Selo de cada estado: ícone e texto, nunca só cor. */
const STATUS_CHIPS: Record<EnvironmentCheck["status"], string> = {
  ok: "chip-ok",
  warning: "chip-warn",
  error: "chip-err",
};
const STATUS_ICONS: Record<EnvironmentCheck["status"], "check-circle" | "alert" | "x-circle"> = {
  ok: "check-circle",
  warning: "alert",
  error: "x-circle",
};

function EnvironmentChecks({ checks }: { checks: EnvironmentCheck[] }): JSX.Element {
  return (
    <section class="stack">
      <h2>1. Verificação do ambiente</h2>
      <ul class="checks">
        {checks.map((check) => (
          <li class={check.status} data-check={check.id} data-status={check.status}>
            <strong safe>{check.label}</strong>
            <span class={`chip ${STATUS_CHIPS[check.status]}`}>
              <Icon name={STATUS_ICONS[check.status]} size={16} />
              <span safe>{STATUS_LABELS[check.status]}</span>
            </span>
            <span class="small t2 check-msg" safe>
              {check.message}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function InstallForm({
  csrf,
  error,
  values = {},
}: {
  csrf: string;
  error?: string | undefined;
  values?: InstallValues;
}): JSX.Element {
  return (
    <section class="stack">
      <h2>2. Seus dados e os do site</h2>
      <form method="post" action="/instalar" class="stack">
        <CsrfField token={csrf} />
        {error ? (
          <p class="alert alert-err" role="alert" safe>
            {error}
          </p>
        ) : (
          ""
        )}
        <fieldset>
          <legend>Acesso de dono</legend>
          <p>
            <label>
              Código de instalação (o valor de INSTALL_CODE){" "}
              <input name="code" required maxlength="200" autocomplete="off" />
            </label>
          </p>
          <p>
            <label>
              Seu nome{" "}
              <input name="name" required maxlength="120" autocomplete="name" value={values.name} />
            </label>
          </p>
          <p>
            <label>
              Seu e-mail (recebe o link de acesso){" "}
              <input
                name="email"
                type="email"
                required
                maxlength="255"
                autocomplete="email"
                value={values.email}
              />
            </label>
          </p>
        </fieldset>
        <fieldset>
          <legend>Site</legend>
          <p>
            <label>
              Nome comercial{" "}
              <input
                name="siteName"
                required
                maxlength="120"
                placeholder="Imobiliária Exemplo"
                value={values.siteName}
              />
            </label>
          </p>
          <p>
            <label>
              Cidade de atuação{" "}
              <input
                name="city"
                required
                maxlength="120"
                autocomplete="address-level2"
                value={values.city}
              />
            </label>
          </p>
          <p>
            <label>
              Cor principal{" "}
              <input name="color" type="color" required value={values.color ?? DEFAULT_COLOR} />
            </label>
          </p>
          <p>Você poderá ajustar o nome, a cidade e a cor depois.</p>
        </fieldset>
        <button type="submit" class="btn btn-primary">
          Concluir instalação
        </button>
      </form>
    </section>
  );
}

/**
 * Instalador guiado: verifica o ambiente, exige o código INSTALL_CODE, cria o
 * primeiro dono com a identidade inicial do site e envia o link de primeiro
 * acesso. Fecha de vez depois que o dono é criado.
 */
export const installerRoutes: FastifyPluginAsyncTypebox<InstallerOptions> = async (
  app,
  { db, auth, site, config, migrationFailed = false },
) => {
  const page = async (body: JSX.Element, heading = "Instalação") => {
    const { name } = await site.identity().catch(() => ({ name: config.SITE_NAME }));
    return (
      <Layout title={`${heading} · ${name}`}>
        <main class="auth">
          <div class="box auth-card wide">
            <h1 safe>{heading}</h1>
            {body}
          </div>
        </main>
      </Layout>
    );
  };

  const closed = () =>
    page(
      <p>
        O acesso de dono já foi criado. <a href="/entrar">Entrar no painel</a> ·{" "}
        <a href="/">Ver o site</a>.
      </p>,
      "Instalação concluída",
    );

  /** O banco pode estar fora do ar: nesse caso as verificações dizem o que corrigir. */
  const installed = async () => {
    try {
      return await isInstalled(db);
    } catch {
      return false;
    }
  };

  const environment = (request: FastifyRequest) =>
    checkEnvironment({ db, config, requestHost: request.host, migrationFailed });

  const intro = (
    <p>
      Bem-vindo. Confira o ambiente da hospedagem e informe o código de instalação para criar o seu
      acesso de dono.
    </p>
  );

  const blocked = (checks: EnvironmentCheck[]) =>
    page(
      <>
        {intro}
        <EnvironmentChecks checks={checks} />
        <p>
          Corrija os itens marcados com <strong>Corrigir</strong> no painel da hospedagem, reinicie
          a aplicação e <a href="/instalar">verifique de novo</a>.
        </p>
      </>,
    );

  const form = (checks: EnvironmentCheck[], csrf: string, error?: string, values?: InstallValues) =>
    page(
      <>
        {intro}
        <EnvironmentChecks checks={checks} />
        <InstallForm csrf={csrf} error={error} values={values ?? {}} />
      </>,
    );

  // Limite folgado: cada visita antes da instalação consulta o banco e grava um arquivo de teste.
  app.get(
    "/instalar",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      reply.type("text/html; charset=utf-8").header("cache-control", "no-store");
      if (await installed()) return reply.code(404).send(await closed());
      const checks = await environment(request);
      if (hasBlockingError(checks)) return reply.code(503).send(await blocked(checks));
      return reply.send(await form(checks, reply.generateCsrf()));
    },
  );

  app.post(
    "/instalar",
    {
      schema: { body: InstallBody },
      attachValidation: true,
      preValidation: app.csrfProtection,
      config: { rateLimit: { max: 5, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      reply.type("text/html; charset=utf-8").header("cache-control", "no-store");
      if (await installed()) return reply.code(404).send(await closed());
      const checks = await environment(request);
      if (!config.INSTALL_CODE) return reply.code(403).send(await blocked(checks));
      if (hasBlockingError(checks)) return reply.code(503).send(await blocked(checks));
      const csrf = reply.generateCsrf();
      const values = typedValues(request.body);
      if (request.validationError) {
        const error = invalidField(request);
        return reply.code(400).send(await form(checks, csrf, error, values));
      }
      const body = request.body as Static<typeof InstallBody>;
      if (!installCodeMatches(config.INSTALL_CODE, body.code)) {
        request.log.warn("instalador: código de instalação incorreto");
        const error = "Código de instalação incorreto. Confira o valor de INSTALL_CODE.";
        return reply.code(403).send(await form(checks, csrf, error, values));
      }
      try {
        await installOwner(
          db,
          { name: body.name, email: body.email },
          identityRows({ name: body.siteName, city: body.city, color: body.color }),
        );
      } catch (error) {
        if (error instanceof AlreadyInstalledError) return reply.code(404).send(await closed());
        throw error;
      }
      request.log.info("instalador: dono criado");
      await sendAccessLink(auth, request, body.email);
      return reply.send(
        await page(
          <>
            <p>Pronto, o site está instalado.</p>
            <ol>
              <li>
                Enviamos um link de acesso para o e-mail informado. Ele vale por 15 minutos: abra-o
                neste aparelho para entrar no painel.
              </li>
              <li>No painel, abra Segurança e cadastre uma passkey para os próximos acessos.</li>
              <li>
                Se quiser, apague a variável INSTALL_CODE no painel da hospedagem: o instalador já
                está fechado.
              </li>
            </ol>
            <p>
              <a href="/">Ver o site</a>
            </p>
          </>,
          "Instalação concluída",
        ),
      );
    },
  );
};
