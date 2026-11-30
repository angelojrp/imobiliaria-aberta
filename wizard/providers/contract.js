// @ts-check
// Contrato dos adaptadores de provedor (ADR-009, seção 2). Cada adaptador fica
// em wizard/providers/<id>/index.js, exporta por padrão um objeto Adapter e é
// registrado em wizard/providers/index.js.

/** Etapas do caminho guiado, na ordem. A tela de cada uma é comum a todos os adaptadores. */
export const STEP_IDS = /** @type {const} */ ([
  "hosting",
  "database",
  "media",
  "email",
  "config",
  "publish",
]);

/**
 * Imagem de uma tela do painel do provedor (adaptador guiado). `src` é
 * relativo à pasta do adaptador e fica no repositório: a CSP só aceita
 * imagens da própria página.
 * @typedef {{ src: string, alt: string }} StepImage
 */

/**
 * Uma etapa do caminho guiado.
 * - `title`: nome curto, na lista de etapas.
 * - `heading`: título da tela.
 * - `instructions`: o que fazer no painel, uma frase por item. Aceita
 *   **negrito** e `código`.
 * - `images`: capturas das telas do painel, na ordem das instruções.
 * - `produces`: variáveis de ambiente que saem desta etapa.
 * @typedef {{
 *   id: typeof STEP_IDS[number],
 *   title: string,
 *   heading: string,
 *   instructions: string[],
 *   images?: StepImage[],
 *   produces: string[],
 * }} GuidedStep
 */

/**
 * Adaptador de provedor.
 * - `id`: igual ao nome da pasta, minúsculas e hífen.
 * - `mode`: `guided` (o corretor faz cada etapa no painel) ou `automatic`
 *   (o wizard usa a API do provedor; ainda oferece o caminho guiado).
 * - `requirements`: plano ou recurso exigido além dos requisitos gerais
 *   (HOSTING_REQUIREMENTS). Vazio quando não há exigência a mais.
 * - `checkedAt`: data (AAAA-MM-DD) em que o adaptador foi conferido no painel
 *   ou na API. Depois de 12 meses, a tela inicial avisa que as telas podem
 *   ter mudado.
 * - `steps`: as seis etapas do caminho guiado, na ordem de STEP_IDS.
 *
 * Um adaptador automático acrescenta, por etapa, a leitura do estado atual, o
 * plano, a execução e o desfazer (ADR-009); o contrato dessa parte chega com o
 * primeiro adaptador automático.
 * @typedef {{
 *   id: string,
 *   name: string,
 *   mode: "guided" | "automatic",
 *   summary: string,
 *   duration: string,
 *   requirements: string[],
 *   checkedAt: string,
 *   steps: GuidedStep[],
 * }} Adapter
 */

/** Requisitos mínimos da hospedagem, iguais aos do README (Requisitos de hospedagem). */
export const HOSTING_REQUIREMENTS = [
  "Aplicações **Node.js 22.12 ou superior** (22 ou 24), com build pelo painel, a partir de um arquivo ZIP",
  "Banco **MySQL 8.4** ou **MariaDB 11.4** ou superior, no mesmo servidor do site",
  "Uma **pasta gravável fora da pasta do site**, para as fotos",
  "**HTTPS** no domínio do site",
  "Pelo menos **1 GB de RAM**, **10 GB de disco** e **backup diário**",
];

/** Meses depois de checkedAt em que o adaptador passa a mostrar o aviso. */
export const STALE_AFTER_MONTHS = 12;

/**
 * @param {Adapter} adapter
 * @param {Date} now
 */
export function isStale(adapter, now) {
  const checked = new Date(`${adapter.checkedAt}T00:00:00Z`);
  if (Number.isNaN(checked.getTime())) return true;
  checked.setUTCMonth(checked.getUTCMonth() + STALE_AFTER_MONTHS);
  return now.getTime() > checked.getTime();
}

/**
 * Ordem da tela inicial: alfabética, com "Outro provedor" sempre por último
 * (ADR-009: listar um provedor não é recomendação).
 * @param {Adapter[]} adapters
 */
export function orderAdapters(adapters) {
  return [...adapters].sort((a, b) => {
    if (a.id === "other") return 1;
    if (b.id === "other") return -1;
    return a.name.localeCompare(b.name, "pt-BR");
  });
}

/**
 * Confere o contrato. Usado pelos testes para todo adaptador registrado.
 * @param {Adapter} adapter
 * @returns {string[]} problemas encontrados
 */
export function validateAdapter(adapter) {
  /** @type {string[]} */
  const problems = [];
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(adapter.id)) problems.push("id fora do padrão");
  if (!adapter.name) problems.push("sem name");
  if (adapter.mode !== "guided" && adapter.mode !== "automatic") problems.push("mode inválido");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(adapter.checkedAt)) problems.push("checkedAt fora de AAAA-MM-DD");
  if (!Array.isArray(adapter.requirements)) problems.push("requirements não é lista");
  const ids = adapter.steps.map((step) => step.id).join(",");
  if (ids !== STEP_IDS.join(",")) problems.push(`etapas fora da ordem: ${ids}`);
  for (const step of adapter.steps) {
    if (!step.title || !step.heading) problems.push(`etapa ${step.id} sem título`);
    if (step.instructions.length === 0) problems.push(`etapa ${step.id} sem instruções`);
    for (const image of step.images ?? []) {
      if (!image.alt) problems.push(`imagem sem alt na etapa ${step.id}`);
      if (/^[a-z]+:|^\/\//i.test(image.src)) problems.push(`imagem externa na etapa ${step.id}`);
    }
  }
  return problems;
}
