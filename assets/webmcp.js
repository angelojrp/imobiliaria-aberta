// Experimento de WebMCP na busca pública (#295), como melhoria progressiva: num
// navegador com document.modelContext, registra a ferramenta descrita no bloco
// de dados da página. Sem suporte, nada muda: o formulário segue igual. A
// consulta vai sem cookies e devolve só o que o site publica. Sem dependências.
(() => {
  const context = document.modelContext;
  const data = document.getElementById("webmcp-tool");
  if (!context?.registerTool || !data) return;

  const { endpoint, tool } = JSON.parse(data.textContent);

  // A recusa volta como resultado, com o motivo, para o agente poder corrigir.
  async function execute(input, options) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input ?? {}),
        credentials: "omit",
        signal: options?.signal,
      });
      return await response.json();
    } catch {
      return { error: "Busca indisponível." };
    }
  }

  // O registro recusado (permissions policy, nome em uso) não afeta a página.
  try {
    Promise.resolve(context.registerTool({ ...tool, execute })).catch(() => {});
  } catch {}
})();
