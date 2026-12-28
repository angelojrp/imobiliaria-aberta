import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  citedIntegrators as integrators,
  listedIntegrators,
  UNCITED_INTEGRATORS,
} from "./cited-integrators.js";

/**
 * Guias de uso dos integradores (#550): um por adaptador citado, nenhum a
 * mais, com a mesma estrutura, e os mesmos nomes de permissão da tela.
 */

const GUIDES = "docs/guides";
const PREFIX = "postar-nas-redes-";
const INDEX = `${GUIDES}/postar-nas-redes.md`;

const read = (path: string) => readFileSync(path, "utf8");
const headings = (text: string) => text.split("\n").filter((line) => /^#{2,3} /.test(line));
/** Os títulos, sem o nome do serviço e sem os passos, que são de cada um. */
const structure = (text: string, name: string) =>
  headings(text)
    .filter((line) => !/^### \d\./.test(line))
    .map((line) => line.replaceAll(name, "<serviço>"));

describe("guias para postar nas redes", () => {
  it("há um guia por integrador citado, e nenhum de integrador que não existe", () => {
    const found = readdirSync(GUIDES).filter((file) => file.startsWith(PREFIX));
    expect(found.sort()).toEqual(integrators.map(({ id }) => `${PREFIX}${id}.md`).sort());
  });

  it("o painel leva ao guia de cada integrador", () => {
    for (const { guide } of integrators) {
      const path = guide?.split("/blob/main/")[1] ?? "";
      expect(existsSync(path), guide).toBe(true);
    }
  });

  it("só o integrador fora das citações fica sem o link do guia", () => {
    const withoutGuide = listedIntegrators.filter(({ guide }) => !guide).map(({ id }) => id);
    expect(withoutGuide).toEqual([...UNCITED_INTEGRATORS].sort());
  });

  it("a página de entrada lista os guias na ordem alfabética dos serviços", () => {
    const listed = [...read(INDEX).matchAll(/\[([^\]]+)\]\(postar-nas-redes-([\w-]+)\.md\)/g)];
    expect(listed.map(([, name, id]) => [id, name])).toEqual(
      integrators.map(({ id, name }) => [id, name]),
    );
  });

  it("todos têm a mesma estrutura", () => {
    const [first, ...others] = integrators.map(({ id, name }) =>
      structure(read(`${GUIDES}/${PREFIX}${id}.md`), name),
    );
    expect(first).toContain("## Antes de começar");
    for (const other of others) expect(other).toEqual(first);
  });

  it.each(integrators)("o guia do $name diz o custo antes dos passos e a conferência", (item) => {
    const text = read(`${GUIDES}/${PREFIX}${item.id}.md`);
    expect(text).toContain("cobrado pelo serviço, não pelo projeto");
    expect(text.indexOf("### Quanto custa")).toBeLessThan(text.indexOf("## Ligar"));
    // Data e versão, ou pendente até o mantenedor conferir (ADR-029 §4).
    expect(text).toMatch(
      /\*\*Conferência no sistema:\*\* (pendente|em \d{4}-\d{2}-\d{2}, na versão \d+\.\d+\.\d+)/,
    );
    const permissions = item.steps.flatMap((step) => step.permissions?.keep ?? []);
    for (const permission of permissions) expect(text).toContain(permission);
  });
});
