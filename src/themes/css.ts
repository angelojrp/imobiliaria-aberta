/**
 * Conferência do theme.css (ADR-030 §7): o CSS só pode buscar arquivos do próprio
 * tema. Lê os tokens como o navegador (CSS Syntax 3), porque um escape (`\75rl(`) ou um
 * comentário esconde uma busca de uma procura por texto. Na dúvida, recusa.
 */

const HEX = /^[0-9A-Fa-f]$/;
const SPACE = /^[ \t\n]$/;
/** Início de nome: letra, sublinhado ou qualquer caractere fora do ASCII. */
const NAME_START = /^[A-Za-z_\u0080-\u{10ffff}]$/u;
const NAME = /^[-\w\u0080-\u{10ffff}]$/u;

/** Funções que buscam um endereço escrito como texto ou vindo de uma variável. */
const FETCH_FUNCTIONS = /^(?:src|image|(?:-[a-z]+-)?image-set)$/;

class InvalidCss extends Error {}

export interface CssCheck {
  /** Arquivos do tema que o CSS pode usar em url(): imagens e fontes. */
  files: ReadonlySet<string>;
}

/** Problemas de um CSS, com a linha; vazio quando ele só usa arquivos do tema. */
export function cssProblems(source: string, { files }: CssCheck): string[] {
  const problems: string[] = [];
  // Mesma preparação do navegador, para as linhas e os escapes serem os mesmos.
  const chars = Array.from(source.replace(/\r\n?|\f/g, "\n").replaceAll("\0", "\ufffd"));
  let pos = 0;
  let counted = 0;
  let lineNumber = 1;

  const peek = (offset = 0) => chars[pos + offset] ?? "";
  const line = () => {
    for (; counted < pos; counted++) if (chars[counted] === "\n") lineNumber++;
    return lineNumber;
  };
  const report = (message: string) => problems.push(`Linha ${line()}: ${message}`);
  const fail = (message: string): never => {
    throw new InvalidCss(`Linha ${line()}: ${message}`);
  };
  const startsWith = (text: string) => [...text].every((char, i) => peek(i) === char);
  const isEscape = (offset = 0) => peek(offset) === "\\" && !["", "\n"].includes(peek(offset + 1));
  const skipSpace = () => {
    while (SPACE.test(peek())) pos++;
  };

  const startsName = () => {
    if (peek() === "-") return peek(1) === "-" || NAME_START.test(peek(1)) || isEscape(1);
    return NAME_START.test(peek()) || isEscape();
  };

  /** Escape a partir da barra: até 6 dígitos hexadecimais e um espaço, ou um caractere. */
  const readEscape = (): string => {
    pos++;
    if (!HEX.test(peek())) return chars[pos++] ?? "";
    let hex = "";
    while (hex.length < 6 && HEX.test(peek())) hex += chars[pos++];
    if (SPACE.test(peek())) pos++;
    const code = Number.parseInt(hex, 16);
    const invalid = code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff);
    return invalid ? "\ufffd" : String.fromCodePoint(code);
  };

  const readName = (): string => {
    let name = "";
    for (;;) {
      if (isEscape()) name += readEscape();
      else if (NAME.test(peek())) name += chars[pos++];
      else return name.toLowerCase();
    }
  };

  const readString = (): string => {
    const quote = chars[pos++];
    let text = "";
    for (;;) {
      const char = peek();
      if (char === "" || char === "\n") fail("texto entre aspas sem fechamento.");
      if (char === quote) {
        pos++;
        return text;
      }
      if (char !== "\\") {
        text += char;
        pos++;
      } else if (peek(1) === "\n") pos += 2;
      else if (isEscape()) text += readEscape();
      else pos++;
    }
  };

  /** Endereço de url(), depois do parêntese, com ou sem aspas. */
  const readUrl = (): string => {
    skipSpace();
    let url = "";
    if (peek() === '"' || peek() === "'") {
      url = readString();
    } else {
      while (peek() !== ")" && !SPACE.test(peek())) {
        if (isEscape()) url += readEscape();
        else if (/^["'(\\\p{Cc}]?$/u.test(peek())) fail("url() fora do formato.");
        else url += chars[pos++];
      }
    }
    skipSpace();
    if (peek() !== ")") fail("url() fora do formato.");
    pos++;
    return url;
  };

  try {
    while (pos < chars.length) {
      if (startsWith("/*")) {
        pos += 2;
        while (!startsWith("*/")) {
          if (pos >= chars.length) fail("comentário sem fechamento.");
          pos++;
        }
        pos += 2;
      } else if (startsWith("<!--")) {
        // Marcas de comentário do HTML são tokens próprios: não emendam no nome seguinte.
        pos += 4;
      } else if (startsWith("-->")) {
        pos += 3;
      } else if (peek() === '"' || peek() === "'") {
        readString();
      } else if (peek() === "@") {
        pos++;
        if (startsName() && readName() === "import") {
          report("@import não é aceito. Junte tudo no theme.css.");
        }
      } else if (startsName()) {
        const name = readName();
        if (peek() !== "(") continue;
        pos++;
        if (name === "url") {
          const url = readUrl();
          if (!files.has(url.replace(/^\.\//, ""))) report(urlMessage(url));
        } else if (FETCH_FUNCTIONS.test(name)) {
          report(`${name}() não é aceita. Use url() com um arquivo do tema.`);
        } else if (/[^\p{ASCII}]/u.test(name)) {
          // Os navegadores não concordam sobre quais caracteres entram num nome.
          report("nome de função com acento ou símbolo não é aceito.");
        }
      } else {
        pos++;
      }
    }
  } catch (error) {
    if (!(error instanceof InvalidCss)) throw error;
    problems.push(error.message);
  }
  return problems;
}

function urlMessage(url: string): string {
  const shown = url.length > 80 ? `${url.slice(0, 80)}...` : url;
  return /^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(url.trim())
    ? `endereço fora do tema não é aceito: ${shown}`
    : `o arquivo não está entre as fontes e imagens do tema: ${shown || "(vazio)"}`;
}
