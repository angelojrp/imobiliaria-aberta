import type { PropsWithChildren } from "@kitajs/html";

/** Campo oculto com o token CSRF; toda ação POST do painel e do acesso o exige. */
export function CsrfField({ token }: { token: string }): JSX.Element {
  return <input type="hidden" name="_csrf" value={token} />;
}

export type ActionButtonProps = { action: string; csrf: string; label: string };

/** Botão que envia um POST sem campos além do token CSRF. */
export function ActionButton({ action, csrf, label }: ActionButtonProps): JSX.Element {
  return (
    <form method="post" action={action} class="inline">
      <CsrfField token={csrf} />
      <button type="submit" safe>
        {label}
      </button>
    </form>
  );
}

/** Mensagem de retorno de uma ação. Textos fixos, nunca refletidos da URL. */
export function Notice({ message }: { message: string | undefined }): JSX.Element {
  if (!message) return "";
  return (
    <p role="status" safe>
      {message}
    </p>
  );
}

export function Section({ title, children }: PropsWithChildren<{ title: string }>): JSX.Element {
  return (
    <section>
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
