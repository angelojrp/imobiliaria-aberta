import { TRIGGER_INTERVAL_MINUTES } from "./model.js";

/**
 * Agendador da instalação por Docker (#502): o serviço `scheduler` do
 * docker-compose.yml roda este arquivo, que chama POST /tarefas/executar a cada
 * 5 minutos pela rede interna:
 *
 *   node dist/tasks/caller.js http://app:3000/tarefas/executar
 *
 * A chave vem de TASKS_KEY e nunca vai para a saída. Escreve só quando a situação
 * muda. Não usa o ConfigSchema: o contêiner dele não tem as variáveis do site.
 */

const TIMEOUT_MS = 60_000;

/** Um disparo: a frase para o log. */
export async function callTasks(
  url: string,
  key: string,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  try {
    const response = await fetchFn(url, {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => undefined);
    if (response.ok) return "Tarefas agendadas: disparo aceito.";
    if (response.status === 404) {
      return "Tarefas agendadas: chave recusada. Gere outra em Configurações > Tarefas agendadas e troque TASKS_KEY.";
    }
    return `Tarefas agendadas: o site respondeu HTTP ${response.status}.`;
  } catch (error) {
    return `Tarefas agendadas: o site não respondeu (${(error as Error).name}).`;
  }
}

async function main(): Promise<void> {
  const url = process.argv[2] ?? "";
  const key = (process.env.TASKS_KEY ?? "").trim();
  // O processo é o principal do contêiner: sem isto, o desligamento espera 10 s.
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit(0));
  let last = "";
  for (;;) {
    const message =
      url && key
        ? await callTasks(url, key)
        : "Tarefas agendadas: falta TASKS_KEY no .env; nada será chamado.";
    if (message !== last) console.log(message);
    last = message;
    await new Promise((resolve) => setTimeout(resolve, TRIGGER_INTERVAL_MINUTES * 60_000));
  }
}

// Só quando é o arquivo de entrada; os testes importam callTasks.
if (process.argv[1] && import.meta.filename === process.argv[1]) void main();
