// Cron da demonstração (#316, ADR-017 §4): restaura os dados fictícios pelo endpoint
// POST /demonstracao/restaurar. Lê DEMO_RESTORE_TOKEN e BASE_URL do ambiente do site,
// para que o token não fique escrito no comando do cron:
//
//   node --env-file=<arquivo de variáveis do site> scripts/demo-restore.mjs
//
// JavaScript puro, sem dependências, porque roda fora da aplicação (sem build nem tsx).
// Nunca escreve o token na saída. Termina com código 1 se faltar a variável ou se a
// resposta não for 204, para o cron registrar a falha.

const token = process.env.DEMO_RESTORE_TOKEN ?? "";
const base = process.env.BASE_URL ?? "";
const TIMEOUT_MS = 60_000;

if (!token || !base) {
  console.error(
    `Demonstração: falta ${!token ? "DEMO_RESTORE_TOKEN" : "BASE_URL"} no ambiente; nada foi restaurado.`,
  );
  process.exit(1);
}

const url = new URL("/demonstracao/restaurar", base);
const started = Date.now();
try {
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const elapsed = Date.now() - started;
  if (response.status !== 204) {
    console.error(`Demonstração: ${url.href} respondeu HTTP ${response.status} em ${elapsed} ms.`);
    process.exit(1);
  }
  console.log(`Demonstração restaurada: HTTP 204 em ${elapsed} ms.`);
} catch (error) {
  console.error(`Demonstração: falha ao chamar ${url.href}: ${error.message}`);
  process.exit(1);
}
