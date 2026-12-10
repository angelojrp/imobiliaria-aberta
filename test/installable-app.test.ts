import { readFileSync } from "node:fs";
import vm from "node:vm";
import pngjs from "pngjs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { initialOf } from "../src/pwa/initial.js";
import { MANIFEST_PATH, SERVICE_WORKER_PATH } from "../src/pwa/manifest.js";
import { DEFAULT_COLOR } from "../src/site/settings.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededBroker,
  type SeededUsers,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { solidPng } from "./fixtures/bitmaps.js";
import { multipart } from "./fixtures/multipart.js";
import { createTestApp, resetAuthData, TEST_BASE_URL } from "./helpers.js";

const SW_SOURCE = readFileSync(new URL("../assets/painel-sw.js", import.meta.url), "utf8");

/** Pixel RGBA de um PNG. */
function pixel(png: pngjs.PNG, x: number, y: number): number[] {
  const i = (y * png.width + x) * 4;
  return [...png.data.subarray(i, i + 4)];
}

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

describe("painel instalável: manifesto, ícones e páginas", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  let broker: SeededBroker;
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
    users = await seedUsers(db);
    broker = await seedBroker(db);
  });

  it("o manifesto abre em /painel, sem a barra do navegador, com o nome e a cor do site", async () => {
    // Sem sessão: o navegador busca o manifesto sem cookie.
    const response = await app.inject({ url: MANIFEST_PATH });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("application/manifest+json; charset=utf-8");
    expect(response.headers["cache-control"]).toBe("no-cache");
    const manifest = response.json();
    expect(manifest).toMatchObject({
      id: "/painel",
      start_url: "/painel",
      // A raiz é o único escopo que contém /painel e /entrar.
      scope: "/",
      display: "standalone",
      lang: "pt-BR",
      theme_color: DEFAULT_COLOR,
    });
    expect(typeof manifest.name).toBe("string");
    expect(manifest.name.length).toBeGreaterThan(0);
    const icons = manifest.icons as { src: string; sizes: string; purpose: string }[];
    expect(icons.map((icon) => `${icon.sizes} ${icon.purpose}`)).toEqual([
      "192x192 any",
      "512x512 any",
      "512x512 maskable",
    ]);
    for (const icon of icons) expect(icon.src).toMatch(/^\/aplicativo\/icone-[a-z0-9-]+\.png\?v=/);
  });

  it("sem logotipo, os ícones mostram a inicial do nome sobre a cor do site", async () => {
    for (const [name, size] of [
      ["180", 180],
      ["192", 192],
      ["512", 512],
      ["mascara-512", 512],
    ] as const) {
      const response = await app.inject({ url: `/aplicativo/icone-${name}.png` });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toBe("image/png");
      expect(response.headers["content-security-policy"]).toBe("default-src 'none'; sandbox");
      const png = pngjs.PNG.sync.read(response.rawPayload);
      expect([png.width, png.height]).toEqual([size, size]);
      // Canto na cor do site, opaco.
      expect(pixel(png, 2, 2)).toEqual([...rgb(DEFAULT_COLOR), 255]);
      // Algum pixel do centro tem a cor do texto (branco sobre a cor padrão).
      const middle = Math.floor(size / 2);
      let ink = false;
      for (let x = Math.floor(size * 0.3); x < size * 0.7; x++) {
        if (
          pixel(png, x, middle)
            .slice(0, 3)
            .every((value) => value === 255)
        )
          ink = true;
      }
      expect(ink).toBe(true);
    }
  });

  it("com logotipo, os ícones mostram o logotipo inteiro sobre o branco", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const before = (await app.inject({ url: MANIFEST_PATH })).json().icons[0].src;
    const csrf = await csrfToken(app, owner, "/painel/seguranca");
    // Logotipo largo e vermelho, com fundo transparente nas bordas não: cor sólida.
    const body = multipart({ _csrf: csrf }, [
      { field: "imagem", filename: "logo.png", data: solidPng(400, 100, [200, 0, 0, 255]) },
    ]);
    const sent = await app.inject({
      method: "POST",
      url: "/painel/site/logotipo",
      headers: { cookie: owner.header(), "content-type": body.contentType },
      payload: body.payload,
    });
    expect(sent.statusCode).toBe(303);

    // O endereço do ícone muda com o logotipo: o aparelho busca o novo.
    const after = (await app.inject({ url: MANIFEST_PATH })).json().icons[0].src;
    expect(after).not.toBe(before);

    const response = await app.inject({ url: "/aplicativo/icone-512.png" });
    expect(response.statusCode).toBe(200);
    const png = pngjs.PNG.sync.read(response.rawPayload);
    expect([png.width, png.height]).toEqual([512, 512]);
    // Fundo branco em cima e embaixo; o logotipo (4:1) no meio, ampliado até 72 % da largura.
    expect(pixel(png, 256, 20)).toEqual([255, 255, 255, 255]);
    expect(pixel(png, 256, 256)).toEqual([200, 0, 0, 255]);
    expect(pixel(png, 80, 256)).toEqual([200, 0, 0, 255]);
    expect(pixel(png, 40, 256)).toEqual([255, 255, 255, 255]);
    // O "maskable" deixa o logotipo dentro da área segura.
    const masked = pngjs.PNG.sync.read(
      (await app.inject({ url: "/aplicativo/icone-mascara-512.png" })).rawPayload,
    );
    expect(pixel(masked, 256, 256)).toEqual([200, 0, 0, 255]);
    expect(pixel(masked, 100, 256)).toEqual([255, 255, 255, 255]);
  });

  it("o service worker sai da pasta /aplicativo com o escopo da raiz e sem cache", async () => {
    const response = await app.inject({ url: SERVICE_WORKER_PATH });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(response.headers["service-worker-allowed"]).toBe("/");
    expect(response.headers["cache-control"]).toBe("no-cache");
    expect(response.body).toBe(SW_SOURCE);
  });

  it("o painel e a entrada ligam o manifesto; o site público não", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    for (const url of ["/painel", "/painel/imoveis", "/painel/seguranca"]) {
      const page = await browse(app, owner, { url });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain(`<link rel="manifest" href="${MANIFEST_PATH}"/>`);
      expect(page.body).toContain(
        '<link rel="apple-touch-icon" href="/aplicativo/icone-180.png"/>',
      );
      expect(page.body).toContain('src="/assets/aplicativo.js"');
    }
    for (const url of ["/entrar", "/entrar/codigo"]) {
      const page = await app.inject({ url });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain(`<link rel="manifest" href="${MANIFEST_PATH}"/>`);
      expect(page.body).toContain('src="/assets/aplicativo.js"');
    }
    for (const url of ["/", "/privacidade"]) {
      const page = await app.inject({ url });
      expect(page.statusCode).toBe(200);
      expect(page.body).not.toContain('rel="manifest"');
      expect(page.body).not.toContain("apple-touch-icon");
      expect(page.body).not.toContain("aplicativo.js");
    }
  });

  it("a tela Instalar no celular abre para os três papéis, com o passo a passo", async () => {
    const jars: CookieJar[] = [
      await loginWithLink(app, mailer, users.owner.email),
      await loginWithLink(app, mailer, users.assistant.email),
      await loginWithLink(app, mailer, broker.email),
    ];
    for (const jar of jars) {
      const account = await browse(app, jar, { url: "/painel/seguranca" });
      expect(account.body).toContain('href="/painel/aplicativo"');
      const page = await browse(app, jar, { url: "/painel/aplicativo" });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain("<h1>Instalar no celular</h1>");
      // O botão só aparece pelo script, nos navegadores que oferecem a instalação.
      expect(page.body).toMatch(/<button[^>]*data-app-install[^>]*hidden/);
      expect(page.body).toContain("Adicionar à Tela de Início");
      expect(page.body).toContain("Instalar app");
      // Aviso do endereço definitivo.
      expect(page.body).toContain(new URL(TEST_BASE_URL).host);
      expect(page.body).toContain("se ele mudar, apague o ícone e instale de novo");
      expect(page.body).toContain("Você está sem conexão");
    }
  });

  it("sem sessão, a tela leva à entrada", async () => {
    const response = await app.inject({ url: "/painel/aplicativo" });
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/entrar?voltar=%2Fpainel%2Faplicativo");
  });
});

describe("inicial do ícone", () => {
  it("usa a primeira letra ou algarismo, sem acento", () => {
    expect(initialOf("Ágata Imóveis")).toBe("A");
    expect(initialOf("  imobiliária")).toBe("I");
    expect(initialOf("3 Irmãos")).toBe("3");
    expect(initialOf("Çaçula")).toBe("C");
    expect(initialOf("★ Casa")).toBe("C");
    expect(initialOf("房地产")).toBeNull();
  });
});

// ── Service worker ───────────────────────────────────────────────────────────

interface FakeRequest {
  url: string;
  mode: string;
  method: string;
}

/**
 * Roda assets/painel-sw.js num contexto isolado, com o Cache Storage, o
 * IndexedDB e o localStorage vigiados: qualquer uso que não seja listar e
 * apagar caches fica registrado.
 */
function loadWorker(network: (request: FakeRequest) => Promise<Response>) {
  const listeners = new Map<string, (event: unknown) => void>();
  const storageUses: string[] = [];
  const deleted: string[] = [];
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
    clients: {
      claim: async () => {
        claimed = true;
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

  async function activate() {
    listeners.get("install")?.({});
    let pending: Promise<unknown> = Promise.resolve();
    listeners.get("activate")?.({
      waitUntil: (promise: Promise<unknown>) => {
        pending = promise;
      },
    });
    await pending;
  }

  return {
    request,
    activate,
    storageUses,
    deleted,
    state: () => ({ claimed, skipped }),
  };
}

describe("service worker do painel: não guarda nada", () => {
  it("na ativação, assume na hora e apaga todo cache do site", async () => {
    const worker = loadWorker(async () => new Response("ok"));
    await worker.activate();
    expect(worker.state()).toEqual({ claimed: true, skipped: true });
    expect(worker.deleted).toEqual(["cache-antigo"]);
    expect(worker.storageUses).toEqual([]);
  });

  it("páginas do painel e da entrada vêm da rede, sem ir para nenhum armazenamento", async () => {
    const seen: string[] = [];
    const worker = loadWorker(async (request) => {
      seen.push(request.url);
      return new Response("<h1>Painel</h1>", { headers: { "content-type": "text/html" } });
    });
    await worker.activate();
    for (const path of ["/painel", "/painel/imoveis/123", "/painel/contatos", "/entrar"]) {
      const response = await worker.request(path);
      expect(await response?.text()).toBe("<h1>Painel</h1>");
    }
    // Abrir de novo também vai à rede: nada é servido de cópia guardada.
    await worker.request("/painel");
    expect(seen).toHaveLength(5);
    expect(worker.storageUses).toEqual([]);
  });

  it("fotos, arquivos, dados, formulários e o site público passam direto, sem o worker", async () => {
    const worker = loadWorker(async () => {
      throw new Error("o worker não deveria buscar nada");
    });
    await worker.activate();
    expect(await worker.request("/fotos/foto.jpg", "no-cors")).toBeNull();
    expect(await worker.request("/identidade/logo-h128.png", "no-cors")).toBeNull();
    expect(await worker.request("/assets/site.css", "no-cors")).toBeNull();
    expect(await worker.request("/painel/dados/exportar", "cors")).toBeNull();
    expect(await worker.request("/painel/imoveis/municipios?uf=BA", "cors")).toBeNull();
    expect(await worker.request("/painel/imoveis", "navigate", "POST")).toBeNull();
    expect(await worker.request("/")).toBeNull();
    expect(await worker.request("/imoveis/123")).toBeNull();
    expect(await worker.request("/api/auth/magic-link/verify?token=x")).toBeNull();
    expect(await worker.request("https://outro.example/painel")).toBeNull();
    expect(worker.storageUses).toEqual([]);
  });

  it("sem internet, mostra só o aviso de sem conexão", async () => {
    const worker = loadWorker(async () => {
      throw new TypeError("Failed to fetch");
    });
    await worker.activate();
    const response = await worker.request("/painel/imoveis");
    expect(response?.status).toBe(503);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    expect(response?.headers.get("content-security-policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'",
    );
    const html = (await response?.text()) ?? "";
    expect(html).toContain("<h1>Você está sem conexão</h1>");
    expect(html).not.toContain("<script");
    expect(worker.storageUses).toEqual([]);
  });

  it("o código não usa armazenamento do navegador nem carrega outros scripts", () => {
    for (const forbidden of [
      "caches.open",
      "caches.match",
      ".put(",
      ".addAll(",
      "indexedDB",
      "localStorage",
      "sessionStorage",
      "importScripts",
      "postMessage",
    ]) {
      expect(SW_SOURCE).not.toContain(forbidden);
    }
  });
});
