// Caminho automático do wizard (ADR-009): telas de boas-vindas, conectar,
// onde instalar, revisar, instalando (com falha e desfazer) e pronto.
//
// Segurança:
// - O token fica só na variável `token` desta função e no cliente da API; o
//   campo da tela é esvaziado depois de conectar. Nunca vai para o
//   armazenamento, o endereço nem o registro.
// - Os segredos da instalação (senhas do banco e da caixa de e-mail,
//   AUTH_SECRET, INSTALL_CODE) ficam em `secrets`, só na memória.
// - O progresso salvo passa por AUTO_SAVED_FIELDS: só dados não secretos.
import { ApiError, createClient } from "./lib/api.js";
import { doneIds, isDone, prepareResume, runSteps, StepError, undoSteps } from "./lib/automatic.js";
import {
  AUTO_SAVED_FIELDS,
  AUTO_STORAGE_KEY,
  clearProgress,
  loadProgress,
  saveProgress,
} from "./lib/progress.js";

/** Etapas da barra de progresso do caminho automático, por tela. */
const NAV = [
  ["auto-connect", "Conectar a conta"],
  ["auto-where", "Onde instalar"],
  ["auto-review", "Revisar"],
  ["auto-install", "Instalando"],
  ["auto-done", "Pronto"],
];

/** Linhas guardadas do registro técnico (o resto é descartado do começo). */
const LOG_LIMIT = 5000;

function emptyProgress() {
  return {
    provider: "",
    phase: "",
    orderId: 0,
    planLabel: "",
    domainMode: "",
    domain: "",
    siteName: "",
    tag: "",
    dist: "",
    repository: "",
    username: "",
    rootDir: "",
    siteRequested: false,
    siteVhost: "",
    dbName: "",
    dbRequested: false,
    mailOrderId: "",
    mailAddress: "",
    mailboxId: "",
    mailRequested: false,
    mailSkip: "",
    mailLimit: "",
    buildUuid: "",
    checkAfter: "",
    done: "",
    failed: "",
  };
}

function emptySecrets() {
  return { dbPassword: "", authSecret: "", installCode: "", smtpPassword: "" };
}

/**
 * @param {{
 *   doc: Document,
 *   win: Window | null,
 *   storage: Storage | null,
 *   fetchFn: typeof fetch | undefined,
 *   sleep: (ms: number) => Promise<void>,
 *   nowMs: () => number,
 *   clipboard: { writeText(text: string): Promise<void> } | undefined,
 *   release: { repository: string, tag: string, dist: string },
 *   adapters: import("./providers/contract.js").Adapter[],
 *   display: (view: string) => void,
 *   goHome: () => void,
 *   goGuided: (providerId: string) => void,
 *   richText: (target: HTMLElement, text: string) => HTMLElement,
 * }} deps
 */
export function createAutomatic(deps) {
  const { doc, win, storage, fetchFn, sleep, nowMs, clipboard, release, display } = deps;
  const $ = (selector) => doc.querySelector(selector);
  const $$ = (selector) => [...doc.querySelectorAll(selector)];

  /** @type {import("./providers/contract.js").Adapter | null} */
  let adapter = null;
  let token = "";
  /** @type {import("./lib/api.js").ApiClient | null} */
  let client = null;
  /** @type {import("./providers/contract.js").Account | null} */
  let account = null;
  let progress = emptyProgress();
  let secrets = emptySecrets();
  /** Os segredos desta página foram gerados numa retomada (código novo). */
  let resumed = false;
  let running = false;
  /** @type {string[]} */
  let log = [];
  /** @type {Record<string, { status: string, detail: string }>} */
  let statuses = {};

  const auto = () => adapter?.automatic ?? null;
  const save = () => saveProgress(storage, progress, AUTO_STORAGE_KEY, AUTO_SAVED_FIELDS);
  const available = () => Boolean(release.tag && release.dist);

  function setError(key, message) {
    const element = doc.getElementById(`e-a-${key}`);
    if (!element) return;
    element.textContent = message ?? "";
    element.hidden = !message;
  }

  function addLog(line) {
    const stamp = new Date(nowMs()).toISOString().slice(11, 19);
    log.push(`[${stamp}] ${line}`);
    if (log.length > LOG_LIMIT) log = log.slice(-LOG_LIMIT);
    const box = $("#a-log");
    if (box) box.textContent = log.slice(-400).join("\n");
  }

  function download(name, text) {
    try {
      const blob = new win.Blob([text], { type: "text/plain;charset=utf-8" });
      const url = win.URL.createObjectURL(blob);
      const link = doc.createElement("a");
      link.href = url;
      link.download = name;
      doc.body.append(link);
      link.click();
      link.remove();
      win.setTimeout(() => win.URL.revokeObjectURL(url), 1000);
    } catch {
      // Sem download (navegador antigo): o registro continua na tela.
    }
  }

  // ── Barra de etapas ────────────────────────────────────────────────────
  function renderNav(view) {
    const list = $("#steps");
    list.textContent = "";
    const current = NAV.findIndex(([id]) => id === view);
    NAV.forEach(([, title], index) => {
      const item = doc.createElement("li");
      const number = doc.createElement("span");
      number.className = "n";
      number.setAttribute("aria-hidden", "true");
      number.textContent = index < current ? "✓" : String(index + 1);
      item.append(number, doc.createTextNode(title));
      if (index < current) item.className = "done";
      if (index === current) {
        item.className = "current";
        item.setAttribute("aria-current", "step");
      }
      list.append(item);
    });
    $("#steps-nav").hidden = current < 0;
  }

  // ── Telas ──────────────────────────────────────────────────────────────
  function render(view) {
    renderNav(view);
    if (view === "auto-welcome") renderWelcome();
    if (view === "auto-connect") renderConnect();
    if (view === "auto-where") renderWhere();
    if (view === "auto-review") renderReview();
    if (view === "auto-install") renderProgress();
    if (view === "auto-done") renderDone();
  }

  function renderWelcome() {
    for (const element of $$("[data-auto-name]")) element.textContent = adapter.name;
    $("#a-requirements").textContent = adapter.requirements.join("; ");
    $("#a-version").textContent = release.tag
      ? `Versão que será instalada: ${release.tag}.`
      : "Versão que será instalada: a mais recente publicada.";
    $("#a-unavailable").hidden = available();
    $("#a-start").disabled = !available();
  }

  function renderConnect() {
    const list = $("#a-token-steps");
    list.textContent = "";
    for (const text of auto().tokenSteps) list.append(deps.richText(doc.createElement("li"), text));
    $("#a-token-link").href = auto().tokenUrl;
    const resuming = progress.phase === "install" || progress.phase === "done";
    $("#a-resume-notice").hidden = !resuming;
    $("#a-resume-notice-text").textContent = !resuming
      ? ""
      : progress.phase === "done"
        ? // Refazer as configurações troca o AUTH_SECRET: a API substitui todas
          // as variáveis e devolve os valores mascarados, então não há como manter o atual.
          `A instalação em ${progress.domain} já terminou. Conectar de novo grava um código de instalação novo e troca as chaves do site. Se você já criou o acesso de dono no /instalar, volte: isso desconectaria o painel e apagaria a senha do e-mail de envio.`
        : `Há uma instalação começada em ${progress.domain || "um endereço temporário"}. Cole a chave de acesso de novo: por segurança, ela não fica salva. O assistente continua de onde parou.`;
    $("#a-no-plan-req").textContent = adapter.requirements.join("; ");
  }

  function renderWhere() {
    const select = $("#a-plan");
    select.textContent = "";
    const compatible = account.plans.filter((plan) => plan.compatible);
    if (compatible.length !== 1) {
      const placeholder = doc.createElement("option");
      placeholder.value = "";
      placeholder.textContent = "Escolha o plano";
      select.append(placeholder);
    }
    for (const plan of account.plans) {
      const option = doc.createElement("option");
      option.value = String(plan.id);
      option.textContent = plan.compatible
        ? `${plan.label} · pedido ${plan.id}`
        : `${plan.label} · pedido ${plan.id} (sem Node.js ou não conferido)`;
      option.disabled = !plan.compatible;
      select.append(option);
    }
    if (compatible.length === 1) select.value = String(compatible[0].id);
    const list = $("#a-domains");
    list.textContent = "";
    for (const domain of account.domains) {
      const option = doc.createElement("option");
      option.value = domain;
      list.append(option);
    }
    syncModeFields();
  }

  function selectedMode() {
    return $$('input[name="a-mode"]').find((input) => input.checked)?.value ?? "";
  }

  function syncModeFields() {
    const mode = selectedMode();
    for (const box of $$("[data-mode-fields]")) box.hidden = box.dataset.modeFields !== mode;
  }

  function renderReview() {
    const summary = $("#a-summary");
    summary.textContent = "";
    const rows = [
      [
        "Endereço",
        progress.domainMode === "temp"
          ? "Endereço temporário gratuito, gerado na instalação"
          : `https://${progress.domain}`,
      ],
      ["Plano", `${progress.planLabel} · pedido ${progress.orderId}`],
      ["Nome do site", progress.siteName],
      ["Versão", progress.tag],
    ];
    for (const [term, value] of rows) {
      const dt = doc.createElement("dt");
      dt.textContent = term;
      const dd = doc.createElement("dd");
      dd.textContent = value;
      summary.append(dt, dd);
    }
    const list = $("#a-plan-list");
    list.textContent = "";
    for (const step of auto().steps) {
      const item = doc.createElement("li");
      item.textContent = step.plan(progress);
      list.append(item);
    }
    $("#a-details").textContent = auto().details(progress).join("\n");
  }

  function renderProgress() {
    const list = $("#a-progress");
    list.textContent = "";
    for (const step of auto().steps) {
      const state = statuses[step.id] ?? {
        status: isDone(progress, step.id) ? "done" : "todo",
        detail: "",
      };
      const item = doc.createElement("li");
      item.className = state.status;
      item.dataset.step = step.id;
      const mark = doc.createElement("span");
      mark.className = "mark";
      mark.setAttribute("aria-hidden", "true");
      mark.textContent = { done: "✓", failed: "!", running: "…", todo: "" }[state.status] ?? "";
      const text = doc.createElement("div");
      text.className = "t";
      text.textContent = step.title;
      const label = doc.createElement("span");
      label.className = "sr-only";
      label.textContent = {
        done: " (concluída)",
        failed: " (falhou)",
        running: " (em andamento)",
        todo: " (a fazer)",
      }[state.status];
      text.append(label);
      if (state.detail) {
        const detail = doc.createElement("div");
        detail.className = "s";
        detail.textContent = state.detail;
        text.append(detail);
      }
      item.append(mark, text);
      list.append(item);
    }
    $("#a-log").textContent = log.slice(-400).join("\n");
  }

  function renderDone() {
    const url = `https://${progress.domain}`;
    const link = $("#a-site-link");
    link.href = url;
    link.textContent = url;
    const installer = $("#a-installer-link");
    installer.href = `${url}/instalar`;
    installer.textContent = `Abrir ${progress.domain}/instalar`;
    $("#a-install-code").textContent = secrets.installCode;
    const notes = $("#a-notes");
    notes.textContent = "";
    for (const text of auto().notes?.(progress) ?? []) {
      notes.append(deps.richText(doc.createElement("p"), text));
    }
    notes.hidden = notes.childElementCount === 0;
    $("#a-new-code").hidden = !resumed;
    $("#a-token-link-done").href = auto().tokenUrl;
  }

  // ── Conectar ───────────────────────────────────────────────────────────
  $("#a-start").addEventListener("click", () => {
    if (available()) display("auto-connect");
  });
  $("#a-guided").addEventListener("click", () => deps.goGuided(adapter.id));
  $("#a-connect-back").addEventListener("click", () =>
    progress.phase ? deps.goHome() : display("auto-welcome"),
  );

  $("#a-connect-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = $("#a-token");
    const value = input.value.trim();
    setError("token", "");
    $("#a-no-plan").hidden = true;
    if (!value) {
      setError("token", "Cole a chave de acesso gerada no painel.");
      input.focus();
      return;
    }
    if (!fetchFn) return;
    const status = $("#a-connect-status");
    status.textContent = "Conectando…";
    const candidate = createClient({
      origin: auto().apiOrigin,
      token: value,
      fetch: fetchFn,
      sleep,
    });
    try {
      account = await auto().readAccount(candidate);
    } catch (error) {
      status.textContent = "";
      setError(
        "token",
        error instanceof ApiError && error.status === 401
          ? "Esta chave não foi aceita. Ela pode ter expirado ou sido copiada pela metade. Gere outra e cole de novo."
          : error instanceof Error
            ? error.message
            : String(error),
      );
      input.focus();
      return;
    }
    token = value;
    client = candidate;
    // O campo não guarda a chave depois de conectar; ela fica só no cliente.
    input.value = "";
    input.type = "password";
    const compatible = account.plans.filter((plan) => plan.compatible).length;
    if (progress.phase === "install" || progress.phase === "done") {
      status.textContent = "Conta conectada.";
      display("auto-install");
      install(true);
      return;
    }
    if (compatible === 0) {
      status.textContent = "";
      $("#a-no-plan").hidden = false;
      return;
    }
    status.textContent = `Conta conectada. ${compatible === 1 ? "Encontramos 1 plano" : `Encontramos ${compatible} planos`} com Node.js.`;
    display("auto-where");
  });

  // ── Onde instalar ──────────────────────────────────────────────────────
  for (const radio of $$('input[name="a-mode"]')) {
    radio.addEventListener("change", () => {
      syncModeFields();
      setError("domainMode", "");
    });
  }
  $("#a-where-back").addEventListener("click", () => display("auto-connect"));
  $("#a-where-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = {
      orderId: $("#a-plan").value,
      domainMode: selectedMode(),
      domain: $("#a-domain").value,
      subdomain: $("#a-subdomain").value,
      parent: $("#a-parent").value,
      siteName: $("#a-site-name").value,
    };
    const { target, errors } = auto().checkTarget(account, input);
    for (const key of ["orderId", "domainMode", "domain", "subdomain", "parent", "siteName"]) {
      setError(key, errors[key]);
    }
    if (!target) {
      const first = {
        orderId: "#a-plan",
        domainMode: 'input[name="a-mode"]',
        domain: "#a-domain",
        subdomain: "#a-subdomain",
        parent: "#a-parent",
        siteName: "#a-site-name",
      }[Object.keys(errors).find((key) => errors[key]) ?? ""];
      if (first) $(first)?.focus();
      return;
    }
    progress = {
      ...emptyProgress(),
      provider: adapter.id,
      orderId: target.orderId,
      planLabel: target.planLabel,
      domainMode: target.domainMode,
      domain: target.domain,
      siteName: target.siteName,
      tag: release.tag,
      dist: release.dist,
      repository: release.repository,
    };
    display("auto-review");
  });

  // ── Revisar e instalar ─────────────────────────────────────────────────
  $("#a-review-back").addEventListener("click", () => display("auto-where"));
  $("#a-install").addEventListener("click", () => {
    if (!client) return;
    progress.phase = "install";
    save();
    display("auto-install");
    install(false);
  });

  function context() {
    return { client, progress, secrets, save, log: addLog, sleep, now: nowMs };
  }

  function setRunning(title) {
    $("#a-install-title").textContent = title;
    $("#a-failure").hidden = true;
    $("#a-undo-confirm").hidden = true;
    $("#a-undo-result").hidden = true;
    $("#a-keep-open").hidden = false;
    $("#a-install-lead").hidden = false;
  }

  async function install(resume) {
    if (running || !client) return;
    running = true;
    setRunning("Instalando seu site");
    const steps = auto().steps;
    const ctx = context();
    if (resume) {
      const before = doneIds(progress);
      prepareResume(steps, ctx);
      resumed = before.includes("config") && !isDone(progress, "config");
      addLog(`Retomando a instalação em ${progress.domain || "endereço temporário"}.`);
      // Sem build começado, instala a versão publicada agora: a branch dist só
      // guarda a mais recente e a anterior. Com build começado, acompanha esse
      // build com a versão dele, para não declarar instalada uma versão que
      // não foi enviada (o deploy esquece o build quando ele falha).
      if (
        !isDone(progress, "deploy") &&
        !progress.buildUuid &&
        available() &&
        progress.tag !== release.tag
      ) {
        addLog(`Versão atualizada de ${progress.tag} para ${release.tag}.`);
        progress.tag = release.tag;
        progress.dist = release.dist;
        progress.repository = release.repository;
        save();
      }
    } else {
      addLog(`Instalação de ${progress.tag} pelo assistente (${adapter.name}).`);
    }
    statuses = {};
    renderProgress();
    try {
      await runSteps(steps, ctx, (id, status, detail) => {
        statuses[id] = { status, detail };
        const step = steps.find((item) => item.id === id);
        $("#a-progress-live").textContent = `${step?.title}: ${
          { done: "concluída", failed: "falhou", running: "em andamento", todo: "" }[status]
        }`;
        renderProgress();
      });
    } catch (error) {
      running = false;
      showFailure(error);
      return;
    }
    running = false;
    progress.phase = "done";
    save();
    addLog(`Instalação concluída. Requisições à API: ${client.requests()}.`);
    display("auto-done");
  }

  function showFailure(error) {
    const stepError = error instanceof StepError ? error : null;
    $("#a-install-title").textContent = "A instalação parou";
    $("#a-install-lead").hidden = true;
    $("#a-keep-open").hidden = true;
    $("#a-failure").hidden = false;
    $("#a-fail-message").textContent =
      error instanceof Error ? error.message : "Erro desconhecido.";
    const unauthorized = error instanceof ApiError && error.status === 401;
    $("#a-fail-hint").textContent = unauthorized
      ? "Gere uma chave nova no painel e conecte de novo: o assistente continua de onde parou."
      : stepError?.hint ||
        "Tente de novo: os passos concluídos não são refeitos. Se repetir, baixe o registro e peça ajuda no projeto.";
    // Sem retry (endereço com site), a saída é escolher outro endereço. Se algo
    // já foi criado, repetir daria no mesmo erro: só resta desfazer.
    const action = unauthorized ? "reconnect" : stepError && !stepError.retry ? "where" : "retry";
    const created = Boolean(
      progress.siteRequested || progress.dbRequested || progress.mailRequested,
    );
    const retry = $("#a-retry");
    retry.hidden = action === "where" && created;
    if (retry.hidden && !stepError?.hint) {
      $("#a-fail-hint").textContent =
        "Use “Desfazer o que foi criado” e comece de novo. Se repetir, baixe o registro e peça ajuda no projeto.";
    }
    retry.dataset.action = action;
    retry.textContent = {
      reconnect: "Conectar de novo",
      where: "Escolher outro endereço",
      retry: "Tentar de novo",
    }[action];
    $("#a-install-title").focus();
  }

  $("#a-retry").addEventListener("click", () => {
    const action = $("#a-retry").dataset.action;
    if (action === "reconnect") {
      client = null;
      token = "";
      display("auto-connect");
      return;
    }
    if (
      action === "where" &&
      !progress.siteRequested &&
      !progress.dbRequested &&
      !progress.mailRequested
    ) {
      // Nada foi criado: recomeça a escolha do endereço, com a mesma conta.
      progress = emptyProgress();
      clearProgress(storage, AUTO_STORAGE_KEY);
      display("auto-where");
      return;
    }
    install(false);
  });

  // ── Desfazer ───────────────────────────────────────────────────────────
  function undoPlan() {
    /** @type {string[]} */
    const items = [];
    if (progress.siteRequested && progress.domain) {
      items.push(
        progress.siteVhost && progress.siteVhost !== "addon"
          ? `As configurações do site ${progress.domain}. O site fica, porque é o site principal da conta: o assistente nunca apaga o site principal.`
          : `O site ${progress.domain}, com os arquivos e as configurações dele`,
      );
    }
    if (progress.dbRequested && progress.dbName) items.push(`O banco de dados ${progress.dbName}`);
    if (progress.mailRequested && progress.mailAddress) {
      items.push(`A caixa de e-mail ${progress.mailAddress}, criada para o e-mail de envio`);
    }
    return items;
  }

  $("#a-undo").addEventListener("click", () => {
    const list = $("#a-undo-list");
    list.textContent = "";
    const items = undoPlan();
    for (const text of items.length
      ? items
      : ["Nada: o assistente ainda não criou nada na conta."]) {
      const item = doc.createElement("li");
      item.textContent = text;
      list.append(item);
    }
    $("#a-undo-ok").checked = false;
    setError("undo", "");
    $("#a-failure").hidden = true;
    $("#a-undo-confirm").hidden = false;
    $("#a-undo-run").focus();
  });
  $("#a-undo-cancel").addEventListener("click", () => {
    $("#a-undo-confirm").hidden = true;
    $("#a-failure").hidden = false;
  });
  $("#a-undo-run").addEventListener("click", async () => {
    if (running || !client) return;
    if (!$("#a-undo-ok").checked) {
      setError("undo", "Marque a confirmação para desfazer.");
      return;
    }
    running = true;
    $("#a-undo-run").disabled = true;
    const results = await undoSteps(auto().steps, context());
    running = false;
    $("#a-undo-run").disabled = false;
    const list = $("#a-undo-results");
    list.textContent = "";
    const failed = results.some((result) => !result.ok);
    for (const result of results.length
      ? results
      : [{ ok: true, message: "Nada a desfazer: o assistente não tinha criado nada." }]) {
      const item = doc.createElement("li");
      item.textContent = result.message;
      list.append(item);
    }
    $("#a-undo-confirm").hidden = true;
    $("#a-undo-result").hidden = false;
    $("#a-install-title").textContent = failed ? "Parte não foi desfeita" : "Instalação desfeita";
    if (!failed) {
      progress = emptyProgress();
      secrets = emptySecrets();
      clearProgress(storage, AUTO_STORAGE_KEY);
    }
    $("#a-install-title").focus();
  });
  $("#a-undo-home").addEventListener("click", () => {
    reset();
    deps.goHome();
  });

  for (const button of $$("[data-download-log]")) {
    button.addEventListener("click", () =>
      download("registro-da-instalacao.txt", `${log.join("\n")}\n`),
    );
  }

  // ── Pronto ─────────────────────────────────────────────────────────────
  $("#a-copy-code").addEventListener("click", async () => {
    const status = $("#a-done-status");
    try {
      if (!clipboard?.writeText) throw new Error("sem clipboard");
      await clipboard.writeText(secrets.installCode);
      status.textContent = "O código foi copiado.";
    } catch {
      status.textContent = "Não foi possível copiar. Selecione o código e copie manualmente.";
    }
  });
  $("#a-download-summary").addEventListener("click", () => {
    const lines = [
      "Open Real Estate: resumo da instalação automática",
      `Endereço: https://${progress.domain}`,
      `Instalador: https://${progress.domain}/instalar`,
      `Versão: ${progress.tag}`,
      `Plano: ${progress.planLabel} (pedido ${progress.orderId})`,
      `Banco de dados: ${progress.dbName} (usuário ${progress.dbName}, servidor 127.0.0.1)`,
      progress.mailboxId && !progress.mailSkip
        ? `E-mail de envio: ${progress.mailAddress} (criado pelo assistente)`
        : "E-mail de envio: não configurado pelo assistente (veja a tela final ou o painel do site)",
      "Senhas, chaves e o código de instalação não fazem parte deste arquivo.",
    ];
    download("resumo-da-instalacao.txt", `${lines.join("\n")}\n`);
  });
  $("#a-finish").addEventListener("click", () => {
    if (!$("#a-code-saved").checked) {
      setError("code-saved", "Confirme que guardou o código de instalação.");
      $("#a-code-saved").focus();
      return;
    }
    reset();
    deps.goHome();
  });
  $("#a-code-saved").addEventListener("change", () => setError("code-saved", ""));

  // ── Ciclo de vida ──────────────────────────────────────────────────────
  /** Esquece tudo: token, segredos, progresso salvo e registro. */
  function reset() {
    clearProgress(storage, AUTO_STORAGE_KEY);
    token = "";
    client = null;
    account = null;
    progress = emptyProgress();
    secrets = emptySecrets();
    resumed = false;
    log = [];
    statuses = {};
    $("#a-token").value = "";
    $("#a-code-saved").checked = false;
  }

  /** Instalação começada numa página anterior, se houver. */
  function saved() {
    const data = loadProgress(storage, AUTO_STORAGE_KEY, AUTO_SAVED_FIELDS);
    if (!data || (data.phase !== "install" && data.phase !== "done")) return null;
    const owner = deps.adapters.find((item) => item.id === data.provider && item.automatic);
    return owner ? { data, adapter: owner } : null;
  }

  return {
    render,
    saved,
    reset,
    /** Escolha de um adaptador automático na tela inicial. */
    choose(item) {
      if (adapter?.id !== item.id) reset();
      adapter = item;
      display("auto-welcome");
    },
    /** Continuar a instalação salva: pede o token e segue. */
    resume() {
      const found = saved();
      if (!found) return;
      adapter = found.adapter;
      progress = { ...emptyProgress(), ...found.data };
      secrets = emptySecrets();
      display("auto-connect");
    },
    get adapter() {
      return adapter;
    },
    /** Só para os testes. */
    get state() {
      return { progress, secrets, log, hasToken: Boolean(token) };
    },
  };
}
