import type { FastifyRequest } from "fastify";
import { type Static, Type } from "typebox";
import { isSmtpPort, type SmtpPort, type SmtpSettings } from "../auth/email-settings.js";
import { type AppMailer, type EmailStatus, SmtpError } from "../auth/mailer.js";
import { CsrfField } from "../views/forms.js";
import { Icon } from "../views/icons.js";
import { Chip } from "../views/panel.js";

/**
 * Etapa "E-mail de envio" (issue #107), a mesma no painel (/painel/email) e no
 * instalador (/instalar/email): o dono informa o SMTP, o servidor manda um
 * e-mail de teste para ele e só então grava a configuração.
 */

/** Limites de cada campo. */
export const HOST_MAX = 253;
export const USER_MAX = 255;
export const PASSWORD_MAX = 500;
export const FROM_MAX = 255;

/** Nome de servidor: letras, números, hífen e ponto (ou um IPv4), sem esquema nem porta. */
const HOST_REGEX =
  /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const EMAIL_PART = "[^\\s@<>\"',;]+@[^\\s@<>\"',;]+\\.[^\\s@<>\"',;]{2,}";
/** Remetente: "painel@exemplo.com.br" ou "Nome <painel@exemplo.com.br>", sem quebra de linha. */
// O nome não aceita vírgula, ponto e vírgula nem @: o cliente de SMTP leria uma lista de endereços.
const FROM_REGEX = new RegExp(`^(?:${EMAIL_PART}|[^<>"\\r\\n,;@]{1,120} <${EMAIL_PART}>)$`);

export const EmailBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    host: Type.String({ maxLength: HOST_MAX }),
    port: Type.String({ maxLength: 5 }),
    user: Type.String({ maxLength: USER_MAX }),
    password: Type.Optional(Type.String({ maxLength: PASSWORD_MAX })),
    from: Type.String({ maxLength: FROM_MAX }),
  },
  { additionalProperties: false },
);
type EmailBodyValues = Static<typeof EmailBody>;

/** Valores do formulário para preencher de novo. Nunca leva a senha. */
export interface EmailFormValues {
  host?: string;
  port?: string;
  user?: string;
  from?: string;
}

export type EmailFormErrors = Partial<
  Record<"host" | "port" | "user" | "password" | "from", string>
>;

/** Mensagem fixa por campo. */
const FIELD_ERRORS: Required<EmailFormErrors> = {
  host: "Informe o servidor de envio, sem https:// nem porta (ex.: smtp.exemplo.com.br).",
  port: "Escolha a porta 465 (TLS) ou 587 (STARTTLS).",
  user: "Informe o usuário da caixa de e-mail.",
  password:
    "Informe a senha da caixa de e-mail. Ao trocar o servidor ou o usuário, digite a senha de novo.",
  from: "Informe o remetente: painel@exemplo.com.br ou Nome <painel@exemplo.com.br>.",
};

/** Mensagem fixa por falha do envio de teste; o código vem do nodemailer. */
export function smtpErrorMessage(code: string): string {
  switch (code) {
    case "EAUTH":
    case "ENOAUTH":
      return "O servidor recusou o usuário ou a senha. Confira os dois e tente de novo.";
    case "ETIMEDOUT":
      return "O servidor não respondeu a tempo. Confira o servidor e a porta.";
    case "EDNS":
      return "Servidor não encontrado. Confira o endereço do servidor de envio.";
    case "ETLS":
      return "A conexão segura falhou. Confira a porta: 465 usa TLS; 587, STARTTLS.";
    case "ECONNECTION":
    case "ESOCKET":
      return "Não foi possível conectar ao servidor. Confira o servidor e a porta.";
    case "EENVELOPE":
    case "EMESSAGE":
      return "O servidor recusou o remetente ou o destinatário. Confira o remetente.";
    default:
      return "O e-mail de teste não saiu. Confira os dados e tente de novo.";
  }
}

/** Valores digitados (sem a senha), para preencher o formulário de novo. */
export function typedEmailValues(body: unknown): EmailFormValues {
  const source = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const values: EmailFormValues = {};
  for (const key of ["host", "port", "user", "from"] as const) {
    const value = source[key];
    if (typeof value === "string") values[key] = value.slice(0, 255);
  }
  return values;
}

/** Valores gravados ou em uso, para o formulário. */
export function statusValues(status: EmailStatus): EmailFormValues {
  const settings = status.settings;
  if (!settings) return {};
  return {
    host: settings.host,
    port: String(settings.port),
    user: settings.user,
    from: settings.from,
  };
}

type Validation =
  | { ok: true; settings: SmtpSettings & { port: SmtpPort } }
  | { ok: false; errors: EmailFormErrors };

/**
 * Confere os campos. A senha é só de escrita: em branco, vale a senha já
 * gravada (se ainda abrir com o AUTH_SECRET atual), desde que o servidor e o
 * usuário sejam os mesmos.
 */
export function validateEmailForm(
  body: EmailBodyValues,
  storedPassword: (host: string, user: string) => string | null,
): Validation {
  const errors: EmailFormErrors = {};
  const host = body.host.trim().toLowerCase();
  const port = Number(body.port);
  const user = body.user.trim();
  const from = body.from.trim();
  const typed = body.password ?? "";
  const password = typed === "" ? storedPassword(host, user) : typed;
  if (!HOST_REGEX.test(host)) errors.host = FIELD_ERRORS.host;
  if (!/^\d+$/.test(body.port) || !isSmtpPort(port)) errors.port = FIELD_ERRORS.port;
  if (user === "" || /[\r\n]/.test(user)) errors.user = FIELD_ERRORS.user;
  if (!password || /[\r\n]/.test(password)) errors.password = FIELD_ERRORS.password;
  if (!FROM_REGEX.test(from)) errors.from = FIELD_ERRORS.from;
  if (Object.keys(errors).length > 0 || !password || !isSmtpPort(port)) {
    return { ok: false, errors };
  }
  return { ok: true, settings: { host, port, user, password, from } };
}

export type SubmitResult =
  | { ok: true }
  | { ok: false; status: number; error: string; errors?: EmailFormErrors };

/**
 * Trata o envio do formulário: confere os campos, manda o e-mail de teste ao
 * dono e, se ele sair, grava a configuração e passa a usá-la. O log registra a
 * troca com o servidor, a porta e quem trocou, nunca a senha.
 */
export async function submitEmailSettings({
  request,
  email,
  ownerEmail,
  ownerId,
  siteName,
}: {
  request: FastifyRequest;
  email: AppMailer;
  ownerEmail: string;
  ownerId: string;
  siteName: string;
}): Promise<SubmitResult> {
  if (email.source() === "hosting") {
    return {
      ok: false,
      status: 409,
      error: "O e-mail de envio está definido pela hospedagem e não pode ser mudado aqui.",
    };
  }
  if (request.validationError) {
    return { ok: false, status: 400, error: "Nada foi salvo. Confira os campos do formulário." };
  }
  const result = validateEmailForm(request.body as EmailBodyValues, (host, user) =>
    email.storedPassword(host, user),
  );
  if (!result.ok) {
    return {
      ok: false,
      status: 400,
      error: "Nada foi salvo. Corrija os campos indicados.",
      errors: result.errors,
    };
  }
  const { settings } = result;
  try {
    await email.sendWith(settings, {
      to: ownerEmail,
      subject: `E-mail de teste de ${siteName}`,
      text: [
        `Este é o e-mail de teste do painel de ${siteName}.`,
        "",
        "Se você recebeu esta mensagem, o e-mail de envio está funcionando: o link de acesso e a recuperação por e-mail já valem.",
      ].join("\n"),
    });
  } catch (error) {
    const code = error instanceof SmtpError ? error.code : "EUNKNOWN";
    const responseCode = error instanceof SmtpError ? error.responseCode : undefined;
    request.log.warn(
      { code, responseCode, host: settings.host, port: settings.port },
      "e-mail de envio: o e-mail de teste falhou",
    );
    return {
      ok: false,
      status: 422,
      error: `Nada foi salvo. ${smtpErrorMessage(code)}`,
    };
  }
  await email.save(settings);
  request.log.info(
    { host: settings.host, port: settings.port, by: ownerId },
    "e-mail de envio: configuração alterada pelo painel",
  );
  return { ok: true };
}

function FieldError({ message }: { message: string | undefined }): JSX.Element {
  if (!message) return "";
  return (
    <span class="field-error" role="alert" safe>
      {message}
    </span>
  );
}

/** Dados definidos pelas variáveis SMTP_* da hospedagem: só leitura. */
function HostingSettings({ status }: { status: EmailStatus }): JSX.Element {
  const values = statusValues(status);
  return (
    <div class="stack" data-email-source="hosting">
      <p>
        <Chip tone="ok" icon="check-circle">
          Definido pela hospedagem
        </Chip>
      </p>
      <p>
        O e-mail de envio vem das variáveis SMTP_* da hospedagem, que valem sobre esta tela. Para
        mudar, altere as variáveis no painel da hospedagem e reinicie a aplicação.
      </p>
      <dl class="dl">
        {[
          ["Servidor", values.host ?? ""],
          ["Porta", values.port ?? ""],
          ["Usuário", values.user ?? ""],
          ["Senha", "definida pela hospedagem"],
          ["Remetente", values.from ?? ""],
        ].map(([label, value]) => (
          <div>
            <dt safe>{label}</dt>
            <dd safe>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Conteúdo da etapa: situação, formulário e, no instalador, "Pular por
 * enquanto". A senha nunca volta ao HTML: o campo é só de escrita.
 */
export function EmailSettingsContent({
  status,
  csrf,
  action,
  ownerEmail,
  values,
  error,
  errors = {},
  skipHref,
}: {
  status: EmailStatus;
  csrf: string;
  action: string;
  ownerEmail: string;
  values: EmailFormValues;
  error?: string | undefined;
  errors?: EmailFormErrors | undefined;
  skipHref?: string;
}): JSX.Element {
  if (status.source === "hosting") return <HostingSettings status={status} />;
  const port = values.port === "465" ? "465" : "587";
  return (
    <div class="stack" data-email-source={status.source}>
      <p>
        {status.source === "panel" ? (
          <Chip tone="ok" icon="check-circle">
            Configurado
          </Chip>
        ) : (
          <Chip tone="warn" icon="alert">
            Não configurado
          </Chip>
        )}
      </p>
      <p>
        O site usa este e-mail para mandar o link de acesso ao painel e a recuperação por e-mail. Os
        dados ficam na área de e-mail da hospedagem ou do serviço de envio.
      </p>
      {status.passwordUnreadable ? (
        <div class="alert alert-warn" role="status" data-password-unreadable>
          <Icon name="alert" />
          <span>
            <b>Informe a senha de novo.</b> A senha gravada não pode mais ser lida porque o
            AUTH_SECRET mudou. Até lá, o site não envia e-mail.
          </span>
        </div>
      ) : (
        ""
      )}
      {error ? (
        <p class="alert alert-err" role="alert" safe>
          {error}
        </p>
      ) : (
        ""
      )}
      <form method="post" action={action} class="pn-form stack">
        <CsrfField token={csrf} />
        <p>
          <label>
            Servidor de envio (SMTP){" "}
            <input
              name="host"
              required
              maxlength={String(HOST_MAX)}
              autocomplete="off"
              placeholder="smtp.exemplo.com.br"
              value={values.host}
              aria-invalid={errors.host ? "true" : undefined}
            />
          </label>
          <FieldError message={errors.host} />
        </p>
        <p>
          <label>
            Porta{" "}
            <select name="port" aria-invalid={errors.port ? "true" : undefined}>
              <option value="465" selected={port === "465"}>
                465 (TLS)
              </option>
              <option value="587" selected={port === "587"}>
                587 (STARTTLS)
              </option>
            </select>
          </label>
          <FieldError message={errors.port} />
        </p>
        <p>
          <label>
            Usuário{" "}
            <input
              name="user"
              required
              maxlength={String(USER_MAX)}
              autocomplete="off"
              placeholder="painel@exemplo.com.br"
              value={values.user}
              aria-invalid={errors.user ? "true" : undefined}
            />
          </label>
          <FieldError message={errors.user} />
        </p>
        <p>
          <label>
            Senha{" "}
            {status.passwordSet ? (
              <Chip tone="ok" icon="check">
                senha definida
              </Chip>
            ) : (
              ""
            )}{" "}
            <input
              name="password"
              type="password"
              maxlength={String(PASSWORD_MAX)}
              autocomplete="new-password"
              required={!status.passwordSet}
              aria-invalid={errors.password ? "true" : undefined}
            />
          </label>
          <FieldError message={errors.password} />
          {status.passwordSet ? <small>Deixe em branco para manter a senha atual.</small> : ""}
        </p>
        <p>
          <label>
            Remetente{" "}
            <input
              name="from"
              required
              maxlength={String(FROM_MAX)}
              autocomplete="off"
              placeholder="Imobiliária Exemplo <painel@exemplo.com.br>"
              value={values.from}
              aria-invalid={errors.from ? "true" : undefined}
            />
          </label>
          <FieldError message={errors.from} />
        </p>
        <p class="small t2">
          Enviamos uma mensagem de teste para <b safe>{ownerEmail}</b>. A configuração só passa a
          valer depois que o e-mail de teste sai.
        </p>
        <div class="row">
          <button type="submit" class="btn btn-primary">
            <Icon name="mail" />
            Enviar e-mail de teste
          </button>
          {skipHref ? (
            <a class="btn btn-secondary" href={skipHref}>
              Pular por enquanto
            </a>
          ) : (
            ""
          )}
        </div>
      </form>
    </div>
  );
}
