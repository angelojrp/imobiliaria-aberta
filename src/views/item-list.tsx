import { Icon } from "./icons.js";

/** Item de uma lista de ajustes: a linha inteira é o link para a página dele. */
export interface ListItem {
  id: string;
  href: string;
  name: string;
  detail: string;
}

/** Âncora do item na lista, para voltar a ele depois de salvar. */
export const itemAnchor = (id: string) => `item-${id}`;

/**
 * Lista de itens com página própria (#274): uma linha por item, em duas colunas
 * no computador. `saved` marca o item que acabou de ser salvo.
 */
export function ItemList({
  items,
  saved,
}: {
  items: readonly ListItem[];
  saved?: string | undefined;
}): JSX.Element {
  return (
    <ul class="box item-list">
      {items.map((item) => (
        <li id={itemAnchor(item.id)} class={item.id === saved ? "is-saved" : undefined}>
          <a href={item.href}>
            <span class="item-name" safe>
              {item.name}
            </span>
            <span class="item-detail" safe>
              {item.detail}
            </span>
            {item.id === saved ? (
              <span class="item-saved">
                <Icon name="check" size={18} />
                Salvo
              </span>
            ) : (
              <Icon name="chevron-right" size={18} />
            )}
          </a>
        </li>
      ))}
    </ul>
  );
}
