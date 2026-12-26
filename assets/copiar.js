// Botões de copiar: ao lado de um campo somente leitura (#152) e da mensagem
// ao cliente (#492). Melhoria progressiva: sem este script, a pessoa seleciona e
// copia o endereço ou a mensagem à mão.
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

  // Mensagem pronta para o cliente (#492): o botão copia o texto; se a área de
  // transferência falhar, abre o texto já selecionado.
  for (const box of document.querySelectorAll("[data-copy-message]")) {
    const details = box.querySelector("details");
    const text = box.querySelector("textarea");
    if (!details || !text) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-secondary btn-sm";
    button.textContent = "Copiar mensagem";
    const status = document.createElement("span");
    status.className = "small t2";
    status.setAttribute("role", "status");
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(text.value);
        status.textContent = "Mensagem copiada.";
      } catch {
        details.open = true;
        text.select();
        status.textContent = "Não foi possível copiar: selecione e copie a mensagem.";
      }
    });
    const actions = document.createElement("p");
    actions.className = "row";
    actions.append(button, status);
    box.append(actions);
  }
})();
