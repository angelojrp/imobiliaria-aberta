import { SEARCH_TERM_MAX } from "../auth/search-term.js";
import { CsrfField } from "./forms.js";
import { Icon } from "./icons.js";

/**
 * Busca do painel por dados de cliente: envia por POST, para o termo não ficar
 * no endereço da página (src/auth/search-term.ts).
 */
export function PrivateSearch({
  base,
  csrf,
  value,
  name,
  fields,
  found,
}: {
  /** Endereço da lista; a busca vai para `${base}/busca` e "Limpar busca" volta a ele. */
  base: string;
  csrf: string;
  value: string;
  /** O que se busca, para o leitor de tela: "Buscar contatos". */
  name: string;
  /** Campos em que a busca procura: "Nome ou telefone". */
  fields: string;
  /** Resultado da busca: "3 contatos encontrados". */
  found: string;
}): JSX.Element {
  return (
    <>
      <form method="post" action={`${base}/busca`} aria-label={name} class="list-search">
        <CsrfField token={csrf} />
        <input
          type="search"
          name="termo"
          value={value}
          maxlength={SEARCH_TERM_MAX}
          autocomplete="off"
          aria-label={fields}
          placeholder={fields}
        />
        <button type="submit" class="btn btn-secondary">
          <Icon name="search" />
          Buscar
        </button>
      </form>
      {value ? (
        <p class="t2">
          <span role="status" safe>
            {found}
          </span>
          {" · "}
          <a href={base}>Limpar busca</a>
        </p>
      ) : (
        ""
      )}
    </>
  );
}
