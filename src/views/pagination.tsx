import { Icon } from "./icons.js";

/** Recorte de uma lista em páginas. `page` nunca passa da última. */
export interface PageSlice<T> {
  items: T[];
  page: number;
  pages: number;
  total: number;
}

export function pageSlice<T>(list: readonly T[], page: number, size: number): PageSlice<T> {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const current = Math.min(Math.max(1, page), pages);
  return {
    items: list.slice((current - 1) * size, current * size),
    page: current,
    pages,
    total: list.length,
  };
}

/**
 * Páginas por link, sem JavaScript: "Anterior", "Página 2 de 5" e "Próxima".
 * Com uma página só, não aparece. Os três lugares são fixos: nada muda de
 * posição entre a primeira página e a última.
 */
export function Pagination({
  page,
  pages,
  href,
  label,
}: {
  page: number;
  pages: number;
  /** Endereço de cada página, já com os filtros. */
  href: (page: number) => string;
  /** Nome da navegação para o leitor de tela, como "Páginas de imóveis". */
  label: string;
}): JSX.Element {
  if (pages < 2) return "";
  return (
    <nav class="pages" aria-label={label}>
      {page > 1 ? (
        <a class="btn btn-secondary pages-prev" href={href(page - 1)} rel="prev">
          <Icon name="chevron-left" />
          Anterior
        </a>
      ) : (
        ""
      )}
      <span class="pages-now t2 num">
        <span class="pages-word">Página </span>
        <span safe>{`${page} de ${pages}`}</span>
      </span>
      {page < pages ? (
        <a class="btn btn-secondary pages-next" href={href(page + 1)} rel="next">
          Próxima
          <Icon name="chevron-right" />
        </a>
      ) : (
        ""
      )}
    </nav>
  );
}
