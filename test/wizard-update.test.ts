// Modo Atualizar do wizard (#133): atualização automática, pela API simulada,
// de um site instalado pelo assistente, só para versões que não mudam o banco
// nem a configuração. E a volta à versão anterior (#135), só sem migração no
// intervalo.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { start } from "../wizard/app.js";
import { UPDATE_GUIDE } from "../wizard/auto.js";
import { AUTO_STORAGE_KEY } from "../wizard/lib/progress.js";
import {
  compareTags,
  normalizeTag,
  parseReleases,
  parseUpdateLink,
  reviewRollback,
  reviewUpdate,
} from "../wizard/lib/releases.js";
import {
  buildOptionsFrom,
  builtByAssistant,
  lastBuilds,
  previousVersion,
  versionFromArchive,
} from "../wizard/providers/hostinger/automatic.js";
import { ACCOUNT, API_ORIGIN, FakeHostingApi, VALID_TOKEN } from "./fixtures/fake-hosting-api.js";

const WIZARD_DIR = new URL("../wizard/", import.meta.url).pathname;
const html = readFileSync(join(WIZARD_DIR, "index.html"), "utf8");
const body = html.match(/<body>([\s\S]*)<\/body>/)?.[1] ?? "";

type El = {
  value: string;
  checked: boolean;
  hidden: boolean;
  disabled: boolean;
  textContent: string;
  href: string;
  dataset: Record<string, string>;
  click(): void;
  dispatchEvent(event: unknown): boolean;
};

const DOMAIN = "imobiliariaexemplo.com.br";
const OLD_ARCHIVE = "ore-release-v0.2.0-abc123/open-real-estate-v0.2.0.zip";
/**
 * A v0.2.1 já sai com o ZIP de nome novo (#327); a v0.2.0, instalada antes, vem
 * sem `zip` e vale pelo nome antigo, como OLD_ARCHIVE.
 */
const PATCH = {
  tag: "v0.2.1",
  migrations: false,
  config: false,
  security: false,
  zip: "imobiliaria-aberta-v0.2.1.zip",
};
const RELEASE = {
  repository: "angelojrp/imobiliaria-aberta",
  tag: "v0.2.1",
  dist: "dist",
  releases: [
    PATCH,
    { tag: "v0.2.0", migrations: false, config: false, security: false },
    { tag: "v0.1.0", migrations: true, config: true, security: false },
  ],
};

function setup({
  api = new FakeHostingApi(),
  saved,
  release = RELEASE,
  query = "",
}: {
  query?: string;
  api?: FakeHostingApi;
  saved?: string | null;
  release?: Record<string, unknown>;
} = {}) {
  const window = new Window({
    url: `https://angelojrp.github.io/imobiliaria-aberta/wizard/${query}`,
  });
  const { document } = window;
  if (saved) window.localStorage.setItem(AUTO_STORAGE_KEY, saved);
  document.body.innerHTML = body;
  const requests: string[] = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    requests.push(String(url));
    if (url === "./release.json") return { ok: true, json: async () => release };
    return api.fetch(url, init);
  });
  const wizard = start({
    document,
    storage: window.localStorage,
    fetch: fetch as unknown as typeof globalThis.fetch,
    clipboard: { writeText: async () => {} },
    now: () => new Date("2026-12-01T12:00:00Z"),
    sleep: async () => {},
  });
  if (!wizard) throw new Error("wizard não iniciou");

  const $ = (selector: string) => {
    const element = document.querySelector(selector) as unknown as El | null;
    if (!element) throw new Error(`sem ${selector}`);
    return element;
  };
  const current = () => $("[data-view]:not([hidden])").dataset.view;
  const fill = (selector: string, value: string) => {
    const input = $(selector);
    input.value = value;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  };
  const submit = (form: string) => $(`#${form} button[type="submit"]`).click();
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
  return { window, document, wizard, api, requests, $, current, fill, submit, stored };
}

type W = ReturnType<typeof setup>;

/** Da tela inicial até a escolha do site, conectando a conta. */
async function connectUpdate(w: W, token = VALID_TOKEN) {
  await w.wizard.ready;
  w.$("#update-start").click();
  expect(w.current()).toBe("auto-update-start");
  w.$('[data-update-provider="hostinger"]').click();
  expect(w.current()).toBe("auto-connect");
  w.fill("#a-token", token);
  w.submit("a-connect-form");
}

function chooseSite(w: W, domain = DOMAIN) {
  w.$(`input[name="a-site"][value="${domain}"]`).click();
  w.submit("a-site-form");
}

/** Conecta, escolhe o site e chega à revisão. */
async function review(w: W, domain = DOMAIN) {
  await connectUpdate(w);
  await vi.waitFor(() => expect(w.current()).toBe("auto-site"));
  chooseSite(w, domain);
  expect(w.current()).toBe("auto-update-review");
}

/** Chamadas que mudam a conta, sem o domínio e a conta no caminho. */
function writes(api: FakeHostingApi) {
  return api
    .writes()
    .map(
      (call) =>
        `${call.method} ${call.path.replace(`/accounts/${ACCOUNT}/websites/${DOMAIN}`, "")}`,
    );
}

describe("wizard: atualizar um site já instalado", () => {
  it("atualiza para uma versão de patch só com clone e build, sem tocar no banco nem nas configurações", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const w = setup({ api });
    await connectUpdate(w);
    await vi.waitFor(() => expect(w.current()).toBe("auto-site"));
    // Só os sites com aplicação Node.js montada, com a versão no ar.
    expect(w.$("#a-sites").textContent).toContain(`${DOMAIN} · versão v0.2.0`);
    expect(w.$("#a-sites").textContent).not.toContain("principal-exemplo.com.br");
    expect(w.$("#a-site-version-box").hidden).toBe(true);
    chooseSite(w);
    expect(w.current()).toBe("auto-update-review");

    // Revisão: versões do intervalo, notas, backup recomendado e o botão.
    expect(w.$("#u-summary").textContent).toContain("v0.2.0");
    expect(w.$("#u-summary").textContent).toContain("v0.2.1");
    expect(w.$("#u-versions").textContent).toBe("v0.2.1: sem mudança no banco nem na configuração");
    expect(w.$("#u-versions a").href).toBe(
      "https://github.com/angelojrp/imobiliaria-aberta/releases/tag/v0.2.1",
    );
    expect(w.$("#u-ready").textContent).toContain("faça um backup antes");
    expect(w.$("#u-update").hidden).toBe(false);
    expect(w.$("#u-blocked").hidden).toBe(true);
    expect(w.$("#steps").textContent).toContain("Escolher o site");
    expect(api.writes()).toHaveLength(0);

    w.$("#u-update").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));

    // Só o clone numa pasta nova e o build: banco, variáveis e e-mail ficam.
    expect(writes(api)).toEqual([
      "POST /api/hosting/v1/git/repositories/deploy",
      "POST /api/hosting/v1/nodejs/builds",
    ]);
    expect(api.databases).toHaveLength(0);
    expect(api.env.size).toBe(0);
    expect(api.mailboxes).toHaveLength(0);
    const clone = api.calls.find((call) => call.path.endsWith("/git/repositories/deploy"));
    const directory = (clone?.body as { directory?: string } | undefined)?.directory ?? "";
    expect(clone?.body).toEqual({
      repository_url: "https://github.com/angelojrp/imobiliaria-aberta.git",
      branch: "dist",
      directory: expect.stringMatching(/^imobiliaria-aberta-v0\.2\.1-[a-z0-9]{6}$/),
    });
    const build = [...api.builds.values()].at(-1);
    expect(build?.body).toEqual({
      node_version: 22,
      app_type: "fastify",
      root_directory: ".",
      output_directory: "dist",
      build_script: "build",
      entry_file: "dist/server.js",
      package_manager: "npm",
      source_type: "archive",
      source_options: {
        archive_path: `${directory}/imobiliaria-aberta-v0.2.1.zip`,
        message: "Imobiliária Aberta v0.2.1 (atualização de v0.2.0 pelo assistente)",
      },
    });
    // A v0.2.0 no ar foi montada com os nomes antigos (OLD_ARCHIVE): a nova sai com os novos.
    expect(api.liveArchive(DOMAIN)).toBe(`${directory}/imobiliaria-aberta-v0.2.1.zip`);

    // Pronto: versão nova, como conferir no painel, a anterior guardada e o token.
    expect(w.$("#u-done-lead").textContent).toBe(
      `${DOMAIN} está na versão v0.2.1 (antes, v0.2.0).`,
    );
    expect(w.$("#u-site-link").href).toContain(DOMAIN);
    expect(w.$('[data-view="auto-updated"]').textContent).toContain("rodapé da página inicial");
    expect(w.$("#u-previous").textContent).toContain(OLD_ARCHIVE);
    expect(w.$('[data-view="auto-updated"]').textContent).toContain("apague o token");
    expect(w.$("#a-progress").textContent).toContain("Conferir se o site inicia");
    expect(w.window.localStorage.getItem(AUTO_STORAGE_KEY)).toBeNull();

    w.$("#u-finish").click();
    expect(w.current()).toBe("home");
    expect(w.wizard.automatic.hasToken).toBe(false);
  });

  it("usa as mesmas opções do build que está no ar", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0", { options: { node_version: 24 } });
    const w = setup({ api });
    await review(w);
    w.$("#u-update").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    expect([...api.builds.values()].at(-1)?.body).toMatchObject({
      node_version: 24,
      entry_file: "dist/server.js",
    });
  });

  it("o token só vai para a API do provedor e nada secreto fica no navegador", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const w = setup({ api });
    await review(w);
    expect(w.$("#a-token").value).toBe("");
    w.$("#u-update").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    for (const url of w.requests) {
      expect(url === "./release.json" || url.startsWith(`${API_ORIGIN}/`), url).toBe(true);
    }
    for (const call of api.calls) {
      expect(call.authorization).toBe(`Bearer ${VALID_TOKEN}`);
      expect(call.path).not.toContain(VALID_TOKEN);
      expect(JSON.stringify(call.body ?? "")).not.toContain(VALID_TOKEN);
    }
    expect(w.stored()).not.toContain(VALID_TOKEN);
    expect(w.wizard.automatic.log.join("\n")).not.toContain(VALID_TOKEN);
  });

  it("pede a versão quando o nome do ZIP no ar não a informa", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0", { archive: "site.zip" });
    const w = setup({ api });
    await connectUpdate(w);
    await vi.waitFor(() => expect(w.current()).toBe("auto-site"));
    expect(w.$("#a-sites").textContent).toContain("versão não identificada");
    w.$(`input[name="a-site"][value="${DOMAIN}"]`).click();
    expect(w.$("#a-site-version-box").hidden).toBe(false);
    w.submit("a-site-form");
    expect(w.current()).toBe("auto-site");
    expect(w.$("#e-a-siteVersion").hidden).toBe(false);
    w.fill("#a-site-version", "0.2.0");
    w.submit("a-site-form");
    expect(w.current()).toBe("auto-update-review");
    expect(w.$("#u-summary").textContent).toContain("v0.2.0");
    expect(w.$("#u-update").hidden).toBe(false);
  });

  it("não oferece sites publicados pelo Git nem com build em andamento", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite("git-exemplo.com.br", "v0.2.0", { sourceType: "git" });
    api.addInstalledSite("ocupado-build-exemplo.com.br", "v0.2.0");
    api.addBuild("ocupado-build-exemplo.com.br", "running", {});
    const w = setup({ api });
    await connectUpdate(w);
    await vi.waitFor(() => expect(w.current()).toBe("auto-site"));
    const git = w.$('input[name="a-site"][value="git-exemplo.com.br"]');
    const busy = w.$('input[name="a-site"][value="ocupado-build-exemplo.com.br"]');
    expect(git.disabled).toBe(true);
    expect(busy.disabled).toBe(true);
    expect(w.$("#a-sites").textContent).toContain("publicado pelo Git");
    expect(w.$("#a-sites").textContent).toContain("build em andamento");
    w.submit("a-site-form");
    expect(w.current()).toBe("auto-site");
    expect(w.$("#e-a-site").textContent).toBe("Escolha o site.");
  });

  it("avisa a conta sem site com aplicação Node.js montada", async () => {
    const w = setup();
    await connectUpdate(w);
    await vi.waitFor(() => expect(w.current()).toBe("auto-site"));
    expect(w.$("#a-no-sites").hidden).toBe(false);
    expect(w.api.writes()).toHaveLength(0);
  });

  it("recusa token inválido sem guardar nada", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const w = setup({ api });
    await connectUpdate(w, "token-errado");
    await vi.waitFor(() => expect(w.$("#e-a-token").hidden).toBe(false));
    expect(w.current()).toBe("auto-connect");
    expect(w.stored()).not.toContain("token-errado");
  });

  it("outros provedores levam ao roteiro guiado de atualização", async () => {
    const w = setup();
    await w.wizard.ready;
    w.$("#update-start").click();
    const other = w.$('[data-update-provider="other"]');
    expect(other.textContent).toContain("Roteiro guiado");
    other.click();
    expect(w.current()).toBe("upd-version");
  });

  it("sem a branch com o ZIP, a atualização automática fica indisponível", async () => {
    const w = setup({ release: { ...RELEASE, dist: undefined } });
    await w.wizard.ready;
    w.$("#update-start").click();
    expect(w.$('[data-update-provider="hostinger"]').disabled).toBe(true);
  });
});

describe("wizard: atualização bloqueada", () => {
  it.each([
    ["migração", { migrations: true, config: false }],
    ["variável nova", { migrations: false, config: true }],
  ])("com %s numa versão do intervalo, o botão de atualizar não aparece", async (_, marks) => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const release = {
      ...RELEASE,
      tag: "v0.3.0",
      releases: [
        { tag: "v0.3.0", migrations: false, config: false, security: false },
        { ...PATCH, ...marks },
        { tag: "v0.2.0", migrations: false, config: false, security: false },
      ],
    };
    const w = setup({ api, release });
    await review(w);
    expect(w.$("#u-update").hidden).toBe(true);
    expect(w.$("#u-ready").hidden).toBe(true);
    expect(w.$("#u-blocked").hidden).toBe(false);
    expect(w.$("#u-blocked-text").textContent).toContain("v0.2.1 muda o banco de dados");
    expect(w.$("#u-guide-link").href).toBe(UPDATE_GUIDE);
    expect(w.$("#u-versions").textContent).toContain("v0.2.1: ");
    expect(w.$("#u-versions").textContent).toContain("v0.3.0: sem mudança");
    // O clique (por exemplo, num botão escondido por CSS alterado) não faz nada.
    w.$("#u-update").click();
    expect(w.current()).toBe("auto-update-review");
    expect(api.writes()).toHaveLength(0);
  });

  it("sem a lista de versões no release.json, não atualiza sozinho", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const w = setup({ api, release: { ...RELEASE, releases: undefined } });
    await review(w);
    expect(w.$("#u-update").hidden).toBe(true);
    expect(w.$("#u-blocked-title").textContent).toContain("não conseguiu conferir");
  });

  it("um site já na versão mais recente não tem o que atualizar", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.1");
    const w = setup({ api });
    await review(w);
    expect(w.$("#u-current").hidden).toBe(false);
    expect(w.$("#u-current").textContent).toContain("já está na versão mais recente");
    expect(w.$("#u-update").hidden).toBe(true);
  });

  it("destaca a correção de segurança", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const w = setup({
      api,
      release: { ...RELEASE, releases: [{ ...PATCH, security: true }] },
    });
    await review(w);
    expect(w.$("#u-security").hidden).toBe(false);
    expect(w.$("#u-versions").textContent).toContain("corrige uma falha de segurança");
    expect(w.$("#u-update").hidden).toBe(false);
  });
});

describe("wizard: falha e retomada da atualização", () => {
  it("se o build falhar, o site continua na versão anterior e a tela oferece tentar de novo", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    api.failBuilds = 1;
    const w = setup({ api });
    await review(w);
    w.$("#u-update").click();
    await vi.waitFor(() => expect(w.$("#a-failure").hidden).toBe(false));
    expect(w.current()).toBe("auto-install");
    expect(w.$("#a-install-title").textContent).toBe("A atualização parou");
    expect(w.$("#a-fail-message").textContent).toContain("build");
    expect(w.$("#a-fail-hint").textContent).toContain("continua na versão anterior");
    expect(w.$("#a-log").textContent).toContain("ETIMEDOUT");
    expect(w.$("#a-retry").textContent).toBe("Tentar de novo");
    // Nada a desfazer: a atualização não cria nada que precise ser removido.
    expect(w.$("#a-undo").hidden).toBe(true);
    expect(api.liveArchive(DOMAIN)).toBe(OLD_ARCHIVE);

    w.$("#a-retry").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    const directories = api.calls
      .filter((call) => call.path.endsWith("/git/repositories/deploy"))
      .map((call) => (call.body as { directory: string }).directory);
    expect(directories).toHaveLength(2);
    expect(new Set(directories).size).toBe(2);
    expect(api.count("POST", /\/nodejs\/builds$/)).toBe(2);
    expect(api.liveArchive(DOMAIN)).toBe(`${directories[1]}/imobiliaria-aberta-v0.2.1.zip`);
  });

  it("para sem atualizar se a versão no ar mudou depois da revisão", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const w = setup({ api });
    await review(w);
    // Outra publicação, de outra versão, termina entre a revisão e o clique.
    api.addBuild(DOMAIN, "completed", {
      source_type: "archive",
      source_options: { archive_path: "ore-release-v0.1.0-zzz999/open-real-estate-v0.1.0.zip" },
    });
    w.$("#u-update").click();
    await vi.waitFor(() => expect(w.$("#a-failure").hidden).toBe(false));
    expect(w.$("#a-fail-message").textContent).toContain(
      "mudou desde a revisão (agora é a v0.1.0)",
    );
    expect(w.$("#a-retry").textContent).toBe("Revisar de novo");
    expect(api.writes()).toHaveLength(0);
    w.$("#a-retry").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-site"));
    expect(w.$("#a-sites").textContent).toContain("versão v0.1.0");
  });

  it("retoma numa página nova acompanhando o build começado, sem clonar de novo", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    api.holdBuilds = true;
    const first = setup({ api });
    await review(first);
    first.$("#u-update").click();
    // O build não termina enquanto a página está aberta.
    await vi.waitFor(() => expect(first.$("#a-failure").hidden).toBe(false));
    expect(first.$("#a-fail-message").textContent).toContain("demorando");
    const saved = first.window.localStorage.getItem(AUTO_STORAGE_KEY);
    expect(JSON.parse(saved ?? "{}")).toMatchObject({
      mode: "update",
      phase: "install",
      domain: DOMAIN,
      fromTag: "v0.2.0",
      fromArchive: OLD_ARCHIVE,
    });

    api.holdBuilds = false;
    const w = setup({ api, saved });
    await w.wizard.ready;
    expect(w.$("#resume").hidden).toBe(false);
    expect(w.$("#resume-text").textContent).toContain(`atualização automática de ${DOMAIN}`);
    w.$("#resume-continue").click();
    expect(w.current()).toBe("auto-connect");
    expect(w.$("#a-resume-notice-text").textContent).toContain("Há uma atualização começada");
    w.fill("#a-token", VALID_TOKEN);
    w.submit("a-connect-form");
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    expect(api.count("POST", /\/git\/repositories\/deploy$/)).toBe(1);
    expect(api.count("POST", /\/nodejs\/builds$/)).toBe(1);
  });

  it("retomada sem build começado volta à revisão, com a versão publicada agora", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const saved = JSON.stringify({
      provider: "hostinger",
      mode: "update",
      phase: "install",
      domain: DOMAIN,
      username: ACCOUNT,
      fromTag: "v0.2.0",
      fromArchive: OLD_ARCHIVE,
      tag: "v0.2.0",
      dist: "dist",
      repository: "angelojrp/imobiliaria-aberta",
    });
    const w = setup({ api, saved });
    await w.wizard.ready;
    w.$("#resume-continue").click();
    w.fill("#a-token", VALID_TOKEN);
    w.submit("a-connect-form");
    await vi.waitFor(() => expect(w.current()).toBe("auto-update-review"));
    expect(w.$("#u-summary").textContent).toContain("v0.2.1");
    expect(w.$("#u-update").hidden).toBe(false);
    expect(api.writes()).toHaveLength(0);
  });
});

describe("wizard: versões e builds da atualização", () => {
  const releases = parseReleases([
    { tag: "v0.1.0", migrations: false, config: false, security: false },
    { tag: "v0.10.0", migrations: false, config: false, security: true },
    { tag: "v0.2.0", migrations: true, config: false, security: false },
    { tag: "v0.3.0" },
    { tag: "0.4.0", migrations: false, config: false },
    "lixo",
  ]);

  it("lê a lista do release.json, da mais nova para a mais antiga, com marcas na dúvida verdadeiras", () => {
    expect(releases.map((item) => item.tag)).toEqual(["v0.10.0", "v0.3.0", "v0.2.0", "v0.1.0"]);
    expect(releases.find((item) => item.tag === "v0.3.0")).toEqual({
      tag: "v0.3.0",
      migrations: true,
      config: true,
      security: false,
      notes: { migrations: [], config: [] },
      zip: "",
    });
    expect(parseReleases(undefined)).toEqual([]);
  });

  it("revisa o intervalo entre a versão instalada e a nova", () => {
    expect(reviewUpdate(releases, "v0.2.0", "v0.10.0")).toMatchObject({
      status: "blocked",
      security: true,
    });
    expect(reviewUpdate(releases, "v0.2.0", "v0.10.0").versions.map((item) => item.tag)).toEqual([
      "v0.3.0",
      "v0.10.0",
    ]);
    expect(reviewUpdate(releases, "v0.3.0", "v0.10.0").status).toBe("ok");
    expect(reviewUpdate(releases, "v0.10.0", "v0.10.0").status).toBe("current");
    expect(reviewUpdate(releases, "v1.0.0", "v0.10.0").status).toBe("ahead");
    expect(reviewUpdate(releases, "v0.3.0", "v0.11.0").status).toBe("unknown");
    expect(reviewUpdate([], "v0.3.0", "v0.10.0").status).toBe("unknown");
    expect(reviewUpdate(releases, "", "v0.10.0").status).toBe("unknown");
    expect(compareTags("v0.10.0", "v0.9.9")).toBeGreaterThan(0);
    expect(normalizeTag(" 0.3.1 ")).toBe("v0.3.1");
    expect(normalizeTag("V1.2.3")).toBe("v1.2.3");
    expect(normalizeTag("0.3")).toBe("");
  });

  it("lê a versão do ZIP e o último build concluído, em qualquer ordem da lista", () => {
    expect(versionFromArchive(OLD_ARCHIVE)).toBe("v0.2.0");
    expect(versionFromArchive("open-real-estate-v1.2.3.zip")).toBe("v1.2.3");
    expect(versionFromArchive("open-real-estate-v1.2.3.zip.bak")).toBe("");
    expect(versionFromArchive("pasta/imobiliaria-aberta-v1.2.3.zip")).toBe("v1.2.3");
    expect(versionFromArchive("pasta/outro-v1.2.3.zip")).toBe("");
    expect(versionFromArchive(undefined)).toBe("");
    const builds = [
      { uuid: "a", state: "completed", created_at: "2026-11-30T10:00:00Z" },
      { uuid: "c", state: "failed", created_at: "2026-11-30T12:00:00Z" },
      { uuid: "b", state: "completed", created_at: "2026-11-30T11:00:00Z" },
    ];
    expect(lastBuilds(builds)).toEqual({ completed: builds[2], active: null });
    expect(lastBuilds([...builds, { uuid: "d", state: "pending" }]).active?.uuid).toBe("d");
  });

  it("copia as opções do build no ar, com as da instalação no lugar das que faltam", () => {
    expect(buildOptionsFrom({ node_version: 18, entry_file: "", app_type: "express" })).toEqual({
      node_version: 22,
      app_type: "express",
      root_directory: ".",
      output_directory: "dist",
      build_script: "build",
      entry_file: "dist/server.js",
      package_manager: "npm",
    });
    expect(buildOptionsFrom(null).node_version).toBe(22);
  });
});

describe("wizard: link do aviso de versão nova do painel", () => {
  const LINK = `?atualizar&dominio=${DOMAIN}&de=v0.2.0`;

  /** Abre pelo link e espera a tela de conexão da conta. */
  async function openLinked(w: W) {
    await w.wizard.ready;
    await vi.waitFor(() => expect(w.current()).toBe("auto-connect"));
    expect(w.$("#brand-sub").textContent).toContain("Atualização");
  }

  function connect(w: W) {
    w.fill("#a-token", VALID_TOKEN);
    w.submit("a-connect-form");
  }

  it("lê só o domínio e a versão e ignora o resto", () => {
    expect(parseUpdateLink("")).toBeNull();
    expect(parseUpdateLink("?dominio=a.com.br&de=v0.2.0")).toBeNull();
    expect(parseUpdateLink(LINK)).toEqual({ site: { domain: DOMAIN, from: "v0.2.0" } });
    expect(parseUpdateLink(`?atualizar&dominio=${DOMAIN.toUpperCase()}&de=0.2.0&token=x`)).toEqual({
      site: { domain: DOMAIN, from: "v0.2.0" },
    });
    for (const search of [
      "?atualizar",
      "?atualizar&dominio=a.com.br",
      "?atualizar&dominio=a.com.br&de=latest",
      "?atualizar&dominio=https://a.com.br/x&de=v0.2.0",
      "?atualizar&dominio=semponto&de=v0.2.0",
      "?atualizar&dominio=a.com.br%2F..&de=v0.2.0",
    ]) {
      expect(parseUpdateLink(search)).toEqual({ site: null });
    }
  });

  it("pula a escolha do site e a leitura da versão quando batem com a API", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const w = setup({ api, query: LINK });
    await openLinked(w);
    connect(w);
    await vi.waitFor(() => expect(w.current()).toBe("auto-update-review"));
    expect(w.$("#u-summary").textContent).toContain(DOMAIN);
    expect(w.$("#u-summary").textContent).toContain("v0.2.0");
    expect(w.$("#u-update").hidden).toBe(false);
    expect(api.writes()).toHaveLength(0);
  });

  it("usa a versão do link quando a API não consegue ler a do site", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "");
    const w = setup({ api, query: LINK });
    await openLinked(w);
    connect(w);
    await vi.waitFor(() => expect(w.current()).toBe("auto-update-review"));
    expect(w.$("#u-summary").textContent).toContain("v0.2.0");
  });

  it("abre a escolha do site, com aviso, quando a versão do link não bate com a do ar", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.1.0");
    const w = setup({ api, query: LINK });
    await openLinked(w);
    connect(w);
    await vi.waitFor(() => expect(w.current()).toBe("auto-site"));
    expect(w.$("#e-a-site").hidden).toBe(false);
    expect(w.$("#e-a-site").textContent).toContain("v0.1.0");
  });

  it("abre a escolha do site, com aviso, quando o site do link não está na conta", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite("outro-site-exemplo.com.br", "v0.2.0");
    const w = setup({ api, query: LINK });
    await openLinked(w);
    connect(w);
    await vi.waitFor(() => expect(w.current()).toBe("auto-site"));
    expect(w.$("#e-a-site").textContent).toContain(DOMAIN);
  });

  it("com link inválido, abre só o modo Atualizar, sem pré-preencher", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const w = setup({ api, query: "?atualizar&dominio=x&de=nada" });
    await openLinked(w);
    connect(w);
    await vi.waitFor(() => expect(w.current()).toBe("auto-site"));
    expect(w.$("#e-a-site").hidden).toBe(true);
  });

  it("sem o link, a tela inicial continua como antes", async () => {
    const w = setup();
    await w.wizard.ready;
    expect(w.current()).toBe("home");
  });
});

// ── Voltar à versão anterior (#135) ──────────────────────────────────────────

const NEW_ARCHIVE = "ore-release-v0.2.1-def456/open-real-estate-v0.2.1.zip";

/** Site montado pelo assistente na v0.2.0 e depois na v0.2.1 (a mais recente publicada). */
function updatedSite(api: FakeHostingApi, archive = NEW_ARCHIVE) {
  api.addInstalledSite(DOMAIN, "v0.2.0");
  api.addBuild(DOMAIN, "completed", {
    source_type: "archive",
    source_options: { archive_path: archive },
  });
}

/** Chamadas que mudam a conta a partir de `from`, sem a conta e o domínio no caminho. */
function writesSince(api: FakeHostingApi, from: number) {
  return api.calls
    .slice(from)
    .filter((call) => call.method !== "GET")
    .map(
      (call) =>
        `${call.method} ${call.path.replace(`/accounts/${ACCOUNT}/websites/${DOMAIN}`, "")}`,
    );
}

describe("wizard: voltar à versão anterior", () => {
  it("depois de uma atualização de patch, a tela final oferece a volta e ela deixa a anterior no ar sem tocar nos dados", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const w = setup({ api });
    await review(w);
    w.$("#u-update").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    await vi.waitFor(() => expect(w.$("#d-rollback").hidden).toBe(false));
    expect(w.$("#d-rollback [data-rollback=text]").textContent).toContain(
      "A versão no ar é a v0.2.1. O assistente pode montar de novo a v0.2.0",
    );
    expect(w.$("#d-rollback-start").hidden).toBe(false);
    expect(w.$("#d-rollback [data-rollback=blocked]").hidden).toBe(true);

    // Confirmação antes de qualquer escrita.
    const before = api.calls.length;
    const updated = api.liveArchive(DOMAIN) ?? "";
    expect(updated).toMatch(
      /^imobiliaria-aberta-v0\.2\.1-[a-z0-9]{6}\/imobiliaria-aberta-v0\.2\.1\.zip$/,
    );
    w.$("#d-rollback-start").click();
    expect(w.current()).toBe("auto-rollback");
    expect(w.$("#steps").textContent).toContain("Voltando");
    expect(w.$("#r-summary").textContent).toContain("v0.2.1");
    expect(w.$("#r-summary").textContent).toContain("v0.2.0");
    expect(w.$("#r-versions").textContent).toBe("v0.2.1: sem mudança no banco nem na configuração");
    expect(w.$("#r-details").textContent).toContain(OLD_ARCHIVE);
    expect(writesSince(api, before)).toEqual([]);

    w.$("#r-start").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    await vi.waitFor(() => expect(api.liveArchive(DOMAIN)).toBe(OLD_ARCHIVE));

    // Só o build do ZIP que ficou na pasta: sem clone, e banco, variáveis e e-mail intactos.
    expect(writesSince(api, before)).toEqual(["POST /api/hosting/v1/nodejs/builds"]);
    const build = [...api.builds.values()].at(-1);
    expect(build?.body).toMatchObject({
      node_version: 22,
      source_type: "archive",
      source_options: {
        archive_path: OLD_ARCHIVE,
        message: "Imobiliária Aberta v0.2.0 (volta de v0.2.1 pelo assistente)",
      },
    });
    expect(api.databases).toHaveLength(0);
    expect(api.env.size).toBe(0);
    expect(api.mailboxes).toHaveLength(0);

    // Pronto: texto da volta, sem outra oferta de voltar, e nada salvo para retomar.
    expect(w.$("#u-done-title").textContent).toBe("Seu site voltou à versão anterior");
    expect(w.$("#u-done-lead").textContent).toContain(`${DOMAIN} está de volta na versão v0.2.0`);
    expect(w.$("#u-done-notice").textContent).toContain("volta a aparecer");
    expect(w.$("#u-previous").textContent).toContain(updated);
    expect(w.$("#d-rollback").hidden).toBe(true);
    expect(w.$("#a-progress").textContent).toContain("Conferir se o site inicia");
    expect(w.window.localStorage.getItem(AUTO_STORAGE_KEY)).toBeNull();
    expect(w.wizard.automatic.log.join("\n")).toContain("Volta concluída");
    w.$("#u-finish").click();
    expect(w.current()).toBe("home");
  });

  it("no modo Atualizar, a revisão oferece a volta de um site que já está na versão mais recente", async () => {
    const api = new FakeHostingApi();
    updatedSite(api);
    const w = setup({ api });
    await review(w);
    expect(w.$("#u-current").hidden).toBe(false);
    expect(w.$("#u-rollback").hidden).toBe(false);
    expect(w.$("#u-rollback-start").textContent).toBe("Voltar à versão v0.2.0");

    w.$("#u-rollback-start").click();
    expect(w.current()).toBe("auto-rollback");
    w.$("#r-start").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    expect(api.liveArchive(DOMAIN)).toBe(OLD_ARCHIVE);
    expect(api.count("POST", /\/git\/repositories\/deploy$/)).toBe(0);
    expect(w.$("#u-done-title").textContent).toBe("Seu site voltou à versão anterior");
  });

  it("cancelar a confirmação volta à tela de onde veio", async () => {
    const api = new FakeHostingApi();
    updatedSite(api);
    const w = setup({ api });
    await review(w);
    w.$("#u-rollback-start").click();
    w.$("#r-back").click();
    expect(w.current()).toBe("auto-update-review");
    expect(w.$("#steps").textContent).toContain("Atualizando");
    expect(w.$("#u-summary").textContent).toContain("v0.2.1");
    expect(api.writes()).toHaveLength(0);
  });

  it("com migração no intervalo, a volta não é oferecida e a tela aponta o roteiro", async () => {
    const api = new FakeHostingApi();
    updatedSite(api);
    const release = {
      ...RELEASE,
      releases: [{ ...PATCH, migrations: true }, RELEASE.releases[1]],
    };
    const w = setup({ api, release });
    await review(w);
    expect(w.$("#u-rollback").hidden).toBe(false);
    expect(w.$("#u-rollback-start").hidden).toBe(true);
    expect(w.$("#u-rollback [data-rollback=blocked]").hidden).toBe(false);
    expect(w.$("#u-rollback [data-rollback=blocked-text]").textContent).toContain(
      "v0.2.1 muda o banco de dados",
    );
    expect(w.$("#u-rollback [data-rollback=blocked-text]").textContent).toContain(
      "restaurar o backup do banco",
    );
    expect(w.$("#u-rollback a").href).toBe(`${UPDATE_GUIDE}#se-algo-der-errado`);
    // O clique (botão escondido por CSS alterado) não abre a volta nem escreve na conta.
    w.$("#u-rollback-start").click();
    expect(w.current()).toBe("auto-update-review");
    expect(api.writes()).toHaveLength(0);
  });

  it("sem a lista de versões no release.json, a volta não é oferecida", async () => {
    const api = new FakeHostingApi();
    updatedSite(api);
    const w = setup({ api, release: { ...RELEASE, releases: undefined } });
    await review(w);
    expect(w.$("#u-rollback-start").hidden).toBe(true);
    expect(w.$("#u-rollback [data-rollback=blocked-text]").textContent).toContain(
      "não permite saber",
    );
    w.$("#u-rollback-start").click();
    expect(w.current()).toBe("auto-update-review");
    expect(api.writes()).toHaveLength(0);
  });

  it.each([
    ["instalada pelo painel (ZIP sem a pasta do assistente)", "open-real-estate-v0.2.1.zip", true],
    ["sem versão anterior", NEW_ARCHIVE, false],
  ])("não mostra a opção quando a versão no ar foi %s", async (_, archive, hasPrevious) => {
    const api = new FakeHostingApi();
    if (hasPrevious) updatedSite(api, archive);
    else api.addInstalledSite(DOMAIN, "v0.2.1", { archive });
    const w = setup({ api });
    await review(w);
    expect(w.$("#u-rollback").hidden).toBe(true);
  });

  it("se a pasta guardada não existir mais, monta o ZIP anterior que a branch dist guarda", async () => {
    const api = new FakeHostingApi();
    updatedSite(api);
    api.missingFolders.add("ore-release-v0.2.0-abc123");
    const w = setup({ api });
    await review(w);
    const before = api.calls.length;
    w.$("#u-rollback-start").click();
    w.$("#r-start").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    // O build do ZIP guardado falhou; a segunda tentativa clona a dist numa pasta nova.
    expect(writesSince(api, before)).toEqual([
      "POST /api/hosting/v1/nodejs/builds",
      "POST /api/hosting/v1/git/repositories/deploy",
      "POST /api/hosting/v1/nodejs/builds",
    ]);
    const clone = api.calls.find((call) => call.path.endsWith("/git/repositories/deploy"));
    const directory = (clone?.body as { directory?: string } | undefined)?.directory ?? "";
    // Pasta com o nome novo; o ZIP da v0.2.0, publicada antes da #327, tem o nome antigo.
    expect(directory).toMatch(/^imobiliaria-aberta-v0\.2\.0-[a-z0-9]{6}$/);
    expect(api.liveArchive(DOMAIN)).toBe(`${directory}/open-real-estate-v0.2.0.zip`);
    expect(w.wizard.automatic.log.join("\n")).toContain("falhou");
  });

  it("se a hospedagem recusar o pedido do ZIP guardado, também cai para a branch dist", async () => {
    const api = new FakeHostingApi();
    updatedSite(api);
    api.missingFolders.add("ore-release-v0.2.0-abc123");
    api.rejectMissingArchive = true;
    const w = setup({ api });
    await review(w);
    w.$("#u-rollback-start").click();
    w.$("#r-start").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    expect(api.count("POST", /\/git\/repositories\/deploy$/)).toBe(1);
    expect(api.liveArchive(DOMAIN)).toMatch(
      /^imobiliaria-aberta-v0\.2\.0-[a-z0-9]{6}\/open-real-estate-v0\.2\.0\.zip$/,
    );
    expect(w.wizard.automatic.log.join("\n")).toContain("recusou o ZIP guardado");
  });

  it("sem a pasta e sem a versão na dist, a versão atual continua no ar e a tela aponta o roteiro", async () => {
    const api = new FakeHostingApi();
    updatedSite(api);
    api.missingFolders.add("ore-release-v0.2.0-abc123");
    api.distTags = ["v0.2.1"];
    const w = setup({ api });
    await review(w);
    w.$("#u-rollback-start").click();
    w.$("#r-start").click();
    await vi.waitFor(() => expect(w.$("#a-failure").hidden).toBe(false));
    expect(w.$("#a-install-title").textContent).toBe("A volta à versão anterior parou");
    expect(w.$("#a-fail-message").textContent).toContain("build");
    expect(w.$("#a-fail-hint").textContent).toContain("continua na versão atual");
    expect(w.$("#a-fail-hint").textContent).toContain("roteiro");
    expect(w.$("#a-undo").hidden).toBe(true);
    expect(api.liveArchive(DOMAIN)).toBe(NEW_ARCHIVE);
    // A nova tentativa não repete a pasta que não serve: vai direto à dist.
    expect(JSON.parse(w.window.localStorage.getItem(AUTO_STORAGE_KEY) ?? "{}")).toMatchObject({
      mode: "rollback",
      tag: "v0.2.0",
      toArchive: "",
    });
    const builds = api.count("POST", /\/nodejs\/builds$/);
    api.distTags = null;
    w.$("#a-retry").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    expect(api.count("POST", /\/nodejs\/builds$/)).toBe(builds + 1);
  });

  it("para sem voltar se a versão no ar mudou depois da revisão", async () => {
    const api = new FakeHostingApi();
    updatedSite(api);
    const w = setup({ api });
    await review(w);
    w.$("#u-rollback-start").click();
    api.addBuild(DOMAIN, "completed", {
      source_type: "archive",
      source_options: { archive_path: "ore-release-v0.1.0-zzz999/open-real-estate-v0.1.0.zip" },
    });
    const before = api.calls.length;
    w.$("#r-start").click();
    await vi.waitFor(() => expect(w.$("#a-failure").hidden).toBe(false));
    expect(w.$("#a-fail-message").textContent).toContain(
      "mudou desde a revisão (agora é a v0.1.0)",
    );
    expect(w.$("#a-retry").textContent).toBe("Revisar de novo");
    expect(writesSince(api, before)).toEqual([]);
    w.$("#a-retry").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-site"));
  });

  it("retoma numa página nova acompanhando o build da volta já começado", async () => {
    const api = new FakeHostingApi();
    updatedSite(api);
    api.holdBuilds = true;
    const first = setup({ api });
    await review(first);
    first.$("#u-rollback-start").click();
    first.$("#r-start").click();
    await vi.waitFor(() => expect(first.$("#a-failure").hidden).toBe(false));
    expect(first.$("#a-fail-message").textContent).toContain("demorando");
    const saved = first.window.localStorage.getItem(AUTO_STORAGE_KEY);
    expect(JSON.parse(saved ?? "{}")).toMatchObject({
      mode: "rollback",
      phase: "install",
      domain: DOMAIN,
      fromTag: "v0.2.1",
      fromArchive: NEW_ARCHIVE,
      tag: "v0.2.0",
      toArchive: OLD_ARCHIVE,
    });

    api.holdBuilds = false;
    const builds = api.count("POST", /\/nodejs\/builds$/);
    const w = setup({ api, saved });
    await w.wizard.ready;
    expect(w.$("#resume-text").textContent).toContain(`volta de ${DOMAIN} para a versão v0.2.0`);
    w.$("#resume-continue").click();
    expect(w.current()).toBe("auto-connect");
    expect(w.$("#a-resume-notice-text").textContent).toContain("volta à versão anterior começada");
    w.fill("#a-token", VALID_TOKEN);
    w.submit("a-connect-form");
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    expect(api.count("POST", /\/nodejs\/builds$/)).toBe(builds);
    expect(w.$("#u-done-title").textContent).toBe("Seu site voltou à versão anterior");
  });

  it("o token não vai para o armazenamento nem para o registro", async () => {
    const api = new FakeHostingApi();
    updatedSite(api);
    const w = setup({ api });
    await review(w);
    w.$("#u-rollback-start").click();
    w.$("#r-start").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    for (const call of api.calls) expect(call.authorization).toBe(`Bearer ${VALID_TOKEN}`);
    expect(w.stored()).not.toContain(VALID_TOKEN);
    expect(w.wizard.automatic.log.join("\n")).not.toContain(VALID_TOKEN);
  });
});

describe("wizard: revisão da volta e versão anterior", () => {
  const releases = parseReleases([
    { tag: "v0.1.0", migrations: false, config: false, security: false },
    { tag: "v0.2.0", migrations: true, config: false, security: false },
    { tag: "v0.2.1", migrations: false, config: true, security: false },
    { tag: "v0.2.2", migrations: false, config: false, security: false },
  ]);

  it("só a migração bloqueia a volta; a configuração nova não", () => {
    const ok = reviewRollback(releases, "v0.2.0", "v0.2.2");
    expect(ok.status).toBe("ok");
    expect(ok.versions.map((item) => item.tag)).toEqual(["v0.2.1", "v0.2.2"]);
    const blocked = reviewRollback(releases, "v0.1.0", "v0.2.2");
    expect(blocked.status).toBe("blocked");
    expect(blocked.blockers.map((item) => item.tag)).toEqual(["v0.2.0"]);
  });

  it("não confere sem a versão no ar na lista, nem com versão anterior que não é menor", () => {
    expect(reviewRollback(releases, "v0.2.0", "v0.3.0").status).toBe("unknown");
    expect(reviewRollback([], "v0.2.0", "v0.2.2").status).toBe("unknown");
    expect(reviewRollback(releases, "v0.2.2", "v0.2.2").status).toBe("unknown");
    expect(reviewRollback(releases, "v0.2.2", "v0.2.0").status).toBe("unknown");
    expect(reviewRollback(releases, "", "v0.2.0").status).toBe("unknown");
  });

  it("reconhece o ZIP montado pelo assistente", () => {
    expect(builtByAssistant(NEW_ARCHIVE)).toBe(true);
    expect(builtByAssistant("/ore-release-v0.2.1-def456/open-real-estate-v0.2.1.zip")).toBe(true);
    expect(builtByAssistant("open-real-estate-v0.2.1.zip")).toBe(false);
    expect(builtByAssistant("ore-release-v0.2.0-def456/open-real-estate-v0.2.1.zip")).toBe(false);
    expect(builtByAssistant("ore-release-v0.2.1-x/open-real-estate-v0.2.1.zip")).toBe(false);
    expect(builtByAssistant(undefined)).toBe(false);
    // Nomes novos (#327), e as misturas de pasta e ZIP de antes e depois da troca.
    expect(builtByAssistant("imobiliaria-aberta-v0.3.0-def456/imobiliaria-aberta-v0.3.0.zip")).toBe(
      true,
    );
    expect(builtByAssistant("imobiliaria-aberta-v0.2.0-def456/open-real-estate-v0.2.0.zip")).toBe(
      true,
    );
    expect(builtByAssistant("imobiliaria-aberta-v0.3.0.zip")).toBe(false);
    expect(builtByAssistant("outro-v0.3.0-def456/imobiliaria-aberta-v0.3.0.zip")).toBe(false);
  });

  it("escolhe como anterior o build concluído mais recente de versão menor que a no ar", () => {
    const build = (n: number, version: string, state = "completed") => ({
      state,
      created_at: `2026-11-30T10:00:0${n}Z`,
      options: {
        source_options: {
          archive_path: `ore-release-${version}-aaaaaa/open-real-estate-${version}.zip`,
        },
      },
    });
    const archive = (version: string) =>
      `ore-release-${version}-aaaaaa/open-real-estate-${version}.zip`;
    expect(previousVersion([build(1, "v0.1.0"), build(2, "v0.2.0")])).toEqual({
      version: "v0.1.0",
      archive: archive("v0.1.0"),
    });
    // Build com falha e versões iguais ou maiores (depois de uma volta) não contam.
    expect(
      previousVersion([
        build(1, "v0.1.0"),
        build(2, "v0.2.0"),
        build(3, "v0.2.1"),
        build(4, "v0.2.1", "failed"),
        build(5, "v0.2.0"),
      ]),
    ).toEqual({ version: "v0.1.0", archive: archive("v0.1.0") });
    expect(previousVersion([build(1, "v0.2.0")])).toBeNull();
    expect(previousVersion([])).toBeNull();
  });
});
