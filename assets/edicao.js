// Abas da edição do imóvel (#251), como melhoria progressiva: pede confirmação
// antes de sair com alterações não salvas e deixa a aba atual à vista no celular.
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

  const tabs = document.querySelector("[data-property-tabs]");
  const current = tabs?.querySelector("[aria-current]");
  if (current) tabs.scrollLeft = current.offsetLeft - (tabs.clientWidth - current.offsetWidth) / 2;
})();
