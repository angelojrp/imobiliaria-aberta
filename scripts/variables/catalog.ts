/**
 * Fonte única das variáveis de ambiente (config/variables.json): para que cada
 * uma serve, se é obrigatória, o padrão, os valores aceitos, um exemplo e o que
 * acontece sem ela. Daqui saem as notas da versão, as tabelas do roteiro de
 * instalação e as explicações do assistente (release.json). Regras em
 * architecture/handbook/handbook-backend.md, seção 2.
 */
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import { LINE_LENGTH } from "../release/marks.js";

export const CATALOG_FILE = "config/variables.json";

/** Texto preenchido, numa linha só, sem espaços nas pontas. */
const Text = Type.String({ pattern: "^\\S(?:[^\\r\\n]*\\S)?$" });
/** Frase completa, com ponto final. */
const Sentence = Type.String({ pattern: "^\\S[^\\r\\n]+\\.$" });
/** Trecho de frase, sem ponto final: entra depois de "Valores aceitos:". */
const Phrase = Type.String({ pattern: "^\\S(?:[^\\r\\n]*[^\\s.])?$" });

export const VariableSchema = Type.Object(
  {
    name: Type.String({ pattern: "^[A-Z][A-Z0-9_]*$" }),
    /**
     * Quem lida com a variável:
     * - `site`: o corretor, na hospedagem. Aparece nas notas, no roteiro e no assistente;
     * - `internal`: só o projeto (demonstração, ajustes técnicos). Nunca aparece ao corretor;
     * - `docker`: quem instala por Docker Compose;
     * - `development`: quem desenvolve.
     */
    audience: Type.Union([
      Type.Literal("site"),
      Type.Literal("internal"),
      Type.Literal("docker"),
      Type.Literal("development"),
    ]),
    /** O site (ou o ambiente dela) não funciona como deve sem a variável. */
    required: Type.Boolean(),
    purpose: Sentence,
    /** Valor usado quando a variável falta; "" é vazio e null, sem padrão. */
    default: Type.Union([Type.String(), Type.Null()]),
    values: Phrase,
    example: Text,
    without: Sentence,
  },
  { additionalProperties: false },
);

export type Variable = Static<typeof VariableSchema>;

const CatalogSchema = Type.Object(
  { variables: Type.Array(Type.Unknown()) },
  { additionalProperties: false },
);

/** Lê o catálogo; os erros dizem a variável e o campo a corrigir. */
export function parseCatalog(text: string): { variables: Variable[]; errors: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { variables: [], errors: ["o arquivo não é um JSON válido."] };
  }
  if (!Value.Check(CatalogSchema, data)) {
    return { variables: [], errors: ['o arquivo precisa ter só a lista "variables".'] };
  }
  const variables: Variable[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  data.variables.forEach((item, index) => {
    const name = (item as { name?: unknown } | null)?.name;
    const label = typeof name === "string" && name ? name : `item ${index + 1}`;
    if (seen.has(label)) errors.push(`${label}: repetida.`);
    seen.add(label);
    if (Value.Check(VariableSchema, item)) {
      variables.push(item);
      const length = noteLine(item).length;
      if (length > LINE_LENGTH) {
        errors.push(
          `${label}: explicação longa demais para as notas (${length} de ${LINE_LENGTH} caracteres).`,
        );
      }
      return;
    }
    const fields = Object.entries(VariableSchema.properties)
      .filter(([key, schema]) => !Value.Check(schema, (item as Record<string, unknown>)?.[key]))
      .map(([key]) => key);
    errors.push(
      fields.length > 0
        ? `${label}: explicação incompleta ou fora do formato (${fields.join(", ")}).`
        : `${label}: campo desconhecido.`,
    );
  });
  return { variables, errors };
}

const code = (value: string) => `\`${value}\``;

function defaultText({ default: value }: Variable): string {
  if (value === null) return "nenhum";
  return value === "" ? "vazio" : code(value);
}

/** Frase depois de dois-pontos: começa em minúscula, a menos que comece por uma sigla. */
const afterColon = (text: string) =>
  /^\p{Lu}(?!\p{Lu})/u.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;

/** Linha da seção Configuração das notas para uma variável nova. */
export function noteLine(variable: Variable): string {
  const { name, required, purpose, values, example, without } = variable;
  return [
    `- Variável nova: ${code(name)} (${required ? "obrigatória" : "opcional, não precisa criar"}).`,
    purpose,
    `Valores aceitos: ${values}.`,
    `Padrão: ${defaultText(variable)}.`,
    `Exemplo: ${code(example)}.`,
    `Sem ela: ${afterColon(without)}`,
  ].join(" ");
}

/** O que o assistente recebe no release.json: só as variáveis do corretor. */
export function wizardVariables(variables: readonly Variable[]): Omit<Variable, "audience">[] {
  return variables
    .filter((item) => item.audience === "site")
    .map(({ audience: _, ...explanation }) => explanation);
}

function table(header: string[], rows: string[][]): string {
  const line = (cells: string[]) =>
    `| ${cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n");
}

/** Tabelas do roteiro de instalação, pelo nome do bloco. */
function guideTables(variables: readonly Variable[]): Record<string, string> {
  const site = variables.filter((item) => item.audience === "site");
  return {
    obrigatorias: table(
      ["Variável", "Para que serve", "Valores aceitos", "Exemplo fictício", "Sem ela"],
      site
        .filter((item) => item.required)
        .map((v) => [code(v.name), v.purpose, v.values, code(v.example), v.without]),
    ),
    opcionais: table(
      ["Variável", "Para que serve", "Valores aceitos", "Padrão", "Exemplo fictício", "Sem ela"],
      site
        .filter((item) => !item.required)
        .map((v) => [
          code(v.name),
          v.purpose,
          v.values,
          defaultText(v),
          code(v.example),
          v.without,
        ]),
    ),
  };
}

/** O roteiro com as tabelas atualizadas, entre as marcas de cada bloco. */
export function renderGuide(guide: string, variables: readonly Variable[]): string {
  let text = guide;
  for (const [block, content] of Object.entries(guideTables(variables))) {
    const start = `<!-- variaveis:${block}:inicio -->`;
    const end = `<!-- variaveis:${block}:fim -->`;
    const from = text.indexOf(start);
    const to = text.indexOf(end);
    if (from < 0 || to < from) throw new Error(`faltam as marcas ${start} e ${end}.`);
    text = `${text.slice(0, from + start.length)}\n\n${content}\n\n${text.slice(to)}`;
  }
  return text;
}
