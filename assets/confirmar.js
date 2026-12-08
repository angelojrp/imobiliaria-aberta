// Confirmação antes de excluir (#69), como melhoria progressiva: sem este
// script, o link leva à página de confirmação. Com ele, um <dialog> pergunta
// na própria tela, com o foco inicial em "Cancelar", e envia o mesmo POST.
(() => {
  if (typeof HTMLDialogElement !== "function") return;
  let opener = null;

  function build(link) {
    const dialog = document.createElement("dialog");
    dialog.className = "dlg";
    dialog.setAttribute("aria-labelledby", "dlg-titulo");
    const title = document.createElement("h2");
    title.id = "dlg-titulo";
    title.textContent = link.dataset.confirm;
    const text = document.createElement("p");
    text.textContent = link.dataset.confirmText || "Não dá para desfazer.";
    const form = document.createElement("form");
    form.method = "post";
    form.action = link.dataset.confirmAction;
    form.className = "dlg-acts";
    const csrf = document.createElement("input");
    csrf.type = "hidden";
    csrf.name = "_csrf";
    csrf.value = link.dataset.csrf;
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "btn btn-secondary";
    cancel.textContent = "Cancelar";
    cancel.addEventListener("click", () => dialog.close());
    const confirm = document.createElement("button");
    confirm.type = "submit";
    confirm.className = "btn btn-danger";
    confirm.textContent = link.dataset.confirmLabel || "Excluir";
    form.append(csrf, cancel, confirm);
    dialog.append(title, text, form);
    // O foco volta para quem abriu o diálogo.
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (opener) opener.focus();
    });
    // Clique fora do conteúdo fecha.
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    return { dialog, cancel };
  }

  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a[data-confirm]") : null;
    if (!link || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    opener = link;
    const { dialog, cancel } = build(link);
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
})();
