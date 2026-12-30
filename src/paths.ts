import { realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Raiz do projeto, válida em src/ (tsx) e em dist/ (build). A hospedagem a recria a cada deploy. */
export const APP_ROOT = fileURLToPath(new URL("..", import.meta.url));

/**
 * Caminho real, com links simbólicos resolvidos. Para um caminho que ainda não
 * existe, resolve o ancestral existente mais próximo e junta o resto: a pasta
 * criada depois fica onde o link aponta.
 */
export async function canonicalPath(path: string): Promise<string> {
  const absolute = resolve(path);
  const pending: string[] = [];
  let current = absolute;
  for (;;) {
    try {
      return join(await realpath(current), ...pending.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return absolute;
      pending.push(basename(current));
      current = parent;
    }
  }
}

/** `child` é `parent` ou fica dentro dele. Compara só o texto: passe caminhos já resolvidos. */
export function isInside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}
