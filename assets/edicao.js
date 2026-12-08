// Abas da edição do imóvel (#251), como melhoria progressiva: pede confirmação
// antes de sair com alterações não salvas, salva ao mudar de passo, deixa a aba atual à vista no celular e
// fecha os menus (<details>) com um toque fora deles ou com Esc.
(() => {
  const forms = [...document.querySelectorAll("form[data-unsaved]")];
  const serialize = (form) =>
    JSON.stringify(
      [...new FormData(form)].map(([name, value]) => [
        name,
        typeof value === "string" ? value : `${value.name}:${value.size}`,
      ]),
    );
  // data-unsaved="1": o formulário voltou com erro, e o que está nele não foi gravado.
  const saved = new Map(
    forms.map((form) => [form, form.dataset.unsaved === "1" ? null : serialize(form)]),
  );
  // O formulário enviado sai da conta; os outros da tela continuam nela.
  let sent = null;
  document.addEventListener("submit", (event) => {
    sent = event.target;
  });
  window.addEventListener("pageshow", () => {
    sent = null;
  });
  window.addEventListener("beforeunload", (event) => {
    const pending = forms.some((form) => form !== sent && serialize(form) !== saved.get(form));
    // Quem escolhe ficar na página volta a ter o próprio formulário conferido.
    sent = null;
    if (pending) event.preventDefault();
  });

  // Anterior e Próximo: salva antes o único formulário alterado, se ele aceita o
  // passo. Com mais de um, vale a confirmação de saída.
  for (const link of document.querySelectorAll("[data-step-to]")) {
    link.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const changed = forms.filter((form) => serialize(form) !== saved.get(form));
      const [form] = changed;
      if (changed.length !== 1 || !("step" in form.dataset)) return;
      event.preventDefault();
      // O envio recusado pelo navegador não deixa o passo no "Salvar" seguinte.
      const action = form.getAttribute("action");
      form.setAttribute("action", `${action}?ir=${link.dataset.stepTo}`);
      form.requestSubmit();
      setTimeout(() => form.setAttribute("action", action));
    });
  }

  const menus = [...document.querySelectorAll(".offer-more, .ph-menu")];
  document.addEventListener("click", (event) => {
    for (const menu of menus) if (!menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener("keydown", (event) => {
    const menu = menus.find((item) => item.open);
    if (event.key !== "Escape" || !menu || document.querySelector("dialog[open]")) return;
    menu.open = false;
    menu.querySelector("summary").focus();
  });

  const tabs = document.querySelector("[data-property-tabs]");
  const current = tabs?.querySelector("[aria-current]");
  if (current) {
    const reveal = () => {
      tabs.scrollLeft = current.offsetLeft - (tabs.clientWidth - current.offsetWidth) / 2;
    };
    reveal();
    // No Safari, este script pode rodar antes de o CSS valer.
    window.addEventListener("load", reveal);
  }
})();
