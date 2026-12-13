// Roteiro guiado de atualização (#136): para as versões que mudam o banco ou a
// configuração, ou quando não dá para conferir as marcas, e para quem atualiza
// sem chave de acesso. As etapas: ler as notas (com as seções Migrações e
// Configuração em destaque), fazer o backup, criar as variáveis obrigatórias,
// publicar, conferir e, se der errado, voltar.
//
// No caminho automático (auto.js), a revisão das versões faz o papel das notas
// e o build sai pela API depois do backup confirmado (`onPublish`). No caminho
// sem chave, o corretor informa o site e a versão no ar e envia o ZIP.
//
// Segurança: os valores das variáveis ficam só na memória desta página; nada
// do roteiro vai para o armazenamento do navegador nem para o endereço.
import { checkBaseUrl, quoteEnvValue } from "./lib/config.js";
import {
  configChanges,
  configPlan,
  normalizeTag,
  notesUrl,
  reviewUpdate,
  zipName,
  zipUrl,
} from "./lib/releases.js";

/** Roteiro de atualização, para os casos que o assistente não atualiza sozinho. */
export const UPDATE_GUIDE =
  "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/guides/updating.md";

/** Etapas da barra no roteiro sem chave de acesso. */
const NAV_MANUAL = [
  ["upd-version", "Versão no ar"],
  ["upd-before", "Notas"],
  ["upd-backup", "Backup"],
  ["upd-config", "Configuração"],
  ["upd-publish", "Publicar"],
  ["upd-check", "Conferir"],
];

/**
 * Barra de etapas: as anteriores à tela atual saem marcadas.
 * @param {Document} doc
 * @param {string[][]} nav pares [tela, título]
 * @param {string} view
 */
export function renderStepNav(doc, nav, view) {
  const list = doc.querySelector("#steps");
  list.textContent = "";
  const current = nav.findIndex(([id]) => id === view);
  nav.forEach(([, title], index) => {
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
  doc.querySelector("#steps-nav").hidden = current < 0;
}

/**
 * Texto das marcas de uma versão, para as listas de versões.
 * @param {import("./lib/releases.js").Release} item
 */
export function marksText(item) {
  const marks = [];
  if (item.migrations) marks.push("muda o banco de dados (Migrações)");
  if (item.config) marks.push("muda a configuração (Configuração)");
  if (item.security) marks.push("corrige uma falha de segurança");
  return marks.length ? marks.join("; ") : "sem mudança no banco nem na configuração";
}

/** Link Markdown `[texto](url)` vira só o texto: as notas são mostradas como texto. */
const plain = (line) => line.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

/**
 * Lista de versões com o link das notas e as marcas. Das versões com as
 * seções Migrações e Configuração, mostra também o texto delas, em destaque.
 * @param {{ doc: Document, richText: (target: HTMLElement, text: string) => HTMLElement }} ui
 * @param {HTMLElement} list
 * @param {import("./lib/releases.js").Release[]} versions
 * @param {string} repository
 */
export function renderVersions({ doc, richText }, list, versions, repository) {
  list.textContent = "";
  for (const item of versions) {
    const entry = doc.createElement("li");
    const link = doc.createElement("a");
    link.href = notesUrl(repository, item.tag);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = item.tag;
    entry.append(link, doc.createTextNode(`: ${marksText(item)}`));
    for (const [key, title] of [
      ["migrations", "Migrações"],
      ["config", "Configuração"],
    ]) {
      const lines = item[key] ? (item.notes?.[key] ?? []) : [];
      if (lines.length === 0) continue;
      const box = doc.createElement("div");
      box.className = `notes notes-${key}`;
      box.dataset.notes = key;
      const heading = doc.createElement("p");
      heading.className = "notes-title";
      heading.textContent = title;
      box.append(heading);
      /** @type {HTMLElement | null} */
      let bullets = null;
      for (const line of lines) {
        const bullet = /^[-*+]\s+/.test(line);
        if (!bullet) {
          bullets = null;
          box.append(richText(doc.createElement("p"), plain(line)));
          continue;
        }
        if (!bullets) {
          bullets = doc.createElement("ul");
          box.append(bullets);
        }
        bullets.append(richText(doc.createElement("li"), plain(line.replace(/^[-*+]\s+/, ""))));
      }
      entry.append(box);
    }
    list.append(entry);
  }
}

/**
 * A atualização muda o banco, ou não dá para saber: para voltar, é preciso
 * restaurar o backup do banco.
 * @param {import("./lib/releases.js").UpdateReview} review
 */
export function needsRestore(review) {
  return (
    review.status !== "ok" &&
    (review.status === "unknown" || review.versions.some((item) => item.migrations))
  );
}

/**
 * O roteiro precisa da etapa Configuração: há variável nova ou alterada, uma
 * versão pede configuração sem dizer qual, ou não deu para conferir as versões.
 * @param {import("./lib/releases.js").UpdateReview} review
 */
export function needsConfig(review) {
  if (review.status === "unknown") return true;
  const { required, optional, unclear } = configPlan(review.versions, new Map());
  return required.length + optional.length + unclear.length > 0;
}

/**
 * A etapa Configuração só segue com a confirmação do corretor: há variável
 * obrigatória ou sem explicação, ou é preciso conferir nas notas. Só com
 * variáveis opcionais, não há o que confirmar (#435).
 * @param {import("./lib/releases.js").UpdateReview} review
 * @param {Map<string, import("./lib/releases.js").VariableInfo>} variables
 */
export function needsConfirmation(review, variables) {
  if (review.status === "unknown") return true;
  const { required, unclear } = configPlan(review.versions, variables);
  return required.length + unclear.length > 0;
}

/**
 * @param {{
 *   doc: Document,
 *   win: Window | null,
 *   clipboard: { writeText(text: string): Promise<void> } | undefined,
 *   release: {
 *     repository: string,
 *     tag: string,
 *     releases: import("./lib/releases.js").Release[],
 *     variables: Map<string, import("./lib/releases.js").VariableInfo>,
 *   },
 *   display: (view: string) => void,
 *   goHome: () => void,
 *   goUpdateStart: () => void,
 *   richText: (target: HTMLElement, text: string) => HTMLElement,
 * }} deps
 */
export function createGuidedUpdate(deps) {
  const { doc, release, display } = deps;
  const $ = (selector) => doc.querySelector(selector);
  const ui = { doc, richText: deps.richText };

  /**
   * O roteiro em curso.
   * - `automatic`: o build sai pela API (`onPublish`); sem ele, o corretor
   *   envia o ZIP.
   * - `domain`, `fromTag` e `tag`: o site, a versão no ar e a nova.
   * @type {{
   *   adapter: import("./providers/contract.js").Adapter,
   *   automatic: boolean,
   *   domain: string,
   *   fromTag: string,
   *   tag: string,
   *   review: import("./lib/releases.js").UpdateReview | null,
   *   nav: string[][],
   *   onPublish: (() => void) | null,
   *   onBack: (() => void) | null,
   * } | null}
   */
  let route = null;
  let backupDb = false;
  let backupMedia = false;
  let varsDone = false;
  let built = false;
  /** Valores digitados para as variáveis, só na memória. */
  /** @type {Record<string, string>} */
  let values = {};

  function setError(key, message) {
    const element = doc.getElementById(`e-g-${key}`);
    if (!element) return;
    element.textContent = message ?? "";
    element.hidden = !message;
  }

  function reset() {
    route = null;
    backupDb = false;
    backupMedia = false;
    varsDone = false;
    built = false;
    values = {};
  }

  /** Começa um roteiro novo, sem nada confirmado. */
  function begin(next) {
    reset();
    route = next;
  }

  const changes = () => configChanges(route?.review?.versions ?? []);
  const plan = () => configPlan(route?.review?.versions ?? [], release.variables);
  const withConfig = () => Boolean(route?.review && needsConfig(route.review));
  const withConfirmation = () =>
    Boolean(route?.review && needsConfirmation(route.review, release.variables));

  function rich(tag, text) {
    return deps.richText(doc.createElement(tag), text);
  }

  function external(href, text) {
    const link = doc.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = text;
    return link;
  }

  function fillList(selector, items) {
    const list = $(selector);
    list.textContent = "";
    for (const text of items) list.append(rich("li", text));
  }

  function summary(selector) {
    const box = $(selector);
    box.textContent = "";
    for (const [term, value] of [
      ["Site", `https://${route.domain}`],
      ["Versão no ar", route.fromTag],
      ["Versão nova", route.tag],
    ]) {
      const dt = doc.createElement("dt");
      dt.textContent = term;
      const dd = doc.createElement("dd");
      dd.textContent = value;
      box.append(dt, dd);
    }
  }

  // ── Telas ──────────────────────────────────────────────────────────────
  function render(view) {
    if (!route) return;
    renderStepNav(doc, route.automatic ? route.nav : NAV_MANUAL, view);
    for (const element of doc.querySelectorAll("[data-guided-name]")) {
      element.textContent = route.adapter.name;
    }
    if (view === "upd-version") renderVersion();
    if (view === "upd-before") renderBefore();
    if (view === "upd-backup") renderBackup();
    if (view === "upd-config") renderConfig();
    if (view === "upd-publish") renderPublish();
    if (view === "upd-check") renderCheck($("#g-check"), { automatic: false });
  }

  function renderVersion() {
    $("#g-site").value = route.domain ? `https://${route.domain}` : "";
    $("#g-from").value = route.fromTag;
    setError("site", "");
    setError("from", "");
  }

  function renderBefore() {
    const review = route.review;
    summary("#g-summary");
    renderVersions(ui, $("#g-versions"), review.versions, release.repository);
    $("#g-security").hidden = !review.security;
    const texts = {
      ok: [
        "c-info",
        "Estas versões não mudam o banco de dados nem a configuração. Mesmo assim, o roteiro pede o backup antes de publicar.",
      ],
      blocked: [
        "c-warn",
        `${review.blockers.map((item) => item.tag).join(", ")} ${
          review.blockers.length === 1 ? "muda" : "mudam"
        } o banco de dados ou a configuração. Leia as seções em destaque: o backup é obrigatório, e o assistente explica as variáveis novas antes de publicar.`,
      ],
      unknown: [
        "c-warn",
        `A lista de versões publicadas não permite saber se as versões entre a ${route.fromTag} e a ${route.tag} mudam o banco ou a configuração. Leia as notas de cada versão: o roteiro trata a atualização como se mudasse os dois.`,
      ],
      current: [
        "c-ok",
        `O site já está na versão mais recente, a ${route.tag}. Não há o que atualizar.`,
      ],
      ahead: [
        "c-ok",
        `A versão no ar (${route.fromTag}) é mais nova que a mais recente publicada (${route.tag}). Confira a versão no rodapé do painel do site.`,
      ],
    }[review.status];
    const box = $("#g-status");
    box.className = `callout ${texts[0]}`;
    box.textContent = texts[1];
    $("#g-before-next").hidden = review.status === "current" || review.status === "ahead";
  }

  function renderBackup() {
    const restore = route.review ? needsRestore(route.review) : true;
    $("#g-backup-lead").textContent = restore
      ? `Esta atualização muda o banco de dados (ou não deu para conferir). Se algo der errado, voltar à ${route.fromTag} exige restaurar este backup: sem ele, os dados do site podem não voltar.`
      : `Se algo der errado, este backup guarda o site como está hoje, na ${route.fromTag}.`;
    fillList("#g-backup-steps", route.adapter.updateSteps.backup);
    $("#g-backup-db").checked = backupDb;
    $("#g-backup-media").checked = backupMedia;
    $("#g-backup-next").textContent = withConfig()
      ? "Continuar"
      : route.automatic
        ? "Atualizar agora"
        : "Continuar";
    setError("backup", "");
  }

  /** Linha `NOME=valor` para o painel; vazia sem valor ou com um valor que não cabe. */
  function envLine(name) {
    const value = values[name] ?? "";
    if (value === "") return "";
    const quoted = quoteEnvValue(value);
    return quoted === null ? "" : `${name}=${quoted}`;
  }

  function renderConfig() {
    fillList("#g-config-steps", route.adapter.updateSteps.config);
    const { required, optional, unclear } = plan();
    const confirm = withConfirmation();
    $("#g-config-lead").textContent = confirm
      ? "Confira o que é obrigatório e crie antes de publicar: a versão anterior ignora as variáveis a mais."
      : "Não precisa criar nenhuma variável: as desta atualização são opcionais, e o site funciona sem elas. Pode continuar.";
    $("#g-config-how").open = confirm;
    $("#g-vars").textContent = "";
    $("#g-vars").append(...required.map(varField));
    $("#g-vars-optional-box").hidden = optional.length === 0;
    $("#g-vars-optional").textContent = "";
    $("#g-vars-optional").append(...optional.map(varField));
    $("#g-vars-empty").hidden = required.length + optional.length > 0;
    const unknown = route.review?.status === "unknown";
    const notice = $("#g-config-notice");
    notice.hidden = !unknown && unclear.length === 0;
    notice.textContent = unknown
      ? "O assistente não conseguiu conferir as versões. Abra as notas de cada versão, na etapa anterior, e crie as variáveis da seção Configuração, se houver."
      : unclear.length
        ? `As notas de ${unclear.map((item) => item.tag).join(", ")} falam de configuração que o assistente não sabe explicar. Abra as notas e confira a seção Configuração.`
        : "";
    $("#g-copy-all").hidden = required.length === 0;
    $("#g-vars-done-box").hidden = !confirm;
    $("#g-vars-done").checked = varsDone;
    $("#g-config-next").textContent = route.automatic ? "Atualizar agora" : "Continuar";
    $("#g-copy-status").textContent = "";
    setError("vars", "");
  }

  /** Explicação da variável: para que serve e o que colocar (release.json). */
  function explanation(info) {
    const box = doc.createElement("div");
    const purpose = rich("p", info.purpose);
    purpose.className = "hint";
    const list = doc.createElement("dl");
    list.className = "var-info";
    const standard =
      info.default === null ? "nenhum" : info.default === "" ? "vazio" : `\`${info.default}\``;
    for (const [term, text] of [
      ["Sem ela", info.without],
      ["Valores aceitos", info.values],
      ["Padrão", standard],
      ["Exemplo", `\`${info.example}\``],
    ]) {
      const dt = doc.createElement("dt");
      dt.textContent = term;
      list.append(dt, rich("dd", text));
    }
    box.append(purpose, list);
    return box;
  }

  /**
   * Uma variável da etapa Configuração. A obrigatória mostra o campo; a
   * opcional o guarda num bloco fechado, para quem quiser mudar o padrão.
   * @param {import("./lib/releases.js").PlannedVariable} item
   */
  function varField({ name, kind, info }) {
    const optional = info?.required === false;
    const field = doc.createElement("div");
    field.className = "field var";
    field.dataset.var = name;
    const label = doc.createElement("label");
    const id = `g-var-${name}`;
    label.htmlFor = id;
    const code = doc.createElement("code");
    code.textContent = name;
    const badge = doc.createElement("span");
    badge.className = "badge";
    badge.textContent = kind === "added" ? "Variável nova" : "Variável alterada";
    label.append(code, doc.createTextNode(" "), badge);
    if (info) {
      const need = doc.createElement("span");
      need.className = "badge";
      need.textContent = optional ? "Opcional" : "Obrigatória";
      label.append(doc.createTextNode(" "), need);
    }
    field.append(label);
    if (info) field.append(explanation(info));
    for (const item of route.review?.versions ?? []) {
      // A linha de uma variável nova repete a explicação; a de uma alterada diz o que mudou.
      if (info && kind === "added") break;
      for (const line of item.notes?.config ?? []) {
        if (!line.includes(`\`${name}\``)) continue;
        const hint = rich("p", `${item.tag}: ${plain(line.replace(/^[-*+]\s+/, ""))}`);
        hint.className = "hint";
        field.append(hint);
      }
    }
    const input = doc.createElement("input");
    input.className = "input mono";
    input.id = id;
    input.type = "text";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = values[name] ?? "";
    input.dataset.varInput = name;
    const row = doc.createElement("div");
    row.className = "code";
    const line = doc.createElement("code");
    line.dataset.line = name;
    const copy = doc.createElement("button");
    copy.type = "button";
    copy.className = "btn btn-s btn-sm";
    copy.textContent = "Copiar";
    copy.setAttribute("aria-label", `Copiar a linha de ${name}`);
    copy.addEventListener("click", () => {
      const text = envLine(name);
      if (text) copyText(text, `A linha de ${name}`);
    });
    row.append(line, copy);
    const error = doc.createElement("p");
    error.className = "error";
    error.hidden = true;
    const sync = () => {
      values[name] = input.value;
      const text = envLine(name);
      const invalid = input.value !== "" && text === "";
      line.textContent = text || (invalid ? "" : `Preencha o valor de ${name}`);
      copy.disabled = !text;
      error.hidden = !invalid;
      error.textContent = invalid ? "O valor não pode ter quebra de linha." : "";
      if (invalid) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    };
    input.addEventListener("input", sync);
    sync();
    if (optional) {
      const custom = doc.createElement("details");
      const title = doc.createElement("summary");
      title.textContent = "Quero definir um valor";
      custom.append(title, input, row, error);
      custom.open = input.value !== "";
      field.append(custom);
    } else {
      field.append(input, row, error);
    }
    return field;
  }

  async function copyText(text, label) {
    const status = $("#g-copy-status");
    try {
      if (!deps.clipboard?.writeText) throw new Error("sem clipboard");
      await deps.clipboard.writeText(text);
      status.textContent = `${label} copiada.`;
    } catch {
      status.textContent = `Não foi possível copiar ${label.toLowerCase()}. Selecione o texto e copie manualmente.`;
    }
  }

  function renderPublish() {
    const link = $("#g-zip");
    const file = zipName(release.releases, route.tag);
    link.href = zipUrl(release.repository, route.tag, release.releases);
    link.textContent = `Baixar ${file}`;
    fillList("#g-publish-steps", route.adapter.updateSteps.publish);
    $("#g-built").checked = built;
    setError("built", "");
  }

  /**
   * Conferir e, se der errado, voltar: na última tela do roteiro sem chave e
   * na tela final da atualização automática pelo roteiro.
   * @param {HTMLElement} box
   * @param {{ automatic: boolean }} options
   */
  function renderCheck(box, { automatic }) {
    box.textContent = "";
    if (!route?.review) return;
    const url = `https://${route.domain}`;
    const h2 = (text) => {
      const heading = doc.createElement("h2");
      heading.textContent = text;
      box.append(heading);
    };
    h2("Confira a versão nova");
    const steps = doc.createElement("ol");
    steps.className = "olist";
    const site = doc.createElement("li");
    site.append(
      external(url, "Abra o site"),
      doc.createTextNode(" e uma página de imóvel: as fotos devem aparecer."),
    );
    const panel = rich(
      "li",
      `Entre no painel com o acesso de dono: o rodapé da página inicial mostra a versão instalada, que agora deve ser a **${route.tag}**.`,
    );
    const maintenance = rich(
      "li",
      "Se aparecer **Site em manutenção**, as migrações do banco falharam na inicialização. ",
    );
    maintenance.append(
      external(`${url}/instalar`, `Abra ${route.domain}/instalar`),
      doc.createTextNode(
        ": o diagnóstico do banco diz o que aconteceu. Reinicie a aplicação no painel da hospedagem; se o aviso continuar, volte à versão anterior, como abaixo.",
      ),
    );
    steps.append(site, panel, maintenance);
    const { removed } = changes();
    if (removed.length) {
      const names = removed.map((name) => `\`${name}\``).join(", ");
      steps.append(
        rich(
          "li",
          `Com a versão nova funcionando, apague no painel ${
            removed.length === 1
              ? "a variável que ela não usa mais"
              : "as variáveis que ela não usa mais"
          }: ${names}. Antes, a versão anterior ainda precisava delas.`,
        ),
      );
    }
    box.append(steps);

    h2("Se der errado");
    const restore = needsRestore(route.review);
    const back = doc.createElement("ol");
    back.className = "olist";
    const publish = doc.createElement("li");
    publish.append(
      doc.createTextNode(`Publique de novo a versão anterior, a ${route.fromTag}: `),
      external(
        zipUrl(release.repository, route.fromTag, release.releases),
        `baixe ${zipName(release.releases, route.fromTag)}`,
      ),
      doc.createTextNode(" e envie com as mesmas opções."),
    );
    back.append(publish);
    if (restore) {
      back.append(
        rich(
          "li",
          "Restaure o **backup do banco** feito antes da atualização, no painel da hospedagem. Só publicar a versão anterior não basta: o banco já foi migrado, e a versão anterior pode não funcionar com ele.",
        ),
        rich("li", "Reinicie a aplicação no painel."),
      );
    }
    box.append(back);
    const note = doc.createElement("p");
    note.className = "muted";
    note.append(
      doc.createTextNode(
        restore
          ? "Os imóveis e as fotos cadastrados depois do backup se perdem na restauração do banco. "
          : `O banco não mudou: não é preciso restaurar o backup, e as variáveis novas podem ficar.${
              automatic
                ? " Se a opção Voltar à versão anterior aparecer acima, o assistente faz isso por você."
                : ""
            } `,
      ),
      external(`${UPDATE_GUIDE}#se-algo-der-errado`, "Abrir o roteiro de atualização"),
    );
    box.append(note);
  }

  // ── Ações ──────────────────────────────────────────────────────────────
  /** Depois do backup ou da configuração: publicar. */
  function publish() {
    if (!route || !confirmed()) return;
    if (route.automatic) route.onPublish?.();
    else display("upd-publish");
  }

  function confirmed() {
    return backupDb && backupMedia && (!withConfirmation() || varsDone);
  }

  $("#g-version-back").addEventListener("click", () => deps.goUpdateStart());
  $("#g-version-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!route) return;
    const site = checkBaseUrl($("#g-site").value);
    const from = normalizeTag($("#g-from").value);
    setError("site", site.error);
    setError(
      "from",
      from ? "" : "Informe a versão como aparece no rodapé do painel, por exemplo v0.3.0.",
    );
    if (site.error || !from) {
      (site.error ? $("#g-site") : $("#g-from")).focus();
      return;
    }
    if (!release.tag) {
      setError(
        "from",
        "O assistente não conseguiu ler a versão mais recente publicada. Siga o roteiro de atualização.",
      );
      return;
    }
    route.domain = new URL(site.value).hostname;
    route.fromTag = from;
    route.tag = release.tag;
    route.review = reviewUpdate(release.releases, from, release.tag);
    display("upd-before");
  });

  $("#g-before-back").addEventListener("click", () => display("upd-version"));
  $("#g-before-next").addEventListener("click", () => display("upd-backup"));

  $("#g-backup-back").addEventListener("click", () => {
    if (route?.automatic) route.onBack?.();
    else display("upd-before");
  });
  for (const id of ["#g-backup-db", "#g-backup-media"]) {
    $(id).addEventListener("change", () => {
      backupDb = $("#g-backup-db").checked;
      backupMedia = $("#g-backup-media").checked;
      setError("backup", "");
    });
  }
  $("#g-backup-next").addEventListener("click", () => {
    if (!route) return;
    backupDb = $("#g-backup-db").checked;
    backupMedia = $("#g-backup-media").checked;
    if (!backupDb || !backupMedia) {
      setError("backup", "Confirme o backup do banco e o da pasta das fotos antes de continuar.");
      $(backupDb ? "#g-backup-media" : "#g-backup-db").focus();
      return;
    }
    if (withConfig()) display("upd-config");
    else publish();
  });

  $("#g-config-back").addEventListener("click", () => display("upd-backup"));
  $("#g-vars-done").addEventListener("change", () => {
    varsDone = $("#g-vars-done").checked;
    setError("vars", "");
  });
  $("#g-copy-all").addEventListener("click", () => {
    const { required, optional } = plan();
    const lines = [...required, ...optional].map((item) => envLine(item.name)).filter(Boolean);
    if (lines.length) copyText(`${lines.join("\n")}\n`, "Cada linha preenchida");
  });
  $("#g-config-next").addEventListener("click", () => {
    if (!route) return;
    varsDone = $("#g-vars-done").checked;
    if (withConfirmation() && !varsDone) {
      setError("vars", "Confirme que criou as variáveis no painel e salvou.");
      $("#g-vars-done").focus();
      return;
    }
    publish();
  });

  $("#g-publish-back").addEventListener("click", () =>
    display(withConfig() ? "upd-config" : "upd-backup"),
  );
  $("#g-built").addEventListener("change", () => {
    built = $("#g-built").checked;
    setError("built", "");
  });
  $("#g-publish-next").addEventListener("click", () => {
    built = $("#g-built").checked;
    if (!built) {
      setError("built", "Marque quando o build da versão nova terminar.");
      $("#g-built").focus();
      return;
    }
    display("upd-check");
  });

  $("#g-finish").addEventListener("click", () => {
    reset();
    deps.goHome();
  });

  return {
    render,
    reset,
    renderCheck,
    /** Se o backup (e as variáveis, quando há) foi confirmado. */
    confirmed,
    /**
     * Roteiro sem chave de acesso, para um provedor sem API ou por escolha do
     * corretor. `hint` traz o site e a versão do link do painel, se houver.
     * @param {import("./providers/contract.js").Adapter} adapter
     * @param {{ domain: string, from: string } | null} hint
     */
    beginManual(adapter, hint) {
      begin({
        adapter,
        automatic: false,
        domain: hint?.domain ?? "",
        fromTag: hint?.from ?? "",
        tag: release.tag,
        review: null,
        nav: NAV_MANUAL,
        onPublish: null,
        onBack: null,
      });
      display("upd-version");
    },
    /**
     * Roteiro do caminho automático, a partir da revisão das versões: backup,
     * variáveis e, depois, `onPublish` pede o build pela API.
     */
    beginAutomatic({ adapter, domain, fromTag, tag, review, nav, onPublish, onBack }) {
      begin({ adapter, automatic: true, domain, fromTag, tag, review, nav, onPublish, onBack });
      display("upd-backup");
    },
    /**
     * Retoma, sem confirmações, só para a tela final de uma atualização
     * automática pelo roteiro (depois de recarregar a página).
     */
    restore({ adapter, domain, fromTag, tag, review, nav }) {
      if (route?.domain === domain && route.tag === tag) return;
      begin({
        adapter,
        automatic: true,
        domain,
        fromTag,
        tag,
        review,
        nav,
        onPublish: null,
        onBack: null,
      });
    },
    get active() {
      return Boolean(route);
    },
    get adapter() {
      return route?.adapter ?? null;
    },
  };
}
