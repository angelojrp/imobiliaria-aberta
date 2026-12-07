// Abas Fotos / Vídeo / Tour 360° e reprodução sob demanda da página do imóvel
// (#173), como melhoria progressiva. Sem este script, as três seções aparecem
// em sequência, as abas são âncoras e o botão de play abre o link fora do site.
// Nenhum pedido ao serviço externo sai antes do toque: o iframe só é criado no
// clique, com o endereço montado pelo servidor (data-embed). Sem dependências.
(() => {
  // ── Abas ───────────────────────────────────────────────────────────────────
  for (const nav of document.querySelectorAll("[data-media-tabs]")) {
    const tabs = [...nav.querySelectorAll("a[href^='#midia-']")];
    const panels = tabs.map((tab) => document.getElementById(tab.hash.slice(1)));
    if (tabs.length === 0 || panels.some((panel) => !panel)) continue;
    const list = nav.querySelector("ul");
    list?.setAttribute("role", "tablist");
    for (const item of nav.querySelectorAll("li")) item.setAttribute("role", "presentation");

    const select = (index, focus) => {
      for (const [i, tab] of tabs.entries()) {
        const active = i === index;
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        panels[i].hidden = !active;
      }
      if (focus) tabs[index].focus();
    };

    for (const [i, tab] of tabs.entries()) {
      tab.setAttribute("role", "tab");
      tab.id = tab.id || `aba-${panels[i].id}`;
      tab.setAttribute("aria-controls", panels[i].id);
      panels[i].setAttribute("role", "tabpanel");
      panels[i].setAttribute("aria-labelledby", tab.id);
      tab.addEventListener("click", (event) => {
        event.preventDefault();
        select(i, false);
      });
      tab.addEventListener("keydown", (event) => {
        let next = -1;
        if (event.key === "ArrowRight") next = (i + 1) % tabs.length;
        else if (event.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = tabs.length - 1;
        else return;
        event.preventDefault();
        select(next, true);
      });
    }
    const fromHash = tabs.findIndex((tab) => tab.hash === window.location.hash);
    select(Math.max(fromHash, 0), false);
  }

  // ── Reprodução sob demanda ─────────────────────────────────────────────────
  for (const player of document.querySelectorAll("[data-media-player]")) {
    const play = player.querySelector("[data-media-play]");
    const src = player.dataset.embed;
    if (!play || !src) continue;
    play.addEventListener("click", (event) => {
      event.preventDefault();
      const frame = document.createElement("iframe");
      frame.className = "media-frame";
      frame.src = src;
      frame.title = player.dataset.title || "Conteúdo incorporado";
      frame.allow = player.dataset.allow || "fullscreen";
      frame.allowFullscreen = true;
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      frame.setAttribute(
        "sandbox",
        "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox",
      );
      const stage = player.querySelector(".media-stage");
      stage?.replaceChildren(frame);
      frame.focus();
    });
  }
})();
