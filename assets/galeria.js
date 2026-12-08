// Carrossel e lightbox da página do imóvel (#21), como melhoria progressiva:
// sem este script, o carrossel rola por scroll-snap e âncoras #foto-n, e
// "Tela cheia" leva a /imoveis/:id/fotos. Sem dependências.
(() => {
  document.documentElement.classList.add("js");
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const behavior = smooth ? "smooth" : "auto";

  // "Marcar uma visita" (#257): o formulário abre abaixo da dobra; a página rola até ele.
  const visit = document.querySelector(".visit");
  visit?.querySelector("summary")?.addEventListener("click", () => {
    // O open ainda é o de antes do clique.
    if (!visit.open) requestAnimationFrame(() => visit.scrollIntoView({ behavior }));
  });

  // ── Carrossel ──────────────────────────────────────────────────────────────
  for (const gal of document.querySelectorAll("[data-gal]")) {
    const track = gal.querySelector(".gal-track");
    if (!track) continue;
    const slides = [...track.children];
    const thumbs = [...gal.querySelectorAll(".gal-thumb")];
    const go = (index) => {
      const i = Math.max(0, Math.min(slides.length - 1, index));
      track.scrollTo({ left: slides[i].offsetLeft - track.offsetLeft, behavior });
    };

    // Setas: rolam o trilho sem salto vertical nem mudança de histórico.
    gal.addEventListener("click", (event) => {
      const nav = event.target instanceof Element ? event.target.closest(".gal-nav") : null;
      if (!nav) return;
      const target = document.getElementById(nav.hash.slice(1));
      if (!target) return;
      event.preventDefault();
      go(slides.indexOf(target));
    });
    for (const [i, thumb] of thumbs.entries()) thumb.addEventListener("click", () => go(i));

    // Teclado no trilho: setas esquerda e direita.
    track.addEventListener("keydown", (event) => {
      const current = slides.findIndex((slide) => slide.dataset.current === "true");
      if (event.key === "ArrowRight") go(current + 1);
      else if (event.key === "ArrowLeft") go(current - 1);
      else return;
      event.preventDefault();
    });

    // No mosaico do computador (#257) o trilho não rola: sai da ordem do Tab.
    const mosaic = window.matchMedia("(min-width: 880px)");
    const syncTrack = () => {
      track.tabIndex = mosaic.matches ? -1 : 0;
    };
    mosaic.addEventListener("change", syncTrack);
    syncTrack();

    // Foto visível → miniatura atual.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const index = slides.indexOf(entry.target);
          for (const [j, slide] of slides.entries()) slide.dataset.current = String(index === j);
          for (const [j, thumb] of thumbs.entries()) {
            if (index === j) thumb.setAttribute("aria-current", "true");
            else thumb.removeAttribute("aria-current");
          }
        }
      },
      { root: track, threshold: 0.6 },
    );
    for (const slide of slides) observer.observe(slide);
    if (slides[0]) slides[0].dataset.current = "true";
  }

  // ── Lightbox: o mesmo <dialog> para a página toda ─────────────────────────
  const dialog = document.querySelector("[data-lightbox-dialog]");
  if (!dialog || typeof dialog.showModal !== "function") return;
  const lbTrack = dialog.querySelector("[data-lb-track]");
  const lbSlides = [...lbTrack.children];
  const lbThumbs = [...dialog.querySelectorAll(".lb-thumb")];
  const counter = dialog.querySelector("[data-lb-count]");
  let current = 0;
  let opener = null;

  // As imagens grandes só baixam quando o lightbox abre.
  const load = (img) => {
    if (!img || img.getAttribute("src")) return;
    if (img.dataset.srcset) img.srcset = img.dataset.srcset;
    if (img.dataset.src) img.src = img.dataset.src;
  };
  const show = (index, animate) => {
    current = Math.max(0, Math.min(lbSlides.length - 1, index));
    for (const i of [current - 1, current, current + 1]) {
      load(lbSlides[i]?.querySelector("img"));
    }
    lbTrack.scrollTo({ left: lbSlides[current].offsetLeft, behavior: animate ? behavior : "auto" });
    if (counter) counter.textContent = `${current + 1} / ${lbSlides.length}`;
    for (const [j, thumb] of lbThumbs.entries()) {
      if (j === current) thumb.setAttribute("aria-current", "true");
      else thumb.removeAttribute("aria-current");
    }
  };

  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("[data-lightbox]") : null;
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    opener = link;
    for (const thumb of lbThumbs) load(thumb.querySelector("img"));
    dialog.showModal(); // foco preso no diálogo; Esc fecha
    show(Number(link.dataset.lightbox) || 0, false);
  });
  dialog.querySelector("[data-lb-prev]")?.addEventListener("click", () => show(current - 1, true));
  dialog.querySelector("[data-lb-next]")?.addEventListener("click", () => show(current + 1, true));
  for (const [i, thumb] of lbThumbs.entries()) thumb.addEventListener("click", () => show(i, true));
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight") show(current + 1, true);
    else if (event.key === "ArrowLeft") show(current - 1, true);
  });
  // Deslizar no lightbox: o palco também é um trilho com scroll-snap.
  let timer;
  lbTrack.addEventListener("scroll", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const index = Math.round(lbTrack.scrollLeft / lbTrack.clientWidth);
      if (index !== current) show(index, false);
    }, 120);
  });
  // Clique no fundo fecha; o foco volta para o link que o abriu.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    if (opener) opener.focus();
  });
})();
