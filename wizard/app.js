// Interface do wizard de instalação (ADR-009). Roda só no navegador. No
// caminho guiado, a única requisição é a do release.json da própria página
// (versão mais recente); no automático (auto.js), as chamadas vão só para a
// API do provedor. Senhas e chaves ficam só na memória (objetos state e
// secrets); o que vai para o armazenamento do navegador passa por
// lib/progress.js, que grava só campos não secretos.
import { createAutomatic } from "./auto.js";
import { createGuidedUpdate } from "./guided-update.js";
import {
  buildEnv,
  checkBaseUrl,
  checkDatabase,
  checkMediaDir,
  checkSmtp,
  checkThemesDir,
  generateAuthSecret,
  generateDatabasePassword,
  generateInstallCode,
  maskDatabaseUrl,
  toDotenv,
} from "./lib/config.js";
import { clearProgress, loadProgress, saveProgress } from "./lib/progress.js";
import { parseReleases, parseUpdateLink, parseVariables, zipName, zipUrl } from "./lib/releases.js";
import { HOSTING_REQUIREMENTS, isStale, orderAdapters, STEP_IDS } from "./providers/contract.js";
import { adapters as registeredAdapters } from "./providers/index.js";

export const DEFAULT_REPOSITORY = "angelojrp/imobiliaria-aberta";

function initialState() {
  return {
    provider: "",
    step: "home",
    baseUrl: "",
    hostingDone: false,
    dbHost: "127.0.0.1",
    dbPort: "3306",
    dbName: "",
    dbUser: "",
    dbPassword: "",
    mediaDir: "",
    themesDir: "",
    emailSkipped: false,
    smtpHost: "",
    smtpPort: "587",
    smtpUser: "",
    smtpPassword: "",
    smtpFrom: "",
    secretsShown: false,
    codeSaved: false,
    varsDone: false,
  };
}

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Inicia o wizard no documento. As dependências do navegador podem ser
 * trocadas nos testes.
 */
export function start({
  document: doc = globalThis.document,
  storage = defaultStorage(),
  fetch: fetchFn = globalThis.fetch?.bind(globalThis),
  clipboard = globalThis.navigator?.clipboard,
  adapters = registeredAdapters,
  now = () => new Date(),
  sleep = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms)),
} = {}) {
  const win = doc.defaultView;

  // Sem frame-ancestors (a CSP vai em <meta>), a página se recusa a rodar
  // dentro de outra: evita que alguém a embuta para capturar cliques.
  if (win && win.top !== win.self) {
    doc.body.textContent = "";
    const link = doc.createElement("a");
    link.href = win.location.href;
    link.target = "_top";
    link.textContent = "Abrir o assistente de instalação numa aba própria";
    doc.body.append(link);
    return null;
  }

  const ordered = orderAdapters(adapters);
  let state = initialState();
  let secrets = { authSecret: "", installCode: "" };
  let regenerated = false;
  // `dist`: branch pública com o ZIP da versão, usada pelo caminho automático.
  // `releases`: versões publicadas com as marcas das notas, para a atualização.
  const release = {
    repository: DEFAULT_REPOSITORY,
    tag: "",
    dist: "",
    /** @type {import("./lib/releases.js").Release[]} */
    releases: [],
    /** @type {Map<string, import("./lib/releases.js").VariableInfo>} */
    variables: new Map(),
  };

  const $ = (selector, root = doc) => root.querySelector(selector);
  const $$ = (selector, root = doc) => [...root.querySelectorAll(selector)];
  const view = (id) => $(`[data-view="${id}"]`);
  const adapter = () => ordered.find((item) => item.id === state.provider) ?? null;
  const stepOf = (id) => adapter()?.steps.find((step) => step.id === id);
  const persist = () => saveProgress(storage, state);

  // Texto com **negrito** e `código`, montado com nós de texto (sem HTML).
  function richText(target, text) {
    for (const part of text.split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        const bold = doc.createElement("b");
        bold.textContent = part.slice(2, -2);
        target.append(bold);
      } else if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
        const code = doc.createElement("code");
        code.textContent = part.slice(1, -1);
        target.append(code);
      } else if (part) {
        target.append(doc.createTextNode(part));
      }
    }
    return target;
  }

  // Roteiro guiado de atualização (#136), usado pelo caminho automático e pelo
  // caminho sem chave de acesso.
  const guide = createGuidedUpdate({
    doc,
    win,
    clipboard,
    release,
    display: (target) => show(target),
    goHome: () => show("home"),
    goUpdateStart: () => show("auto-update-start"),
    richText,
  });

  const automatic = createAutomatic({
    doc,
    win,
    storage,
    fetchFn,
    sleep,
    nowMs: () => now().getTime(),
    clipboard,
    release,
    adapters: ordered,
    guide,
    goGuidedUpdate: (item, hint) => guide.beginManual(item, hint),
    display: (target) => show(target),
    goHome: () => show("home"),
    goGuided: (id) => guided(id),
    richText,
  });

  // ── Campos ──────────────────────────────────────────────────────────────
  function fillFields() {
    for (const input of $$("[data-field]")) {
      const key = input.dataset.field;
      if (input.type === "checkbox") input.checked = Boolean(state[key]);
      else input.value = state[key] ?? "";
    }
  }

  function setMessage(kind, key, message) {
    const element = doc.getElementById(`${kind}-${key}`);
    if (!element) return;
    element.textContent = message ?? "";
    element.hidden = !message;
    if (kind === "e") {
      const input = $(`[data-field="${key}"]`);
      if (input) {
        if (message) input.setAttribute("aria-invalid", "true");
        else input.removeAttribute("aria-invalid");
      }
    }
  }

  function showErrors(errors, keys) {
    for (const key of keys) setMessage("e", key, errors[key]);
    const first = keys.find((key) => errors[key]);
    if (first) $(`[data-field="${first}"]`)?.focus();
    return !first;
  }

  doc.addEventListener("input", (event) => {
    const input = event.target;
    const key = input?.dataset?.field;
    if (!key) return;
    state[key] = input.type === "checkbox" ? input.checked : input.value;
    setMessage("e", key, "");
    if (key === "mediaDir") setMessage("w", key, checkMediaDir(input.value).warning);
    if (key === "themesDir") setMessage("w", key, checkThemesDir(input.value).warning);
    if (key === "dbHost") setMessage("w", key, checkDatabase(state).warnings.dbHost);
    persist();
  });
  doc.addEventListener("change", (event) => {
    // Checkboxes e selects disparam change; o input acima já trata os textos.
    const input = event.target;
    if (input?.dataset?.field && (input.type === "checkbox" || input.tagName === "SELECT")) {
      input.dispatchEvent(new win.Event("input", { bubbles: true }));
    }
  });

  // ── Validação por etapa ───────────────────────────────────────────────
  // Cada função devolve os erros sem mexer na tela; `apply` normaliza o
  // estado com os valores conferidos.
  const validators = {
    hosting(apply) {
      const url = checkBaseUrl(state.baseUrl);
      if (apply && !url.error) state.baseUrl = url.value;
      return {
        baseUrl: url.error,
        hostingDone: state.hostingDone
          ? undefined
          : "Marque quando tiver criado a aplicação e ativado o https.",
      };
    },
    database() {
      return checkDatabase(state).errors;
    },
    media(apply) {
      const media = checkMediaDir(state.mediaDir);
      const themes = checkThemesDir(state.themesDir, state.mediaDir);
      if (apply && !media.error) state.mediaDir = media.value;
      if (apply && !themes.error) state.themesDir = themes.value;
      return { mediaDir: media.error, themesDir: themes.error };
    },
    email() {
      return state.emailSkipped ? {} : checkSmtp(state);
    },
    config() {
      return {
        codeSaved: state.codeSaved ? undefined : "Confirme que guardou o código.",
        varsDone: state.varsDone ? undefined : "Confirme que criou as variáveis no painel.",
      };
    },
  };
  const hasErrors = (errors) => Object.values(errors).some(Boolean);

  // Antes das etapas 5 e 6, todos os dados precisam estar completos. Ao
  // retomar, as senhas não existem mais: o wizard volta à etapa delas.
  function firstIncomplete(target) {
    const limit = STEP_IDS.indexOf(target);
    for (const id of ["hosting", "database", "media", "email"]) {
      if (STEP_IDS.indexOf(id) >= limit) break;
      if (hasErrors(validators[id](false))) return id;
    }
    return null;
  }

  // ── Navegação ─────────────────────────────────────────────────────────
  function renderSteps() {
    const list = $("#steps");
    list.textContent = "";
    const current = STEP_IDS.indexOf(state.step);
    adapter()?.steps.forEach((step, index) => {
      const item = doc.createElement("li");
      const number = doc.createElement("span");
      number.className = "n";
      number.setAttribute("aria-hidden", "true");
      number.textContent = index < current ? "✓" : String(index + 1);
      item.append(number, doc.createTextNode(step.title));
      if (index < current) {
        item.className = "done";
        const hidden = doc.createElement("span");
        hidden.className = "sr-only";
        hidden.textContent = " (concluída)";
        item.append(hidden);
      }
      if (index === current) {
        item.className = "current";
        item.setAttribute("aria-current", "step");
      }
      list.append(item);
    });
  }

  function renderInstructions(section, step) {
    const box = $("[data-instructions]", section);
    if (!box) return;
    box.textContent = "";
    const list = doc.createElement("ol");
    list.className = "olist";
    for (const text of step.instructions) {
      list.append(richText(doc.createElement("li"), text));
    }
    box.append(list);
    const base = `providers/${adapter().id}/`;
    for (const image of step.images ?? []) {
      const figure = doc.createElement("figure");
      figure.className = "shot";
      const img = doc.createElement("img");
      img.src = base + image.src;
      img.alt = image.alt;
      img.loading = "lazy";
      figure.append(img);
      box.append(figure);
    }
  }

  function showGuided(target, focus = true) {
    state.step = target;
    for (const section of $$("[data-view]")) section.hidden = section.dataset.view !== target;
    $("#change-provider").hidden = false;
    $("#brand-sub").textContent = `Atualização guiada · ${guide.adapter?.name ?? ""}`;
    guide.render(target);
    doc.title = `${$("h1", view(target))?.textContent ?? ""} · Atualização assistida`;
    if (focus) {
      win?.scrollTo?.(0, 0);
      $("h1", view(target))?.focus();
    }
  }

  function showAuto(target, focus = true) {
    state.step = target;
    for (const section of $$("[data-view]")) section.hidden = section.dataset.view !== target;
    // Durante e depois da instalação, sair daqui deixaria a instalação sem tela.
    $("#change-provider").hidden = ["auto-install", "auto-done", "auto-updated"].includes(target);
    const update = target === "auto-update-start" || automatic.mode !== "install";
    $("#brand-sub").textContent =
      target === "auto-update-start"
        ? "Atualização assistida"
        : `${update ? "Atualização" : "Instalação"} automática · ${automatic.adapter?.name ?? ""}`;
    automatic.render(target);
    doc.title = `${$("h1", view(target))?.textContent ?? ""} · ${
      update ? "Atualização assistida" : "Instalação assistida"
    }`;
    if (focus) {
      win?.scrollTo?.(0, 0);
      $("h1", view(target))?.focus();
    }
  }

  function show(id, notice, focus = true) {
    if (id.startsWith("auto-")) {
      showAuto(id, focus);
      return;
    }
    if (id.startsWith("upd-") && guide.active) {
      showGuided(id, focus);
      return;
    }
    const target = id === "home" || !adapter() ? "home" : id;
    if (target !== "home") {
      const missing = firstIncomplete(target);
      if (missing && missing !== target) {
        show(missing, notice ?? noticeFor(missing), focus);
        return;
      }
    }
    state.step = target;
    for (const section of $$("[data-view]")) section.hidden = section.dataset.view !== target;
    const inFlow = target !== "home";
    $("#steps-nav").hidden = !inFlow;
    $("#change-provider").hidden = !inFlow;
    $("#brand-sub").textContent = inFlow
      ? `Instalação guiada · ${adapter().name}`
      : "Instalação assistida";

    const section = view(target);
    for (const box of $$("[data-notice]", section)) {
      box.textContent = notice ?? "";
      box.hidden = !notice;
    }
    if (inFlow) {
      const step = stepOf(target);
      for (const heading of $$("[data-step-heading]", section)) heading.textContent = step.heading;
      renderInstructions(section, step);
      renderSteps();
      if (target === "config") renderConfig();
      if (target === "publish") renderPublish();
      doc.title = `${step.title} · Instalação assistida`;
      // Só o caminho grava o progresso: a tela inicial não apaga a etapa salva.
      persist();
    } else {
      doc.title = "Instalação assistida · Imobiliária Aberta";
      renderHome();
    }
    if (focus) {
      win?.scrollTo?.(0, 0);
      $("h1", section)?.focus();
    }
  }

  function noticeFor(step) {
    if (step === "database" && !state.dbPassword) {
      return "Digite de novo a senha do banco: por segurança, ela não fica salva neste navegador.";
    }
    if (step === "email" && !state.smtpPassword && !state.emailSkipped) {
      return "Digite de novo a senha da caixa de e-mail (ela não fica salva neste navegador), ou pule a etapa.";
    }
    return "Confira os dados desta etapa antes de continuar.";
  }

  function next(from) {
    const index = STEP_IDS.indexOf(from);
    show(STEP_IDS[index + 1]);
  }

  function back(from) {
    const index = STEP_IDS.indexOf(from);
    show(index <= 0 ? "home" : STEP_IDS[index - 1]);
  }

  // ── Tela inicial ──────────────────────────────────────────────────────
  function renderHome() {
    const list = $("#providers");
    list.textContent = "";
    for (const item of ordered) {
      const entry = doc.createElement("li");
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "provider";
      button.dataset.provider = item.id;
      const name = doc.createElement("span");
      name.className = "provider-name";
      name.textContent = item.name;
      const badge = doc.createElement("span");
      badge.className = item.mode === "automatic" ? "badge badge-auto" : "badge";
      badge.textContent = item.mode === "automatic" ? "Automático" : "Guiado";
      const summary = doc.createElement("span");
      summary.textContent = item.summary;
      const duration = doc.createElement("span");
      duration.className = "muted";
      duration.textContent = item.duration;
      button.append(name, badge, summary, duration);
      if (item.requirements.length > 0) {
        const requirements = doc.createElement("span");
        requirements.className = "muted";
        requirements.textContent = `Exige: ${item.requirements.join("; ")}.`;
        button.append(requirements);
      }
      if (item.id !== "other" && isStale(item, now())) {
        const stale = doc.createElement("span");
        stale.className = "stale";
        stale.textContent = `Conferido em ${item.checkedAt.split("-").reverse().join("/")}: as telas do painel podem ter mudado.`;
        button.append(stale);
      }
      button.addEventListener("click", () => choose(item.id));
      entry.append(button);
      list.append(entry);
    }

    const requirements = $("#requirements");
    requirements.textContent = "";
    for (const text of HOSTING_REQUIREMENTS) {
      requirements.append(richText(doc.createElement("li"), text));
    }

    const autoSaved = automatic.saved();
    // Começar uma atualização esquece o progresso salvo da automática: com
    // uma em andamento, o corretor continua ou recomeça pelo aviso acima.
    $("#update-start").disabled = Boolean(autoSaved);
    $("#update-start-note").hidden = !autoSaved;
    if (autoSaved) {
      const { data, adapter: owner } = autoSaved;
      $("#resume").hidden = false;
      $("#resume-text").textContent =
        data.mode === "rollback"
          ? `${owner.name}, volta de ${data.domain} para a versão ${data.tag}. A chave de acesso não fica salva: o assistente pede de novo e continua de onde parou. Até o build terminar, o site continua na versão atual.`
          : data.mode === "update"
            ? `${owner.name}, atualização automática de ${data.domain} para a versão ${data.tag}. A chave de acesso não fica salva: o assistente pede de novo e continua de onde parou. Até o build novo terminar, o site continua na versão anterior.`
            : data.phase === "done"
              ? `${owner.name}, instalação automática em ${data.domain} concluída. Se você já criou o acesso de dono no /instalar, não continue: use “Começar de novo”. Continuar grava um código de instalação novo e troca as chaves do site, o que desconecta o painel e apaga a senha do e-mail de envio. Continue só se ainda não abriu o /instalar e perdeu o código. A chave de acesso não fica salva: o assistente pede de novo.`
              : `${owner.name}, instalação automática em ${data.domain || "um endereço temporário"}. A chave de acesso não fica salva: o assistente pede de novo e continua de onde parou. “Começar de novo” esquece esta instalação, mas o que já foi criado fica na conta: para remover, continue e use “Desfazer”.`;
      return;
    }
    const saved = loadProgress(storage);
    const resumable =
      saved &&
      ordered.some((item) => item.id === saved.provider) &&
      STEP_IDS.includes(String(saved.step));
    $("#resume").hidden = !resumable;
    if (resumable) {
      const item = ordered.find((entry) => entry.id === saved.provider);
      const step = item.steps.find((entry) => entry.id === saved.step);
      $("#resume-text").textContent =
        `${item.name}, etapa ${STEP_IDS.indexOf(saved.step) + 1} de ${STEP_IDS.length}: ${step.title}. As senhas não ficam salvas: o assistente pede de novo.`;
    }
  }

  function choose(id) {
    const item = ordered.find((entry) => entry.id === id);
    if (item?.mode === "automatic") {
      state.provider = id;
      automatic.choose(item);
      return;
    }
    guided(id);
  }

  /** Caminho guiado do provedor (também o de um provedor automático). */
  function guided(id) {
    const keep = state.provider === id;
    if (!keep) {
      const fresh = initialState();
      // Os dados preenchidos servem para qualquer provedor; só a etapa recomeça.
      state = { ...state, provider: id, step: "hosting", hostingDone: fresh.hostingDone };
    }
    show("hosting");
  }

  $("#resume-continue").addEventListener("click", () => {
    if (automatic.saved()) {
      automatic.resume();
      return;
    }
    const saved = loadProgress(storage);
    if (!saved) return;
    // Na mesma aba, o estado em memória (com as senhas) continua valendo.
    if (state.provider !== saved.provider) {
      state = { ...initialState(), ...saved, codeSaved: false, varsDone: false };
      fillFields();
    }
    show(String(saved.step));
  });
  $("#resume-restart").addEventListener("click", () => restart());
  $("#update-start").addEventListener("click", () => {
    automatic.forgetLink();
    show("auto-update-start");
  });
  $("#change-provider").addEventListener("click", () => show("home"));

  function restart() {
    clearProgress(storage);
    automatic.reset();
    state = initialState();
    secrets = { authSecret: "", installCode: "" };
    regenerated = false;
    fillFields();
    for (const element of $$(".error, .warning")) element.hidden = true;
    show("home");
  }

  // ── Formulários das etapas ────────────────────────────────────────────
  for (const form of $$("[data-form]")) {
    const id = form.dataset.form;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (id === "email") state.emailSkipped = false;
      const errors = validators[id](true);
      fillFields();
      if (!showErrors(errors, Object.keys(errors))) return;
      next(id);
    });
  }
  for (const button of $$("[data-back]")) {
    button.addEventListener("click", () => back(button.closest("[data-view]").dataset.view));
  }

  $("#skip-email").addEventListener("click", () => {
    state.emailSkipped = true;
    state.smtpPassword = "";
    fillFields();
    next("email");
  });

  $("#generate-db-password").addEventListener("click", () => {
    state.dbPassword = generateDatabasePassword();
    const input = $("#f-dbPassword");
    input.value = state.dbPassword;
    setPasswordVisible(input, true);
    setMessage("e", "dbPassword", "");
  });

  function setPasswordVisible(input, visible) {
    input.type = visible ? "text" : "password";
    const toggle = $(`[data-toggle-password="${input.id}"]`);
    if (toggle) {
      toggle.textContent = visible ? "Esconder" : "Mostrar";
      toggle.setAttribute("aria-pressed", String(visible));
    }
  }
  for (const toggle of $$("[data-toggle-password]")) {
    toggle.addEventListener("click", () => {
      const input = doc.getElementById(toggle.dataset.togglePassword);
      setPasswordVisible(input, input.type === "password");
    });
  }

  // ── Copiar ────────────────────────────────────────────────────────────
  async function copy(text, label, statusId = "copy-status") {
    const status = doc.getElementById(statusId);
    try {
      if (!clipboard?.writeText) throw new Error("sem clipboard");
      await clipboard.writeText(text);
      if (status) status.textContent = `${label} copiado.`;
    } catch {
      if (status) {
        status.textContent = `Não foi possível copiar ${label}. Selecione o valor e copie manualmente.`;
      }
    }
  }
  for (const button of $$("[data-copy-field]")) {
    button.addEventListener("click", () => {
      const input = doc.getElementById(button.dataset.copyField);
      if (input.value) copy(input.value, "A senha", "db-status");
    });
  }
  for (const button of $$("[data-copy-code]")) {
    button.addEventListener("click", () => {
      const status = button.closest("[data-view]").dataset.view === "publish";
      copy(secrets.installCode, "O código", status ? "publish-status" : "copy-status");
    });
  }

  // ── G5 · Configurações ────────────────────────────────────────────────
  let showValues = false;

  function ensureSecrets() {
    if (secrets.authSecret && secrets.installCode) return;
    regenerated = state.secretsShown;
    secrets = { authSecret: generateAuthSecret(), installCode: generateInstallCode() };
    state.secretsShown = true;
  }

  function currentEnv() {
    return buildEnv(state, secrets);
  }

  function displayValue(entry) {
    if (!entry.secret || showValues) return entry.value;
    if (entry.name === "DATABASE_URL") return maskDatabaseUrl(entry.value);
    return "••••••••••••";
  }

  function renderConfig() {
    ensureSecrets();
    $("#new-secrets").hidden = !regenerated;
    const rows = $("#env-rows");
    rows.textContent = "";
    for (const entry of currentEnv()) {
      const row = doc.createElement("tr");
      const name = doc.createElement("th");
      name.scope = "row";
      const nameCode = doc.createElement("code");
      nameCode.textContent = entry.name;
      name.append(nameCode);
      const value = doc.createElement("td");
      const valueCode = doc.createElement("code");
      valueCode.textContent = displayValue(entry);
      value.append(valueCode);
      if (entry.name === "AUTH_SECRET" || entry.name === "INSTALL_CODE") {
        const generated = doc.createElement("span");
        generated.className = "muted";
        generated.textContent = " gerado aqui";
        value.append(generated);
      }
      const actions = doc.createElement("td");
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "btn btn-s btn-sm";
      button.textContent = "Copiar";
      button.setAttribute("aria-label", `Copiar o valor de ${entry.name}`);
      button.addEventListener("click", () => copy(entry.value, `O valor de ${entry.name}`));
      actions.append(button);
      row.append(name, value, actions);
      rows.append(row);
    }
    const { skipped } = toDotenv(currentEnv());
    const warning = $("#env-skipped");
    warning.hidden = skipped.length === 0;
    warning.textContent =
      skipped.length === 0
        ? ""
        : `${skipped.join(", ")} tem uma combinação de aspas que não cabe num arquivo .env: crie essa variável copiando o valor pelo botão da linha.`;
    for (const code of $$("[data-install-code]")) code.textContent = secrets.installCode;
    fillFields();
  }

  $("#toggle-values").addEventListener("click", (event) => {
    showValues = !showValues;
    event.currentTarget.textContent = showValues ? "Esconder os valores" : "Mostrar os valores";
    event.currentTarget.setAttribute("aria-pressed", String(showValues));
    renderConfig();
  });
  $("#copy-all").addEventListener("click", () => {
    copy(toDotenv(currentEnv()).text, "Tudo");
  });
  $("#download-env").addEventListener("click", () => {
    const { text } = toDotenv(currentEnv());
    try {
      const blob = new win.Blob([text], { type: "text/plain;charset=utf-8" });
      const url = win.URL.createObjectURL(blob);
      const link = doc.createElement("a");
      link.href = url;
      link.download = "imobiliaria-aberta.env";
      doc.body.append(link);
      link.click();
      link.remove();
      win.setTimeout(() => win.URL.revokeObjectURL(url), 1000);
      $("#copy-status").textContent =
        "Arquivo imobiliaria-aberta.env baixado. Se o painel pedir, renomeie para .env, e apague o arquivo depois de usar.";
    } catch {
      $("#copy-status").textContent = "Não foi possível baixar o arquivo. Use Copiar tudo.";
    }
  });

  // ── G6 · Publicar ─────────────────────────────────────────────────────
  function renderPublish() {
    for (const code of $$("[data-install-code]")) code.textContent = secrets.installCode;
    const link = $("#installer-link");
    const origin = checkBaseUrl(state.baseUrl).value;
    link.href = `${origin}/instalar`;
    link.textContent = `Abrir ${origin.replace(/^https:\/\//, "")}/instalar`;
    const zip = $("#zip-link");
    const hint = $("#zip-hint");
    if (release.tag) {
      const file = zipName(release.releases, release.tag);
      zip.href = zipUrl(release.repository, release.tag, release.releases);
      zip.textContent = `Baixar ${file}`;
      hint.textContent = "Versão mais recente publicada do projeto.";
    } else {
      zip.href = `https://github.com/${release.repository}/releases/latest`;
      zip.textContent = "Abrir a versão mais recente";
      hint.textContent =
        "Baixe o arquivo imobiliaria-aberta-vX.Y.Z.zip da lista de arquivos (Assets) da versão.";
    }
  }

  $("#finish").addEventListener("click", () => restart());

  // Versão mais recente, gravada na publicação da página (release.json).
  async function loadRelease() {
    if (!fetchFn) return;
    try {
      const response = await fetchFn("./release.json", { cache: "no-store", credentials: "omit" });
      if (!response.ok) return;
      const data = await response.json();
      if (typeof data?.tag === "string" && /^v\d+\.\d+\.\d+$/.test(data.tag)) {
        release.tag = data.tag;
      }
      if (typeof data?.repository === "string" && /^[\w.-]+\/[\w.-]+$/.test(data.repository)) {
        release.repository = data.repository;
      }
      if (typeof data?.dist === "string" && /^[A-Za-z0-9._-]+$/.test(data.dist)) {
        release.dist = data.dist;
      }
      release.releases = parseReleases(data?.releases);
      release.variables = parseVariables(data?.variables);
      if (state.step === "publish") renderPublish();
      if (state.step === "auto-welcome") automatic.render("auto-welcome");
      if (state.step === "auto-update-start") automatic.render("auto-update-start");
    } catch {
      // Sem release.json (por exemplo, abrindo o arquivo localmente): link para a página de versões.
    }
  }

  fillFields();
  show("home", undefined, false);
  const ready = loadRelease();

  // Link do aviso de versão nova do painel: abre o modo Atualizar, com o site e
  // a versão da URL (conferidos depois com o que a API mostra). Uma atualização
  // ou instalação salva tem prioridade: o link não a apaga.
  const updateLink = parseUpdateLink(win?.location?.search ?? "");
  if (updateLink) {
    ready.then(() => {
      if (!automatic.saved()) automatic.openUpdate(updateLink);
    });
  }

  return {
    /** Estado atual, só para os testes. */
    get state() {
      return state;
    },
    get secrets() {
      return secrets;
    },
    /** Caminho automático, só para os testes. */
    get automatic() {
      return automatic.state;
    },
    ready,
  };
}
