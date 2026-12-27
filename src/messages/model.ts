/**
 * Modelos de mensagem do WhatsApp (#494): situações, campos, modelos iniciais e
 * o preenchimento do texto. O sistema não envia nada: o texto vai no link que
 * abre a conversa, e a pessoa revisa antes de mandar.
 */

export const MESSAGE_SITUATIONS = [
  "first_reply",
  "visit_confirmation",
  "after_visit",
  "new_listing",
  "follow_up",
] as const;
export type MessageSituation = (typeof MESSAGE_SITUATIONS)[number];

export const SITUATION_LABELS: Record<MessageSituation, string> = {
  first_reply: "Primeiro retorno",
  visit_confirmation: "Confirmação de visita",
  after_visit: "Depois da visita",
  new_listing: "Imóvel novo",
  follow_up: "Retomada",
};

/** Campos que o sistema preenche, escritos no modelo como {nome}. */
export const MESSAGE_FIELDS = {
  nome: "primeiro nome do cliente",
  titulo: "título do anúncio",
  link: "link do anúncio",
  dia: "dia da visita",
  hora: "hora da visita",
  corretor: "nome de quem está enviando",
  imobiliaria: "nome do site",
} as const;
export type MessageField = keyof typeof MESSAGE_FIELDS;
export type MessageValues = Partial<Record<MessageField, string | undefined>>;

const HELLO = "Olá[, {nome}]! Aqui é[ {corretor},] de {imobiliaria}.";

export const DEFAULT_TEMPLATES: Record<MessageSituation, string> = {
  first_reply: `${HELLO} Recebi o seu pedido[ sobre o imóvel "{titulo}"]. Como posso ajudar?[ {link}]`,
  visit_confirmation: `${HELLO} Confirmando a visita[ ao imóvel "{titulo}"][ no dia {dia}][ às {hora}]. Podemos combinar assim?[ {link}]`,
  after_visit: `${HELLO} O que você achou da visita[ ao imóvel "{titulo}"][ do dia {dia}]? Posso tirar alguma dúvida?`,
  new_listing: `${HELLO} Este imóvel combina com o que você procura[: {titulo}].[ {link}]`,
  follow_up: `${HELLO} Você ainda está procurando um imóvel?[ Falamos sobre "{titulo}": {link}]`,
};

export const TEMPLATE_MAX = 1000;

export function isMessageSituation(value: string): value is MessageSituation {
  return (MESSAGE_SITUATIONS as readonly string[]).includes(value);
}

const isField = (name: string): name is MessageField => Object.hasOwn(MESSAGE_FIELDS, name);

/** Texto do formulário como é gravado: quebras de linha simples e sem sobras nas pontas. */
export const normalizeTemplate = (value: string) => value.replace(/\r\n?/g, "\n").trim();

/** Por que o modelo não pode ser gravado, ou null. O texto já vem normalizado. */
export function templateError(body: string): string | null {
  if (!body) return "Escreva o texto da mensagem.";
  if (body.length > TEMPLATE_MAX) return `Use até ${TEMPLATE_MAX} caracteres.`;
  const unknown = [...body.matchAll(/\{([^{}]*)\}/g)].find((match) => !isField(match[1] ?? ""));
  if (unknown) return `O campo ${unknown[0]} não existe. Use um dos campos da lista.`;
  if (/[{}]/.test(body.replace(/\{[^{}]*\}/g, ""))) {
    return "Há uma chave sem par. Escreva o campo inteiro, como {nome}.";
  }
  if (/[[\]]/.test(body.replace(/\[[^[\]]*\]/g, ""))) {
    return "Confira os colchetes: cada [ precisa de um ], sem um trecho dentro do outro.";
  }
  return null;
}

/** Tira o que um campo vazio fora de colchetes deixa: espaços, aspas e pontuação sobrando. */
function tidy(text: string): string {
  return text
    .replace(/""|\(\)/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.!?:;])/g, "$1")
    .replace(/[,:;]+([,.!?:;])/g, "$1")
    .replace(/^[ \t,.:;]+|[ \t]+$/gm, "");
}

/**
 * Preenche o modelo. O trecho entre colchetes some quando um campo dele não tem
 * valor; nenhum marcador sobra no texto. Os valores não são lidos como modelo.
 */
export function renderTemplate(body: string, values: MessageValues): string {
  let missing = false;
  const fill = (text: string) =>
    text.replace(/\{([^{}]*)\}/g, (_, name: string) => {
      const value = isField(name) ? (values[name]?.trim() ?? "") : "";
      if (!value) missing = true;
      return value;
    });
  const text = body.replace(/\[([^[\]]*)\]|\{[^{}]*\}/g, (match, inner: string | undefined) => {
    if (inner === undefined) return fill(match);
    const names = [...inner.matchAll(/\{([^{}]*)\}/g)].map((found) => found[1] ?? "");
    if (names.length === 0) return match;
    return names.every((name) => isField(name) && values[name]?.trim()) ? fill(inner) : "";
  });
  return (missing ? tidy(text) : text).trim();
}
