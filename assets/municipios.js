// UF e município no formulário do imóvel (#163), como melhoria progressiva.
// Sem este script, a pessoa escolhe a UF e toca em "Atualizar municípios", que
// remonta a página com a lista da UF. Com ele, a lista muda ao escolher a UF e
// ganha um campo de busca, sem diferença de acento nem de maiúscula. O valor
// enviado continua sendo o código do município, no mesmo <select>.
(() => {
  const fold = (text) =>
    text
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .trim();

  function setup(picker) {
    const stateSelect = picker.querySelector("[data-city-state]");
    const citySelect = picker.querySelector("[data-city-select]");
    const refresh = picker.querySelector("[data-city-refresh]");
    const hint = picker.querySelector("[data-city-hint]");
    if (!stateSelect || !citySelect) return;

    // Lista da UF atual, lida das opções que o servidor já mandou.
    let cities = [...citySelect.options]
      .filter((option) => option.value !== "")
      .map((option) => ({
        code: option.value,
        name: option.textContent,
        key: fold(option.textContent),
      }));

    const search = document.createElement("input");
    search.type = "search";
    search.autocomplete = "off";
    search.maxLength = 60;
    const searchLabel = document.createElement("label");
    searchLabel.append("Buscar município ", search);
    const searchRow = document.createElement("p");
    searchRow.append(searchLabel);
    citySelect.closest("p").before(searchRow);

    function render() {
      const wanted = fold(search.value);
      const current = citySelect.value;
      const shown = wanted ? cities.filter((city) => city.key.includes(wanted)) : cities;
      // Mantém o escolhido se ele continua na lista; com um só resultado, escolhe-o.
      const chosen = shown.some((city) => city.code === current)
        ? current
        : wanted && shown.length === 1
          ? shown[0].code
          : "";
      const first = document.createElement("option");
      first.value = "";
      first.textContent =
        cities.length === 0
          ? picker.dataset.emptyLabel || "Escolha a UF primeiro"
          : shown.length === 0
            ? "Nenhum município encontrado"
            : "Escolha…";
      const options = shown.map((city) => {
        const option = document.createElement("option");
        option.value = city.code;
        option.textContent = city.name;
        return option;
      });
      citySelect.replaceChildren(first, ...options);
      citySelect.selectedIndex = chosen ? shown.findIndex((city) => city.code === chosen) + 1 : 0;
      searchRow.hidden = cities.length === 0;
    }

    async function load() {
      const uf = stateSelect.value;
      search.value = "";
      if (!uf) {
        cities = [];
        render();
        return;
      }
      try {
        const url = `${picker.dataset.citiesUrl}?uf=${encodeURIComponent(uf)}`;
        const response = await fetch(url, { headers: { accept: "application/json" } });
        if (!response.ok) throw new Error(String(response.status));
        const list = await response.json();
        if (stateSelect.value !== uf) return; // a pessoa trocou de UF no meio do caminho
        cities = list.map((city) => ({
          code: String(city.code),
          name: city.name,
          key: fold(city.name),
        }));
        render();
      } catch {
        // Sem a lista, volta o caminho sem JavaScript: o botão de atualizar.
        if (refresh) refresh.hidden = false;
        if (hint) hint.hidden = false;
      }
    }

    if (refresh) refresh.hidden = true;
    if (hint) hint.hidden = true;
    stateSelect.addEventListener("change", load);
    search.addEventListener("input", render);
    render();
  }

  for (const picker of document.querySelectorAll("[data-city-picker]")) setup(picker);
})();
