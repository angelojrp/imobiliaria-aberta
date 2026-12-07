/** Landing page (site/, #57): link de afiliado (ADR-016), CSP, recursos próprios, textos e peso. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { affiliateUrl, applyAffiliate } from "../scripts/site/affiliate.js";

const PAGES = [
  "index.html",
  "instalacao.html",
  "perguntas.html",
  "recursos.html",
  "software-livre.html",
];
const FAKE_URL = "https://afiliado.exemplo.test/?ref=ficticio&origem=site";
const PROVIDER = /hostinger/i;
const source = new Map(PAGES.map((page) => [page, readFileSync(`site/${page}`, "utf8")]));
const read = (page: string) => source.get(page) ?? "";
const text = (html: string) =>
  html
    .replace(/<head>[\s\S]*<\/head>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("link de afiliado", () => {
  it("só aceita https://", () => {
    expect(affiliateUrl(` ${FAKE_URL} `)).toBe(FAKE_URL);
    for (const value of [undefined, "", "  ", "http://a.test", "javascript:alert(1)", "https://"]) {
      expect(affiliateUrl(value), String(value)).toBeNull();
    }
  });

  it("com a variável, todo link tem o rótulo, o rel e o endereço escapado", () => {
    const page = applyAffiliate(read("instalacao.html"), FAKE_URL);
    const links = [...page.matchAll(/<a\s[^>]*afiliado\.exemplo\.test[^>]*>[\s\S]*?<\/a\s*>/g)];
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link[0]).toContain(
        'href="https://afiliado.exemplo.test/?ref=ficticio&amp;origem=site"',
      );
      expect(link[0]).toMatch(/rel="sponsored noopener"/);
      const after = page.slice((link.index ?? 0) + link[0].length);
      expect(after).toMatch(/^\s*<span class="tag">link de afiliado<\/span/);
    }
    expect(text(page)).toContain("o projeto recebe uma comissão");
    expect(text(page)).toContain("sem custo a mais para você");
  });

  it("não deixa o endereço sair do atributo nem usa padrões de substituição", () => {
    const html =
      '<!-- afiliado:inicio --><a href="{{HOSTING_AFFILIATE_URL}}">x</a><!-- afiliado:fim -->';
    const result = applyAffiliate(html, `https://a.test/?a="><script>'$&`);
    expect(result).not.toContain("<script>");
    expect(result).toMatch(/^<a href="[^"<>]*">x<\/a>$/);
    expect(result).not.toContain("{{");
  });

  it.each([undefined, "", "http://afiliado.exemplo.test/"])(
    "sem endereço válido (%s), saem o link, o nome do provedor e o aviso",
    (value) => {
      for (const page of PAGES) {
        const html = applyAffiliate(read(page), value);
        expect(html, page).not.toMatch(PROVIDER);
        expect(html, page).not.toMatch(/afiliado|sponsored|comissão|\{\{/i);
      }
      const generic = text(applyAffiliate(read("instalacao.html"), value));
      expect(generic).toContain("Qualquer hospedagem compatível serve.");
      expect(generic).toContain("22.12");
    },
  );

  it("o provedor só aparece nas seções do instalador e O que contratar", () => {
    const html = read("instalacao.html");
    const outside = html.replace(
      /<section[^>]*id="(?:instalador|hospedagem)"[\s\S]*?<\/section>/g,
      "",
    );
    expect(html).toMatch(PROVIDER);
    expect(outside).not.toMatch(PROVIDER);
  });

  it("nenhum endereço externo fora dos conhecidos, nem o de afiliado", () => {
    for (const page of PAGES) {
      for (const [, url = ""] of read(page).matchAll(/(?:href|src|content)="(https?:[^"]+)"/g)) {
        expect(url, page).toMatch(
          /^https:\/\/(?:github\.com\/angelojrp\/imobiliaria-aberta|angelojrp\.github\.io\/imobiliaria-aberta\/|demo\.imobiliariaaberta\.com\.br)/,
        );
      }
    }
  });

  it("a montagem copia o site e aplica a variável", () => {
    const target = mkdtempSync(join(tmpdir(), "landing-"));
    try {
      execFileSync("npx", ["tsx", "scripts/site-build.ts", target], {
        env: { ...process.env, HOSTING_AFFILIATE_URL: FAKE_URL },
      });
      expect(readFileSync(join(target, "instalacao.html"), "utf8")).toContain("ref=ficticio");
      expect(existsSync(join(target, "fonts/inter.woff2"))).toBe(true);
    } finally {
      rmSync(target, { recursive: true, force: true });
    }
  });
});

describe("páginas", () => {
  it("a lista deste teste tem todas as páginas de site/", () => {
    expect(readdirSync("site").filter((file) => file.endsWith(".html"))).toEqual(PAGES);
  });

  it.each(PAGES)("%s: CSP sem script, sem estilo inline e com recursos do próprio site", (page) => {
    const html = read(page);
    expect(html).toMatch(
      /Content-Security-Policy"\s+content="default-src 'none'; style-src 'self'/,
    );
    expect(html).not.toMatch(/<script|<style|\sstyle=|\son\w+=|<iframe/i);
    for (const [, url = ""] of html.matchAll(
      /<(?:img|use|link)\b[^>]*?\s(?:src|href)="([^"]+)"/g,
    )) {
      expect(url).not.toMatch(/^(?:[a-z]+:|\/)/i);
    }
  });

  it.each(PAGES)("%s: um h1, alt nas imagens e software livre explicado ao aparecer", (page) => {
    const html = read(page);
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    for (const [image] of html.matchAll(/<img\b[^>]*>/g)) expect(image).toMatch(/\salt="[^"]+"/);
    const main = text(html.slice(html.indexOf("<h1")));
    const first = main.search(/software livre/i);
    expect(main.slice(first, first + 220)).toMatch(/você pode usar, mudar e compartilhar/);
  });

  it.each(PAGES)("%s: a responsabilidade vem antes do último botão Instalar", (page) => {
    const html = read(page);
    const responsibility = html.indexOf('id="responsabilidade"');
    expect(responsibility).toBeGreaterThan(0);
    expect(html.lastIndexOf('href="wizard/"')).toBeGreaterThan(responsibility);
  });

  it.each(PAGES)("%s: não promete nem cita o que está fora da página", (page) => {
    expect(read(page)).not.toMatch(
      /marketplace|piloto|lardaqui|versão cloud|grátis para sempre|sem limitações/i,
    );
  });

  it("cabeçalho e rodapé são os mesmos em todas as páginas", () => {
    const common = (page: string) => {
      const html = applyAffiliate(read(page), undefined).replace(/\s+aria-current="page"/g, "");
      const part = (tag: string) => html.match(new RegExp(`<${tag} [\\s\\S]*</${tag}>`))?.[0] ?? "";
      return (
        text(part("header") + part("footer")) +
        [...(part("header") + part("footer")).matchAll(/href="([^"]+)"/g)]
          .map((link) => link[1])
          .join(" ")
      );
    };
    for (const page of PAGES) expect(common(page), page).toBe(common("index.html"));
  });

  it("cada página pesa menos de 300 KB sem as imagens", () => {
    const size = (file: string) => statSync(`site/${file}`).size;
    const shared = ["tokens.css", "landing.css", "fonts/inter.woff2", "icons/lucide.svg"];
    const brand = ["brand/horizontal-color.svg", "brand/horizontal-on-dark.svg", "favicon.svg"];
    const base = [...shared, ...brand].reduce((total, file) => total + size(file), 0);
    for (const page of PAGES) expect(base + size(page), page).toBeLessThan(300 * 1024);
  });

  it("landing.css não tem cor nem fonte fora dos tokens", () => {
    const css = readFileSync("site/landing.css", "utf8");
    expect(css).not.toMatch(
      /#[0-9a-f]{3,8}\b(?=[^{}]*[;}])|rgba?\(|hsla?\(|font-family|\d(?:px|rem)\b/i,
    );
  });
});
