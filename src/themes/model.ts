import { type Static, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";

/**
 * Ficha de um tema (theme.json, ADR-030 §2): a mesma para os temas do projeto
 * (themes/) e os de fora (THEMES_DIR). Os valores vão para o CSS do site, então
 * cada campo tem formato fechado. A `description` de um campo completa a frase
 * "precisa ser..." do motivo da recusa.
 */

/**
 * Versão do contrato (config/theme-contract.json) que este site aceita. Fica no código
 * porque config/ não vai para a imagem Docker; test/themes.test.ts compara as duas.
 */
export const THEME_CONTRACT = 1;

/** Id do Reto, o visual do CSS base: não tem pasta, e nenhum tema pode usá-lo. */
export const BASE_THEME_ID = "reto";
/** Nome do Reto na tela. */
export const BASE_THEME_NAME = "Reto";

/** Nome de arquivo aceito num tema: vale também num endereço, sem precisar de escape. */
const FILE_NAME = "[A-Za-z0-9][A-Za-z0-9._-]{0,99}";
export const FILE_NAME_PATTERN = new RegExp(`^${FILE_NAME}$`);

const closed = { additionalProperties: false };

/** Texto de uma linha, sem caracteres de controle nem espaço nas pontas. */
const line = (max: number) =>
  Type.String({
    maxLength: max,
    pattern: "^[^\\s\\p{C}](?:[^\\p{C}\\p{Zl}\\p{Zp}]*[^\\s\\p{C}])?$",
    description: `um texto de uma linha, com até ${max} caracteres`,
  });

const Color = Type.String({
  pattern: "^#[0-9A-Fa-f]{6}$",
  description: "uma cor no formato #rrggbb",
});

/** Os mesmos campos de Neutrals, em src/site/palette.ts. */
const Colors = Type.Object(
  {
    bg: Color,
    surface: Color,
    surface2: Color,
    line: Color,
    lineStrong: Color,
    field: Color,
    text: Color,
    text2: Color,
    muted: Color,
  },
  closed,
);

const Corner = Type.Integer({
  minimum: 0,
  maximum: 999,
  description: "um número inteiro de pixels, de 0 a 999",
});

const LENGTH = "(?:0|-?(?:\\d{1,3}(?:\\.\\d{1,3})?|\\.\\d{1,3})px)";
const SHADOW_COLOR = "(?:#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?|rgba?\\([0-9., %/]{5,40}\\))";
const LAYER = `(?:inset )?${LENGTH}(?: ${LENGTH}){1,3} ${SHADOW_COLOR}`;
const Shadow = Type.String({
  maxLength: 300,
  pattern: `^(?:none|${LAYER}(?:, ?${LAYER}){0,3})$`,
  description:
    "none ou até 4 sombras separadas por vírgula, como 0 1px 2px rgba(0,0,0,.4), em px e com a cor no fim",
});
const Shadows = Type.Object({ small: Shadow, large: Shadow }, closed);

const FontFile = Type.Object(
  {
    file: Type.String({
      pattern: `^fonts/${FILE_NAME}\\.[Ww][Oo][Ff][Ff]2$`,
      description: "um arquivo .woff2 da pasta fonts/, como fonts/titulo.woff2",
    }),
    weight: Type.String({
      pattern: "^[1-9]\\d{0,2}(?: [1-9]\\d{0,2})?$",
      description: 'um peso, como "600", ou uma faixa, como "300 900"',
    }),
    style: Type.Optional(
      Type.Union([Type.Literal("normal"), Type.Literal("italic")], {
        description: "normal ou italic",
      }),
    ),
  },
  closed,
);

const Font = Type.Object(
  {
    family: Type.String({
      pattern: "^[A-Za-z0-9](?:[A-Za-z0-9 _-]{0,58}[A-Za-z0-9])?$",
      description: "o nome da fonte, com até 60 letras sem acento, números, espaços ou hifens",
    }),
    fallback: Type.Union(
      [Type.Literal("serif"), Type.Literal("sans-serif"), Type.Literal("monospace")],
      { description: "serif, sans-serif ou monospace" },
    ),
    // Vazia: uma fonte que já existe no aparelho do visitante.
    files: Type.Array(FontFile, { maxItems: 12, description: "uma lista de até 12 arquivos" }),
  },
  closed,
);

export const ThemeSheet = Type.Object(
  {
    id: Type.String({
      maxLength: 40,
      pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      description:
        "um identificador de até 40 letras minúsculas sem acento, números e hifens, como meu-tema",
    }),
    name: line(60),
    version: Type.String({
      maxLength: 40,
      pattern: "^\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?$",
      description: "uma versão no formato 1.0.0",
    }),
    author: line(120),
    /** Nome ou identificador da licença, como MIT. */
    license: line(80),
    contract: Type.Literal(THEME_CONTRACT, {
      description: `a versão do contrato que este site aceita, ${THEME_CONTRACT}`,
    }),
    /** Neutros de cada aparência: --bg, --surface, --surface-2, --line... */
    colors: Type.Object({ light: Colors, dark: Colors }, closed),
    /** --r-sm, --r-md, --r-lg, --r-xl e --r-pill, em pixels. */
    corners: Type.Object({ sm: Corner, md: Corner, lg: Corner, xl: Corner, pill: Corner }, closed),
    /** --sh-1 (small) e --sh-2 (large) de cada aparência. */
    shadows: Type.Object({ light: Shadows, dark: Shadows }, closed),
    /** --font (text) e --font-title (title); sem um deles, vale a fonte do site. */
    fonts: Type.Optional(
      Type.Object({ text: Type.Optional(Font), title: Type.Optional(Font) }, closed),
    ),
  },
  closed,
);
export type ThemeSheet = Static<typeof ThemeSheet>;

/** Texto no formato do id de um tema: a escolha gravada é conferida de novo na leitura. */
export const isThemeId = (value: string) => Value.Check(ThemeSheet.properties.id, value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** O que corrigir numa ficha, um item por campo; vazio quando ela segue o schema. */
export function sheetProblems(value: unknown): string[] {
  // Outra versão do contrato pode ter outro formato: só ela importa.
  if (isRecord(value) && Number.isInteger(value.contract) && value.contract !== THEME_CONTRACT) {
    return [
      `O tema foi feito para a versão ${value.contract} do contrato, e este site aceita a versão ${THEME_CONTRACT}. Procure uma versão do tema para este site ou atualize o site.`,
    ];
  }
  const problems = schemaProblems(ThemeSheet, value, "");
  if (problems.length === 0 && !Value.Check(ThemeSheet, value)) {
    return ["A ficha não segue o formato do tema."];
  }
  return problems;
}

function schemaProblems(schema: TSchema, value: unknown, path: string): string[] {
  const at = (key: string) => (path ? `${path}.${key}` : key);
  if (Type.IsObject(schema)) {
    if (!isRecord(value)) return [`${path || "A ficha"}: precisa ser um objeto, entre { e }.`];
    const { properties } = schema;
    const required = new Set<string>(schema.required);
    return [
      ...Object.entries(properties).flatMap(([key, property]) => {
        if (Object.hasOwn(value, key)) return schemaProblems(property, value[key], at(key));
        return required.has(key) ? [`${at(key)}: falta este campo.`] : [];
      }),
      ...Object.keys(value)
        .filter((key) => !Object.hasOwn(properties, key))
        .map((key) => `${at(key.slice(0, 40))}: campo desconhecido.`),
    ];
  }
  if (Type.IsArray(schema) && Array.isArray(value)) {
    const { maxItems = Number.POSITIVE_INFINITY } = schema as { maxItems?: number };
    if (value.length <= maxItems) {
      return value.flatMap((item, i) => schemaProblems(schema.items, item, `${path}[${i}]`));
    }
  }
  if (Value.Check(schema, value)) return [];
  return [`${path}: precisa ser ${(schema as { description?: string }).description}.`];
}

/** JSON Schema publicado em docs/api/themes/ (npm run theme:docs). */
export function themeJsonSchema() {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: `Ficha de um tema (theme.json), contrato ${THEME_CONTRACT}`,
    description:
      "Gerado por npm run theme:docs a partir de src/themes/model.ts. O schema confere só o formato: contraste, arquivos de fontes e o theme.css são conferidos pelo comando check.",
    ...ThemeSheet,
  };
}
