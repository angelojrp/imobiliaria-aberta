import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEMPLATES,
  MESSAGE_SITUATIONS,
  normalizeTemplate,
  renderTemplate,
  TEMPLATE_MAX,
  templateError,
} from "../src/messages/model.js";

const ALL = {
  nome: "Ana",
  titulo: "Casa azul",
  link: "https://exemplo.test/i/abc",
  dia: "10/12",
  hora: "10:00",
  corretor: "Davi",
  imobiliaria: "Imóveis Exemplo",
};

describe("preenchimento dos modelos de mensagem", () => {
  it("preenche os campos", () => {
    expect(renderTemplate(DEFAULT_TEMPLATES.visit_confirmation, ALL)).toBe(
      'Olá, Ana! Aqui é Davi, de Imóveis Exemplo. Confirmando a visita ao imóvel "Casa azul" no dia 10/12 às 10:00. Podemos combinar assim? https://exemplo.test/i/abc',
    );
  });

  it("não deixa marcador nem sobra quando o campo não tem valor", () => {
    for (const situation of MESSAGE_SITUATIONS) {
      const text = renderTemplate(DEFAULT_TEMPLATES[situation], { imobiliaria: "Imóveis Exemplo" });
      expect(text).not.toMatch(/[{}[\]"]| {2}| [,.!?:]|,!/);
      expect(text).toMatch(/^Olá! Aqui é de Imóveis Exemplo\. /);
    }
  });

  it("arruma o texto quando o campo sem valor está fora dos colchetes", () => {
    expect(renderTemplate('Olá, {nome}! Sobre "{titulo}" ({dia}) {link}', {})).toBe("Olá! Sobre");
    expect(renderTemplate("{nome}, tudo bem?", {})).toBe("tudo bem?");
  });

  it("não lê os valores como modelo e mantém colchetes sem campo", () => {
    expect(renderTemplate("[aviso] {titulo}", { titulo: "Casa {nome} [x]" })).toBe(
      "[aviso] Casa {nome} [x]",
    );
  });

  it("recusa campo desconhecido, chave ou colchete sem par e texto vazio ou longo", () => {
    for (const body of ["", "Olá {cpf}", "Olá {nome", "Olá [ {nome}", "[a [b]]"]) {
      expect(templateError(body)).not.toBeNull();
    }
    expect(templateError("a".repeat(TEMPLATE_MAX + 1))).not.toBeNull();
    for (const situation of MESSAGE_SITUATIONS) {
      expect(templateError(DEFAULT_TEMPLATES[situation])).toBeNull();
    }
    expect(normalizeTemplate(" a\r\nb ")).toBe("a\nb");
  });
});
