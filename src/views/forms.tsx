import type { PropsWithChildren } from "@kitajs/html";
import { Icon } from "./icons.js";

/** Campo oculto com o token CSRF; toda ação POST do painel e do acesso o exige. */
export function CsrfField({ token }: { token: string }): JSX.Element {
  return <input type="hidden" name="_csrf" value={token} />;
}

export type ActionButtonProps = {
  action: string;
  csrf: string;
  label: string;
  /** Estilo do botão (padrão: secundário). */
  variant?: "primary" | "secondary" | "ghost";
  /** Rótulo acessível, quando o texto visível não basta (ex.: "Subir a foto 3"). */
  ariaLabel?: string;
};

/** Botão que envia um POST sem campos além do token CSRF. */
export function ActionButton({
  action,
  csrf,
  label,
  variant = "secondary",
  ariaLabel,
}: ActionButtonProps): JSX.Element {
  return (
    <form method="post" action={action} class="inline">
      <CsrfField token={csrf} />
      <button type="submit" class={`btn btn-${variant} btn-sm`} aria-label={ariaLabel} safe>
        {label}
      </button>
    </form>
  );
}

/** Tom do aviso: deu certo, deu certo em parte (ou nada mudou), não deu certo. */
export type NoticeTone = "ok" | "warn" | "err";
export type NoticeMessage = { tone: NoticeTone; text: string };

export const ok = (text: string): NoticeMessage => ({ tone: "ok", text });
export const warn = (text: string): NoticeMessage => ({ tone: "warn", text });
export const err = (text: string): NoticeMessage => ({ tone: "err", text });

/** Avisos comuns de formulário recusado. */
export const FORM_ERROR = err("Confira os campos destacados.");
export const INVALID_FORM = err(
  "Não foi possível ler o formulário. Confira os dados e tente de novo.",
);

export const NOT_SAVED = err("Nada foi salvo. Confira os dados e envie de novo.");
export const NOT_SAVED_FIELDS = err("Nada foi salvo. Corrija os campos indicados.");

/** Aviso do código que veio em `?aviso=`; código desconhecido não mostra nada. */
export function noticeFor(
  notices: Record<string, NoticeMessage>,
  code: string | undefined,
): NoticeMessage | undefined {
  return code && Object.hasOwn(notices, code) ? notices[code] : undefined;
}

const NOTICE_ICONS = { ok: "check-circle", warn: "alert", err: "x-circle" } as const;

/**
 * Aviso de uma ação, no tom que ela teve (#274): erro nunca sai em verde.
 * Textos fixos, nunca refletidos da URL.
 */
export function Notice({ notice }: { notice: NoticeMessage | undefined }): JSX.Element {
  if (!notice) return "";
  return (
    <div class={`alert alert-${notice.tone}`} role={notice.tone === "err" ? "alert" : "status"}>
      <Icon name={NOTICE_ICONS[notice.tone]} />
      <span safe>{notice.text}</span>
    </div>
  );
}

/** Leva ao primeiro campo com erro; use nas páginas públicas que reabrem um formulário. */
export const ERRORS_SCRIPT = "/assets/erros.js";

/** Mensagem de um campo recusado; ligue-a ao campo com `invalidAttrs`. */
export function FieldError({
  id,
  message,
}: {
  id: string;
  message: string | undefined;
}): JSX.Element {
  if (!message) return "";
  return (
    <span class="err-msg" id={id}>
      <Icon name="alert" size={18} />
      <span safe>{message}</span>
    </span>
  );
}

/** Atributos do campo recusado: assets/erros.js leva o foco ao primeiro deles. */
export function invalidAttrs(errorId: string, message: string | undefined) {
  return message ? { "aria-invalid": "true" as const, "aria-describedby": errorId } : {};
}

export function Section({
  title,
  id,
  children,
}: PropsWithChildren<{ title: string; id?: string }>): JSX.Element {
  return (
    <section class="box pn-sec" id={id}>
      <h2 safe>{title}</h2>
      {children}
    </section>
  );
}

const dateFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

/** Data no horário de Brasília. */
export function formatDate(date: Date | null | undefined): string {
  return date ? dateFormat.format(date) : "—";
}
