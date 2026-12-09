// Depois de um envio recusado, leva ao primeiro campo com erro (#274), como
// melhoria progressiva: sem este script, o aviso fica no topo da página ou a
// âncora do formulário leva a ele.
(() => {
  const invalid = document.querySelector('main [aria-invalid="true"]');
  if (!invalid) return;
  const visible = (element) => element.getClientRects().length > 0;
  // O campo trocado por outro controle (município) fica escondido: vale o do lugar dele.
  const field = visible(invalid)
    ? invalid
    : [...(invalid.closest(".field, label, p")?.querySelectorAll("input, select") ?? [])].find(
        visible,
      );
  if (!field) return;
  // Depois da âncora do formulário, que rola a página e mexe no foco.
  setTimeout(() => {
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: "center" });
  }, 50);
})();
