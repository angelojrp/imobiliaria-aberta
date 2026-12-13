// Roteiro guiado de atualização (#136): versões que mudam o banco ou a
// configuração passam por backup obrigatório e, com variável nova, pela
// criação das variáveis antes do build. No caminho automático, o build sai pela
// API simulada; sem chave, o corretor envia o ZIP.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { start } from "../wizard/app.js";
import { needsConfig, needsRestore, UPDATE_GUIDE } from "../wizard/guided-update.js";
import { createClient } from "../wizard/lib/api.js";
import { StepError } from "../wizard/lib/automatic.js";
import { AUTO_STORAGE_KEY } from "../wizard/lib/progress.js";
import { configChanges, parseReleases, reviewUpdate } from "../wizard/lib/releases.js";
import { update } from "../wizard/providers/hostinger/automatic.js";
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
const REPOSITORY = "angelojrp/imobiliaria-aberta";
const NONE = { migrations: false, config: false, security: false };
const NO_NOTES = { migrations: [], config: [] };

/**
 * v0.3.0 muda o banco e cria uma variável; v0.2.1 é só um ajuste. A v0.3.0 tem
 * o ZIP com o nome novo (#327); as outras vêm sem `zip`, como num release.json
 * anterior à #327, e valem pelo nome antigo.
 */
const MIGRATION = {
  tag: "v0.3.0",
  zip: "imobiliaria-aberta-v0.3.0.zip",
  migrations: true,
  config: true,
  security: false,
  notes: {
    migrations: [
      "Esta versão altera o banco. Faça o backup do banco antes de atualizar.",
      "- `drizzle/0009_bairros.sql`.",
    ],
    config: [
      "Confira as variáveis no painel da hospedagem antes de reiniciar a aplicação.",
      "- Variável nova: `EXEMPLO_NOVA`.",
      "- Variável removida: `EXEMPLO_ANTIGA`.",
    ],
  },
};

const RELEASE = {
  repository: REPOSITORY,
  tag: "v0.3.0",
  dist: "dist",
  releases: [
    MIGRATION,
    { tag: "v0.2.1", ...NONE, notes: NO_NOTES },
    { tag: "v0.2.0", ...NONE, notes: NO_NOTES },
  ],
};

function setup({
  api = new FakeHostingApi(),
  release = RELEASE as Record<string, unknown>,
  query = "",
  saved,
}: {
  api?: FakeHostingApi;
  release?: Record<string, unknown>;
  query?: string;
  saved?: string;
} = {}) {
  const window = new Window({
    url: `https://angelojrp.github.io/imobiliaria-aberta/wizard/${query}`,
  });
  const { document } = window;
  if (saved) window.localStorage.setItem(AUTO_STORAGE_KEY, saved);
  document.body.innerHTML = body;
  const requests: string[] = [];
  const copied: string[] = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    requests.push(String(url));
    if (url === "./release.json") return { ok: true, json: async () => release };
    return api.fetch(url, init);
  });
  const wizard = start({
    document,
    storage: window.localStorage,
    fetch: fetch as unknown as typeof globalThis.fetch,
    clipboard: {
      writeText: async (text: string) => {
        copied.push(text);
      },
    },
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
  const text = (selector: string) => $(selector).textContent.replace(/\s+/g, " ");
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
  return { window, document, wizard, api, requests, copied, $, current, fill, text, stored };
}

type W = ReturnType<typeof setup>;

/** Conecta a conta, escolhe o site e chega à revisão das versões. */
async function review(w: W) {
  await w.wizard.ready;
  w.$("#update-start").click();
  w.$('[data-update-provider="hostinger"]').click();
  w.fill("#a-token", VALID_TOKEN);
  w.$('#a-connect-form button[type="submit"]').click();
  await vi.waitFor(() => expect(w.current()).toBe("auto-site"));
  w.$(`input[name="a-site"][value="${DOMAIN}"]`).click();
  w.$('#a-site-form button[type="submit"]').click();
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

function confirmBackup(w: W) {
  w.$("#g-backup-db").click();
  w.$("#g-backup-media").click();
  w.$("#g-backup-next").click();
}

describe("roteiro guiado pelo caminho automático", () => {
  it("com migração e variável nova: notas em destaque, backup e variáveis antes do build", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const w = setup({ api });
    await review(w);

    // Antes: as seções Migrações e Configuração aparecem em destaque.
    expect(w.$("#u-update").hidden).toBe(true);
    expect(w.$("#u-guided").hidden).toBe(false);
    expect(w.$("#u-guided-box").hidden).toBe(false);
    expect(w.text('#u-versions [data-notes="migrations"]')).toContain("drizzle/0009_bairros.sql");
    expect(w.text('#u-versions [data-notes="config"]')).toContain("Variável nova: EXEMPLO_NOVA");
    expect(w.document.querySelectorAll("#u-versions [data-notes]")).toHaveLength(2);
    expect(w.text("#steps")).toContain("Backup");

    // Backup: sem as duas confirmações, nada acontece.
    w.$("#u-guided").click();
    expect(w.current()).toBe("upd-backup");
    expect(w.text("#g-backup-lead")).toContain("exige restaurar este backup");
    expect(w.text("#g-backup-steps")).toContain("Gerar novo backup");
    w.$("#g-backup-db").click();
    w.$("#g-backup-next").click();
    expect(w.current()).toBe("upd-backup");
    expect(w.$("#e-g-backup").hidden).toBe(false);
    w.$("#g-backup-media").click();
    w.$("#g-backup-next").click();

    // Configuração: um campo por variável nova, com a linha para copiar.
    expect(w.current()).toBe("upd-config");
    expect(w.document.querySelectorAll("#g-vars [data-var]")).toHaveLength(1);
    expect(w.text('[data-var="EXEMPLO_NOVA"]')).toContain("Variável nova");
    expect(w.text('[data-line="EXEMPLO_NOVA"]')).toContain("Preencha o valor");
    w.fill("#g-var-EXEMPLO_NOVA", "valor com espaço");
    expect(w.text('[data-line="EXEMPLO_NOVA"]')).toBe("EXEMPLO_NOVA='valor com espaço'");
    w.$('[data-var="EXEMPLO_NOVA"] button').click();
    await vi.waitFor(() => expect(w.copied).toEqual(["EXEMPLO_NOVA='valor com espaço'"]));
    w.$("#g-config-next").click();
    expect(w.current()).toBe("upd-config");
    expect(w.$("#e-g-vars").hidden).toBe(false);
    // Nenhum build antes das confirmações.
    expect(api.writes()).toHaveLength(0);

    w.$("#g-vars-done").click();
    w.$("#g-config-next").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));

    // Só o clone e o build: o banco e as variáveis ficam com o corretor.
    expect(writes(api)).toEqual([
      "POST /api/hosting/v1/git/repositories/deploy",
      "POST /api/hosting/v1/nodejs/builds",
    ]);
    expect(api.env.size).toBe(0);
    expect(w.text("#steps")).toContain("Conferir");

    // Conferir e, se der errado, voltar com o backup do banco.
    const check = w.text("#u-guided-check");
    expect(w.$("#u-guided-check").hidden).toBe(false);
    expect(check).toContain(`Abra ${DOMAIN}/instalar`);
    expect(check).toContain("Site em manutenção");
    expect(check).toContain("EXEMPLO_ANTIGA");
    expect(check).toContain("Restaure o backup do banco");
    const links = [...w.document.querySelectorAll("#u-guided-check a")].map(
      (link) => (link as unknown as El).href,
    );
    expect(links).toContain(`https://${DOMAIN}/instalar`);
    expect(links).toContain(
      `https://github.com/${REPOSITORY}/releases/download/v0.2.0/open-real-estate-v0.2.0.zip`,
    );
    expect(links).toContain(`${UPDATE_GUIDE}#se-algo-der-errado`);
    // A volta automática não é oferecida: houve migração.
    await vi.waitFor(() => expect(w.$("#d-rollback").hidden).toBe(false));
    expect(w.$("#d-rollback-start").hidden).toBe(true);

    // O valor digitado não vai para o navegador nem para a API.
    expect(w.stored()).not.toContain("valor com espaço");
    expect(JSON.stringify(api.calls)).not.toContain("valor com espaço");
  });

  it("só com migração: depois do backup, atualiza sem a etapa de configuração", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const release = {
      ...RELEASE,
      releases: [
        { ...MIGRATION, config: false, notes: { ...MIGRATION.notes, config: [] } },
        { tag: "v0.2.0", ...NONE },
      ],
    };
    const w = setup({ api, release });
    await review(w);
    w.$("#u-guided").click();
    expect(w.text("#g-backup-next")).toBe("Atualizar agora");
    confirmBackup(w);
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    expect(writes(api)).toHaveLength(2);
    expect(w.text("#u-guided-check")).toContain("Restaure o backup do banco");
  });

  it("só com variável nova: a volta não pede a restauração do banco", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const release = {
      ...RELEASE,
      releases: [
        { ...MIGRATION, migrations: false, notes: { ...MIGRATION.notes, migrations: [] } },
        { tag: "v0.2.0", ...NONE },
      ],
    };
    const w = setup({ api, release });
    await review(w);
    w.$("#u-guided").click();
    expect(w.text("#g-backup-lead")).not.toContain("exige restaurar");
    confirmBackup(w);
    expect(w.current()).toBe("upd-config");
    w.$("#g-vars-done").click();
    w.$("#g-config-next").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    const check = w.text("#u-guided-check");
    expect(check).toContain("não é preciso restaurar o backup");
    expect(check).not.toContain("Restaure o backup do banco");
    // Sem migração, a volta pelo assistente (#135) continua oferecida.
    await vi.waitFor(() => expect(w.$("#d-rollback-start").hidden).toBe(false));
  });

  it("sem a lista de versões, segue o roteiro e pede para conferir as notas", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const w = setup({ api, release: { ...RELEASE, releases: undefined } });
    await review(w);
    expect(w.$("#u-guided").hidden).toBe(false);
    w.$("#u-guided").click();
    confirmBackup(w);
    expect(w.current()).toBe("upd-config");
    expect(w.$("#g-config-notice").hidden).toBe(false);
    expect(w.$("#g-vars-empty").hidden).toBe(false);
    w.$("#g-config-next").click();
    expect(w.current()).toBe("upd-config");
    expect(api.writes()).toHaveLength(0);
  });

  it("voltar do backup leva à revisão, e o caminho de volta pede tudo de novo", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const w = setup({ api });
    await review(w);
    w.$("#u-guided").click();
    w.$("#g-backup-db").click();
    w.$("#g-backup-media").click();
    w.$("#g-backup-back").click();
    expect(w.current()).toBe("auto-update-review");
    w.$("#u-guided").click();
    expect(w.$("#g-backup-db").checked).toBe(false);
    expect(w.$("#g-backup-media").checked).toBe(false);
  });

  it("uma atualização guiada retomada sem build começado volta à revisão e pede o backup de novo", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const saved = JSON.stringify({
      provider: "hostinger",
      mode: "update",
      phase: "install",
      domain: DOMAIN,
      username: ACCOUNT,
      fromTag: "v0.2.0",
      fromArchive: "ore-release-v0.2.0-abc123/open-real-estate-v0.2.0.zip",
      tag: "v0.3.0",
      dist: "dist",
      repository: REPOSITORY,
      guided: true,
      backupConfirmed: true,
    });
    const w = setup({ api, saved });
    await w.wizard.ready;
    w.$("#resume-continue").click();
    w.fill("#a-token", VALID_TOKEN);
    w.$('#a-connect-form button[type="submit"]').click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-update-review"));
    expect(w.wizard.automatic.progress).toMatchObject({ guided: false, backupConfirmed: false });
    expect(w.$("#u-guided").hidden).toBe(false);
    expect(api.writes()).toHaveLength(0);
  });

  it("o passo de deploy recusa o build do roteiro sem o backup confirmado", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const client = createClient({
      origin: API_ORIGIN,
      token: VALID_TOKEN,
      fetch: api.fetch.bind(api) as unknown as typeof fetch,
      sleep: async () => {},
    });
    const progress = {
      mode: "update",
      domain: DOMAIN,
      username: ACCOUNT,
      fromTag: "v0.2.0",
      fromArchive: "ore-release-v0.2.0-abc123/open-real-estate-v0.2.0.zip",
      tag: "v0.3.0",
      dist: "dist",
      repository: REPOSITORY,
      buildUuid: "",
      guided: true,
      backupConfirmed: false,
    };
    const deploy = update.steps.find((step) => step.id === "deploy");
    const run = deploy?.run({
      client,
      progress,
      secrets: {},
      save() {},
      log() {},
      sleep: async () => {},
      now: () => 0,
    } as never);
    await expect(run).rejects.toBeInstanceOf(StepError);
    await expect(run).rejects.toThrow("backup");
    expect(api.writes()).toHaveLength(0);
  });
});

describe("variáveis explicadas (#435)", () => {
  const info = (name: string, required: boolean) => ({
    name,
    required,
    purpose: `Serve para ${name}.`,
    default: required ? null : "",
    values: "`true` ou `false`",
    example: "true",
    without: "O site funciona igual. Veja `OUTRA_CITADA`.",
  });
  /** Da v0.11.0 para a v0.12.0: duas variáveis opcionais novas, com migração. */
  const V12 = {
    repository: REPOSITORY,
    tag: "v0.12.0",
    dist: "dist",
    releases: [
      {
        tag: "v0.12.0",
        zip: "imobiliaria-aberta-v0.12.0.zip",
        migrations: true,
        config: true,
        security: false,
        notes: {
          migrations: ["- `drizzle/0045_varios_portais.sql`."],
          config: [
            "O roteiro de instalação explica todas as variáveis.",
            "- Variável nova: `WEBMCP_EXPERIMENTAL` (opcional, não precisa criar). Cita `OUTRA_CITADA`.",
            "- Variável nova: `AGENCY_DIRECTORY_URL`.",
          ],
        },
      },
      { tag: "v0.11.0", ...NONE, notes: NO_NOTES },
    ],
    variables: [info("WEBMCP_EXPERIMENTAL", false), info("AGENCY_DIRECTORY_URL", false)],
  };

  /** Vai, sem chave de acesso, até a etapa Configuração. */
  async function configStep(release: Record<string, unknown>) {
    const w = setup({ release });
    await w.wizard.ready;
    w.$("#update-start").click();
    w.$('[data-update-provider="other"]').click();
    w.fill("#g-site", `https://${DOMAIN}`);
    w.fill("#g-from", "v0.11.0");
    w.$('#g-version-form button[type="submit"]').click();
    w.$("#g-before-next").click();
    confirmBackup(w);
    expect(w.current()).toBe("upd-config");
    return w;
  }

  it("da v0.11.0 para a v0.12.0, explica as duas opcionais e segue sem criá-las", async () => {
    const w = await configStep(V12);
    expect(w.text("#g-config-lead")).toContain("Não precisa criar nenhuma variável");
    expect(w.document.querySelectorAll("#g-vars [data-var]")).toHaveLength(0);
    expect(w.$("#g-vars-optional-box").hidden).toBe(false);
    const optional = [...w.document.querySelectorAll("#g-vars-optional [data-var]")].map(
      (field) => (field as unknown as El).dataset.var,
    );
    // A variável só citada na explicação não vira campo.
    expect(optional).toEqual(["WEBMCP_EXPERIMENTAL", "AGENCY_DIRECTORY_URL"]);
    const text = w.text('[data-var="AGENCY_DIRECTORY_URL"]');
    expect(text).toContain("Serve para AGENCY_DIRECTORY_URL.");
    expect(text).toContain("Opcional");
    expect(text).toContain("Sem elaO site funciona igual.");
    expect(text).toContain("Padrãovazio");
    expect(text).toContain("Exemplotrue");
    expect(w.$("#g-vars-done-box").hidden).toBe(true);
    expect(w.$("#g-config-notice").hidden).toBe(true);
    w.$("#g-config-next").click();
    expect(w.current()).toBe("upd-publish");
  });

  it("no caminho automático, só com opcionais, o build sai sem a confirmação", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.11.0");
    const w = setup({ api, release: V12 });
    await review(w);
    w.$("#u-guided").click();
    confirmBackup(w);
    expect(w.current()).toBe("upd-config");
    expect(api.writes()).toHaveLength(0);
    w.$("#g-config-next").click();
    await vi.waitFor(() => expect(w.current()).toBe("auto-updated"));
    expect(writes(api)).toHaveLength(2);
  });

  it("uma obrigatória continua exigindo a confirmação", async () => {
    const w = await configStep({
      ...V12,
      variables: [info("WEBMCP_EXPERIMENTAL", false), info("AGENCY_DIRECTORY_URL", true)],
    });
    expect(w.text('#g-vars [data-var="AGENCY_DIRECTORY_URL"]')).toContain("Obrigatória");
    expect(w.document.querySelectorAll("#g-vars-optional [data-var]")).toHaveLength(1);
    w.$("#g-config-next").click();
    expect(w.current()).toBe("upd-config");
    expect(w.$("#e-g-vars").hidden).toBe(false);
    w.$("#g-vars-done").click();
    w.$("#g-config-next").click();
    expect(w.current()).toBe("upd-publish");
  });

  it("sem as explicações ou com uma incompleta, pede a confirmação como antes", async () => {
    const { without: _, ...incomplete } = info("AGENCY_DIRECTORY_URL", false);
    for (const variables of [undefined, "x", [incomplete]]) {
      const w = await configStep({ ...V12, variables });
      expect(w.document.querySelectorAll("#g-vars [data-var]")).toHaveLength(2);
      expect(w.text('[data-var="AGENCY_DIRECTORY_URL"]')).toContain("Variável nova");
      w.$("#g-config-next").click();
      expect(w.current()).toBe("upd-config");
    }
  });

  it("um item que cita uma variável sem declará-la pede para conferir as notas", async () => {
    const [latest, installed] = V12.releases;
    const config = [...(latest?.notes.config ?? []), "- O site agora exige `MAIS_UMA` com https."];
    const w = await configStep({
      ...V12,
      releases: [{ ...latest, notes: { migrations: [], config } }, installed],
    });
    expect(w.document.querySelectorAll("[data-var]")).toHaveLength(2);
    expect(w.$("#g-config-notice").hidden).toBe(false);
    expect(w.text("#g-config-notice")).toContain("v0.12.0");
    w.$("#g-config-next").click();
    expect(w.current()).toBe("upd-config");
  });
});

describe("roteiro guiado sem chave de acesso", () => {
  it("outro provedor: notas, backup, variáveis, ZIP e conferência, sem chamar API nenhuma", async () => {
    const w = setup();
    await w.wizard.ready;
    w.$("#update-start").click();
    w.$('[data-update-provider="other"]').click();
    expect(w.current()).toBe("upd-version");
    expect(w.text("#brand-sub")).toContain("Atualização guiada · Outro provedor");

    // Site e versão no ar, conferidos.
    w.fill("#g-site", "http://imobiliariaexemplo.com.br");
    w.fill("#g-from", "0.2");
    w.$('#g-version-form button[type="submit"]').click();
    expect(w.current()).toBe("upd-version");
    expect(w.$("#e-g-site").hidden).toBe(false);
    expect(w.$("#e-g-from").hidden).toBe(false);
    w.fill("#g-site", `https://${DOMAIN}`);
    w.fill("#g-from", "0.2.0");
    w.$('#g-version-form button[type="submit"]').click();

    // Notas: as versões do intervalo, com as seções em destaque.
    expect(w.current()).toBe("upd-before");
    expect(w.text("#g-summary")).toContain("v0.2.0");
    expect(w.text("#g-versions")).toContain("v0.2.1: sem mudança no banco nem na configuração");
    expect(w.document.querySelectorAll("#g-versions [data-notes]")).toHaveLength(2);
    expect(w.text("#g-status")).toContain("v0.3.0 muda o banco de dados");
    w.$("#g-before-next").click();

    // Backup e variáveis, com os textos do adaptador.
    expect(w.current()).toBe("upd-backup");
    expect(w.text("#g-backup-steps")).toContain("phpMyAdmin");
    confirmBackup(w);
    expect(w.current()).toBe("upd-config");
    w.fill("#g-var-EXEMPLO_NOVA", "sim");
    w.$("#g-copy-all").click();
    await vi.waitFor(() => expect(w.copied).toEqual(["EXEMPLO_NOVA=sim\n"]));
    w.$("#g-vars-done").click();
    w.$("#g-config-next").click();

    // Publicar: o ZIP da versão nova, e só segue depois do build.
    expect(w.current()).toBe("upd-publish");
    expect(w.$("#g-zip").href).toBe(
      `https://github.com/${REPOSITORY}/releases/download/v0.3.0/imobiliaria-aberta-v0.3.0.zip`,
    );
    expect(w.text("#g-zip")).toBe("Baixar imobiliaria-aberta-v0.3.0.zip");
    expect(w.text("#g-publish-steps")).toContain("dist/server.js");
    w.$("#g-publish-next").click();
    expect(w.current()).toBe("upd-publish");
    w.$("#g-built").click();
    w.$("#g-publish-next").click();

    // Conferir e voltar.
    expect(w.current()).toBe("upd-check");
    expect(w.text("#g-check")).toContain(`Abra ${DOMAIN}/instalar`);
    expect(w.text("#g-check")).toContain("Restaure o backup do banco");
    expect(w.text("#g-check")).toContain("EXEMPLO_ANTIGA");
    expect(w.text("#steps")).toContain("Conferir");
    expect(w.requests).toEqual(["./release.json"]);
    expect(w.stored()).not.toContain("EXEMPLO_NOVA");

    w.$("#g-finish").click();
    expect(w.current()).toBe("home");
  });

  it("versão sem mudança no banco: o roteiro pede o backup e pula a configuração", async () => {
    const w = setup({
      release: {
        ...RELEASE,
        tag: "v0.2.1",
        releases: RELEASE.releases.slice(1),
      },
    });
    await w.wizard.ready;
    w.$("#update-start").click();
    w.$('[data-update-provider="other"]').click();
    w.fill("#g-site", `https://${DOMAIN}`);
    w.fill("#g-from", "v0.2.0");
    w.$('#g-version-form button[type="submit"]').click();
    expect(w.text("#g-status")).toContain("Mesmo assim, o roteiro pede o backup");
    w.$("#g-before-next").click();
    confirmBackup(w);
    expect(w.current()).toBe("upd-publish");
    w.$("#g-publish-back").click();
    expect(w.current()).toBe("upd-backup");
  });

  it("um site já na versão mais recente não tem o que atualizar", async () => {
    const w = setup();
    await w.wizard.ready;
    w.$("#update-start").click();
    w.$('[data-update-provider="other"]').click();
    w.fill("#g-site", `https://${DOMAIN}`);
    w.fill("#g-from", "v0.3.0");
    w.$('#g-version-form button[type="submit"]').click();
    expect(w.text("#g-status")).toContain("Não há o que atualizar");
    expect(w.$("#g-before-next").hidden).toBe(true);
  });

  it("na Hostinger, dá para seguir sem chave, com o site e a versão do link do painel", async () => {
    const w = setup({ query: `?atualizar&dominio=${DOMAIN}&de=v0.2.0` });
    await w.wizard.ready;
    await vi.waitFor(() => expect(w.current()).toBe("auto-connect"));
    expect(w.$("#a-update-manual-box").hidden).toBe(false);
    w.$("#a-update-manual").click();
    expect(w.current()).toBe("upd-version");
    expect(w.$("#g-site").value).toBe(`https://${DOMAIN}`);
    expect(w.$("#g-from").value).toBe("v0.2.0");
    w.$('#g-version-form button[type="submit"]').click();
    expect(w.current()).toBe("upd-before");
    w.$("#g-before-next").click();
    expect(w.text("#g-backup-steps")).toContain("Arquivos › Backups");
  });

  it("na instalação, a tela de conectar não oferece o roteiro de atualização", async () => {
    const w = setup();
    await w.wizard.ready;
    w.$('[data-provider="hostinger"]').click();
    w.$("#a-start").click();
    expect(w.current()).toBe("auto-connect");
    expect(w.$("#a-update-manual-box").hidden).toBe(true);
  });
});

describe("notas e variáveis do intervalo", () => {
  const release = (tag: string, config: string[]) => ({
    tag,
    ...NONE,
    config: config.length > 0,
    notes: { migrations: [], config },
  });

  it("junta as variáveis novas, alteradas e removidas na ordem das versões", () => {
    const versions = parseReleases([
      release("v0.4.0", [
        "- Variável removida: `EXEMPLO_A`.",
        "- **Incompatível:** `EXEMPLO_C` aceita só https.",
      ]),
      release("v0.3.0", ["- Variável nova: `EXEMPLO_A`.", "- Variável nova: `EXEMPLO_B`."]),
      release("v0.2.0", ["- `EXEMPLO_B` muda o formato.", "- Variável removida: `EXEMPLO_D`."]),
    ]).reverse();
    expect(configChanges(versions)).toEqual({
      added: ["EXEMPLO_B"],
      changed: ["EXEMPLO_C"],
      removed: ["EXEMPLO_D", "EXEMPLO_A"],
    });
  });

  it("uma variável nova alterada depois continua nova", () => {
    const versions = parseReleases([
      release("v0.3.0", ["- `EXEMPLO_A` muda o padrão."]),
      release("v0.2.0", ["- Variável nova: `EXEMPLO_A`."]),
    ]).reverse();
    expect(configChanges(versions)).toEqual({ added: ["EXEMPLO_A"], changed: [], removed: [] });
  });

  it("aceita só linhas de texto, com limite de linhas e de tamanho", () => {
    const [item] = parseReleases([
      {
        tag: "v0.2.0",
        notes: { migrations: ["a", 1, "", "x".repeat(900), ...Array(40).fill("b")], config: "c" },
      },
    ]);
    expect(item?.notes.migrations).toHaveLength(30);
    expect(item?.notes.migrations[0]).toBe("a");
    expect(item?.notes.migrations[1]).toHaveLength(500);
    expect(item?.notes.config).toEqual([]);
  });

  it("decide a restauração do banco e a etapa de configuração pela revisão", () => {
    const versions = parseReleases([MIGRATION, { tag: "v0.2.0", ...NONE }]);
    const full = reviewUpdate(versions, "v0.2.0", "v0.3.0");
    expect(needsRestore(full)).toBe(true);
    expect(needsConfig(full)).toBe(true);
    const configOnly = reviewUpdate(
      parseReleases([
        { ...MIGRATION, migrations: false },
        { tag: "v0.2.0", ...NONE },
      ]),
      "v0.2.0",
      "v0.3.0",
    );
    expect(needsRestore(configOnly)).toBe(false);
    const unknown = reviewUpdate([], "v0.2.0", "v0.3.0");
    expect(needsRestore(unknown)).toBe(true);
    expect(needsConfig(unknown)).toBe(true);
    // Marca de configuração sem o texto (release.json antigo): pede para conferir as notas.
    const old = reviewUpdate(
      parseReleases([
        { tag: "v0.3.0", migrations: false, config: true },
        { tag: "v0.2.0", ...NONE },
      ]),
      "v0.2.0",
      "v0.3.0",
    );
    expect(needsConfig(old)).toBe(true);
  });

  it("mostra as notas como texto, sem HTML e sem os links do Markdown", async () => {
    const api = new FakeHostingApi();
    api.addInstalledSite(DOMAIN, "v0.2.0");
    const hostile = {
      ...MIGRATION,
      notes: {
        migrations: ['- <img src="x" onerror="alert(1)"> [abc1234](https://exemplo.com/commit)'],
        config: [],
      },
    };
    const w = setup({
      api,
      release: { ...RELEASE, releases: [hostile, { tag: "v0.2.0", ...NONE }] },
    });
    await review(w);
    expect(w.document.querySelectorAll("#u-versions img")).toHaveLength(0);
    expect(w.text('#u-versions [data-notes="migrations"]')).toContain('<img src="x"');
    expect(w.text('#u-versions [data-notes="migrations"]')).toContain("abc1234");
    expect(w.text('#u-versions [data-notes="migrations"]')).not.toContain("exemplo.com");
  });
});
