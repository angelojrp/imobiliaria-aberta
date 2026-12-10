import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings } from "../src/db/schema.js";
import {
  CHECK_INTERVAL_MS,
  compareVersions,
  createUpdateChecker,
  INSTALLED_VERSION,
  parseReleases,
  parseVersion,
  RETRY_INTERVAL_MS,
  UPDATE_CHECK_KEY,
  updateWizardLink,
} from "../src/updates/releases.js";
import { DOCKER_UPDATE_GUIDE_URL, UPDATE_GUIDE_URL } from "../src/views/updates.js";
import { browse, loginWithLink, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData, TEST_BASE_URL } from "./helpers.js";

const RELEASES_URL = "https://versoes.exemplo.test/releases";

function release(tag: string, extra: Record<string, unknown> = {}) {
  return {
    tag_name: tag,
    html_url: `https://versoes.exemplo.test/releases/tag/${tag}`,
    draft: false,
    prerelease: false,
    body: "## Novidades\n\n- Melhorias.",
    ...extra,
  };
}

/** fetch falso: conta as chamadas e responde a lista dada (ou falha). */
function fakeFetch(respond: () => unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const payload = respond();
    if (payload instanceof Error) throw payload;
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fn, calls };
}

describe("versões", () => {
  it("lê a versão instalada do package.json", () => {
    expect(parseVersion(INSTALLED_VERSION)).not.toBeNull();
  });

  it("compara X.Y.Z e recusa pré-releases e lixo", () => {
    expect(parseVersion("v1.2.3")).toEqual([1, 2, 3]);
    expect(parseVersion("1.10.0")).toEqual([1, 10, 0]);
    for (const invalid of ["1.2", "v1.2.3-beta.1", "latest", "1.2.3.4", ""]) {
      expect(parseVersion(invalid)).toBeNull();
    }
    const v = (value: string) => parseVersion(value) ?? [0, 0, 0];
    expect(compareVersions(v("1.10.0"), v("1.9.9"))).toBeGreaterThan(0);
    expect(compareVersions(v("0.1.0"), v("0.1.0"))).toBe(0);
    expect(compareVersions(v("0.1.0"), v("0.2.0"))).toBeLessThan(0);
  });

  it("ignora rascunhos, pré-releases, tags inválidas e links que não são https", () => {
    const releases = parseReleases([
      release("v0.3.0", { body: "### Segurança\n\n- Corrige acesso indevido." }),
      release("v0.2.1", { draft: true }),
      release("v0.2.0", { prerelease: true }),
      release("nightly"),
      release("v0.1.9", { html_url: "javascript:alert(1)" }),
      release("v0.1.8", { html_url: "http://versoes.exemplo.test/x" }),
      release("v0.1.7", { body: "Sem título de segurança, mas cita segurança no texto." }),
      null,
      "texto",
    ]);
    expect(releases).toEqual([
      {
        version: "0.3.0",
        url: "https://versoes.exemplo.test/releases/tag/v0.3.0",
        security: true,
      },
      {
        version: "0.1.7",
        url: "https://versoes.exemplo.test/releases/tag/v0.1.7",
        security: false,
      },
    ]);
    expect(() => parseReleases({ message: "Not Found" })).toThrow();
  });
});

describe("consulta de versões", async () => {
  const { app, db } = await createTestApp();
  afterAll(async () => {
    await resetAuthData(db);
    await app.close();
  });
  beforeEach(async () => {
    await db.delete(appSettings).where(eq(appSettings.key, UPDATE_CHECK_KEY));
  });

  function checker(fetchFn: typeof fetch, now: () => Date, installed = "0.2.0") {
    return createUpdateChecker({
      db,
      url: RELEASES_URL,
      log: app.log,
      installed,
      fetch: fetchFn,
      now,
    });
  }

  it("lista só as versões mais novas, da mais nova para a mais antiga", async () => {
    const fake = fakeFetch(() => [
      release("v0.2.0"),
      release("v0.10.0"),
      release("v0.3.0", { body: "## Segurança\n\n- Corrige falha." }),
      release("v0.1.0"),
    ]);
    const status = await checker(fake.fn, () => new Date()).status();
    expect(status.newer.map((item) => item.version)).toEqual(["0.10.0", "0.3.0"]);
    expect(status.security).toBe(true);
    expect(status.failed).toBe(false);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.url).toBe(RELEASES_URL);
    const headers = new Headers(fake.calls[0]?.init?.headers);
    expect(headers.get("user-agent")).toBe("imobiliaria-aberta/0.2.0");
    expect(headers.get("cookie")).toBeNull();
  });

  it("consulta no máximo uma vez por dia e guarda o resultado no banco", async () => {
    let clock = new Date("2026-11-29T12:00:00Z");
    const fake = fakeFetch(() => [release("v0.3.0")]);
    await checker(fake.fn, () => clock).status();
    // Outro processo (depois da suspensão da hospedagem) reaproveita o resultado guardado.
    clock = new Date(clock.getTime() + CHECK_INTERVAL_MS - 1000);
    const status = await checker(fake.fn, () => clock).status();
    expect(status.newer.map((item) => item.version)).toEqual(["0.3.0"]);
    expect(fake.calls).toHaveLength(1);
    clock = new Date(clock.getTime() + 2000);
    await checker(fake.fn, () => clock).status();
    expect(fake.calls).toHaveLength(2);
  });

  it("depois de uma falha, mantém as versões conhecidas e tenta de novo em uma hora", async () => {
    let clock = new Date("2026-11-29T12:00:00Z");
    let fail = false;
    const fake = fakeFetch(() => (fail ? new Error("rede fora") : [release("v0.3.0")]));
    await checker(fake.fn, () => clock).status();
    fail = true;
    clock = new Date(clock.getTime() + CHECK_INTERVAL_MS);
    const failed = await checker(fake.fn, () => clock).status();
    expect(failed.failed).toBe(true);
    expect(failed.newer.map((item) => item.version)).toEqual(["0.3.0"]);
    expect(fake.calls).toHaveLength(2);
    clock = new Date(clock.getTime() + RETRY_INTERVAL_MS - 1000);
    await checker(fake.fn, () => clock).status();
    expect(fake.calls).toHaveLength(2);
    fail = false;
    clock = new Date(clock.getTime() + 2000);
    const recovered = await checker(fake.fn, () => clock).status();
    expect(recovered.failed).toBe(false);
    expect(fake.calls).toHaveLength(3);
  });

  it("depois de atualizar, o aviso some sem nova consulta", async () => {
    const fake = fakeFetch(() => [release("v0.3.0")]);
    const now = () => new Date();
    expect((await checker(fake.fn, now, "0.2.0").status()).newer).toHaveLength(1);
    expect((await checker(fake.fn, now, "0.3.0").status()).newer).toHaveLength(0);
    expect(fake.calls).toHaveLength(1);
  });

  it("não consulta nada com UPDATE_CHECK_URL vazio", async () => {
    const fake = fakeFetch(() => []);
    const status = await createUpdateChecker({
      db,
      url: "",
      log: app.log,
      fetch: fake.fn,
    }).status();
    expect(status.disabled).toBe(true);
    expect(fake.calls).toHaveLength(0);
  });
});

describe("aviso de versão nova no painel", async () => {
  let payload: unknown = [];
  const fake = fakeFetch(() => payload);
  const { app, db, mailer } = await createTestApp(
    { UPDATE_CHECK_URL: RELEASES_URL },
    { fetch: fake.fn },
  );
  afterAll(async () => {
    await resetAuthData(db);
    await app.close();
  });
  let users: Awaited<ReturnType<typeof seedUsers>>;
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
    fake.calls.length = 0;
    users = await seedUsers(db);
  });

  const nextVersion = () => {
    const [major, minor] = parseVersion(INSTALLED_VERSION) ?? [0, 0, 0];
    return `${major}.${minor + 1}.0`;
  };

  it("mostra a versão instalada e avisa o dono sobre a versão nova", async () => {
    payload = [release(`v${nextVersion()}`)];
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const response = await browse(app, jar, { url: "/painel" });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain(`Versão instalada: ${INSTALLED_VERSION}`);
    expect(response.body).toContain("Versão nova disponível");
    expect(response.body).toContain(nextVersion());
    expect(response.body).toContain(
      `href="https://versoes.exemplo.test/releases/tag/v${nextVersion()}"`,
    );
    expect(response.body).not.toContain("segurança");
  });

  it("destaca a correção de segurança", async () => {
    payload = [release(`v${nextVersion()}`, { body: "## Segurança\n\n- Corrige falha." })];
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const response = await browse(app, jar, { url: "/painel" });
    expect(response.body).toContain('role="alert"');
    expect(response.body).toContain("Atualização de segurança disponível");
  });

  it("não avisa quando a versão instalada é a mais nova", async () => {
    payload = [release(`v${INSTALLED_VERSION}`)];
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const response = await browse(app, jar, { url: "/painel" });
    expect(response.body).toContain(`Versão instalada: ${INSTALLED_VERSION}`);
    expect(response.body).not.toContain("disponível");
  });

  it("escapa o texto vindo da consulta", async () => {
    payload = [
      release(`v${nextVersion()}`, {
        html_url: 'https://versoes.exemplo.test/"><script>alert(1)</script>',
      }),
    ];
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const response = await browse(app, jar, { url: "/painel" });
    expect(response.body).not.toContain("<script>");
    expect(response.body).toContain("https://versoes.exemplo.test/%22%3E%3Cscript%3E");
  });

  it("assistente vê a versão, mas não dispara a consulta nem vê o aviso", async () => {
    payload = [release(`v${nextVersion()}`)];
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const response = await browse(app, jar, { url: "/painel" });
    expect(response.body).toContain(`Versão instalada: ${INSTALLED_VERSION}`);
    expect(response.body).not.toContain("disponível");
    expect(fake.calls).toHaveLength(0);
  });
});

describe("link do assistente de atualização", async () => {
  const WIZARD_URL = "https://assistente.exemplo.test/wizard/";
  let payload: unknown = [];
  const fake = fakeFetch(() => payload);
  const { app, db, mailer } = await createTestApp(
    { UPDATE_CHECK_URL: RELEASES_URL, UPDATE_WIZARD_URL: WIZARD_URL },
    { fetch: fake.fn },
  );
  const off = await createTestApp(
    { UPDATE_CHECK_URL: RELEASES_URL, UPDATE_WIZARD_URL: "" },
    { fetch: fake.fn },
  );
  const docker = await createTestApp(
    { UPDATE_CHECK_URL: RELEASES_URL, UPDATE_WIZARD_URL: WIZARD_URL, INSTALL_METHOD: "docker" },
    { fetch: fake.fn },
  );
  afterAll(async () => {
    await resetAuthData(db);
    await app.close();
    await off.app.close();
    await docker.app.close();
  });
  let users: Awaited<ReturnType<typeof seedUsers>>;
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
    off.mailer.messages.length = 0;
    docker.mailer.messages.length = 0;
    users = await seedUsers(db);
  });

  const nextVersion = () => {
    const [major, minor] = parseVersion(INSTALLED_VERSION) ?? [0, 0, 0];
    return `${major}.${minor + 1}.0`;
  };
  const host = new URL(TEST_BASE_URL).hostname;
  const expected = `${WIZARD_URL}?atualizar&dominio=${host}&de=v${INSTALLED_VERSION}`;

  it("leva o dono ao assistente com só o domínio e a versão instalada", async () => {
    payload = [release(`v${nextVersion()}`)];
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const response = await browse(app, jar, { url: "/painel" });
    expect(response.body).toContain("Atualizar com o assistente");
    expect(response.body).toContain(`href="${expected}"`);
    const href = /href="([^"]*atualizar[^"]*)"/.exec(response.body)?.[1] ?? "";
    const url = new URL(href);
    expect([...url.searchParams.keys()].sort()).toEqual(["atualizar", "de", "dominio"]);
    expect(url.search).not.toMatch(/token|email|@/i);
  });

  it("usa o mesmo link, com destaque, na atualização de segurança", async () => {
    payload = [release(`v${nextVersion()}`, { body: "## Segurança\n\n- Corrige falha." })];
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const response = await browse(app, jar, { url: "/painel" });
    expect(response.body).toContain("Atualização de segurança disponível");
    expect(response.body).toMatch(/class="btn btn-primary"[^>]*href="[^"]*atualizar/);
  });

  it("não mostra o link sem versão nova", async () => {
    payload = [release(`v${INSTALLED_VERSION}`)];
    const jar = await loginWithLink(app, mailer, users.owner.email);
    const response = await browse(app, jar, { url: "/painel" });
    expect(response.body).not.toContain("Atualizar com o assistente");
  });

  it("não mostra o link ao assistente de equipe", async () => {
    payload = [release(`v${nextVersion()}`)];
    const jar = await loginWithLink(app, mailer, users.assistant.email);
    const response = await browse(app, jar, { url: "/painel" });
    expect(response.body).not.toContain("Atualizar com o assistente");
  });

  it("na instalação por Docker, leva ao guia do VPS, e não ao assistente", async () => {
    payload = [release(`v${nextVersion()}`)];
    const jar = await loginWithLink(docker.app, docker.mailer, users.owner.email);
    const response = await browse(docker.app, jar, { url: "/painel" });
    expect(response.body).toContain("Versão nova disponível");
    expect(response.body).not.toContain("Atualizar com o assistente");
    expect(response.body).not.toContain(WIZARD_URL);
    expect(response.body).toContain(`href="${DOCKER_UPDATE_GUIDE_URL}"`);
    expect(response.body).not.toContain(`href="${UPDATE_GUIDE_URL}"`);
  });

  it("com o assistente desligado, o aviso segue só com as notas", async () => {
    payload = [release(`v${nextVersion()}`)];
    const jar = await loginWithLink(off.app, off.mailer, users.owner.email);
    const response = await browse(off.app, jar, { url: "/painel" });
    expect(response.body).toContain("Versão nova disponível");
    expect(response.body).toContain("Notas da versão");
    expect(response.body).not.toContain("Atualizar com o assistente");
  });

  it("monta o link só com valores válidos", () => {
    const link = updateWizardLink(WIZARD_URL, "https://meusite.exemplo.test/x?y=1", "0.3.0");
    expect(link).toBe(`${WIZARD_URL}?atualizar&dominio=meusite.exemplo.test&de=v0.3.0`);
    expect(updateWizardLink("", TEST_BASE_URL, "0.3.0")).toBeNull();
    expect(updateWizardLink(WIZARD_URL, TEST_BASE_URL, "desconhecida")).toBeNull();
    expect(updateWizardLink("http://x.test/w/", TEST_BASE_URL, "0.3.0")).toBeNull();
    expect(updateWizardLink(`${WIZARD_URL}?a=1#b`, TEST_BASE_URL, "v0.3.0")).toBe(
      `${WIZARD_URL}?atualizar&dominio=${host}&de=v0.3.0`,
    );
  });
});
