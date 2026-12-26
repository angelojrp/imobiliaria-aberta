import { escapeHtml } from "@kitajs/html";

/**
 * Marcação limitada da página /privacidade (#482, ADR-011, emenda da #481 §2):
 *
 * - `## Título {#ancora}` abre uma seção; a âncora é opcional;
 * - linhas com "- " formam uma lista;
 * - `**negrito**` e `[texto](destino)`;
 * - `{campo}` é preenchido pelo sistema; `{contatos}` ocupa uma linha própria;
 * - uma linha em branco separa os parágrafos.
 *
 * Não há HTML livre: o texto e o valor dos campos são escapados, e os campos
 * entram depois da marcação, para o nome do site nunca virar link nem negrito.
 */

/** Destino sem espaço, parênteses, sinais de HTML nem campos. */
const LINK = /\[([^[\]\n]{1,200})\]\(([^\s(){}<>"]{1,2000})\)/g;
/** Qualquer começo de link, para a conferência apontar também o destino recusado. */
const ANY_LINK = /\[[^[\]\n]{1,200}\]\(([^\n)]*)/g;
const HEADING = /^##[ \t]+(.+?)(?:[ \t]+\{#([a-z][a-z0-9-]{0,40})\})?$/;
const ITEM = /^-[ \t]+(.*)$/;
const CONTACTS = "{contatos}";

/** Destinos de todos os links do texto, na ordem. */
export function pageLinks(text: string): string[] {
  return [...text.matchAll(ANY_LINK)].map((match) => match[1] ?? "");
}

/** Destino aceito: https sem usuário e senha, mailto, página do próprio site ou âncora. */
export function safePageLink(href: string): string | null {
  if (/[\s(){}<>"\\]/.test(href)) return null;
  if (/^#[a-z][a-z0-9-]*$/.test(href)) return href;
  if (/^\/(?!\/)/.test(href)) return href;
  if (/^mailto:[^@?&]+@[^@?&]+$/.test(href)) return href;
  try {
    const url = new URL(href);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** Seções do texto: a âncora (null sem ela) e o texto, do título ao título seguinte. */
function pageSections(text: string): { anchor: string | null; text: string }[] {
  const sections: { anchor: string | null; lines: string[] }[] = [];
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const heading = HEADING.exec(line.trim());
    if (heading) sections.push({ anchor: heading[2] ?? null, lines: [line] });
    else sections.at(-1)?.lines.push(line);
  }
  return sections.map(({ anchor, lines }) => ({ anchor, text: lines.join("\n").trim() }));
}

/**
 * Texto do dono com as seções que o projeto acrescentou depois (ADR-011, emenda
 * da #481 §6): as de `latest` cuja âncora não está em `base`, o texto inicial de
 * onde ele partiu, nem no texto dele. Entram no fim, para o aviso nunca deixar de
 * descrever um dado que o site passou a guardar.
 */
export function withNewSections(own: string, base: string, latest: string): string {
  const known = new Set([...pageSections(own), ...pageSections(base)].map(({ anchor }) => anchor));
  const added = pageSections(latest).filter(({ anchor }) => anchor !== null && !known.has(anchor));
  return [own, ...added.map((section) => section.text)].join("\n\n");
}

const bold = (escaped: string) => escaped.replace(/\*\*([^*\n]+?)\*\*/g, "<b>$1</b>");

export interface PageFields {
  /** Valor de cada campo de texto, ainda sem escape. */
  text: Record<string, string>;
  /** HTML pronto do bloco {contatos}. */
  contacts: string;
}

function inline(raw: string, fields: PageFields): string {
  let html = "";
  let last = 0;
  for (const match of raw.matchAll(LINK)) {
    const [whole, label = "", target = ""] = match;
    html += bold(escapeHtml(raw.slice(last, match.index)));
    const href = safePageLink(target);
    const rel = href?.startsWith("https:") ? ' rel="noopener noreferrer"' : "";
    html += href
      ? `<a href="${escapeHtml(href)}"${rel}>${bold(escapeHtml(label))}</a>`
      : bold(escapeHtml(whole));
    last = match.index + whole.length;
  }
  html += bold(escapeHtml(raw.slice(last)));
  // Um campo vazio no fim da frase não deixa espaço sobrando.
  return html
    .replace(/\{([a-z][a-z-]*)\}/g, (whole, name: string) =>
      Object.hasOwn(fields.text, name) ? escapeHtml(fields.text[name] ?? "") : whole,
    )
    .trim();
}

/** Converte o texto da página em HTML, com uma <section> por título. */
export function renderTermPage(text: string, fields: PageFields): string {
  let html = "";
  let sections = 0;
  let paragraph: string[] = [];
  let items: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) html += `<p>${inline(paragraph.join(" "), fields)}</p>`;
    if (items.length > 0) {
      html += `<ul>${items.map((item) => `<li>${inline(item, fields)}</li>`).join("")}</ul>`;
    }
    paragraph = [];
    items = [];
  };
  for (const rawLine of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trim();
    const heading = HEADING.exec(line);
    const item = ITEM.exec(line);
    if (line === "") flush();
    else if (heading) {
      flush();
      if (sections > 0) html += "</section>";
      sections += 1;
      const id = heading[2] ?? `secao-${sections}`;
      html += `<section class="stack" aria-labelledby="${id}"><h2 id="${id}">${inline(heading[1] ?? "", fields)}</h2>`;
    } else if (line === CONTACTS) {
      flush();
      html += fields.contacts;
    } else if (item) {
      if (paragraph.length > 0) flush();
      items.push(item[1] ?? "");
    } else {
      if (items.length > 0) flush();
      paragraph.push(line);
    }
  }
  flush();
  return sections > 0 ? `${html}</section>` : html;
}
