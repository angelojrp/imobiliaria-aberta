// Listas com busca no formulário (#163, #274), como melhoria progressiva. Sem
// este script, a pessoa escolhe a UF e toca em "Atualizar municípios", que
// remonta a página com a lista da UF, e o bairro é um <select> com os de todos os
// municípios. Com ele, a lista muda ao escolher a UF, o bairro mostra só os do
// município, e cada um vira um campo só, que abre a lista e a filtra ao digitar,
// sem diferença de acento nem de maiúscula (padrão combobox da ARIA). O valor
// enviado continua no mesmo <select>, escondido.
(() => {
  const fold = (text) =>
    text
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  const toItem = (value, name) => ({ value, name: name.trim(), key: fold(name) });
  const optionsOf = (select) =>
    [...select.options]
      .filter((option) => option.value !== "")
      .map((option) => ({
        ...toItem(option.value, option.textContent),
        city: option.dataset.city,
      }));
  let total = 0;

  /**
   * Troca o <select> por um campo com busca. `label` nomeia o campo; `plural`, a
   * lista; `pick` e `none` são os avisos de texto fora da lista e de busca sem
   * resultado; `placeholder` recebe os itens. `create` é o campo de texto que
   * guarda um nome novo, para quem pode criar um item que não está na lista.
   */
  function combobox(select, { label, plural, pick, none, placeholder, create }) {
    const index = total++;
    let items = optionsOf(select);
    let shown = [];
    let active = -1;

    const input = document.createElement("input");
    // Busca, e não texto: num campo de texto com nome de cidade, o Safari oferece os Contatos.
    input.type = "search";
    input.className = "select";
    input.id = `search-lista-${index}`;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = create ? create.maxLength : 60;
    input.required = select.required;
    const list = document.createElement("span");
    list.id = `lista-${index}`;
    list.className = "combo-list";
    list.hidden = true;
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", plural);
    for (const [name, value] of [
      ["role", "combobox"],
      ["aria-label", label],
      ["aria-autocomplete", "list"],
      ["aria-expanded", "false"],
      ["aria-controls", list.id],
    ]) {
      input.setAttribute(name, value);
    }
    for (const name of ["aria-invalid", "aria-describedby"]) {
      const value = select.getAttribute(name);
      if (value) input.setAttribute(name, value);
    }
    const combo = document.createElement("span");
    combo.className = "combo";
    combo.append(input, list);
    const caption = select.labels?.[0] ?? select.closest("label");
    if (caption) caption.htmlFor = input.id;
    select.after(combo);
    // Um campo obrigatório e escondido travaria o envio: quem valida é o campo visível.
    select.required = false;
    select.hidden = true;

    const chosen = () => items.find((item) => item.value === select.value);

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

    /** Itens com o texto digitado; os que começam por ele vêm antes. */
    function matches(text) {
      const wanted = fold(text);
      const found = items.filter((item) => item.key.includes(wanted));
      if (!wanted) return found;
      const starts = (item) => item.key.startsWith(wanted);
      return [...found.filter(starts), ...found.filter((item) => !starts(item))];
    }

    function open(text) {
      const wanted = fold(text);
      shown = matches(text);
      // Nome fora da lista: a última linha o cria.
      if (create && wanted && !items.some((item) => item.key === wanted)) {
        shown.push({ value: "", name: text.trim(), isNew: true });
      }
      if (shown.length === 0 && !wanted) return;
      active = -1;
      const options = shown.map((item, position) => {
        const option = document.createElement("span");
        option.id = `${list.id}-${position}`;
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", "false");
        option.textContent = item.isNew ? `Criar “${item.name}”` : item.name;
        return option;
      });
      if (options.length === 0) {
        const empty = document.createElement("span");
        empty.className = "combo-empty";
        empty.setAttribute("role", "option");
        empty.setAttribute("aria-disabled", "true");
        empty.textContent = none;
        options.push(empty);
      }
      list.replaceChildren(...options);
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      const current = shown.findIndex((item) => item.value && item.value === select.value);
      highlight(wanted && shown.length > 0 ? 0 : current);
    }

    /** Grava o item no <select>; undefined deixa sem escolha ou com o nome novo. */
    function choose(item) {
      const before = select.value;
      select.selectedIndex = item
        ? [...select.options].findIndex((option) => option.value === item.value)
        : 0;
      const text = input.value.trim();
      if (create) create.value = item ? "" : text;
      input.setCustomValidity(!item && text && !create ? pick : "");
      if (select.value !== before) changed();
    }

    function changed() {
      select.dispatchEvent(new select.ownerDocument.defaultView.Event("change"));
    }

    function take(item) {
      input.value = item.name;
      choose(item.isNew ? undefined : item);
      close();
    }

    /** Mostra no campo o que está gravado no <select> ou no nome novo. */
    function sync() {
      input.value = chosen()?.name ?? create?.value ?? "";
      input.setCustomValidity("");
      const { text, disabled } = placeholder(items);
      input.disabled = disabled;
      input.placeholder = text;
      close();
    }

    input.addEventListener("focus", () => {
      input.select();
      // assets/erros.js traz o foco ao campo recusado: a lista aberta cobriria a mensagem.
      if (!input.hasAttribute("aria-invalid")) open("");
    });
    input.addEventListener("click", () => {
      if (list.hidden) open("");
    });
    input.addEventListener("input", () => {
      const wanted = fold(input.value);
      choose(wanted ? items.find((item) => item.key === wanted) : undefined);
      open(input.value);
    });
    input.addEventListener("blur", () => {
      // Um só resultado para o que foi digitado: é ele, se não puder ser um nome novo.
      if (!create && !select.value && input.value.trim()) {
        const found = matches(input.value);
        if (found.length === 1) take(found[0]);
      }
      const item = chosen();
      if (item) input.value = item.name;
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
        take(shown[active]);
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
      const item = shown[[...list.children].indexOf(event.target)];
      if (item) take(item);
    });
    // Ao voltar pelo histórico, o navegador repõe o <select> depois deste script.
    document.defaultView.addEventListener("pageshow", sync);
    sync();

    return {
      /** Troca os itens; a escolha que não está entre eles sai. */
      setItems(next) {
        items = next;
        if (select.value && !chosen()) select.selectedIndex = 0;
        // O nome novo pode já existir na lista que entrou.
        const same = create?.value && items.find((item) => item.key === fold(create.value));
        if (same) {
          input.value = same.name;
          choose(same);
        }
        sync();
      },
      changed,
    };
  }

  /** Bairro do formulário: só os do município escolhido; sem o campo do município, todos. */
  function setupAreas(select, citySelect) {
    const all = optionsOf(select);
    const form = select.closest("form");
    const create = form.querySelector("[data-new-neighborhood]");
    const areas = combobox(select, {
      label: "Bairro",
      plural: "Bairros",
      pick: "Escolha um bairro da lista ou deixe em branco.",
      none: "Nenhum bairro encontrado",
      create,
      placeholder: (items) => {
        if (citySelect && !citySelect.value)
          return { text: "Escolha o município primeiro", disabled: true };
        if (items.length > 0) {
          return { text: select.dataset.placeholder || "Digite ou escolha", disabled: false };
        }
        return create
          ? { text: "Escreva o nome do bairro", disabled: false }
          : { text: "Nenhum bairro neste município", disabled: true };
      },
    });
    for (const item of form.querySelectorAll("[data-no-script]")) item.hidden = true;
    if (!citySelect) return;
    const refresh = () => areas.setItems(all.filter((item) => item.city === citySelect.value));
    citySelect.addEventListener("change", refresh);
    document.defaultView.addEventListener("pageshow", refresh);
    refresh();
  }

  function setupCity(picker) {
    const stateSelect = picker.querySelector("[data-city-state]");
    const citySelect = picker.querySelector("[data-city-select]");
    const refresh = picker.querySelector("[data-city-refresh]");
    const hint = picker.querySelector("[data-city-hint]");
    if (!stateSelect || !citySelect) return;

    const cities = combobox(citySelect, {
      label: "Município",
      plural: "Municípios",
      pick: "Escolha um município da lista.",
      none: "Nenhum município encontrado",
      placeholder: (items) =>
        items.length === 0
          ? { text: picker.dataset.emptyLabel || "Escolha a UF primeiro", disabled: true }
          : { text: "Digite ou escolha", disabled: false },
    });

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
      const items = next.map((city) => toItem(String(city.code), city.name));
      const options = [{ value: "", name: "Escolha…" }, ...items].map((city) => {
        const option = document.createElement("option");
        option.value = city.value;
        option.textContent = city.name;
        return option;
      });
      citySelect.replaceChildren(...options);
      citySelect.selectedIndex = 0;
      cities.setItems(items);
      cities.changed();
    }

    if (refresh) refresh.hidden = true;
    if (hint) hint.hidden = true;
    stateSelect.addEventListener("change", load);
    const areaSelect = picker.closest("form")?.querySelector("[data-neighborhoods]");
    if (areaSelect) setupAreas(areaSelect, citySelect);
  }

  for (const picker of document.querySelectorAll("[data-city-picker]")) setupCity(picker);
  // Município já definido pela página.
  for (const select of document.querySelectorAll("[data-neighborhoods]")) {
    if (!select.hidden) setupAreas(select);
  }
  // Lista avulsa: data-combo="Bairro|Bairros".
  for (const select of document.querySelectorAll("select[data-combo]")) {
    const [label, plural] = select.dataset.combo.split("|");
    combobox(select, {
      label,
      plural,
      pick: "Escolha um item da lista.",
      none: "Nada encontrado",
      placeholder: () => ({ text: "Digite ou escolha", disabled: false }),
    });
  }
})();
