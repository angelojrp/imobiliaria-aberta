import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { parseEnv } from "node:util";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { start } from "../wizard/app.js";
import { STORAGE_KEY } from "../wizard/lib/progress.js";
import {
  apiOrigins,
  orderAdapters,
  STEP_IDS,
  validateAdapter,
} from "../wizard/providers/contract.js";
import { adapters } from "../wizard/providers/index.js";

const WIZARD_DIR = new URL("../wizard/", import.meta.url).pathname;
const html = readFileSync(join(WIZARD_DIR, "index.html"), "utf8");
const body = html.match(/<body>([\s\S]*)<\/body>/)?.[1] ?? "";

const DB_PASSWORD = `p@ss:w/rd#"'\`ç&=`;
const SMTP_PASSWORD = "caixa 'secreta' #9";

// Nada de tipos do DOM no tsconfig: os elementos são tratados pelo que o teste usa.
type El = {
  value: string;
  checked: boolean;
  hidden: boolean;
  textContent: string;
  href: string;
  type: string;
  dataset: Record<string, string>;
  click(): void;
  dispatchEvent(event: unknown): boolean;
  querySelector(selector: string): El | null;
  getAttribute(name: string): string | null;
};

function setup(saved?: string | null) {
  const window = new Window({ url: "https://angelojrp.github.io/imobiliaria-aberta/wizard/" });
  const { document } = window;
  if (saved) window.localStorage.setItem(STORAGE_KEY, saved);
  document.body.innerHTML = body;
  const requests: string[] = [];
  const fetch = vi.fn(async (url: string) => {
    requests.push(String(url));
    return {
      ok: true,
      json: async () => ({ tag: "v0.2.0", repository: "angelojrp/imobiliaria-aberta" }),
    };
  });
  const copied: string[] = [];
  const clipboard = {
    writeText: async (text: string) => {
      copied.push(text);
    },
  };
  const wizard = start({
    document,
    storage: window.localStorage,
    fetch: fetch as unknown as typeof globalThis.fetch,
    clipboard,
    now: () => new Date("2026-12-01T12:00:00Z"),
  });
  if (!wizard) throw new Error("wizard não iniciou");

  const $ = (selector: string) => {
    const element = document.querySelector(selector) as unknown as El | null;
    if (!element) throw new Error(`sem ${selector}`);
    return element;
  };
  const current = () => $("[data-view]:not([hidden])").dataset.view;
  const field = (key: string) => $(`[data-field="${key}"]`);
  const type = (key: string, value: string) => {
    const input = field(key);
    input.value = value;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  };
  const check = (key: string) => {
    const input = field(key);
    input.checked = true;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  };
  const submit = (step: string) => $(`[data-form="${step}"] button[type="submit"]`).click();
  // Tudo o que a página deixa no navegador, fora a memória.
  const stored = () => {
    const values: string[] = [];
    for (const storage of [window.localStorage, window.sessionStorage]) {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i) ?? "";
        values.push(key, storage.getItem(key) ?? "");
      }
    }
    values.push(document.cookie, window.location.href);
    return values.join("\n");
  };
  return {
    window,
    document,
    wizard,
    requests,
    copied,
    $,
    current,
    field,
    type,
    check,
    submit,
    stored,
  };
}

type Wizard = ReturnType<typeof setup>;

function fillUntilConfig(w: Wizard) {
  w.$('[data-provider="other"]').click();
  expect(w.current()).toBe("hosting");

  w.type("baseUrl", "https://imobiliariaexemplo.com.br/");
  w.check("hostingDone");
  w.submit("hosting");
  expect(w.current()).toBe("database");

  w.type("dbName", "conta_imoveis");
  w.type("dbUser", "conta_usuario");
  w.type("dbPassword", DB_PASSWORD);
  w.submit("database");
  expect(w.current()).toBe("media");

  w.type("mediaDir", "/home/usuario/fotos-do-site");
  w.type("themesDir", "/home/usuario/temas-do-site");
  w.submit("media");
  expect(w.current()).toBe("email");

  w.type("smtpHost", "smtp.imobiliariaexemplo.com.br");
  w.type("smtpUser", "painel@imobiliariaexemplo.com.br");
  w.type("smtpPassword", SMTP_PASSWORD);
  w.submit("email");
  expect(w.current()).toBe("config");
}

describe("wizard: caminho guiado", () => {
  it("leva da escolha do provedor ao /instalar com variáveis válidas", async () => {
    const w = setup();
    await w.wizard.ready;
    expect(w.current()).toBe("home");
    fillUntilConfig(w);

    const { authSecret, installCode } = w.wizard.secrets;
    expect(authSecret).toMatch(/^[A-Za-z0-9]{48}$/);
    const table = w.$("#env-rows").textContent;
    expect(table).toContain("mysql://conta_usuario:••••••••@127.0.0.1:3306/conta_imoveis");
    expect(table).not.toContain(authSecret);
    expect(table).not.toContain(encodeURIComponent(DB_PASSWORD));
    expect(table).toContain(installCode);

    w.$("#copy-all").click();
    await vi.waitFor(() => expect(w.copied).toHaveLength(1));
    const config = loadConfig(parseEnv(w.copied[0] ?? ""));
    expect(config).toMatchObject({
      NODE_ENV: "production",
      BASE_URL: "https://imobiliariaexemplo.com.br",
      MEDIA_DIR: "/home/usuario/fotos-do-site",
      THEMES_DIR: "/home/usuario/temas-do-site",
      AUTH_SECRET: authSecret,
      INSTALL_CODE: installCode,
      SMTP_PORT: 587,
      SMTP_PASSWORD,
    });
    expect(decodeURIComponent(new URL(config.DATABASE_URL).password)).toBe(DB_PASSWORD);

    w.submit("config");
    expect(w.current()).toBe("config");
    expect(w.$("#e-codeSaved").hidden).toBe(false);
    w.check("codeSaved");
    w.check("varsDone");
    w.submit("config");
    expect(w.current()).toBe("publish");

    expect(w.$("#installer-link").href).toBe("https://imobiliariaexemplo.com.br/instalar");
    expect(w.$("#zip-link").href).toBe(
      "https://github.com/angelojrp/imobiliaria-aberta/releases/download/v0.2.0/open-real-estate-v0.2.0.zip",
    );
    expect(w.$('[data-view="publish"] [data-install-code]').textContent).toBe(installCode);
  });

  it("não grava senhas nem segredos no navegador e só busca o release.json", async () => {
    const w = setup();
    await w.wizard.ready;
    fillUntilConfig(w);
    w.check("codeSaved");
    w.check("varsDone");
    w.submit("config");
    expect(w.current()).toBe("publish");

    const secrets = [
      DB_PASSWORD,
      encodeURIComponent(DB_PASSWORD),
      SMTP_PASSWORD,
      w.wizard.secrets.authSecret,
      w.wizard.secrets.installCode,
    ];
    const stored = w.stored();
    for (const secret of secrets) expect(stored).not.toContain(secret);
    const saved = JSON.parse(w.window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(saved).toMatchObject({ provider: "other", step: "publish", dbUser: "conta_usuario" });
    expect(Object.keys(saved)).not.toEqual(
      expect.arrayContaining(["dbPassword", "smtpPassword", "authSecret", "installCode"]),
    );

    // A única requisição é a da versão mais recente, na própria origem.
    expect(w.requests).toEqual(["./release.json"]);
  });

  it("gera a senha do banco no navegador sem salvá-la", () => {
    const w = setup();
    w.$('[data-provider="other"]').click();
    w.type("baseUrl", "https://imobiliariaexemplo.com.br");
    w.check("hostingDone");
    w.submit("hosting");
    w.$("#generate-db-password").click();
    const password = w.field("dbPassword").value;
    expect(password).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(w.field("dbPassword").type).toBe("text");
    expect(w.stored()).not.toContain(password);
  });

  it("mostra erros e avisos sem avançar", () => {
    const w = setup();
    w.$('[data-provider="other"]').click();
    w.type("baseUrl", "http://imobiliariaexemplo.com.br");
    w.submit("hosting");
    expect(w.current()).toBe("hosting");
    expect(w.$("#e-baseUrl").textContent).toContain("https://");
    expect(w.field("baseUrl").getAttribute("aria-invalid")).toBe("true");
    expect(w.$("#e-hostingDone").hidden).toBe(false);

    w.type("baseUrl", "https://imobiliariaexemplo.com.br");
    w.check("hostingDone");
    w.submit("hosting");
    w.type("dbName", "banco");
    w.type("dbUser", "usuario");
    w.type("dbPassword", "senha");
    w.submit("database");
    w.type("mediaDir", "/home/usuario/public_html/fotos");
    expect(w.$("#w-mediaDir").hidden).toBe(false);
    expect(w.$("#w-mediaDir").textContent).toContain("public_html");
  });

  it("pede a pasta dos temas, separada da pasta das fotos", () => {
    const w = setup();
    w.$('[data-provider="other"]').click();
    w.type("baseUrl", "https://imobiliariaexemplo.com.br");
    w.check("hostingDone");
    w.submit("hosting");
    w.type("dbName", "banco");
    w.type("dbUser", "usuario");
    w.type("dbPassword", "senha");
    w.submit("database");
    expect(w.$('[data-view="media"]').textContent).toContain("temas-do-site");

    w.type("mediaDir", "/home/usuario/fotos-do-site");
    w.submit("media");
    expect(w.current()).toBe("media");
    expect(w.$("#e-themesDir").hidden).toBe(false);

    w.type("themesDir", "/home/usuario/fotos-do-site/temas");
    w.submit("media");
    expect(w.current()).toBe("media");
    expect(w.$("#e-themesDir").textContent).toContain("separada da pasta das fotos");

    w.type("themesDir", "/home/usuario/public_html/temas");
    expect(w.$("#w-themesDir").textContent).toContain("public_html");
    w.type("themesDir", "/home/usuario/temas-do-site");
    w.submit("media");
    expect(w.current()).toBe("email");
  });

  it("volta à etapa das pastas com um progresso salvo sem a pasta dos temas", () => {
    const first = setup();
    fillUntilConfig(first);
    const { themesDir: _omitted, ...old } = JSON.parse(
      first.window.localStorage.getItem(STORAGE_KEY) ?? "{}",
    );

    const w = setup(JSON.stringify(old));
    w.$("#resume-continue").click();
    w.type("dbPassword", DB_PASSWORD);
    w.submit("database");
    expect(w.current()).toBe("media");
    expect(w.field("mediaDir").value).toBe("/home/usuario/fotos-do-site");
    w.submit("media");
    expect(w.current()).toBe("media");
    expect(w.$("#e-themesDir").hidden).toBe(false);
  });

  it("pula o e-mail e não gera variáveis SMTP", () => {
    const w = setup();
    w.$('[data-provider="other"]').click();
    w.type("baseUrl", "https://imobiliariaexemplo.com.br");
    w.check("hostingDone");
    w.submit("hosting");
    w.type("dbName", "banco");
    w.type("dbUser", "usuario");
    w.type("dbPassword", "senha");
    w.submit("database");
    w.type("mediaDir", "/home/usuario/fotos");
    w.type("themesDir", "/home/usuario/temas");
    w.submit("media");
    w.$("#skip-email").click();
    expect(w.current()).toBe("config");
    expect(w.$("#env-rows").textContent).not.toContain("SMTP_");
  });

  it("retoma o progresso salvo pedindo as senhas de novo e avisa que as chaves são novas", async () => {
    const first = setup();
    fillUntilConfig(first);
    const firstCode = first.wizard.secrets.installCode;
    const saved = first.window.localStorage.getItem(STORAGE_KEY);

    const w = setup(saved);
    expect(w.current()).toBe("home");
    expect(w.$("#resume").hidden).toBe(false);
    expect(w.$("#resume-text").textContent).toContain("etapa 5 de 6");
    w.$("#resume-continue").click();

    // Sem a senha do banco na memória, volta para a etapa dela.
    expect(w.current()).toBe("database");
    expect(w.$('[data-view="database"] [data-notice]').textContent).toContain("senha do banco");
    expect(w.field("dbUser").value).toBe("conta_usuario");
    expect(w.field("dbPassword").value).toBe("");
    w.type("dbPassword", DB_PASSWORD);
    w.submit("database");
    w.submit("media");
    expect(w.current()).toBe("email");
    w.type("smtpPassword", SMTP_PASSWORD);
    w.submit("email");
    expect(w.current()).toBe("config");
    expect(w.$("#new-secrets").hidden).toBe(false);
    expect(w.wizard.secrets.installCode).not.toBe(firstCode);
  });

  it("começar de novo apaga o progresso salvo", () => {
    const first = setup();
    fillUntilConfig(first);
    const w = setup(first.window.localStorage.getItem(STORAGE_KEY));
    w.$("#resume-restart").click();
    expect(w.window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(w.$("#resume").hidden).toBe(true);
  });
});

describe("wizard: adaptadores", () => {
  it("todo adaptador registrado segue o contrato", () => {
    for (const adapter of adapters) expect(validateAdapter(adapter), adapter.id).toEqual([]);
    expect(new Set(adapters.map((adapter) => adapter.id)).size).toBe(adapters.length);
  });

  it("lista em ordem alfabética com Outro provedor por último", () => {
    const base = adapters.find((adapter) => adapter.id === "other");
    if (!base) throw new Error("sem adaptador");
    const fake = (id: string, name: string) => ({ ...base, id, name });
    const ordered = orderAdapters([base, fake("zeta", "Zeta"), fake("alfa", "Alfa")]);
    expect(ordered.map((adapter) => adapter.id)).toEqual(["alfa", "zeta", "other"]);
  });

  it("as seis etapas seguem a ordem do caminho guiado", () => {
    expect(STEP_IDS).toEqual(["hosting", "database", "media", "email", "config", "publish"]);
  });
});

describe("wizard: página estática", () => {
  const files = (function list(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? list(path) : [path];
    });
  })(WIZARD_DIR);
  const sources = files
    .filter((file) => /\.(js|html|css)$/.test(file))
    .map((file) => ({ file: relative(WIZARD_DIR, file), text: readFileSync(file, "utf8") }));

  it("tem CSP estrita e não carrega nada de terceiros", () => {
    const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? "";
    for (const directive of [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ]) {
      expect(csp).toContain(directive);
    }
    // A rede vai só para a própria página e para as APIs dos adaptadores automáticos.
    const origins = apiOrigins(adapters);
    expect(origins).toEqual(["https://developers.hostinger.com"]);
    expect(csp).toContain(`connect-src 'self' ${origins.join(" ")};`);
    const others = csp.replace(/connect-src [^;]+;/, "");
    expect(others).not.toMatch(/unsafe-|https?:|\*/);
    expect(csp).not.toMatch(/unsafe-|\*/);
    // Scripts e estilos só da própria página; nada inline que a CSP bloquearia.
    for (const match of html.matchAll(/<(script|link)\b[^>]*>/g)) {
      expect(match[0]).not.toMatch(/(src|href)="(https?:)?\/\//);
    }
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).not.toMatch(/\sstyle="/);
    expect(html).not.toMatch(/\son[a-z]+="/);
  });

  it("não usa outra API de rede nem outro armazenamento", () => {
    for (const { file, text } of sources) {
      expect(text, file).not.toMatch(
        /XMLHttpRequest|sendBeacon|WebSocket|EventSource|indexedDB|sessionStorage|document\.cookie|innerHTML|@import|url\(/,
      );
      const fetches = [...text.matchAll(/\bfetch(?:Fn)?\(/g)];
      // Só duas chamadas de rede: o release.json da página e o cliente da API
      // dos adaptadores automáticos, preso à origem declarada (lib/api.js).
      if (file === "app.js") {
        expect(fetches, file).toHaveLength(1);
        expect(text).toMatch(/fetchFn\("\.\/release\.json"/);
      } else if (file === "lib/api.js") {
        expect(fetches, file).toHaveLength(1);
        expect(text).toMatch(/fetchFn\(origin \+ path, init\)/);
      } else {
        expect(fetches, file).toHaveLength(0);
      }
      if (!["app.js", "lib/progress.js"].includes(file)) {
        expect(text, file).not.toMatch(/localStorage|setItem/);
      }
    }
  });
});
