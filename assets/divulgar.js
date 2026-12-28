// Tela "Divulgar este imóvel" do painel (#172), como melhoria progressiva. Sem
// este script, os textos dos três canais aparecem em sequência e se copiam à
// mão. Com ele: os canais viram abas, aparecem "Copiar texto" e, onde houver
// Web Share, "Compartilhar pelo celular", e as imagens de feed e de story são
// montadas no canvas, no navegador, com a foto escolhida. Nada sai para outro
// site: a foto vem do próprio site, e o download é um blob local, dentro da
// CSP atual (sem script inline, sem origem externa). Sem dependências.
(() => {
  // ── Abas dos canais ────────────────────────────────────────────────────────
  for (const nav of document.querySelectorAll("[data-share-tabs]")) {
    const tabs = [...nav.querySelectorAll("a[href^='#texto-']")];
    const panels = tabs.map((tab) => document.getElementById(tab.hash.slice(1)));
    if (tabs.length === 0 || panels.some((panel) => !panel)) continue;
    nav.querySelector("ul")?.setAttribute("role", "tablist");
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

  // ── Copiar e compartilhar o texto ──────────────────────────────────────────
  for (const panel of document.querySelectorAll("[data-share-panel]")) {
    const text = panel.querySelector("[data-share-text]");
    const copy = panel.querySelector("[data-share-copy]");
    const send = panel.querySelector("[data-share-send]");
    const status = panel.querySelector("[data-share-status]");
    if (!text || !status) continue;
    const say = (message) => {
      status.textContent = message;
    };

    if (copy) {
      copy.hidden = false;
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(text.value);
          say("Texto copiado.");
        } catch {
          // Sem a área de transferência (página sem HTTPS, permissão negada): seleciona.
          text.focus();
          text.select();
          say("Não foi possível copiar: o texto está selecionado, copie com o teclado.");
        }
      });
    }

    // Web Share só no celular e nos navegadores que o têm; o copiar fica de alternativa.
    if (send && typeof navigator.share === "function") {
      send.hidden = false;
      send.addEventListener("click", async () => {
        try {
          await navigator.share({ text: text.value });
          say("");
        } catch (error) {
          if (error && error.name === "AbortError") return;
          say("Não foi possível abrir o compartilhamento: use “Copiar texto”.");
        }
      });
    }
  }

  // ── Imagens para postar (canvas) ───────────────────────────────────────────
  const root = document.querySelector("[data-share-images]");
  if (!root) return;
  const canvases = [...root.querySelectorAll("canvas[data-share-canvas]")];
  const choice = root.querySelector("[data-share-photo]");
  const download = root.querySelector("[data-share-download]");
  const status = root.querySelector("[data-share-image-status]");
  if (canvases.length === 0 || !choice || !download || !status) return;
  if (typeof canvases[0].getContext !== "function" || !canvases[0].getContext("2d")) return;

  const data = root.dataset;
  const FONT = "Figtree, system-ui, sans-serif";
  const css = getComputedStyle(document.documentElement);
  const color = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const fill = color("--brand-fill", "#0f766e");
  const contrast = color("--brand-contrast", "#ffffff");

  /** Tamanho da fonte que cabe na largura, começando no pedido e descendo até o mínimo. */
  const fitSize = (ctx, text, weight, size, min, width) => {
    let current = size;
    ctx.font = `${weight} ${current}px ${FONT}`;
    while (current > min && ctx.measureText(text).width > width) {
      current -= 2;
      ctx.font = `${weight} ${current}px ${FONT}`;
    }
    return current;
  };

  /** Texto numa linha só: reduz até o mínimo e, se ainda não couber, corta com reticências. */
  const line = (ctx, text, x, y, { weight, size, min, width }) => {
    if (!text) return 0;
    const used = fitSize(ctx, text, weight, size, min, width);
    let shown = text;
    while (shown.length > 1 && ctx.measureText(shown).width > width) {
      shown = `${shown.slice(0, -2).trimEnd()}…`;
    }
    ctx.fillText(shown, x, y);
    return used;
  };

  /** Desenha a foto cobrindo a área, cortada no centro, como object-fit: cover. */
  const cover = (ctx, photo, x, y, width, height) => {
    const scale = Math.max(width / photo.naturalWidth, height / photo.naturalHeight);
    const w = photo.naturalWidth * scale;
    const h = photo.naturalHeight * scale;
    ctx.drawImage(photo, x + (width - w) / 2, y + (height - h) / 2, w, h);
  };

  /**
   * Linha do CRECI, com o nome do responsável quando é o dele. Sem caber no
   * tamanho mínimo, quem encurta é o nome: o número nunca sai cortado.
   */
  const creciText = (ctx, size, width) => {
    ctx.font = `600 ${size}px ${FONT}`;
    if (!data.creciName) return data.creci;
    let name = data.creciName;
    let text = `${name} · ${data.creci}`;
    while (name.length > 1 && ctx.measureText(text).width > width) {
      name = name.slice(0, -1).trimEnd();
      text = `${name}… · ${data.creci}`;
    }
    return text;
  };

  /** Selo com o nome do site (e o CRECI, se houver) no canto, sobre a foto. */
  const badge = (ctx, text, x, y, size) => {
    const pad = size * 0.6;
    const room = 1080 - 2 * x - 2 * pad;
    const small = size * 0.85;
    const creci = data.creci ? creciText(ctx, small * 0.8, room) : "";
    ctx.font = `600 ${small}px ${FONT}`;
    const creciWidth = creci ? ctx.measureText(creci).width : 0;
    ctx.font = `700 ${size}px ${FONT}`;
    const width = Math.min(Math.max(ctx.measureText(text).width, creciWidth), room);
    const height = size + 2 * pad + (creci ? small * 1.4 : 0);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(x, y, width + 2 * pad, height, size * 0.5);
    } else {
      ctx.rect(x, y, width + 2 * pad, height);
    }
    ctx.fill();
    ctx.fillStyle = "#1c1a17";
    ctx.textBaseline = "top";
    line(ctx, text, x + pad, y + pad, { weight: 700, size, min: size * 0.6, width });
    line(ctx, creci, x + pad, y + pad + size * 1.4, {
      weight: 600,
      size: small,
      min: small * 0.8,
      width,
    });
  };

  const draw = (canvas, photo) => {
    const ctx = canvas.getContext("2d");
    const { width, height } = canvas;
    const story = canvas.dataset.shareCanvas === "story";
    // Faixa da cor do site com os dados; a foto ocupa o resto.
    // No feed, a linha do CRECI pede uma faixa mais alta.
    const band = story ? 640 : data.creci ? 430 : 380;
    const margin = 72;
    const textWidth = width - 2 * margin;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#d9d3c7";
    ctx.fillRect(0, 0, width, height);
    if (photo) cover(ctx, photo, 0, 0, width, height - band);
    ctx.fillStyle = fill;
    ctx.fillRect(0, height - band, width, band);

    ctx.fillStyle = contrast;
    ctx.textBaseline = "top";
    let y = height - band + (story ? 88 : 56);
    const kind = [data.purpose, data.place].filter(Boolean).join(" · ");
    const kindSize = line(ctx, kind, margin, y, {
      weight: 600,
      size: story ? 46 : 40,
      min: 26,
      width: textWidth,
    });
    y += kindSize * 1.5;
    const priceSize = line(ctx, data.price, margin, y, {
      weight: 800,
      size: story ? 112 : 96,
      min: 48,
      width: textWidth,
    });
    y += priceSize * 1.3;
    const featureSize = line(ctx, data.features, margin, y, {
      weight: 500,
      size: story ? 44 : 38,
      min: 24,
      width: textWidth,
    });
    if (data.features) y += featureSize * 1.6;
    if (!story) {
      const siteSize = line(ctx, data.site, margin, y, {
        weight: 700,
        size: 34,
        min: 22,
        width: textWidth,
      });
      if (data.creci) {
        line(ctx, creciText(ctx, 26, textWidth), margin, y + siteSize * 1.4, {
          weight: 600,
          size: 34,
          min: 26,
          width: textWidth,
        });
      }
    } else {
      badge(ctx, data.site, margin, 96, 40);
    }
  };

  const loadPhoto = (url) =>
    new Promise((resolve) => {
      const photo = new Image();
      photo.decoding = "async";
      photo.onload = () => resolve(photo);
      photo.onerror = () => resolve(null);
      photo.src = url;
    });

  // Cada troca de foto abre uma geração nova; uma montagem que termina depois
  // de outra mais recente é descartada, para a prévia e o download seguirem a
  // foto escolhida mesmo quando as fotos carregam fora de ordem.
  let generation = 0;
  const render = async () => {
    const mine = ++generation;
    status.textContent = "Montando as imagens…";
    const photo = await loadPhoto(choice.value);
    if (document.fonts?.load) {
      try {
        await Promise.all([
          document.fonts.load(`800 96px ${FONT}`),
          document.fonts.load(`600 40px ${FONT}`),
        ]);
      } catch {
        // Sem a fonte, o canvas usa a do sistema.
      }
    }
    if (mine !== generation) return;
    for (const canvas of canvases) draw(canvas, photo);
    status.textContent = photo
      ? ""
      : "Não foi possível carregar a foto: as imagens saíram sem ela.";
  };

  const save = (canvas) =>
    new Promise((resolve) => {
      canvas.toBlob(
        (blob) => {
          if (!blob) return resolve(false);
          const link = document.createElement("a");
          link.href = URL.createObjectURL(blob);
          link.download = `divulgar-${data.code}-${canvas.dataset.shareCanvas}.jpg`;
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
          resolve(true);
        },
        "image/jpeg",
        0.9,
      );
    });

  download.addEventListener("click", async () => {
    // Espera até a montagem da foto escolhida terminar (pode haver uma mais nova na fila).
    let pending;
    do {
      pending = current;
      await pending;
    } while (pending !== current);
    let saved = 0;
    for (const canvas of canvases) {
      try {
        if (await save(canvas)) saved += 1;
      } catch {
        // Canvas bloqueado (não deve ocorrer: a foto é do próprio site).
      }
    }
    status.textContent =
      saved === canvases.length
        ? "As duas imagens foram baixadas."
        : "Não foi possível baixar as imagens neste navegador.";
  });

  // O download espera a montagem em curso, para não baixar a imagem da foto anterior.
  let current = Promise.resolve();
  choice.addEventListener("change", () => {
    current = render();
  });
  root.hidden = false;
  for (const note of document.querySelectorAll("[data-share-nojs]")) note.hidden = true;
  current = render();
})();
