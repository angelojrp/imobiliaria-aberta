import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { browse, loginWithLink, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData, TEST_BASE_URL } from "./helpers.js";
import { FakeDevice } from "./push-helpers.js";

const SCRIPT = readFileSync(new URL("../assets/avisos-celular.js", import.meta.url), "utf8");

// Nada de tipos do DOM no tsconfig: os elementos são tratados pelo que o teste usa.
type El = {
  hidden: boolean;
  disabled: boolean;
  value: string;
  dataset: Record<string, string | undefined>;
  submit: () => void;
  click(): void;
  dispatchEvent(event: unknown): boolean;
};

type Permission = "default" | "granted" | "denied";

interface Browser {
  /** false: navegador sem service worker nem notificações. */
  supported?: boolean;
  permission?: Permission;
  /** O que o navegador responde ao pedido de permissão. */
  answer?: Permission;
  /** Inscrição que o navegador já tem. */
  subscribed?: FakeDevice | null;
  userAgent?: string;
  /** Painel aberto pelo ícone da tela de início. */
  installed?: boolean;
  /** sessionStorage que sobrevive entre páginas da mesma aba. */
  storage?: Map<string, string>;
}

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1";

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** Carrega a página no happy-dom e roda o script com um navegador simulado. */
async function open(html: string, url: string, browser: Browser = {}) {
  const {
    supported = true,
    answer = "granted",
    userAgent = ANDROID,
    installed = false,
    storage = new Map<string, string>(),
  } = browser;
  const window = new Window({ url: `${TEST_BASE_URL}${url}` });
  const { document } = window;
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>"));

  let subscription = browser.subscribed ?? null;
  const unsubscribed: string[] = [];
  const wrap = (device: FakeDevice) => ({
    toJSON: () => {
      const { endpoint, p256dh, auth } = device.subscription();
      return { endpoint, keys: { p256dh, auth } };
    },
    unsubscribe: async () => {
      unsubscribed.push(device.endpoint);
      subscription = null;
      return true;
    },
  });
  const subscribe = vi.fn(async (_options: { applicationServerKey: Uint8Array }) => {
    subscription = new FakeDevice();
    return wrap(subscription);
  });
  const pushManager = {
    getSubscription: async () => (subscription ? wrap(subscription) : null),
    subscribe,
  };
  const Notification = {
    permission: browser.permission ?? "default",
    requestPermission: vi.fn(async () => {
      Notification.permission = answer;
      return answer;
    }),
  };
  const navigator: Record<string, unknown> = { userAgent, platform: "Linux armv8l" };
  if (installed) navigator.standalone = true;
  if (supported) navigator.serviceWorker = { ready: Promise.resolve({ pushManager }) };
  const fakeWindow: Record<string, unknown> = { matchMedia: () => ({ matches: installed }) };
  if (supported) Object.assign(fakeWindow, { PushManager: {}, Notification });
  const fetch = vi.fn(async (_url: string, _init: unknown) => ({ ok: true }));
  const reload = vi.fn();
  const location = { href: window.location.href, reload };
  const sessionStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
  };

  const $ = (selector: string) => document.querySelector(selector) as unknown as El;
  const submitted: El[] = [];
  for (const form of document.querySelectorAll("form")) {
    const element = form as unknown as El;
    element.submit = () => void submitted.push(element);
  }

  new Function(
    "document",
    "window",
    "navigator",
    "Notification",
    "sessionStorage",
    "fetch",
    "location",
    "HTMLFormElement",
    SCRIPT,
  )(
    document,
    fakeWindow,
    navigator,
    Notification,
    sessionStorage,
    fetch,
    location,
    window.HTMLFormElement,
  );
  await flush();

  const visible = () =>
    [...document.querySelectorAll("[data-push-state]")]
      .map((element) => element as unknown as El)
      .filter((element) => !element.hidden)
      .map((element) => element.dataset.pushState);
  const submit = (selector: string) =>
    $(selector).dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));

  return {
    $,
    visible,
    submit,
    submitted,
    subscribe,
    unsubscribed,
    fetch,
    reload,
    Notification,
    storage,
    current: () => subscription,
  };
}

describe("script dos avisos no celular (assets/avisos-celular.js)", async () => {
  const { app, db, mailer } = await createTestApp();
  let screen = "";
  let account = "";
  let assistantAccount = "";
  afterAll(() => app.close());
  beforeAll(async () => {
    await resetAuthData(db);
    const users = await seedUsers(db);
    const jar = await loginWithLink(app, mailer, users.owner.email);
    screen = (await browse(app, jar, { url: "/painel/avisos-no-celular" })).body;
    account = (await browse(app, jar, { url: "/painel/seguranca" })).body;
    const assistant = await loginWithLink(app, mailer, users.assistant.email);
    assistantAccount = (await browse(app, assistant, { url: "/painel/seguranca" })).body;
  });

  const SCREEN = "/painel/avisos-no-celular";
  const BUTTON = "[data-push-enable]";

  it("sem suporte, mantém a explicação e não mostra o botão", async () => {
    const page = await open(screen, SCREEN, { supported: false });
    expect(page.visible()).toEqual(["unsupported"]);
    expect(page.$(BUTTON).hidden).toBe(true);
    expect(page.fetch).not.toHaveBeenCalled();
  });

  it("no iPhone sem o painel instalado, leva ao passo a passo da instalação", async () => {
    const page = await open(screen, SCREEN, { userAgent: IPHONE });
    expect(page.visible()).toEqual(["ios-install"]);
    expect(page.$(BUTTON).hidden).toBe(true);
    expect(page.Notification.requestPermission).not.toHaveBeenCalled();

    // Instalado e com suporte (iOS 16.4 ou mais novo): o botão aparece.
    const installed = await open(screen, SCREEN, { userAgent: IPHONE, installed: true });
    expect(installed.visible()).toEqual([]);
    expect(installed.$(BUTTON).hidden).toBe(false);

    // Instalado num iOS antigo, sem notificações: a explicação de sem suporte.
    const old = await open(screen, SCREEN, {
      userAgent: IPHONE,
      installed: true,
      supported: false,
    });
    expect(old.visible()).toEqual(["unsupported"]);
  });

  it("com a notificação bloqueada, explica o motivo", async () => {
    const page = await open(screen, SCREEN, { permission: "denied" });
    expect(page.visible()).toEqual(["denied"]);
    expect(page.$(BUTTON).hidden).toBe(true);
    expect(page.Notification.requestPermission).not.toHaveBeenCalled();
  });

  it("só pede a permissão depois do toque, e envia a inscrição no formulário", async () => {
    const page = await open(screen, SCREEN);
    expect(page.visible()).toEqual([]);
    expect(page.$(BUTTON).hidden).toBe(false);
    // Abrir a tela não pede permissão nem inscreve.
    expect(page.Notification.requestPermission).not.toHaveBeenCalled();
    expect(page.subscribe).not.toHaveBeenCalled();
    expect(page.fetch).not.toHaveBeenCalled();

    page.$(BUTTON).click();
    await flush();
    expect(page.Notification.requestPermission).toHaveBeenCalledTimes(1);
    expect(page.subscribe).toHaveBeenCalledTimes(1);
    const [options] = page.subscribe.mock.calls[0] ?? [];
    expect(options).toMatchObject({ userVisibleOnly: true });
    // A chave pública de envio do site, em bytes.
    expect(options?.applicationServerKey).toHaveLength(65);
    expect(options?.applicationServerKey[0]).toBe(4);

    const device = page.current();
    if (!device) throw new Error("O navegador não se inscreveu.");
    expect(page.submitted).toHaveLength(1);
    const { endpoint, p256dh, auth } = device.subscription();
    expect(page.$('input[name="endpoint"]').value).toBe(endpoint);
    expect(page.$('input[name="p256dh"]').value).toBe(p256dh);
    expect(page.$('input[name="auth"]').value).toBe(auth);
  });

  it("permissão recusada no toque: explica e não envia nada", async () => {
    const page = await open(screen, SCREEN, { answer: "denied" });
    page.$(BUTTON).click();
    await flush();
    expect(page.visible()).toEqual(["denied"]);
    expect(page.$(BUTTON).hidden).toBe(true);
    expect(page.subscribe).not.toHaveBeenCalled();
    expect(page.submitted).toHaveLength(0);

    // Pedido fechado sem resposta: o botão continua, para tentar de novo.
    const dismissed = await open(screen, SCREEN, { answer: "default" });
    dismissed.$(BUTTON).click();
    await flush();
    expect(dismissed.visible()).toEqual([]);
    expect(dismissed.$(BUTTON).hidden).toBe(false);
    expect(dismissed.$(BUTTON).disabled).toBe(false);
    expect(dismissed.submitted).toHaveLength(0);
  });

  it("falha ao inscrever mostra o erro e deixa tentar de novo", async () => {
    const page = await open(screen, SCREEN);
    page.subscribe.mockRejectedValueOnce(new Error("sem rede"));
    page.$(BUTTON).click();
    await flush();
    expect(page.visible()).toEqual(["error"]);
    expect(page.submitted).toHaveLength(0);
    expect(page.$(BUTTON).disabled).toBe(false);
  });

  it("confere a inscrição do aparelho uma vez por sessão, sem ativar nada", async () => {
    const device = new FakeDevice();
    const storage = new Map<string, string>();
    const page = await open(account, "/painel/seguranca", {
      permission: "granted",
      subscribed: device,
      storage,
    });
    expect(page.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = page.fetch.mock.calls[0] ?? [];
    expect(url).toBe("/painel/avisos-no-celular/conferir");
    const request = init as { method: string; headers: Record<string, string>; body: unknown };
    expect(request.method).toBe("POST");
    expect(request.headers["x-csrf-token"]).toBe(account.match(/data-csrf="([^"]+)"/)?.[1]);
    expect(Object.fromEntries(request.body as URLSearchParams)).toEqual(device.subscription());
    expect(page.subscribe).not.toHaveBeenCalled();
    expect(page.Notification.requestPermission).not.toHaveBeenCalled();

    // A página seguinte da mesma sessão não confere de novo.
    const next = await open(account, "/painel/seguranca", {
      permission: "granted",
      subscribed: device,
      storage,
    });
    expect(next.fetch).not.toHaveBeenCalled();

    // Sem permissão ou sem inscrição, nada é enviado.
    for (const browser of [
      { permission: "default" as const, subscribed: device },
      { permission: "granted" as const, subscribed: null },
    ]) {
      const quiet = await open(account, "/painel/seguranca", browser);
      expect(quiet.fetch).not.toHaveBeenCalled();
    }
  });

  it("na tela, a conferência que liga o aparelho recarrega a página uma vez", async () => {
    const device = new FakeDevice();
    const storage = new Map<string, string>();
    const page = await open(screen, SCREEN, { permission: "granted", subscribed: device, storage });
    expect(page.fetch).toHaveBeenCalledTimes(1);
    expect(page.reload).toHaveBeenCalledTimes(1);
    const again = await open(screen, SCREEN, {
      permission: "granted",
      subscribed: device,
      storage,
    });
    expect(again.fetch).not.toHaveBeenCalled();
    expect(again.reload).not.toHaveBeenCalled();
    // O servidor não conhece o aparelho: o botão aparece para ativar.
    expect(again.$(BUTTON).hidden).toBe(false);
  });

  it("ao sair da conta, desfaz a inscrição no navegador antes de enviar o formulário", async () => {
    const device = new FakeDevice();
    const page = await open(account, "/painel/seguranca", {
      permission: "granted",
      subscribed: device,
    });
    const delivered = page.submit('form[action="/painel/sair"]');
    // O envio normal é segurado até a inscrição ser desfeita.
    expect(delivered).toBe(false);
    await flush();
    expect(page.unsubscribed).toEqual([device.endpoint]);
    expect(page.submitted).toHaveLength(1);

    // Os outros formulários seguem sem interferência.
    const other = await open(account, "/painel/seguranca", {
      permission: "granted",
      subscribed: device,
    });
    expect(other.submit('form[action="/painel/resumo-semanal"]')).toBe(true);
    await flush();
    expect(other.unsubscribed).toEqual([]);

    // Sem permissão de notificação, sair é um formulário comum.
    const plain = await open(account, "/painel/seguranca");
    expect(plain.submit('form[action="/painel/sair"]')).toBe(true);
  });

  it("o painel carrega o script para todos os papéis", () => {
    // O assistente também recebe: o lembrete das tarefas dele (#499).
    for (const page of [account, assistantAccount]) {
      expect(page).toContain('src="/assets/avisos-celular.js"');
      expect(page).toMatch(/<div class="pn" data-push-sync="[0-9a-f]{16}" data-csrf="[^"]+">/);
    }
  });
});
