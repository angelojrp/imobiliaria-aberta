/** Lista de hospedagens do assistente (#441): requisitos iguais, formulário e links. */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HOSTING_REQUIREMENTS } from "../wizard/providers/contract.js";

const GUIDE = "docs/guides/hosting-providers.md";
const FORM = ".github/ISSUE_TEMPLATE/hospedagem.yml";
const guide = readFileSync(GUIDE, "utf8");
const form = readFileSync(FORM, "utf8");

/** Texto de uma seção de segundo nível, até o próximo título do mesmo nível. */
const section = (markdown: string, title: string) =>
  markdown.split(/^## /m).find((part) => part.startsWith(`${title}\n`)) ?? "";
const bold = (text: string) => [...text.matchAll(/\*\*([^*]+)\*\*/g)].map((match) => match[1]);

describe("requisitos", () => {
  const readme = section(readFileSync("README.md", "utf8"), "Requisitos de hospedagem");
  const shared = section(guide, "Requisitos dos dois modos");

  it("o guia repete os requisitos do README", () => {
    const items = readme.split("\n").filter((line) => line.startsWith("- "));
    expect(items.length).toBeGreaterThan(5);
    expect(shared.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(items.length);
    for (const term of bold(items.join("\n"))) expect(shared).toContain(`**${term}**`);
    expect(readme).toContain("(22.12 ou superior)");
    expect(shared).toContain("(22.12 ou superior)");
  });

  it("o assistente e o formulário pedem os mesmos mínimos", () => {
    const wizard = HOSTING_REQUIREMENTS.join("\n");
    for (const value of ["22.12", "MySQL 8.4", "MariaDB 11.4", "1 GB de RAM", "10 GB de disco"]) {
      for (const text of [readme, shared, wizard, form]) expect(text).toContain(value);
    }
  });

  it("o guia diz que a lista não é paga nem é recomendação", () => {
    expect(guide).toContain("**A lista não é paga e não é recomendação.**");
  });
});

describe("formulário Incluir minha hospedagem", () => {
  const fields = form.split(/^ {2}- type: /m).slice(1);
  const field = (id: string) => fields.find((part) => part.includes(`\n    id: ${id}\n`)) ?? "";

  it.each([
    "hosting",
    "mode",
    "plan",
    "node-versions",
    "database-versions",
    "deploy",
    "api",
    "technical-contact",
  ])("%s é obrigatório", (id) => {
    expect(field(id)).toMatch(/\n {4}validations:\n {6}required: true\n/);
  });

  it("todas as confirmações são obrigatórias", () => {
    const terms = field("terms");
    const labels = terms.match(/- label:/g) ?? [];
    expect(labels).toHaveLength(3);
    expect(terms.match(/\n {10}required: true/g)).toHaveLength(labels.length);
  });

  it("avisa que a página é pública e para não publicar chaves", () => {
    expect(fields[0]).toContain("Esta página é pública");
    expect(fields[0]).toContain("Não publique chaves");
  });
});

describe("links", () => {
  it("a landing e o assistente levam ao guia, e o guia ao formulário", () => {
    const url = `https://github.com/angelojrp/imobiliaria-aberta/blob/main/${GUIDE}`;
    for (const page of ["site/instalacao.html", "wizard/index.html"]) {
      expect(readFileSync(page, "utf8"), page).toContain(`href="${url}"`);
    }
    const template = /issues\/new\?template=([\w.-]+)/.exec(guide)?.[1];
    expect(existsSync(`.github/ISSUE_TEMPLATE/${template}`)).toBe(true);
  });
});
