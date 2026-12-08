// UF e município no formulário (#163), como melhoria progressiva. Sem este
// script, a pessoa escolhe a UF e toca em "Atualizar municípios", que remonta a
// página com a lista da UF. Com ele, a lista muda ao escolher a UF, e o
// município vira um campo só, que abre a lista e a filtra ao digitar, sem
// diferença de acento nem de maiúscula (padrão combobox da ARIA). O valor
// enviado continua sendo o código do município, no mesmo <select>, escondido.
(() => {
  const fold = (text) =>
    text
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .trim();
  const PICK = "Escolha um município da lista.";

  function setup(picker, index) {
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
        name: option.textContent.trim(),
        key: fold(option.textContent),
      }));
    let shown = [];
    let active = -1;

    const input = document.createElement("input");
    // Busca, e não texto: num campo de texto com nome de cidade, o Safari oferece os Contatos.
    input.type = "search";
    input.className = "select";
    input.id = `search-municipio-${index}`;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = 60;
    input.required = citySelect.required;
    const list = document.createElement("span");
    list.id = `municipio-lista-${index}`;
    list.className = "combo-list";
    list.hidden = true;
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Municípios");
    for (const [name, value] of [
      ["role", "combobox"],
      ["aria-label", "Município"],
      ["aria-autocomplete", "list"],
      ["aria-expanded", "false"],
      ["aria-controls", list.id],
    ]) {
      input.setAttribute(name, value);
    }
    for (const name of ["aria-invalid", "aria-describedby"]) {
      const value = citySelect.getAttribute(name);
      if (value) input.setAttribute(name, value);
    }
    const combo = document.createElement("span");
    combo.className = "combo";
    combo.append(input, list);
    const label = citySelect.labels?.[0] ?? citySelect.closest("label");
    if (label) label.htmlFor = input.id;
    citySelect.after(combo);
    // Um campo obrigatório e escondido travaria o envio: quem valida é o campo visível.
    citySelect.required = false;
    citySelect.hidden = true;

    const chosen = () => cities.find((city) => city.code === citySelect.value);

    function close() {
      list.hidden = true;
      active = -1;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    }

    function highlight(next) {
      list.children[active]?.setAttribute("aria-selected", "false");
      active = next;
      const option = list.children[active];
      if (!option) {
        input.removeAttribute("aria-activedescendant");
        return;
      }
      option.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", option.id);
      // Rola só a lista, e não a página.
      if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
      const bottom = option.offsetTop + option.offsetHeight;
      if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }

    /** Municípios com o texto digitado; os que começam por ele vêm antes. */
    function matches(text) {
      const wanted = fold(text);
      const found = cities.filter((city) => city.key.includes(wanted));
      if (!wanted) return found;
      const starts = (city) => city.key.startsWith(wanted);
      return [...found.filter(starts), ...found.filter((city) => !starts(city))];
    }

    function open(text) {
      if (cities.length === 0) return;
      shown = matches(text);
      active = -1;
      const options = shown.map((city, position) => {
        const option = document.createElement("span");
        option.id = `${list.id}-${position}`;
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", "false");
        option.textContent = city.name;
        return option;
      });
      if (options.length === 0) {
        const empty = document.createElement("span");
        empty.className = "combo-empty";
        empty.setAttribute("role", "option");
        empty.setAttribute("aria-disabled", "true");
        empty.textContent = "Nenhum município encontrado";
        options.push(empty);
      }
      list.replaceChildren(...options);
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      const current = shown.findIndex((city) => city.code === citySelect.value);
      highlight(fold(text) && shown.length > 0 ? 0 : current);
    }

    /** Grava o município no <select>; undefined deixa sem escolha. */
    function select(city) {
      const before = citySelect.value;
      citySelect.selectedIndex = city
        ? [...citySelect.options].findIndex((option) => option.value === city.code)
        : 0;
      input.setCustomValidity(!city && input.value.trim() ? PICK : "");
      if (citySelect.value !== before) {
        citySelect.dispatchEvent(new citySelect.ownerDocument.defaultView.Event("change"));
      }
    }

    function choose(city) {
      input.value = city.name;
      select(city);
      close();
    }

    /** Mostra no campo o que está gravado no <select>. */
    function sync() {
      input.value = chosen()?.name ?? "";
      input.setCustomValidity("");
      input.disabled = cities.length === 0;
      input.placeholder =
        cities.length === 0
          ? picker.dataset.emptyLabel || "Escolha a UF primeiro"
          : "Digite ou escolha";
      close();
    }

    async function load() {
      const uf = stateSelect.value;
      let next = [];
      if (uf) {
        try {
          const url = `${picker.dataset.citiesUrl}?uf=${encodeURIComponent(uf)}`;
          const response = await fetch(url, { headers: { accept: "application/json" } });
          if (!response.ok) throw new Error(String(response.status));
          next = await response.json();
        } catch {
          // Sem a lista, volta o caminho sem JavaScript: o botão de atualizar.
          if (refresh) refresh.hidden = false;
          if (hint) hint.hidden = false;
          return;
        }
        if (stateSelect.value !== uf) return; // a pessoa trocou de UF no meio do caminho
      }
      cities = next.map((city) => ({
        code: String(city.code),
        name: city.name,
        key: fold(city.name),
      }));
      const options = [{ code: "", name: "Escolha…" }, ...cities].map((city) => {
        const option = document.createElement("option");
        option.value = city.code;
        option.textContent = city.name;
        return option;
      });
      citySelect.replaceChildren(...options);
      citySelect.selectedIndex = 0;
      sync();
    }

    input.addEventListener("focus", () => {
      input.select();
      open("");
    });
    input.addEventListener("click", () => {
      if (list.hidden) open("");
    });
    input.addEventListener("input", () => {
      const wanted = fold(input.value);
      select(wanted ? cities.find((city) => city.key === wanted) : undefined);
      open(input.value);
    });
    input.addEventListener("blur", () => {
      // Um só resultado para o que foi digitado: é ele.
      if (!citySelect.value && input.value.trim()) {
        const found = matches(input.value);
        if (found.length === 1) choose(found[0]);
      }
      const city = chosen();
      if (city) input.value = city.name;
      close();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (list.hidden) {
          open("");
          return;
        }
        if (shown.length === 0) return;
        const step = event.key === "ArrowDown" ? 1 : -1;
        const from = active < 0 && step < 0 ? 0 : active;
        highlight((from + step + shown.length) % shown.length);
      } else if (event.key === "Enter" && !list.hidden && shown[active]) {
        event.preventDefault();
        choose(shown[active]);
      } else if (event.key === "Escape" && !list.hidden) {
        event.preventDefault();
        close();
      }
    });
    // O toque na lista não tira o foco do campo nem aciona o <label> em volta.
    list.addEventListener("mousedown", (event) => event.preventDefault());
    list.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const city = shown[[...list.children].indexOf(event.target)];
      if (city) choose(city);
    });

    if (refresh) refresh.hidden = true;
    if (hint) hint.hidden = true;
    stateSelect.addEventListener("change", load);
    // Ao voltar pelo histórico, o navegador repõe o <select> depois deste script.
    document.defaultView.addEventListener("pageshow", sync);
    sync();
  }

  [...document.querySelectorAll("[data-city-picker]")].forEach(setup);
})();
