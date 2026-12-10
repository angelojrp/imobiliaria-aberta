// Painel instalável (#233, ADR-021), melhoria progressiva carregada no painel e
// na entrada: registra o service worker e, na tela "Instalar no celular",
// mostra o botão de instalar nos navegadores que oferecem o pedido de
// instalação. Sem JavaScript, a tela mostra só o passo a passo.
(() => {
  if ("serviceWorker" in navigator) {
    // O service worker não guarda nada; ele só mostra o aviso de sem conexão.
    navigator.serviceWorker.register("/aplicativo/sw.js", { scope: "/" }).catch(() => {});
  }

  const installed = () =>
    window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

  const showInstalled = () => {
    for (const element of document.querySelectorAll("[data-app-installed]")) element.hidden = false;
  };

  if (installed()) showInstalled();

  const button = document.querySelector("[data-app-install]");
  if (!button) return;
  let pending = null;

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    pending = event;
    button.hidden = false;
  });

  button.addEventListener("click", async () => {
    if (!pending) return;
    const prompt = pending;
    pending = null;
    button.hidden = true;
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === "accepted") showInstalled();
  });

  window.addEventListener("appinstalled", () => {
    pending = null;
    button.hidden = true;
    showInstalled();
  });
})();
