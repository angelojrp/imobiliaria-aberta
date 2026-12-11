import { readFileSync } from "node:fs";
import vm from "node:vm";
import { TEST_BASE_URL } from "./helpers.js";

export const SW_SOURCE = readFileSync(new URL("../assets/painel-sw.js", import.meta.url), "utf8");

export interface FakeRequest {
  url: string;
  mode: string;
  method: string;
}

/** Notificação mostrada pelo service worker. */
export interface ShownNotification {
  title: string;
  options: {
    body?: string;
    tag?: string;
    renotify?: boolean;
    icon?: string;
    data?: { path?: string };
  };
}

/** Janela aberta do site, como o service worker a vê. */
export interface FakeWindow {
  url: string;
  /** false simula a janela que não aceita navegar (não controlada). */
  navigable?: boolean;
  navigated?: string;
  focused?: boolean;
}

/**
 * Roda assets/painel-sw.js num contexto isolado, com o Cache Storage, o
 * IndexedDB e o localStorage vigiados: qualquer uso que não seja listar e
 * apagar caches fica registrado. As notificações mostradas e as janelas
 * abertas pelo toque também ficam registradas (#234).
 */
export function loadWorker(
  network: (request: FakeRequest) => Promise<Response>,
  windows: FakeWindow[] = [],
) {
  const listeners = new Map<string, (event: unknown) => void>();
  const storageUses: string[] = [];
  const deleted: string[] = [];
  const shown: ShownNotification[] = [];
  const opened: string[] = [];
  const watch = (name: string) =>
    new Proxy(
      {},
      {
        get(_target, property) {
          storageUses.push(`${name}.${String(property)}`);
          return () => {
            throw new Error(`${name} não deveria ser usado`);
          };
        },
      },
    );
  const caches = new Proxy(
    {
      keys: async () => ["cache-antigo"],
      delete: async (name: string) => {
        deleted.push(name);
        return true;
      },
    } as Record<string, unknown>,
    {
      get(target, property) {
        if (property === "keys" || property === "delete") return target[property];
        storageUses.push(`caches.${String(property)}`);
        return () => {
          throw new Error("caches não deveria ser usado");
        };
      },
    },
  );
  let claimed = false;
  let skipped = false;
  const self = {
    location: new URL(TEST_BASE_URL),
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    skipWaiting: () => {
      skipped = true;
    },
    registration: {
      showNotification: async (title: string, options: ShownNotification["options"] = {}) => {
        shown.push({ title, options });
      },
    },
    clients: {
      claim: async () => {
        claimed = true;
      },
      matchAll: async () =>
        windows.map((window) => ({
          url: window.url,
          navigate: async (url: string) => {
            if (window.navigable === false) throw new TypeError("janela não controlada");
            window.navigated = url;
            return null;
          },
          focus: async () => {
            window.focused = true;
          },
        })),
      openWindow: async (url: string) => {
        opened.push(url);
      },
    },
  };
  const context = vm.createContext({
    self,
    caches,
    indexedDB: watch("indexedDB"),
    localStorage: watch("localStorage"),
    sessionStorage: watch("sessionStorage"),
    fetch: network,
    Response,
    URL,
    Promise,
  });
  vm.runInContext(SW_SOURCE, context);

  /** Dispara uma navegação ou um pedido; devolve a resposta dada pelo worker, ou null. */
  async function request(url: string, mode = "navigate", method = "GET") {
    let answer: Promise<Response> | null = null;
    listeners.get("fetch")?.({
      request: { url: new URL(url, TEST_BASE_URL).toString(), mode, method },
      respondWith: (response: Promise<Response>) => {
        answer = response;
      },
    });
    return answer === null ? null : await (answer as Promise<Response>);
  }

  /** Dispara um evento e espera o que o worker passou a waitUntil. */
  async function dispatch(type: string, event: Record<string, unknown> = {}) {
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get(type)?.({
      ...event,
      waitUntil: (promise: Promise<unknown>) => {
        pending = promise;
      },
    });
    await pending;
  }

  async function activate() {
    listeners.get("install")?.({});
    await dispatch("activate");
  }

  /** Mensagem do serviço de notificação: `text` é o corpo já decifrado pelo navegador. */
  async function push(text: string | null) {
    await dispatch("push", {
      data: text === null ? null : { json: () => JSON.parse(text) as unknown },
    });
  }

  /** Toque na notificação. */
  async function click(notification: ShownNotification | { options: { data?: unknown } }) {
    let closed = false;
    await dispatch("notificationclick", {
      notification: {
        data: notification.options.data,
        close: () => {
          closed = true;
        },
      },
    });
    return { closed };
  }

  return {
    request,
    activate,
    push,
    click,
    storageUses,
    deleted,
    shown,
    opened,
    windows,
    state: () => ({ claimed, skipped }),
  };
}
