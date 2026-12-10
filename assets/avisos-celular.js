// Avisos no celular (#234, ADR-022), melhoria progressiva carregada no painel
// de quem recebe o aviso de contato novo (dono e corretor).
//
// 1. Na tela "Avisos no celular", o botão "Receber avisos neste celular" pede a
//    permissão do navegador (só depois do toque), cria a inscrição e a envia ao
//    servidor num formulário comum.
// 2. Em todo o painel, uma vez por sessão, confere com o servidor a inscrição
//    que o aparelho já tem: quem entrou de novo continua recebendo, sem ativar
//    outra vez. A conferência nunca ativa um aparelho.
// 3. Ao sair da conta (ou remover este aparelho), desfaz a inscrição no
//    navegador antes de enviar o formulário.
//
// Nada é guardado no aparelho além da marca "já conferi nesta sessão".
(() => {
  const root = document.querySelector("[data-push-sync]");
  if (!root) return;

  const supported =
    "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

  const timeout = (ms) => new Promise((resolve) => setTimeout(() => resolve(null), ms));

  // O service worker é registrado por assets/aplicativo.js; sem ele, não há inscrição.
  const registration = () => Promise.race([navigator.serviceWorker.ready, timeout(10000)]);

  async function currentSubscription() {
    const worker = await registration();
    return worker ? worker.pushManager.getSubscription() : null;
  }

  // Chave pública de envio do site: base64url para bytes.
  function keyBytes(text) {
    const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
    return Uint8Array.from(raw, (char) => char.charCodeAt(0));
  }

  // Os três campos que o servidor guarda; null se o navegador não entregou as chaves.
  function fields(subscription) {
    const json = subscription.toJSON();
    const keys = json.keys || {};
    if (!json.endpoint || !keys.p256dh || !keys.auth) return null;
    return { endpoint: json.endpoint, p256dh: keys.p256dh, auth: keys.auth };
  }

  // ── 2. Conferência, uma vez por sessão ─────────────────────────────────────

  const SYNC_KEY = "avisos-celular";
  const synced = () => {
    try {
      return sessionStorage.getItem(SYNC_KEY) === root.dataset.pushSync;
    } catch {
      return false;
    }
  };

  // Devolve true quando conferiu agora (e não numa página anterior desta sessão).
  async function sync() {
    if (!supported || Notification.permission !== "granted" || synced()) return false;
    const subscription = await currentSubscription();
    const data = subscription && fields(subscription);
    if (!data) return false;
    const response = await fetch("/painel/avisos-no-celular/conferir", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-csrf-token": root.dataset.csrf,
      },
      body: new URLSearchParams(data),
      credentials: "same-origin",
    });
    if (!response.ok) return false;
    try {
      sessionStorage.setItem(SYNC_KEY, root.dataset.pushSync);
      return true;
    } catch {
      // Sem sessionStorage, a conferência se repete na próxima página.
      return false;
    }
  }

  // ── 3. Sair da conta ou remover este aparelho ──────────────────────────────

  async function unsubscribe() {
    const subscription = await currentSubscription();
    if (subscription) await subscription.unsubscribe();
  }

  const LEAVING = ["/painel/sair", "/painel/seguranca/sessoes/encerrar-todas"];
  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || form.dataset.pushDone !== undefined) return;
    const leaving = LEAVING.includes(new URL(form.action, location.href).pathname);
    if (!leaving && form.dataset.pushUnsubscribe === undefined) return;
    if (!supported || Notification.permission !== "granted") return;
    event.preventDefault();
    form.dataset.pushDone = "";
    // O formulário segue mesmo se o navegador demorar ou falhar: o servidor apaga o aparelho.
    Promise.race([unsubscribe(), timeout(2000)])
      .catch(() => {})
      .then(() => form.submit());
  });

  // ── 1. Tela "Avisos no celular" ────────────────────────────────────────────

  const form = document.querySelector("[data-push-form]");
  if (!form) {
    sync().catch(() => {});
    return;
  }
  const button = form.querySelector("[data-push-enable]");
  const states = document.querySelectorAll("[data-push-state]");
  const show = (state) => {
    for (const element of states) element.hidden = element.dataset.pushState !== state;
  };

  const ios =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const installed =
    window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

  async function subscribe(worker) {
    const options = {
      userVisibleOnly: true,
      applicationServerKey: keyBytes(form.dataset.pushKey),
    };
    try {
      return await worker.pushManager.subscribe(options);
    } catch (error) {
      // Inscrição antiga, feita com outra chave de envio: desfaz e inscreve de novo.
      if (error?.name !== "InvalidStateError") throw error;
      const old = await worker.pushManager.getSubscription();
      if (old) await old.unsubscribe();
      return worker.pushManager.subscribe(options);
    }
  }

  async function enable() {
    button.disabled = true;
    try {
      // O pedido de permissão acontece aqui, dentro do toque.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        show(permission === "denied" ? "denied" : null);
        button.hidden = permission === "denied";
        return;
      }
      const worker = await registration();
      if (!worker) throw new Error("sem service worker");
      const data = fields(await subscribe(worker));
      if (!data) throw new Error("inscrição sem chaves");
      for (const [name, value] of Object.entries(data)) form.elements[name].value = value;
      form.submit();
    } catch {
      show("error");
    } finally {
      button.disabled = false;
    }
  }

  async function start() {
    // No iPhone, só o painel instalado recebe avisos: leva ao passo a passo.
    if (ios && !installed) return show("ios-install");
    if (!supported) return show("unsupported");
    if (Notification.permission === "denied") return show("denied");
    show(null);
    const active = form.dataset.pushActive === "1";
    // A conferência pode ter ligado este aparelho à sessão atual: a tela recarrega
    // uma vez para mostrar a situação gravada.
    const checked = await sync().catch(() => false);
    if (checked && !active) return location.reload();
    const subscription = await currentSubscription().catch(() => null);
    if (active && subscription && Notification.permission === "granted") return;
    // O servidor conhece o aparelho, mas o navegador perdeu a inscrição: ativa de novo.
    for (const element of document.querySelectorAll("[data-push-on]")) element.hidden = true;
    button.hidden = false;
    button.addEventListener("click", enable);
  }

  start().catch(() => show("error"));
})();
