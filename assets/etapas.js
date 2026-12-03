// Quadro de etapas dos contatos (#170), como melhoria progressiva: sem este
// script, cada cartão tem o botão "Mudar etapa" (teclado, sem JavaScript). Com
// ele, o cartão também se arrasta para outra coluna. Soltar em "Perdido" abre a
// página da mudança de etapa, porque o motivo da perda é obrigatório.
(() => {
  const board = document.querySelector("[data-board]");
  if (!board || !window.fetch) return;
  const status = board.querySelector("[data-board-status]");
  let dragged = null;

  function announce(text) {
    if (status) status.textContent = text;
  }

  for (const card of board.querySelectorAll("[data-contact]")) {
    card.setAttribute("draggable", "true");
    card.addEventListener("dragstart", (event) => {
      dragged = card;
      card.setAttribute("data-dragging", "");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", card.dataset.contact);
    });
    card.addEventListener("dragend", () => {
      card.removeAttribute("data-dragging");
      dragged = null;
      for (const col of board.querySelectorAll("[data-over]")) col.removeAttribute("data-over");
    });
  }

  async function move(card, stage) {
    const id = card.dataset.contact;
    if (stage === "lost") {
      window.location.assign(`/painel/contatos/${id}/etapa?etapa=lost&voltar=etapas`);
      return;
    }
    announce("Mudando a etapa…");
    try {
      const response = await fetch(`/painel/contatos/${id}/etapa`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-csrf-token": board.dataset.csrf,
        },
        body: new URLSearchParams({ etapa: stage, voltar: "etapas" }),
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error("falhou");
      window.location.assign("/painel/contatos?vista=etapas&aviso=etapa");
    } catch {
      announce("Não foi possível mudar a etapa. Use o botão Mudar etapa do cartão.");
    }
  }

  for (const column of board.querySelectorAll("[data-stage]")) {
    column.addEventListener("dragover", (event) => {
      if (!dragged) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      column.setAttribute("data-over", "");
    });
    column.addEventListener("dragleave", (event) => {
      if (!column.contains(event.relatedTarget)) column.removeAttribute("data-over");
    });
    column.addEventListener("drop", (event) => {
      event.preventDefault();
      column.removeAttribute("data-over");
      const card = dragged;
      if (!card || card.closest("[data-stage]") === column) return;
      move(card, column.dataset.stage);
    });
  }
})();
