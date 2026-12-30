import { existsSync, readdirSync, rmSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings } from "../src/db/schema.js";
import {
  formatWhatsapp,
  identityRows,
  normalizeSocialUrl,
  normalizeWhatsapp,
  parseCities,
  SITE_KEYS,
} from "../src/site/settings.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  saveSiteBlocks,
  seedUsers,
} from "./auth-helpers.js";
import {
  JPEG,
  PNG,
  patternPng,
  pngWithMetadata,
  SECRET_MARKERS,
  SVG,
  WEBP_LOSSY,
} from "./fixtures/images.js";
import { multipart } from "./fixtures/multipart.js";
import { createTestApp, resetAuthData } from "./helpers.js";

describe("validação da identidade do site", () => {
  it("normaliza o WhatsApp brasileiro com DDD e recusa o resto", () => {
    expect(normalizeWhatsapp("(73) 99999-0000")).toBe("5573999990000");
    expect(normalizeWhatsapp("+55 73 99999-0000")).toBe("5573999990000");
    expect(normalizeWhatsapp("73 3288-0000")).toBe("557332880000");
    expect(normalizeWhatsapp("55 99999-0000")).toBe("5555999990000");
    for (const invalid of ["99999-0000", "(73) 89999-0000", "(03) 99999-0000", "abc", "+1 555"]) {
      expect(normalizeWhatsapp(invalid)).toBeNull();
    }
    expect(formatWhatsapp("5573999990000")).toBe("+55 (73) 99999-0000");
    expect(formatWhatsapp("557332880000")).toBe("+55 (73) 3288-0000");
  });

  it("aceita só endereços https do domínio de cada rede", () => {
    expect(normalizeSocialUrl("instagram", "instagram.com/exemplo")).toBe(
      "https://instagram.com/exemplo",
    );
    expect(normalizeSocialUrl("instagram", "http://www.instagram.com/exemplo")).toBe(
      "https://www.instagram.com/exemplo",
    );
    expect(normalizeSocialUrl("youtube", "https://youtu.be/abc")).toBe("https://youtu.be/abc");
    for (const invalid of [
      "javascript:alert(1)",
      "https://instagram.com.exemplo.test/x",
      "https://exemplo.test/instagram.com",
      "https://usuario:senha@instagram.com/x",
      "https://instagram.com:8443/x",
      "ftp://instagram.com/x",
      "data:text/html,oi",
    ]) {
      expect(normalizeSocialUrl("instagram", invalid)).toBeNull();
    }
    expect(normalizeSocialUrl("facebook", "https://instagram.com/x")).toBeNull();
  });

  it("separa as cidades por linha, sem vazias nem repetidas", () => {
    expect(parseCities(" Porto Seguro \n\nsanta cruz  cabrália\nPORTO SEGURO\r\n")).toEqual([
      "Porto Seguro",
      "santa cruz cabrália",
    ]);
    expect(identityRows({ name: "X", city: "Cidade Exemplo", color: "#AABBCC" })[1]).toEqual({
      key: SITE_KEYS.city,
      value: "Cidade Exemplo",
    });
  });
});

describe("identidade e contatos no painel", async () => {
  const { app, db, mailer, config } = await createTestApp();
  const mediaDir = config.MEDIA_DIR;
  let users: SeededUsers;
  afterAll(async () => {
    await resetAuthData(db);
    await app.close();
  });
  beforeEach(async () => {
    await resetAuthData(db);
    mailer.messages.length = 0;
    rmSync(mediaDir, { recursive: true, force: true });
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
  });

  const profile = {
    name: "Corretora Exemplo",
    color: "#8B1E3F",
    cities: "Porto Seguro\nSanta Cruz Cabrália",
    whatsapp: "(73) 99999-0000",
    instagram: "https://instagram.com/corretora.exemplo",
    facebook: "",
    youtube: "youtube.com/@corretoraexemplo",
  };

  const saveProfile = (jar: CookieJar, values: Record<string, string>) =>
    saveSiteBlocks(app, jar, values);

  async function saveBlock(jar: CookieJar, url: string, form: Record<string, string>) {
    const csrf = await csrfToken(app, jar, "/painel/site");
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrf, ...form } });
  }

  async function upload(jar: CookieJar, url: string, filename: string, data: Buffer) {
    // Qualquer página do painel serve para o token; a de Segurança abre para os dois papéis.
    const csrf = await csrfToken(app, jar, "/painel/seguranca");
    const body = multipart({ _csrf: csrf }, [{ field: "imagem", filename, data }]);
    const response = await app.inject({
      method: "POST",
      url,
      headers: { cookie: jar.header(), "content-type": body.contentType },
      payload: body.payload,
    });
    jar.store(response);
    return response;
  }

  async function setting(key: string) {
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, key));
    return row?.value;
  }

  const storedFiles = () => (existsSync(mediaDir) ? readdirSync(mediaDir) : []);
  const imageUrl = (html: string, alt: string) =>
    html.match(new RegExp(`src="(/identidade/[^"]+)"[^>]*alt="${alt}`))?.[1];

  it("exige sessão e restringe a tela ao dono", async () => {
    const anonymous = await app.inject({ url: "/painel/site" });
    expect(anonymous.statusCode).toBe(303);
    expect(anonymous.headers.location).toMatch(/^\/entrar(\?|$)/);
    const anonymousPost = await app.inject({
      method: "POST",
      url: "/painel/site",
      payload: { name: "Invasor" },
    });
    expect(anonymousPost.statusCode).toBe(401);

    const assistant = await loginWithLink(app, mailer, users.assistant.email);
    expect((await browse(app, assistant, { url: "/painel/site" })).statusCode).toBe(403);
    const home = await browse(app, assistant, { url: "/painel" });
    expect(home.body).not.toContain('href="/painel/site"');
    const csrf = await csrfToken(app, assistant, "/painel/seguranca");
    const post = await browse(app, assistant, {
      method: "POST",
      url: "/painel/site",
      form: { _csrf: csrf, ...profile },
    });
    expect(post.statusCode).toBe(403);
    const image = await upload(assistant, "/painel/site/logotipo", "logo.png", PNG);
    expect(image.statusCode).toBe(403);
    expect(await setting(SITE_KEYS.name)).toBe("Imobiliária Exemplo");
    expect(storedFiles()).toHaveLength(0);

    const owner = await loginWithLink(app, mailer, users.owner.email);
    expect((await browse(app, owner, { url: "/painel/configuracoes" })).body).toContain(
      'href="/painel/site"',
    );
    const page = await browse(app, owner, { url: "/painel/site" });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('value="Imobiliária Exemplo"');
  });

  it("recusa envio sem token CSRF", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const response = await browse(app, owner, {
      method: "POST",
      url: "/painel/site",
      form: profile,
    });
    expect(response.statusCode).toBe(403);
    expect(await setting(SITE_KEYS.name)).toBe("Imobiliária Exemplo");
  });

  it("o dono corrige nome, cor, cidades e contatos, e o site público mostra", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const before = await app.inject({ url: "/tema.css" });
    const response = await saveProfile(owner, profile);
    expect(response.statusCode).toBe(303);
    expect(response.headers.location).toBe("/painel/site/atendimento?aviso=dados-salvos");
    expect(await setting(SITE_KEYS.city)).toBe("Porto Seguro\nSanta Cruz Cabrália");
    expect(await setting(SITE_KEYS.whatsapp)).toBe("5573999990000");
    expect(await setting(SITE_KEYS.facebook)).toBeUndefined();

    const home = await app.inject({ url: "/" });
    expect(home.body).toContain('<span class="brand-name">Corretora Exemplo</span>');
    expect(home.body).toContain("Imóveis em Porto Seguro e Santa Cruz Cabrália");
    expect(home.body).toContain('href="https://wa.me/5573999990000"');
    expect(home.body).toContain("+55 (73) 99999-0000");
    expect(home.body).toContain('href="https://instagram.com/corretora.exemplo"');
    expect(home.body).toContain('href="https://youtube.com/@corretoraexemplo"');
    expect(home.body).not.toContain("Facebook");
    // A troca da cor aparece na hora: o ETag antigo não vale mais.
    const theme = await app.inject({
      url: "/tema.css",
      headers: { "if-none-match": String(before.headers.etag) },
    });
    expect(theme.statusCode).toBe(200);
    expect(theme.body).toContain("--brand:#8b1e3f");

    const page = await browse(app, owner, { url: "/painel/site/canais?aviso=dados-salvos" });
    expect(page.body).toContain("Dados do site salvos");
    expect(page.body).toContain('value="+55 (73) 99999-0000"');

    // Apagar o WhatsApp e as redes tira o contato do site.
    await saveProfile(owner, { ...profile, whatsapp: "", instagram: "", youtube: "" });
    expect(await setting(SITE_KEYS.whatsapp)).toBeUndefined();
    const after = await app.inject({ url: "/" });
    expect(after.body).not.toContain("wa.me");
    expect(after.body).not.toContain("instagram.com");
    expect(after.body).not.toContain("Fale com a gente");
  });

  it("salvar um bloco não muda os outros", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const full = {
      ...profile,
      appearance: "escura",
      phone: "(73) 3288-0000",
      email: "contato@imobiliaria-exemplo.test",
      address: "Rua Exemplo, 100",
      tagline: "Sua casa perto do mar",
      state: "BA",
      hours: "Segunda a sexta",
      replyDeadline: "até amanhã às 12h",
    };
    expect((await saveProfile(owner, full)).statusCode).toBe(303);
    const read = async () =>
      new Map((await db.select().from(appSettings)).map((row) => [row.key, row.value]));
    const blocks = [
      { url: "/painel/site", form: { name: "Outro Nome", color: "#112233" } },
      { url: "/painel/site/canais", form: { whatsapp: "(73) 98888-0000" } },
      { url: "/painel/site/inicio", form: { cities: "Outra Cidade" } },
      { url: "/painel/site/atendimento", form: { hours: "Sábado" } },
    ];
    const own = [
      [SITE_KEYS.name, SITE_KEYS.color, SITE_KEYS.appearance],
      [
        SITE_KEYS.whatsapp,
        SITE_KEYS.phone,
        SITE_KEYS.email,
        SITE_KEYS.address,
        SITE_KEYS.instagram,
        SITE_KEYS.facebook,
        SITE_KEYS.youtube,
      ],
      [SITE_KEYS.city, SITE_KEYS.state, SITE_KEYS.tagline],
      [SITE_KEYS.hours, SITE_KEYS.replyDeadline],
    ];
    for (const [index, { url, form }] of blocks.entries()) {
      const before = await read();
      // Campo de outro bloco no envio é ignorado.
      const response = await saveBlock(owner, url, { ...form, aboutText: "x", logo: "x" });
      expect(response.headers.location, url).toBe(`${url}?aviso=dados-salvos`);
      const after = await read();
      for (const key of own[index] ?? []) {
        before.delete(key);
        after.delete(key);
      }
      expect(after, url).toEqual(before);
    }
  });

  it("os blocos são só do dono", async () => {
    const assistant = await loginWithLink(app, mailer, users.assistant.email);
    const csrf = await csrfToken(app, assistant, "/painel/seguranca");
    for (const url of ["/painel/site/canais", "/painel/site/inicio", "/painel/site/atendimento"]) {
      expect((await app.inject({ url })).statusCode).toBe(303);
      expect((await app.inject({ method: "POST", url, payload: {} })).statusCode).toBe(401);
      expect((await browse(app, assistant, { url })).statusCode).toBe(403);
      const post = await browse(app, assistant, { method: "POST", url, form: { _csrf: csrf } });
      expect(post.statusCode).toBe(403);
    }
    expect(await setting(SITE_KEYS.city)).toBe("Cidade Exemplo");
  });

  it("recusa dados inválidos sem gravar nada e sem executar o que foi digitado", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const response = await saveBlock(owner, "/painel/site", {
      name: '"><script>alert(1)</script>',
      color: "red;}body{x}",
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Nada foi salvo");
    expect(response.body).toContain("Escolha uma cor no formato #rrggbb.");
    // O valor volta no atributo, com as aspas escapadas: não fecha a tag.
    expect(response.body).not.toContain('"><script>');
    expect(response.body).toContain("&#34;><script>");
    expect(await setting(SITE_KEYS.name)).toBe("Imobiliária Exemplo");

    const channels = await saveBlock(owner, "/painel/site/canais", {
      whatsapp: "123",
      instagram: "javascript:alert(1)",
    });
    expect(channels.statusCode).toBe(400);
    expect(channels.body).toContain("Informe o WhatsApp com DDD");
    expect(channels.body).toContain("Informe o endereço do Instagram");
    expect(await setting(SITE_KEYS.whatsapp)).toBeUndefined();

    const noCity = await saveBlock(owner, "/painel/site/inicio", { cities: "" });
    expect(noCity.statusCode).toBe(400);
    expect(noCity.body).toContain("Informe ao menos uma cidade de atuação.");
    expect(await setting(SITE_KEYS.city)).toBe("Cidade Exemplo");

    const tooMany = await saveBlock(owner, "/painel/site/inicio", {
      cities: Array.from({ length: 11 }, (_, i) => `Cidade ${i}`).join("\n"),
    });
    expect(tooMany.statusCode).toBe(400);
    expect(tooMany.body).toContain("no máximo 10 cidades");

    const extra = await saveProfile(owner, { ...profile, name: "x".repeat(600) });
    expect(extra.statusCode).toBe(400);
    expect(extra.body).toContain("Confira os dados e envie de novo.");
    expect(await setting(SITE_KEYS.name)).toBe("Imobiliária Exemplo");
  });

  it("o dono envia, substitui e remove o logotipo, sem metadados", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const sent = await upload(owner, "/painel/site/logotipo", "logo.png", pngWithMetadata());
    expect(sent.statusCode).toBe(303);
    expect(sent.headers.location).toBe("/painel/site?aviso=logo-salvo");
    expect(storedFiles()).toHaveLength(1);

    const home = await app.inject({ url: "/" });
    // O cabeçalho usa a versão de 128 px de altura, em PNG (mantém a transparência).
    const first = imageUrl(home.body, "Logotipo de Imobiliária Exemplo");
    expect(first).toMatch(/^\/identidade\/[0-9a-f-]{36}-h128\.png$/);
    const file = await app.inject({ url: first as string });
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toBe("image/png");
    expect(file.headers["content-security-policy"]).toBe("default-src 'none'; sandbox");
    for (const marker of SECRET_MARKERS)
      expect(file.rawPayload.toString("latin1")).not.toContain(marker);
    // A original continua no ar, e a variante fica gravada ao lado dela.
    const original = `${(first as string).slice(0, -"-h128.png".length)}.png`;
    expect((await app.inject({ url: original })).statusCode).toBe(200);
    expect(storedFiles()).toHaveLength(2);

    const replaced = await upload(owner, "/painel/site/logotipo", "novo.webp", WEBP_LOSSY);
    expect(replaced.statusCode).toBe(303);
    const second = imageUrl(
      (await app.inject({ url: "/" })).body,
      "Logotipo de Imobiliária Exemplo",
    );
    expect(second).toMatch(/-h128\.png$/);
    expect((await app.inject({ url: first as string })).statusCode).toBe(404);
    expect((await app.inject({ url: original })).statusCode).toBe(404);
    // Trocar apaga a original antiga e as variantes dela.
    const secondUuid = (second as string).split("/").at(-1)?.slice(0, 36);
    expect(storedFiles()).toEqual([`${secondUuid}.webp`]);
    // O WebP é lido pelo decodificador WebAssembly e vira PNG.
    const webpVariant = await app.inject({ url: second as string });
    expect(webpVariant.statusCode).toBe(200);
    expect(webpVariant.headers["content-type"]).toBe("image/png");
    expect(storedFiles()).toHaveLength(2);

    const csrf = await csrfToken(app, owner, "/painel/site");
    const removed = await browse(app, owner, {
      method: "POST",
      url: "/painel/site/logotipo/remover",
      form: { _csrf: csrf },
    });
    expect(removed.headers.location).toBe("/painel/site?aviso=logo-removido");
    expect((await app.inject({ url: second as string })).statusCode).toBe(404);
    expect(storedFiles()).toHaveLength(0);
    expect((await app.inject({ url: "/" })).body).not.toContain("/identidade/");

    const again = await browse(app, owner, {
      method: "POST",
      url: "/painel/site/logotipo/remover",
      form: { _csrf: await csrfToken(app, owner, "/painel/site") },
    });
    expect(again.headers.location).toBe("/painel/site?aviso=sem-imagem");
  });

  it("as remoções de imagem pedem confirmação, com o diálogo e a página sem JavaScript", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const kinds = [
      { path: "logotipo", label: "Remover logotipo", page: "/painel/site" },
      { path: "foto", label: "Remover foto profissional", page: "/painel/site/canais" },
      { path: "capa", label: "Remover foto de capa", page: "/painel/site/inicio" },
      { path: "foto-sobre", label: "Remover foto da página Sobre", page: "/painel/site/sobre" },
    ];
    for (const kind of kinds) {
      const action = `/painel/site/${kind.path}`;
      // Sem imagem, a confirmação volta à tela com o aviso.
      const empty = await browse(app, owner, { url: `${action}/excluir` });
      expect(empty.statusCode).toBe(303);
      expect(empty.headers.location).toBe(`${kind.page}?aviso=sem-imagem`);

      expect((await upload(owner, action, "imagem.jpg", JPEG)).statusCode).toBe(303);
      const files = storedFiles().length;
      const screen = (await browse(app, owner, { url: kind.page })).body;
      // O botão abre o <dialog> de assets/confirmar.js; sem ele, leva à página de confirmação.
      expect(screen).toContain(`href="${action}/excluir"`);
      expect(screen).toContain(`data-confirm="${kind.label}?"`);
      expect(screen).toContain(`data-confirm-action="${action}/remover"`);
      expect(screen).toContain('data-confirm-label="Remover"');
      expect(screen).not.toContain(`<form method="post" action="${action}/remover"`);
      expect(screen).toMatch(/<script src="\/assets\/confirmar\.js(\?v=[0-9a-f]{12})?" defer>/);

      const confirm = await browse(app, owner, { url: `${action}/excluir` });
      expect(confirm.statusCode).toBe(200);
      expect(confirm.body).toContain(`<h1 id="confirmar">${kind.label}?</h1>`);
      expect(confirm.body).toContain(`<a class="btn btn-secondary" href="${kind.page}">`);
      expect(confirm.body).toContain(`<form method="post" action="${action}/remover">`);
      // Abrir a confirmação não apaga nada.
      expect(storedFiles()).toHaveLength(files);

      const removed = await browse(app, owner, {
        method: "POST",
        url: `${action}/remover`,
        form: { _csrf: await csrfToken(app, owner, "/painel/site") },
      });
      expect(removed.statusCode).toBe(303);
    }
    expect(storedFiles()).toHaveLength(0);

    const assistant = await loginWithLink(app, mailer, users.assistant.email);
    expect(
      (await browse(app, assistant, { url: "/painel/site/logotipo/excluir" })).statusCode,
    ).toBe(403);
  });

  it("a chamada da home é opcional e tem limite de tamanho", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const home = await app.inject({ url: "/" });
    expect(home.body).toContain("<h1>Imóveis à venda e para alugar em Cidade Exemplo</h1>");

    await saveProfile(owner, { ...profile, tagline: "  Sua casa   perto do mar  " });
    expect(await setting(SITE_KEYS.tagline)).toBe("Sua casa perto do mar");
    expect((await app.inject({ url: "/" })).body).toContain("<h1>Sua casa perto do mar</h1>");

    const long = await saveProfile(owner, { ...profile, tagline: "x".repeat(161) });
    expect(long.statusCode).toBe(400);
    expect(long.body).toContain("A chamada pode ter até 160 caracteres.");

    await saveProfile(owner, { ...profile, tagline: "" });
    expect(await setting(SITE_KEYS.tagline)).toBeUndefined();
  });

  it("a foto de capa tem variantes e sai com as variantes ao ser removida", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const sent = await upload(owner, "/painel/site/capa", "capa.jpg", JPEG);
    expect(sent.headers.location).toBe("/painel/site/inicio?aviso=capa-salva");
    const stored = JSON.parse(String(await setting(SITE_KEYS.cover))) as { key: string };
    const uuid = stored.key.slice(0, 36);
    const variant = await app.inject({ url: `/identidade/${uuid}-480.jpg` });
    expect(variant.statusCode).toBe(200);
    expect(variant.headers["content-type"]).toBe("image/jpeg");
    // A capa não tem as variantes do logotipo.
    expect((await app.inject({ url: `/identidade/${uuid}-h128.jpg` })).statusCode).toBe(404);
    expect(storedFiles()).toHaveLength(2);

    const csrf = await csrfToken(app, owner, "/painel/site");
    const removed = await browse(app, owner, {
      method: "POST",
      url: "/painel/site/capa/remover",
      form: { _csrf: csrf },
    });
    expect(removed.headers.location).toBe("/painel/site/inicio?aviso=capa-removida");
    expect(storedFiles()).toHaveLength(0);
  });

  it("a foto profissional aparece no contato do site", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const sent = await upload(owner, "/painel/site/foto", "eu.jpg", JPEG);
    expect(sent.statusCode).toBe(303);
    expect(sent.headers.location).toBe("/painel/site/canais?aviso=foto-salva");
    const home = await app.inject({ url: "/" });
    const url = imageUrl(home.body, "Foto de Imobiliária Exemplo");
    // Foto quadrada de 400 px, com a de 800 px para telas densas.
    expect(url).toMatch(/-400\.jpg$/);
    expect((await app.inject({ url: url as string })).headers["content-type"]).toBe("image/jpeg");
  });

  it("recusa SVG, arquivo vazio e envio sem arquivo, sem gravar nada", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const svg = await upload(owner, "/painel/site/logotipo", "logo.svg", SVG);
    expect(svg.statusCode).toBe(400);
    expect(svg.body).toContain("SVG e outros formatos não são aceitos");
    const surplus = await upload(
      owner,
      "/painel/site/logotipo",
      "sobra.png",
      patternPng({ width: 40, height: 30, colorType: 6, depth: 8, interlaced: true }, 1),
    );
    expect(surplus.statusCode).toBe(400);
    expect(surplus.body).toContain("O arquivo está corrompido ou incompleto.");
    const empty = await upload(owner, "/painel/site/foto", "vazio.jpg", Buffer.alloc(0));
    expect(empty.statusCode).toBe(400);
    const csrf = await csrfToken(app, owner, "/painel/site");
    const none = multipart({ _csrf: csrf }, []);
    const missing = await app.inject({
      method: "POST",
      url: "/painel/site/foto",
      headers: { cookie: owner.header(), "content-type": none.contentType },
      payload: none.payload,
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.body).toContain("Escolha uma imagem.");
    expect(storedFiles()).toHaveLength(0);
    expect(await setting(SITE_KEYS.logo)).toBeUndefined();
    expect(await setting(SITE_KEYS.portrait)).toBeUndefined();
  });

  it("recusa arquivo acima do limite com a página e a mensagem", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const big = Buffer.concat([JPEG, Buffer.alloc(11 * 1024 * 1024)]);
    const response = await upload(owner, "/painel/site/logotipo", "grande.jpg", big);
    expect(response.statusCode).toBe(413);
    expect(response.body).toContain("passa de 10 MB");
    expect(storedFiles()).toHaveLength(0);
  });

  it("não serve arquivo que não seja o logotipo ou a foto atuais", async () => {
    const response = await app.inject({
      url: "/identidade/00000000-0000-4000-8000-000000000000.jpg",
    });
    expect(response.statusCode).toBe(404);
    expect((await app.inject({ url: "/identidade/..%2F.env" })).statusCode).toBe(400);
  });
});
