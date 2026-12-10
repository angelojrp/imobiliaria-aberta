// Service worker do painel instalável (#233, ADR-021), servido em /aplicativo/sw.js.
//
// Não guarda nada: nenhuma página, foto ou dado do painel vai para o Cache
// Storage, o IndexedDB ou outro armazenamento do aparelho. Toda página vem do
// servidor, então uma atualização do site vale na próxima abertura, sem
// reinstalar. Sem internet, as navegações do painel e da entrada recebem só o
// aviso "Você está sem conexão", montado aqui mesmo. O resto (arquivos, fotos,
// formulários, o site público) segue direto para a rede, sem passar por aqui.

// Caminhos do aplicativo: o painel e a entrada.
const APP_PATH = /^\/(painel|entrar)(\/|$)/;

const OFFLINE_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Você está sem conexão</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:#f7f5f1;color:#1d1b18;text-align:center}
main{padding:24px;max-width:28rem}
h1{font-size:1.5rem;margin:0 0 12px}
p{margin:0 0 24px;line-height:1.5}
a{display:inline-block;padding:12px 20px;border-radius:8px;background:#1d1b18;color:#fff;text-decoration:none;font-weight:600}
</style>
</head>
<body>
<main>
<h1>Você está sem conexão</h1>
<p>O painel precisa de internet. Confira o Wi-Fi ou os dados móveis e tente de novo.</p>
<a href="">Tentar de novo</a>
</main>
</body>
</html>`;

function offlineResponse() {
  return new Response(OFFLINE_HTML, {
    status: 503,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      // Página fixa, sem script nem recurso externo: só o estilo acima.
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}

self.addEventListener("install", () => {
  // A versão nova assume sem esperar o aplicativo fechar.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Garantia: apaga qualquer cache do site, mesmo um que este arquivo nunca criou.
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.mode !== "navigate" || request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !APP_PATH.test(url.pathname)) return;
  event.respondWith(fetch(request).catch(offlineResponse));
});
