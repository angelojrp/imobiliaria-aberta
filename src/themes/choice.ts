import type { ThemeCatalog } from "./reader.js";

/** Tema escolhido que o site não pode usar: o nome e o motivo, para o dono (ADR-030 §5). */
export interface ThemeProblemNotice {
  id: string;
  title: string;
  text: string;
}

/** Por que o tema escolhido não está em uso; null quando está, ou sem escolha. */
export function chosenThemeProblem(
  id: string | undefined,
  { themes, refused, external }: ThemeCatalog,
): ThemeProblemNotice | null {
  if (id === undefined || themes.some((theme) => theme.sheet.id === id)) return null;
  const found = refused.find((theme) => theme.id === id);
  const reason = found
    ? "não passou na conferência."
    : external.status === "unusable"
      ? "não foi encontrado, porque a pasta dos temas de fora não pode ser usada."
      : "não foi encontrado na pasta dos temas.";
  return {
    id,
    title: `O tema ${found?.name ?? id} não está em uso`,
    text: `Ele ${reason} O site está no Reto, o visual padrão, e volta ao tema escolhido quando o problema for resolvido.`,
  };
}
