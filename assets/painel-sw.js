// Service worker do painel instalável (#233, ADR-021), servido em /aplicativo/sw.js.
//
// Não guarda nada: nenhuma página, foto ou dado do painel vai para o Cache
// Storage, o IndexedDB ou outro armazenamento do aparelho. Toda página vem do
// servidor, então uma atualização do site vale na próxima abertura, sem
// reinstalar. Sem internet, as navegações do painel e da entrada recebem só o
// aviso "Você está sem conexão", montado aqui mesmo. O resto (arquivos, fotos,
// formulários, o site público) segue direto para a rede, sem passar por aqui.
//
// Avisos no celular (#234, ADR-022): o aviso de contato novo chega pelo
// serviço de notificação do navegador e vira uma notificação do aparelho. A
// mensagem traz só o tipo do pedido e o imóvel; nada dela é guardado aqui. O
// toque abre a página do painel indicada, e o painel pede login.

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

// ── Avisos no celular ──────────────────────────────────────────────────────

// Texto de uma linha: só texto simples, com tamanho limitado.
function shortText(value, fallback) {
  return typeof value === "string" && value.trim() !== "" ? value.slice(0, 160) : fallback;
}

// O toque só abre uma página do painel deste site; qualquer outro valor leva ao início dele.
function panelPath(value) {
  return typeof value === "string" && /^\/painel(\/[A-Za-z0-9/_-]*)?$/.test(value)
    ? value
    : "/painel";
}

self.addEventListener("push", (event) => {
  let message = {};
  try {
    const data = event.data?.json();
    if (data && typeof data === "object") message = data;
  } catch {
    // Mensagem ilegível: mostra o aviso genérico, que leva ao início do painel.
  }
  // O navegador exige uma notificação visível para cada mensagem recebida.
  event.waitUntil(
    self.registration.showNotification(shortText(message.title, "Aviso do painel"), {
      body: shortText(message.body, ""),
      tag: shortText(message.tag, "painel"),
      // Um aviso com a mesma marca (o aviso de teste repetido) toca de novo, em vez de trocar em silêncio.
      renotify: true,
      icon: "/aplicativo/icone-192.png",
      data: { path: panelPath(message.path) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = panelPath(event.notification.data?.path);
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        // Reaproveita a janela do painel que já está aberta, em vez de abrir outra.
        // Uma aba no site público fica como está.
        const open = new URL(client.url);
        if (open.origin !== self.location.origin || !APP_PATH.test(open.pathname)) continue;
        try {
          const moved = await client.navigate(target);
          await (moved || client).focus();
          return;
        } catch {
          // Janela que não aceita navegar (não controlada): tenta a próxima ou abre outra.
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
