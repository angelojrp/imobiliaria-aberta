import type { FastifyRequest } from "fastify";
import { type Static, Type } from "typebox";
import { isSmtpPort, type SmtpPort, type SmtpSettings } from "../auth/email-settings.js";
import { type AppMailer, type EmailStatus, SmtpError } from "../auth/mailer.js";
import { CsrfField, FieldError, invalidAttrs } from "../views/forms.js";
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
export const EMAIL_MAX = 254;
export const SENDER_NAME_MAX = 120;

/** Nome de servidor: letras, números, hífen e ponto (ou um IPv4), sem esquema nem porta. */
const HOST_REGEX =
  /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const EMAIL_REGEX = /^[^\s@<>()"',;:\\]+@[^\s@<>()"',;:\\]+\.[^\s@<>()"',;:\\]{2,}$/;
// O nome não aceita vírgula, ponto e vírgula, dois-pontos nem @: o cliente de
// SMTP leria uma lista de endereços. Nem quebra de linha, que criaria um cabeçalho.
const SENDER_NAME_FORBIDDEN = /[\p{Cc}<>()"\\,;:@]/u;

/** Servidor sugerido pelo domínio do e-mail: `smtp.` mais o domínio. */
const suggestedHost = (email: string) => `smtp.${email.slice(email.lastIndexOf("@") + 1)}`;

/** Nome do site pronto para o remetente, sem os caracteres que ele não aceita. */
const siteSenderName = (siteName: string) =>
  siteName
    .replace(new RegExp(SENDER_NAME_FORBIDDEN, "gu"), " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SENDER_NAME_MAX);

/** Separa "Nome <painel@exemplo.com.br>" em nome e e-mail. */
function parseFrom(from: string): { name: string; email: string } {
  const match = /^(.*?)\s*<([^<>]+)>$/.exec(from);
  return match ? { name: match[1] ?? "", email: match[2] ?? "" } : { name: "", email: from };
}

export const EmailBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    email: Type.String({ maxLength: EMAIL_MAX }),
    password: Type.Optional(Type.String({ maxLength: PASSWORD_MAX })),
    // "Avançado": em branco, saem do e-mail e do nome do site.
    host: Type.Optional(Type.String({ maxLength: HOST_MAX })),
    port: Type.Optional(Type.String({ maxLength: 5 })),
    user: Type.Optional(Type.String({ maxLength: USER_MAX })),
    senderName: Type.Optional(Type.String({ maxLength: SENDER_NAME_MAX })),
  },
  { additionalProperties: false },
);
type EmailBodyValues = Static<typeof EmailBody>;

/** Valores do formulário para preencher de novo. Nunca leva a senha. */
export interface EmailFormValues {
  email?: string;
  host?: string;
  port?: string;
  user?: string;
  senderName?: string;
}

export type EmailFormErrors = Partial<
  Record<"email" | "password" | "host" | "port" | "user" | "senderName", string>
>;

/** Mensagem fixa por campo. */
const FIELD_ERRORS: Required<EmailFormErrors> = {
  email: "Informe o e-mail completo (ex.: painel@exemplo.com.br).",
  password:
    "Informe a senha da caixa de e-mail. Ao trocar o e-mail, o servidor ou o usuário, digite a senha de novo.",
  host: "Informe o servidor de envio, sem https:// nem porta (ex.: smtp.exemplo.com.br).",
  port: "Escolha a porta 465 ou 587.",
  user: "Informe o usuário em uma linha só.",
  senderName: "Use um nome sem parênteses, aspas, vírgula, dois-pontos ou @.",
};

/** Mensagem fixa por falha do envio de teste; o código vem do nodemailer. */
export function smtpErrorMessage(code: string): string {
  switch (code) {
    case "EAUTH":
    case "ENOAUTH":
      return "O servidor recusou o usuário ou a senha. Confira o e-mail e a senha e tente de novo.";
    case "ETIMEDOUT":
      return "O servidor não respondeu a tempo. Confira o servidor e a porta, em Avançado.";
    case "EDNS":
      return "Servidor não encontrado. Informe o servidor do seu serviço de e-mail, em Avançado.";
    case "ETLS":
      return "A conexão segura falhou. Tente a outra porta, em Avançado.";
    case "ECONNECTION":
    case "ESOCKET":
      return "Não foi possível conectar ao servidor. Confira o servidor e a porta, em Avançado.";
    case "EENVELOPE":
    case "EMESSAGE":
      return "O servidor recusou o remetente ou o destinatário. Confira o e-mail de envio.";
    default:
      return "O e-mail de teste não saiu. Confira os dados e tente de novo.";
  }
}

/** Valores digitados (sem a senha), para preencher o formulário de novo. */
export function typedEmailValues(body: unknown): EmailFormValues {
  const source = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const values: EmailFormValues = {};
  for (const key of ["email", "host", "port", "user", "senderName"] as const) {
    const value = source[key];
    if (typeof value === "string") values[key] = value.slice(0, 255);
  }
  return values;
}

/**
 * Valores gravados, para o formulário. O que sai do e-mail ou do nome do site
 * volta em branco: assim, trocar só o e-mail troca também o servidor e o usuário.
 */
export function statusValues(status: EmailStatus, siteName: string): EmailFormValues {
  const settings = status.settings;
  if (!settings) return {};
  const { name, email } = parseFrom(settings.from);
  return {
    email,
    host: settings.host === suggestedHost(email).toLowerCase() ? "" : settings.host,
    port: String(settings.port),
    user: settings.user === email ? "" : settings.user,
    senderName: name === siteSenderName(siteName) ? "" : name,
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
  siteName: string,
  storedPassword: (host: string, user: string) => string | null,
): Validation {
  const errors: EmailFormErrors = {};
  const email = body.email.trim();
  if (!EMAIL_REGEX.test(email)) return { ok: false, errors: { email: FIELD_ERRORS.email } };
  const host = (body.host?.trim() || suggestedHost(email)).toLowerCase();
  const port = Number(body.port || "587");
  const user = body.user?.trim() || email;
  const senderName = body.senderName?.trim() || siteSenderName(siteName);
  const typed = body.password ?? "";
  const password = typed === "" ? storedPassword(host, user) : typed;
  if (!HOST_REGEX.test(host)) errors.host = FIELD_ERRORS.host;
  if (!isSmtpPort(port)) errors.port = FIELD_ERRORS.port;
  if (/[\r\n]/.test(user)) errors.user = FIELD_ERRORS.user;
  if (SENDER_NAME_FORBIDDEN.test(senderName)) errors.senderName = FIELD_ERRORS.senderName;
  if (!password || /[\r\n]/.test(password)) errors.password = FIELD_ERRORS.password;
  if (Object.keys(errors).length > 0 || !password || !isSmtpPort(port)) {
    return { ok: false, errors };
  }
  const from = senderName ? `${senderName} <${email}>` : email;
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
  const result = validateEmailForm(request.body as EmailBodyValues, siteName, (host, user) =>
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
        "Se você recebeu esta mensagem, o e-mail de envio está funcionando.",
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
      error: `Nada foi salvo. ${smtpErrorMessage(code)} Tentamos ${settings.host}, porta ${settings.port}.`,
    };
  }
  await email.save(settings);
  request.log.info(
    { host: settings.host, port: settings.port, by: ownerId },
    "e-mail de envio: configuração alterada pelo painel",
  );
  return { ok: true };
}

/** Dados definidos pelas variáveis SMTP_* da hospedagem: só leitura. */
function HostingSettings({ status }: { status: EmailStatus }): JSX.Element {
  const { settings } = status;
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
          ["Servidor", settings?.host ?? ""],
          ["Porta", String(settings?.port ?? "")],
          ["Usuário", settings?.user ?? ""],
          ["Senha", "definida pela hospedagem"],
          ["Remetente", settings?.from ?? ""],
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
  siteName,
  values,
  error,
  errors = {},
  skipHref,
}: {
  status: EmailStatus;
  csrf: string;
  action: string;
  ownerEmail: string;
  siteName: string;
  values: EmailFormValues;
  error?: string | undefined;
  errors?: EmailFormErrors | undefined;
  skipHref?: string;
}): JSX.Element {
  if (status.source === "hosting") return <HostingSettings status={status} />;
  const { settings } = status;
  const port = values.port === "465" ? "465" : "587";
  const failed = error !== undefined && !errors.email && !errors.password;
  const advancedOpen = failed || Boolean(values.host || values.user || values.senderName);
  return (
    <div class="stack" data-email-source={status.source}>
      <div class="row">
        {status.source === "panel" ? (
          <>
            <Chip tone="ok" icon="check-circle">
              Configurado
            </Chip>
            <span class="small t2 email-server" safe>
              {`Envia por ${settings?.host ?? ""}, porta ${settings?.port ?? ""}`}
            </span>
          </>
        ) : (
          <Chip tone="warn" icon="alert">
            Não configurado
          </Chip>
        )}
      </div>
      {status.source === "panel" ? (
        ""
      ) : (
        <div>
          <p>Sem o e-mail de envio:</p>
          <ul class="email-without">
            <li>o cliente não recebe a confirmação do pedido, o convite da visita nem alertas;</li>
            <li>o corretor não recebe o aviso de pedido novo nem o resumo da semana;</li>
            <li>ninguém entra no painel pelo link por e-mail, e o convite não sai.</li>
          </ul>
        </div>
      )}
      {status.passwordUnreadable ? (
        <div class="alert alert-warn" role="status" data-password-unreadable>
          <Icon name="alert" />
          <span>
            <b>Informe a senha de novo.</b> A senha gravada não pode mais ser lida porque a chave
            secreta do site (AUTH_SECRET) mudou. Até lá, o site não envia e-mail.
          </span>
        </div>
      ) : (
        ""
      )}
      {error ? (
        <div class="alert alert-err" role="alert">
          <Icon name="x-circle" />
          <span safe>{error}</span>
        </div>
      ) : (
        ""
      )}
      <form method="post" action={action} class="pn-form stack">
        <CsrfField token={csrf} />
        <div class="form-grid two">
          <label class="field">
            <span class="label">E-mail que envia</span>
            <input
              class="input"
              name="email"
              type="email"
              required
              maxlength={String(EMAIL_MAX)}
              autocomplete="off"
              placeholder="painel@exemplo.com.br"
              value={values.email}
              {...invalidAttrs("erro-email", errors.email)}
            />
            <FieldError id="erro-email" message={errors.email} />
          </label>
          <label class="field">
            <span class="label">Senha desse e-mail</span>
            <input
              class="input"
              name="password"
              type="password"
              maxlength={String(PASSWORD_MAX)}
              autocomplete="new-password"
              required={!status.passwordSet}
              {...invalidAttrs("erro-senha", errors.password)}
            />
            <FieldError id="erro-senha" message={errors.password} />
            <span class="hint">
              {status.passwordSet
                ? "Já há uma senha definida. Em branco, ela continua."
                : "Com verificação em duas etapas, crie uma senha de aplicativo no seu serviço de e-mail."}
            </span>
          </label>
        </div>
        <details class="fold" open={advancedOpen}>
          <summary>Avançado</summary>
          <div class="stack">
            <p class="small t2">
              Em branco, o site usa "smtp." mais o domínio do e-mail, o próprio e-mail como usuário
              e o nome do site como remetente.
            </p>
            <div class="form-grid two">
              <label class="field">
                <span class="label">Servidor de envio (SMTP)</span>
                <input
                  class="input"
                  name="host"
                  maxlength={String(HOST_MAX)}
                  autocomplete="off"
                  autocapitalize="none"
                  placeholder="smtp.exemplo.com.br"
                  value={values.host}
                  {...invalidAttrs("erro-servidor", errors.host)}
                />
                <FieldError id="erro-servidor" message={errors.host} />
              </label>
              <label class="field">
                <span class="label">Porta</span>
                <select class="select" name="port" {...invalidAttrs("erro-porta", errors.port)}>
                  <option value="587" selected={port === "587"}>
                    587 (mais comum)
                  </option>
                  <option value="465" selected={port === "465"}>
                    465
                  </option>
                </select>
                <FieldError id="erro-porta" message={errors.port} />
              </label>
              <label class="field">
                <span class="label">Usuário</span>
                <input
                  class="input"
                  name="user"
                  maxlength={String(USER_MAX)}
                  autocomplete="off"
                  autocapitalize="none"
                  placeholder="painel@exemplo.com.br"
                  value={values.user}
                  {...invalidAttrs("erro-usuario", errors.user)}
                />
                <FieldError id="erro-usuario" message={errors.user} />
              </label>
              <label class="field">
                <span class="label">Nome do remetente</span>
                <input
                  class="input"
                  name="senderName"
                  maxlength={String(SENDER_NAME_MAX)}
                  autocomplete="off"
                  placeholder={siteName}
                  value={values.senderName}
                  {...invalidAttrs("erro-remetente", errors.senderName)}
                />
                <FieldError id="erro-remetente" message={errors.senderName} />
              </label>
            </div>
          </div>
        </details>
        <p class="small t2 email-test">
          Vai uma mensagem de teste para <b safe>{ownerEmail}</b>. Só salvamos se ela sair.
        </p>
        <div class="row">
          <button type="submit" class="btn btn-primary">
            <Icon name="mail" />
            Testar e salvar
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
