// "Responder no WhatsApp" (#274), como melhoria progressiva: sem este script, o
// botão envia o formulário e passa por uma página que abre a conversa. Com ele,
// vira um link direto para a conversa (no celular, abre o aplicativo) e a
// resposta é registrada ao mesmo tempo. Na volta, a página mostra "Desfazer".
(() => {
  const form = document.querySelector("form[data-reply]");
  const button = form?.querySelector("button");
  if (!button || !window.fetch) return;
  let sent = false;

  const link = document.createElement("a");
  link.className = button.className;
  link.href = form.dataset.reply;
  link.rel = "noopener noreferrer";
  link.append(...button.childNodes);
  button.replaceWith(link);

  function register() {
    if (sent) return;
    sent = true;
    fetch(form.action, {
      method: "POST",
      body: new URLSearchParams(new FormData(form)),
      credentials: "same-origin",
      redirect: "manual",
      keepalive: true,
    }).catch(() => {
      sent = false;
    });
  }
  link.addEventListener("click", register);
  // Botão do meio: abre a conversa em outra aba.
  link.addEventListener("auxclick", (event) => {
    if (event.button === 1) register();
  });

  const refresh = () => {
    if (sent) window.location.reload();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) refresh();
  });
})();
