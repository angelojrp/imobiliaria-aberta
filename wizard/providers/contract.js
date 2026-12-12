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
 * - `updateSteps`: o que fazer no painel em cada etapa do roteiro guiado de
 *   atualização (#136), uma frase por item, com **negrito** e `código`:
 *   `backup` (banco e pasta das fotos), `config` (onde criar as variáveis) e
 *   `publish` (enviar o ZIP da versão nova). O caminho automático usa só
 *   `backup` e `config`: o build da versão nova sai pela API.
 *
 * Um adaptador automático acrescenta `automatic` (ver AutomaticAdapter) e
 * continua oferecendo o caminho guiado pelas `steps`.
 * @typedef {{
 *   id: string,
 *   name: string,
 *   mode: "guided" | "automatic",
 *   summary: string,
 *   duration: string,
 *   requirements: string[],
 *   checkedAt: string,
 *   steps: GuidedStep[],
 *   updateSteps: UpdateSteps,
 *   automatic?: AutomaticAdapter,
 * }} Adapter
 *
 * @typedef {{ backup: string[], config: string[], publish: string[] }} UpdateSteps
 */

/**
 * Plano de hospedagem da conta. `compatible` diz se ele tem Node.js.
 * @typedef {{ id: number, label: string, compatible: boolean }} Plan
 *
 * Um site que já existe na conta. `vhost` distingue o site principal (`main`).
 * @typedef {{ domain: string, vhost: string }} ExistingSite
 *
 * O que a conta tem, lido logo depois de conectar.
 * @typedef {{ plans: Plan[], domains: string[], sites: ExistingSite[] }} Account
 *
 * Onde instalar. `domainMode`: `own` (domínio da conta ou digitado), `sub`
 * (subdomínio) ou `temp` (endereço temporário gratuito; o domínio é gerado
 * na primeira etapa).
 * @typedef {{
 *   orderId: number,
 *   planLabel: string,
 *   domainMode: "own" | "sub" | "temp",
 *   domain: string,
 *   siteName: string,
 * }} Target
 *
 * Dados da tela "Onde instalar", como o corretor preencheu.
 * @typedef {{
 *   orderId: string,
 *   domainMode: string,
 *   domain: string,
 *   subdomain: string,
 *   parent: string,
 *   siteName: string,
 * }} TargetInput
 */

/**
 * Progresso do caminho automático. Só dados não secretos: é o que vai para o
 * armazenamento do navegador (lib/progress.js, AUTO_SAVED_FIELDS).
 * - `done`: etapas concluídas, separadas por vírgula.
 * - `siteRequested`, `dbRequested` e `mailRequested`: o wizard pediu a
 *   criação do site, do banco e da caixa de e-mail. Só o que tem essa marca
 *   pode ser desfeito.
 * - `mailOrderId`, `mailAddress` e `mailboxId`: o pedido de e-mail usado e a
 *   caixa de envio criada. `mailSkip` diz por que a caixa não foi criada
 *   (vazio quando foi) e `mailLimit`, o limite de envio do plano, para exibir.
 * - `buildUuid`: o build em andamento; vazio depois de um build que falhou.
 * - `checkAfter`: horário do último erro do log já mostrado; a nova tentativa
 *   da conferência só considera os erros posteriores.
 * - `mode`: `update` na atualização de um site já instalado (#133) e
 *   `rollback` na volta à versão anterior (#135); vazio ou `install` na
 *   instalação.
 * - `fromTag` e `fromArchive`: na atualização, a versão que estava no ar e o
 *   ZIP do build dela (a pasta clonada fica no site, para voltar atrás). Na
 *   volta, a versão que está no ar e vai ser deixada, e o ZIP dela.
 * - `zip`: nome do ZIP da versão `tag` na branch `dist` (lib/releases.js,
 *   zipName). Vazio num progresso salvo antes da #327: vale o nome antigo.
 * - `toArchive`: só na volta, o ZIP da versão de destino (`tag`) na pasta
 *   clonada que ficou no site. Vazio quando a pasta não serve mais: o passo
 *   usa o ZIP da branch `dist`.
 * - `guided`: a atualização segue o roteiro guiado (#136), porque alguma
 *   versão do intervalo muda o banco ou a configuração, ou não deu para
 *   conferir. `backupConfirmed`: o corretor confirmou o backup do banco e da
 *   pasta das fotos; sem ele, o passo de deploy do roteiro não começa o build.
 * @typedef {{
 *   provider: string,
 *   mode: "" | "install" | "update" | "rollback",
 *   phase: "" | "install" | "done",
 *   orderId: number,
 *   planLabel: string,
 *   domainMode: string,
 *   domain: string,
 *   siteName: string,
 *   tag: string,
 *   zip: string,
 *   dist: string,
 *   repository: string,
 *   username: string,
 *   rootDir: string,
 *   siteRequested: boolean,
 *   siteVhost: string,
 *   dbName: string,
 *   dbRequested: boolean,
 *   mailOrderId: string,
 *   mailAddress: string,
 *   mailboxId: string,
 *   mailRequested: boolean,
 *   mailSkip: string,
 *   mailLimit: string,
 *   buildUuid: string,
 *   checkAfter: string,
 *   fromTag: string,
 *   fromArchive: string,
 *   toArchive: string,
 *   guided: boolean,
 *   backupConfirmed: boolean,
 *   done: string,
 *   failed: string,
 * }} AutoProgress
 *
 * Segredos da instalação, só na memória da página. `smtpPassword` é a senha
 * da caixa de e-mail criada pelo wizard (vazia sem caixa).
 * @typedef {{ dbPassword: string, authSecret: string, installCode: string, smtpPassword: string }} AutoSecrets
 *
 * O que cada etapa recebe.
 * - `save()` grava o progresso (sem segredos) antes e depois de cada criação.
 * - `log()` acrescenta uma linha ao registro técnico, que o corretor pode
 *   baixar. Nunca recebe token nem senha.
 * @typedef {{
 *   client: import("../lib/api.js").ApiClient,
 *   progress: AutoProgress,
 *   secrets: AutoSecrets,
 *   save(): void,
 *   log(line: string): void,
 *   sleep: import("../lib/api.js").Sleep,
 *   now(): number,
 * }} AutoContext
 *
 * Uma etapa automática (ADR-009: leitura, plano, execução e desfazer).
 * - `plan`: o que a etapa cria, para a tela "Revisar".
 * - `run`: lê o estado da conta, cria o que falta e acompanha as operações
 *   assíncronas até terminar, sem reenviar a escrita. Roda de novo sem
 *   duplicar nada (retomada e "Tentar de novo"). Devolve um resumo curto.
 * - `undo`: remove só o que o wizard criou (marcas do progresso), nunca o
 *   site principal da conta. Devolve o que fez ou o que ficou, em texto.
 * - `needsRerun`: a etapa concluída precisa rodar de novo ao retomar (por
 *   exemplo, porque os segredos não ficam salvos).
 * @typedef {{
 *   id: string,
 *   title: string,
 *   plan(progress: AutoProgress): string,
 *   run(ctx: AutoContext): Promise<string>,
 *   undo?(ctx: AutoContext): Promise<string>,
 *   needsRerun?(ctx: AutoContext): boolean,
 * }} AutomaticStep
 *
 * Parte automática de um adaptador.
 * - `apiOrigin`: origem da API (https), que entra no connect-src da CSP.
 * - `tokenUrl` e `tokenSteps`: onde e como o corretor gera a chave de acesso.
 * - `readAccount`: planos, domínios e sites que a conta já tem.
 * - `checkTarget`: confere a escolha de "Onde instalar"; nunca aceita um
 *   endereço que já tem site.
 * - `details`: linhas dos detalhes técnicos da tela "Revisar".
 * - `notes`: avisos da tela "Pronto" (por exemplo, como ativar o e-mail de
 *   envio quando a caixa não foi criada). Aceita **negrito** e `código`.
 * - `update`: atualização automática de um site já instalado (#133).
 * @typedef {{
 *   apiOrigin: string,
 *   tokenUrl: string,
 *   tokenSteps: string[],
 *   readAccount(client: import("../lib/api.js").ApiClient): Promise<Account>,
 *   checkTarget(account: Account, input: TargetInput): { target?: Target, errors: Partial<Record<keyof TargetInput, string>> },
 *   details(progress: AutoProgress): string[],
 *   notes?(progress: AutoProgress): string[],
 *   steps: AutomaticStep[],
 *   update?: UpdateAdapter,
 * }} AutomaticAdapter
 *
 * Um site da conta que pode ter a Imobiliária Aberta instalada (#133).
 * - `version`: a versão no ar (vX.Y.Z), lida do ZIP do último build
 *   concluído; vazia quando o nome do arquivo não diz.
 * - `archive`: o ZIP desse build, como a hospedagem o registrou.
 * - `blocked`: por que o modo automático não atualiza este site (vazio
 *   quando atualiza), em texto para a tela.
 * - `assistant`: a versão no ar foi montada pelo assistente (o ZIP está numa
 *   pasta clonada por ele); só então a volta é oferecida (#135).
 * - `previous`: a versão anterior à no ar (menor que ela), com o ZIP do build
 *   dela; nulo quando não há (#135).
 * @typedef {{
 *   domain: string,
 *   username: string,
 *   version: string,
 *   archive: string,
 *   blocked: string,
 *   assistant: boolean,
 *   previous: { version: string, archive: string } | null,
 * }} InstalledSite
 *
 * Atualização automática (#133).
 * - `readSites`: os sites da conta com aplicação Node.js montada.
 * - `steps`: as etapas da atualização (enviar e montar a versão nova,
 *   conferir), com o progresso em `mode` `update`. Sem desfazer: a versão
 *   anterior continua no ar até o build novo terminar.
 * - `details`: linhas dos detalhes técnicos da revisão.
 * - `rollbackSteps` e `rollbackDetails`: a volta à versão anterior (#135), com
 *   o progresso em `mode` `rollback`. Também sem desfazer: o build novo só
 *   troca a versão no ar quando termina, e a versão atual fica se ele falhar.
 * @typedef {{
 *   readSites(client: import("../lib/api.js").ApiClient): Promise<InstalledSite[]>,
 *   steps: AutomaticStep[],
 *   details(progress: AutoProgress): string[],
 *   rollbackSteps: AutomaticStep[],
 *   rollbackDetails(progress: AutoProgress): string[],
 * }} UpdateAdapter
 */

/** Requisitos mínimos da hospedagem, iguais aos do README (Requisitos de hospedagem). */
export const HOSTING_REQUIREMENTS = [
  "Aplicações **Node.js 22.12 ou superior** (22 ou 24), com build pelo painel, a partir de um arquivo ZIP",
  "Banco **MySQL 8.4** ou **MariaDB 11.4** ou superior, no mesmo servidor do site",
  "Uma **pasta gravável fora da pasta do site**, para as fotos",
  "**HTTPS** no domínio do site",
  "Pelo menos **1 GB de RAM**, **10 GB de disco** e **backup diário**",
];

/**
 * Origens das APIs dos adaptadores automáticos: são as únicas, além da própria
 * página, no connect-src da CSP (conferido em test/wizard-ui.test.ts).
 * @param {Adapter[]} adapters
 */
export function apiOrigins(adapters) {
  return [...new Set(adapters.flatMap((adapter) => adapter.automatic?.apiOrigin ?? []))].sort();
}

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
  if (adapter.mode === "automatic") {
    const auto = adapter.automatic;
    if (!auto) problems.push("automático sem a parte automatic");
    else {
      if (!/^https:\/\/[a-z0-9.-]+$/.test(auto.apiOrigin)) problems.push("apiOrigin inválida");
      if (!/^https:\/\//.test(auto.tokenUrl)) problems.push("tokenUrl inválida");
      if (auto.steps.length === 0) problems.push("automático sem etapas");
      const autoIds = auto.steps.map((step) => step.id);
      if (new Set(autoIds).size !== autoIds.length) problems.push("etapas automáticas repetidas");
      for (const step of [
        ...auto.steps,
        ...(auto.update?.steps ?? []),
        ...(auto.update?.rollbackSteps ?? []),
      ]) {
        if (!/^[a-z]+$/.test(step.id)) problems.push(`etapa automática ${step.id} fora do padrão`);
        if (!step.title) problems.push(`etapa automática ${step.id} sem título`);
      }
      if (auto.update) {
        const updateIds = auto.update.steps.map((step) => step.id);
        if (updateIds.length === 0) problems.push("atualização sem etapas");
        if (new Set(updateIds).size !== updateIds.length) {
          problems.push("etapas da atualização repetidas");
        }
        if (auto.update.steps.some((step) => step.undo)) {
          problems.push("etapa da atualização com desfazer");
        }
        const rollbackIds = auto.update.rollbackSteps.map((step) => step.id);
        if (rollbackIds.length === 0) problems.push("volta sem etapas");
        if (new Set(rollbackIds).size !== rollbackIds.length) {
          problems.push("etapas da volta repetidas");
        }
        if (auto.update.rollbackSteps.some((step) => step.undo)) {
          problems.push("etapa da volta com desfazer");
        }
      }
    }
  } else if (adapter.automatic) {
    problems.push("guiado com a parte automatic");
  }
  for (const key of /** @type {const} */ (["backup", "config", "publish"])) {
    const list = adapter.updateSteps?.[key];
    if (!Array.isArray(list) || list.length === 0 || list.some((text) => !text)) {
      problems.push(`roteiro de atualização sem a etapa ${key}`);
    }
  }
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
