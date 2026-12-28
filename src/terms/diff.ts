/**
 * Comparação de dois textos de um termo (#484), palavra por palavra. Sem
 * dependência: o maior trecho em comum, por programação dinâmica.
 */

export interface DiffPart {
  kind: "same" | "removed" | "added";
  text: string;
}

/** Teto da tabela da comparação: acima dele, compara por linhas e, ainda assim, o bloco inteiro. */
const MAX_CELLS = 4_000_000;

const words = (text: string) => text.match(/\S+\s*|\s+/g) ?? [];
const lines = (text: string) => text.match(/[^\n]*\n+|[^\n]+/g) ?? [];

function compare(a: string[], b: string[]): DiffPart[] | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end++;
  }
  const left = a.slice(start, a.length - end);
  const right = b.slice(start, b.length - end);
  const width = right.length + 1;
  if ((left.length + 1) * width > MAX_CELLS) return null;
  // common[i * width + j]: tamanho do trecho em comum de left[i..] com right[j..].
  const common = new Uint16Array((left.length + 1) * width);
  const at = (i: number, j: number) => common[i * width + j] ?? 0;
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      common[i * width + j] =
        left[i] === right[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }

  const parts: DiffPart[] = [];
  let removed = "";
  let added = "";
  const flush = () => {
    if (removed) parts.push({ kind: "removed", text: removed });
    if (added) parts.push({ kind: "added", text: added });
    removed = "";
    added = "";
  };
  const same = (text: string) => {
    if (!text) return;
    flush();
    const last = parts.at(-1);
    if (last?.kind === "same") last.text += text;
    else parts.push({ kind: "same", text });
  };
  same(a.slice(0, start).join(""));
  let i = 0;
  let j = 0;
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      same(left[i] ?? "");
      i++;
      j++;
    } else if (j >= right.length || (i < left.length && at(i + 1, j) >= at(i, j + 1))) {
      removed += left[i++] ?? "";
    } else {
      added += right[j++] ?? "";
    }
  }
  same(a.slice(a.length - end).join(""));
  flush();
  return parts;
}

/** Trechos de `before` e `after`, na ordem: iguais, só no primeiro ou só no segundo. */
export function diffText(before: string, after: string): DiffPart[] {
  return (
    compare(words(before), words(after)) ??
    compare(lines(before), lines(after)) ?? [
      { kind: "removed", text: before },
      { kind: "added", text: after },
    ]
  );
}
