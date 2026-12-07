// Botão "Copiar" ao lado de um campo somente leitura (#152), como melhoria
// progressiva: sem este script, a pessoa seleciona e copia o endereço à mão.
(() => {
  if (!navigator.clipboard) return;
  for (const row of document.querySelectorAll("[data-copy]")) {
    const input = row.querySelector("input");
    if (!input) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-secondary btn-sm";
    button.textContent = "Copiar";
    const status = document.createElement("span");
    status.className = "small t2";
    status.setAttribute("role", "status");
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(input.value);
        status.textContent = "Endereço copiado.";
      } catch {
        input.select();
        status.textContent = "Não foi possível copiar: selecione e copie o endereço.";
      }
    });
    row.append(button, status);
  }
})();
