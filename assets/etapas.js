// Quadro de etapas dos contatos (#170), como melhoria progressiva: sem este
// script, cada cartão tem o botão "Mudar etapa" (teclado, sem JavaScript). Com
// ele, o cartão também se arrasta para outra coluna. Soltar em "Perdido" abre a
// página da mudança de etapa, porque o motivo da perda é obrigatório. Cada coluna
// diz, em data-stages, a etapa ativa de cada funil: sem a do funil do cartão, ela
// não o recebe.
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

  /** Etapa da coluna no funil do cartão; undefined se o funil não a tem ou se ela está desativada. */
  const stageFor = (column, card) => JSON.parse(column.dataset.stages)[card.dataset.funnel];

  async function move(card, stage) {
    const id = card.dataset.contact;
    if (stage === "lost") {
      window.location.assign(
        `/painel/contatos/${id}/etapa?etapa=lost&voltar=${board.dataset.back}`,
      );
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
        body: new URLSearchParams({ etapa: stage, voltar: board.dataset.back }),
        credentials: "same-origin",
      });
      if (!response.ok) throw new Error("falhou");
      window.location.assign(board.dataset.done);
    } catch {
      announce("Não foi possível mudar a etapa. Use o botão Mudar etapa do cartão.");
    }
  }

  for (const column of board.querySelectorAll("[data-stage]")) {
    column.addEventListener("dragover", (event) => {
      if (!dragged || !stageFor(column, dragged)) return;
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
      const stage = stageFor(column, card);
      if (stage) move(card, stage);
    });
  }
})();
