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

/** Mensagem de retorno de uma ação. Textos fixos, nunca refletidos da URL. */
export function Notice({ message }: { message: string | undefined }): JSX.Element {
  if (!message) return "";
  return (
    <div class="alert alert-ok" role="status">
      <Icon name="check-circle" />
      <span safe>{message}</span>
    </div>
  );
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
