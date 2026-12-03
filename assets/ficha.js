// Botão "Imprimir ficha": melhoria progressiva. Sem JavaScript, a pessoa usa
// Ctrl+P (ou Cmd+P), como diz a dica da barra.
for (const button of document.querySelectorAll("[data-print]")) {
  button.hidden = false;
  button.addEventListener("click", () => window.print());
}
