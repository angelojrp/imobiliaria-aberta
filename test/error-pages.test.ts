import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  loginUrl,
  MAX_AUTHORIZE_RETURN_LENGTH,
  MAX_RETURN_LENGTH,
  safeReturnTo,
} from "../src/auth/return-to.js";
import {
  browse,
  CookieJar,
  csrfToken,
  loginWithLink,
  nextAddress,
  SESSION_COOKIE,
  seedBroker,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData, resetCatalogData, TEST_BASE_URL } from "./helpers.js";

const HTML = "text/html; charset=utf-8";

describe("destino depois do login (#274)", () => {
  it.each([
    ["/painel/contatos", "/painel/contatos"],
    ["/painel/imoveis?situacao=publicados&q=casa%20azul", undefined],
    ["/painel/contatos/abc?aviso=etapa", "/painel/contatos/abc"],
    ["/painel/contatos?vista=etapas&aviso=etapa", "/painel/contatos?vista=etapas"],
    // Pedido de autorização de um marketplace (#323), com querystring longa.
    [
      `/oauth/authorize?response_type=code&client_id=https%3A%2F%2Fmarketplace.exemplo.test%2Foauth%2Fclient.json&state=${"e".repeat(600)}`,
      undefined,
    ],
  ])("aceita %s", (value, expected) => {
    expect(safeReturnTo(value)).toBe(expected ?? value);
  });

  it.each([
    undefined,
    ["/painel/contatos"],
    "",
    "/painel",
    "/",
    "/entrar",
    "/painel-falso/x",
    "painel/contatos",
    "//mal.test/painel/x",
    "///mal.test/painel/x",
    "/\\mal.test/painel/x",
    "/painel/\\mal.test",
    "https://mal.test/painel/x",
    "javascript:alert(1)",
    "/painel/../entrar",
    "/painel/..//mal.test/painel/",
    "/painel/%2e%2e/api/auth/sign-out",
    "/painel/%2f%2fmal.test",
    "/painel/%5cmal.test",
    "/painel/x\r\nlocation: https://mal.test",
    "/\t/mal.test/painel/x",
    "/painel/marketplace/retorno?code=segredo&state=x",
    `/painel/${"a".repeat(MAX_RETURN_LENGTH)}`,
    "/oauth/token",
    "/oauth/authorize/../token",
    "/oauth/authorizex?client_id=x",
    "//mal.test/oauth/authorize",
    `/oauth/authorize?state=${"a".repeat(MAX_AUTHORIZE_RETURN_LENGTH)}`,
  ])("recusa %j", (value) => {
    expect(safeReturnTo(value)).toBeUndefined();
    expect(loginUrl(value)).toBe("/entrar");
  });
});

describe("páginas de erro e volta depois do login (#274)", async () => {
  const { app, db, mailer } = await createTestApp();
  let owner: CookieJar;
  let assistant: CookieJar;
  let broker: CookieJar;
  let ownerEmail = "";
  beforeAll(async () => {
    await resetCatalogData(db);
    await resetAuthData(db);
    const users = await seedUsers(db);
    ownerEmail = users.owner.email;
    owner = await loginWithLink(app, mailer, users.owner.email);
    assistant = await loginWithLink(app, mailer, users.assistant.email);
    broker = await loginWithLink(app, mailer, (await seedBroker(db)).email);
  });
  afterAll(() => app.close());

  it("endereço errado no site: página com a identidade e a saída", async () => {
    const response = await app.inject({ url: "/nao-existe?x=<b>" });
    expect(response.statusCode).toBe(404);
    expect(response.headers["content-type"]).toBe(HTML);
    expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toContain("Não achamos esta página");
    expect(response.body).toContain('class="btn btn-primary" href="/"');
    expect(response.body).not.toContain("nao-existe");
  });

  it("endereço errado no painel: com sessão, o menu; sem sessão, a entrada", async () => {
    for (const url of ["/painel/nao-existe", "/painel/imoveis/abc"]) {
      const response = await browse(app, owner, { url });
      expect(response.headers["content-type"]).toBe(HTML);
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.body).toContain("Não achamos esta página");
      expect(response.body).toContain('aria-label="Painel"');
      expect(response.body).not.toContain("must match");
    }
    const anonymous = await app.inject({ url: "/painel/nao-existe" });
    expect(anonymous.headers.location).toBe("/entrar?voltar=%2Fpainel%2Fnao-existe");
  });

  it("programas continuam recebendo JSON ou texto", async () => {
    const api = await app.inject({ url: "/api/nao-existe", headers: { accept: "text/html" } });
    expect(api.json()).toEqual({
      message: "Route GET:/api/nao-existe not found",
      error: "Not Found",
      statusCode: 404,
    });
    const cities = await browse(app, owner, { url: "/painel/imoveis/municipios?uf=XXX" });
    expect(cities.statusCode).toBe(400);
    expect(cities.json()).toMatchObject({ statusCode: 400, error: "Bad Request" });
    const accept = await app.inject({ url: "/x", headers: { accept: "application/json" } });
    expect(accept.json().statusCode).toBe(404);
    const image = await app.inject({ url: "/favicon.ico", headers: { accept: "image/*,*/*" } });
    expect(image.headers["content-type"]).toBe("text/plain; charset=utf-8");
  });

  it("formulário com o token vencido: explica e reabre só uma página do próprio site", async () => {
    const send = (referer: string) =>
      browse(app, owner, {
        method: "POST",
        url: "/painel/sair",
        form: { _csrf: "vencido" },
        headers: { referer },
      });
    const response = await send(`${TEST_BASE_URL}/painel/seguranca?aviso=passkey-removida`);
    expect(response.statusCode).toBe(403);
    expect(response.body).toContain("A página ficou aberta tempo demais");
    expect(response.body).toContain('class="btn btn-primary" href="/painel/seguranca"');
    expect(response.body).not.toContain("FST_CSRF");
    for (const referer of ["https://mal.test/painel/x", `${TEST_BASE_URL}//mal.test/x`, "lixo"]) {
      const other = await send(referer);
      expect(other.body).not.toContain("mal.test");
      expect(other.body).toContain('class="btn btn-primary" href="/painel"');
    }
  });

  it("sessão encerrada ao salvar: leva à entrada e de volta à página", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/painel/demandas",
      headers: { referer: `${TEST_BASE_URL}/painel/demandas/nova` },
    });
    expect(response.statusCode).toBe(401);
    expect(response.headers["content-type"]).toBe(HTML);
    expect(response.body).toContain("Sua sessão terminou");
    expect(response.body).toContain('href="/entrar?voltar=%2Fpainel%2Fdemandas%2Fnova"');
  });

  it("sem permissão: página do painel, no GET e no POST", async () => {
    for (const jar of [assistant, broker]) {
      const response = await browse(app, jar, { url: "/painel/site" });
      expect(response.statusCode).toBe(403);
      expect(response.body).toContain("Só o dono abre esta página");
      expect(response.body).toContain('aria-label="Painel"');
      expect(response.body).not.toContain('href="/painel/configuracoes"');
    }
    const profile = await browse(app, owner, { url: "/painel/perfil" });
    expect(profile.statusCode).toBe(403);
    expect(profile.body).toContain("Esta página é do corretor");
  });

  it("limite de tentativas: página em português, com o Retry-After", async () => {
    const jar = new CookieJar();
    const csrf = await csrfToken(app, jar, "/entrar");
    const remoteAddress = "203.0.113.77";
    const ask = () =>
      browse(app, jar, {
        method: "POST",
        url: "/entrar/link",
        form: { _csrf: csrf, email: "ninguem@exemplo.test" },
        remoteAddress,
      });
    for (let attempt = 0; attempt < 5; attempt++) await ask();
    const response = await ask();
    expect(response.statusCode).toBe(429);
    expect(response.headers["retry-after"]).toBeDefined();
    expect(response.body).toContain("Muitas tentativas seguidas");
    expect(response.body).toContain('href="/entrar"');
  });

  describe("volta à página pedida", () => {
    const target = `/painel/contatos/${randomUUID()}`;

    it("sem sessão, a entrada guarda o destino nos três modos", async () => {
      const redirect = await app.inject({ url: target });
      expect(redirect.statusCode).toBe(303);
      expect(redirect.headers.location).toBe(loginUrl(target));
      const page = await app.inject({ url: String(redirect.headers.location) });
      expect(page.body).toContain(`data-passkey-next="${target}"`);
      expect(page.body).toContain(`type="hidden" name="voltar" value="${target}"`);
    });

    it("o link por e-mail leva à página, em outro navegador", async () => {
      const jar = new CookieJar();
      const csrf = await csrfToken(app, jar, "/entrar");
      await browse(app, jar, {
        method: "POST",
        url: "/entrar/link",
        form: { _csrf: csrf, email: ownerEmail, voltar: target },
        remoteAddress: nextAddress(),
      });
      const link = mailer.lastLinkTo(ownerEmail) as URL;
      expect(link.searchParams.get("voltar")).toBe(target);
      const confirm = await app.inject({ url: `${link.pathname}${link.search}` });
      const field = (name: string) =>
        confirm.body.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] ?? "";
      expect(field("callbackURL")).toBe(target);
      const query = new URLSearchParams({
        token: field("token"),
        callbackURL: field("callbackURL"),
        errorCallbackURL: field("errorCallbackURL"),
      });
      const other = new CookieJar();
      const url = `/api/auth/magic-link/verify?${query}`;
      const verified = await browse(app, other, { url, remoteAddress: nextAddress() });
      expect(new URL(String(verified.headers.location), TEST_BASE_URL).pathname).toBe(target);
      expect(other.get(SESSION_COOKIE)).toBeTruthy();
      // Link já usado: o erro aparece na entrada, e o destino continua guardado.
      const reused = await browse(app, new CookieJar(), { url, remoteAddress: nextAddress() });
      const back = new URL(String(reused.headers.location), TEST_BASE_URL);
      expect(back.pathname).toBe("/entrar");
      expect(back.searchParams.get("voltar")).toBe(target);
      expect(back.searchParams.get("error")).toBe("INVALID_TOKEN");
    });

    it("destino de fora é ignorado na tela, no envio e no e-mail", async () => {
      const evil = "//mal.test/painel/x";
      const page = await app.inject({ url: `/entrar?voltar=${encodeURIComponent(evil)}` });
      expect(page.statusCode).toBe(200);
      expect(page.body).not.toContain("mal.test");
      const signedIn = await browse(app, owner, {
        url: `/entrar?voltar=${encodeURIComponent(evil)}`,
      });
      expect(signedIn.headers.location).toBe("/painel");
      const jar = new CookieJar();
      const csrf = await csrfToken(app, jar, "/entrar");
      await browse(app, jar, {
        method: "POST",
        url: "/entrar/link",
        form: { _csrf: csrf, email: ownerEmail, voltar: evil },
        remoteAddress: nextAddress(),
      });
      expect(mailer.lastLinkTo(ownerEmail)?.searchParams.has("voltar")).toBe(false);
      const token = "a".repeat(32);
      const confirm = await app.inject({
        url: `/entrar/confirmar?token=${token}&voltar=${encodeURIComponent(evil)}`,
      });
      expect(confirm.body).toContain('name="callbackURL" value="/painel"');
      expect(confirm.body).not.toContain("mal.test");
    });

    it("quem já entrou vai direto à página", async () => {
      const response = await browse(app, owner, { url: loginUrl(target) });
      expect(response.headers.location).toBe(target);
    });
  });
});

describe("falha do servidor com o banco fora do ar (#274)", async () => {
  let log = "";
  const logStream = new Writable({
    write(chunk, _encoding, done) {
      log += chunk;
      done();
    },
  });
  const { app } = await createTestApp(
    { DATABASE_URL: "mysql://usuario:senha-ficticia@127.0.0.1:1/banco", LOG_LEVEL: "error" },
    { logStream },
  );
  afterAll(() => app.close());

  it.each(["/", "/entrar", "/nao-existe", "/imoveis/segredo-no-endereco"])(
    "responde %s em português, sem detalhe interno",
    async (url) => {
      const response = await app.inject({ url });
      expect(response.statusCode).toBe(url === "/nao-existe" ? 404 : 500);
      expect(response.headers["content-type"]).toBe(HTML);
      expect(response.body).toContain('lang="pt-BR"');
      expect(response.body).toMatch(/Algo deu errado do nosso lado|Não achamos esta página/);
      expect(response.body).not.toMatch(/ECONNREFUSED|select|Drizzle|senha-ficticia|segredo/i);
    },
  );

  it("o JSON da falha também não mostra o erro, e o log não leva os valores da consulta", async () => {
    const response = await app.inject({ url: "/anuncie-seu-imovel/municipios?uf=BA" });
    expect(response.json()).toEqual({
      statusCode: 500,
      error: "Internal Server Error",
      message: "Erro interno.",
    });
    expect(log).toContain("erro não tratado");
    expect(log).not.toContain("params:");
  });
});
