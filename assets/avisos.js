// Avisos de sucesso do painel (#274), como melhoria progressiva: somem sozinhos e
// a página continua onde estava ao salvar. Sem script, o aviso fica no topo dela.
(() => {
  const KEY = "painel-posicao";
  const MAX_AGE_MS = 60_000;
  const VISIBLE_MS = 6000;
  const toast = document.querySelector("[data-toast]");

  // Guarda onde a pessoa estava ao enviar; o armazenamento pode estar bloqueado.
  const read = () => {
    try {
      const value = JSON.parse(sessionStorage.getItem(KEY));
      sessionStorage.removeItem(KEY);
      return value;
    } catch {
      return null;
    }
  };
  document.addEventListener("submit", (event) => {
    if (event.defaultPrevented || event.target.method !== "post") return;
    try {
      const place = { path: location.pathname, y: scrollY, at: Date.now() };
      sessionStorage.setItem(KEY, JSON.stringify(place));
    } catch {
      // Sem armazenamento, a página só volta ao topo.
    }
  });

  // Só o sucesso na mesma página mantém a posição: erro e atenção ficam no topo.
  const place = read();
  if (!toast) return;
  if (place?.path === location.pathname && !location.hash && Date.now() - place.at < MAX_AGE_MS) {
    const restore = () => scrollTo({ top: place.y, behavior: "instant" });
    restore();
    // No Safari, este script pode rodar antes de o CSS valer: repete ao terminar de
    // carregar, se a pessoa ainda não mexeu na página.
    const used = new AbortController();
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) {
      addEventListener(type, () => used.abort(), { once: true, passive: true });
    }
    addEventListener("load", restore, { once: true, signal: used.signal });
  }

  // Recarregar ou voltar a esta página não repete o aviso.
  const url = new URL(location.href);
  if (url.searchParams.has("aviso")) {
    url.searchParams.delete("aviso");
    history.replaceState(history.state, "", url);
  }

  // O leitor de tela só anuncia o texto que entra depois de a página abrir.
  const text = toast.querySelector("[data-toast-text]");
  const message = text.textContent;
  text.textContent = "";
  setTimeout(() => {
    text.textContent = message;
  }, 100);

  const close = toast.querySelector("[data-toast-close]");
  close.hidden = false;
  close.addEventListener("click", () => toast.remove());

  // Com o mouse ou o foco no aviso, ele espera.
  let timer = 0;
  const hold = () => clearTimeout(timer);
  const leave = () => {
    hold();
    timer = setTimeout(() => toast.remove(), VISIBLE_MS);
  };
  toast.addEventListener("pointerenter", hold);
  toast.addEventListener("pointerleave", leave);
  toast.addEventListener("focusin", hold);
  toast.addEventListener("focusout", leave);
  leave();
})();
