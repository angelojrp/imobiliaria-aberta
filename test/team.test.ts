import { existsSync, readdirSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings, teamMembers } from "../src/db/schema.js";
import { identityRows } from "../src/site/settings.js";
import { listTeam, memberInitials, parseMember } from "../src/site/team.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import { gradientJpeg } from "./fixtures/bitmaps.js";
import { jpegWithMetadata, patternPng, SECRET_MARKERS } from "./fixtures/images.js";
import { multipart } from "./fixtures/multipart.js";
import { createTestApp, resetAuthData } from "./helpers.js";

const person = (name: string, extra: Record<string, string> = {}) => ({
  name,
  role: "Locação residencial",
  creci: "00001-F",
  whatsapp: "(73) 99999-0001",
  instagram: "",
  isPublic: "1",
  ...extra,
});

describe("validação da equipe", () => {
  it("exige nome e WhatsApp e confere o resto", () => {
    expect(parseMember(person("  Ana   Exemplo "))).toEqual({
      ok: true,
      member: {
        name: "Ana Exemplo",
        role: "Locação residencial",
        creci: "00001-F",
        whatsapp: "5573999990001",
        instagram: null,
        isPublic: true,
      },
    });
    const bad = parseMember({
      name: "",
      role: "x".repeat(81),
      creci: "<b>",
      whatsapp: "123",
      instagram: "javascript:alert(1)",
      isPublic: "",
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(Object.keys(bad.errors).sort()).toEqual([
        "creci",
        "instagram",
        "name",
        "role",
        "whatsapp",
      ]);
    }
  });
});

describe("iniciais de quem não tem foto", () => {
  it.each([
    ["Ana", "A"],
    ["ana exemplo", "AE"],
    ["  Ana   Beatriz   Exemplo ", "AE"],
    ["Érica Álvares", "ÉÁ"],
    ["E\u0301rica", "É"],
    ["Maria de Souza", "MS"],
    ["João da", "J"],
    ["Carlos DOS Santos e Silva", "CS"],
    ["Bruno - Exemplo (Locação)", "BL"],
    ["Ana <Exemplo>", "AE"],
  ])("%s vira %s", (name, initials) => {
    expect(memberInitials(name)).toBe(initials);
  });
});

describe("equipe no painel e no site", async () => {
  const { app, db, mailer, config } = await createTestApp();
  const mediaDir = config.MEDIA_DIR;
  let users: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetAuthData(db);
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
  });

  const stored = () => (existsSync(mediaDir) ? readdirSync(mediaDir) : []);

  async function post(jar: CookieJar, url: string, form: Record<string, string> = {}) {
    const csrf = await csrfToken(app, jar, "/painel/seguranca");
    return browse(app, jar, { method: "POST", url, form: { _csrf: csrf, ...form } });
  }

  async function addPerson(jar: CookieJar, name: string, extra: Record<string, string> = {}) {
    const response = await post(jar, "/painel/site/equipe", person(name, extra));
    expect(response.statusCode).toBe(303);
    const team = await listTeam(db);
    return team[team.length - 1]?.id as string;
  }

  it("só o dono gerencia a equipe", async () => {
    const assistant = await loginWithLink(app, mailer, users.assistant.email);
    expect((await browse(app, assistant, { url: "/painel/site/equipe" })).statusCode).toBe(403);
    expect((await post(assistant, "/painel/site/equipe", person("Ana"))).statusCode).toBe(403);
    expect(await listTeam(db)).toHaveLength(0);
    const anonymous = await app.inject({ url: "/painel/site/equipe" });
    expect(anonymous.statusCode).not.toBe(200);
  });

  it("não salva uma edição fora do formulário nem diz que salvou", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const id = await addPerson(owner, "Ana Exemplo");
    const response = await post(owner, `/painel/site/equipe/${id}`, person("x".repeat(501)));
    expect(response.statusCode).toBe(400);
    expect(response.headers.location).toBeUndefined();
    expect(response.body).toContain("Nada foi salvo. Confira os dados e envie de novo.");
    const [member] = await listTeam(db);
    expect(member?.name).toBe("Ana Exemplo");
  });

  it("recusa dados inválidos e mantém o digitado", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const response = await post(owner, "/painel/site/equipe", person("Ana", { whatsapp: "12" }));
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Informe o WhatsApp com DDD");
    expect(response.body).toContain('value="Ana"');
    expect(await listTeam(db)).toHaveLength(0);
  });

  it("com 1 pessoa, o cartão dela fica na home; com 2, a página /equipe entra no menu", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    expect((await app.inject({ url: "/equipe" })).statusCode).toBe(404);

    await addPerson(owner, "Ana <Exemplo>");
    let home = (await app.inject({ url: "/" })).body;
    expect(home).toContain("Ana &lt;Exemplo>");
    expect(home).toContain('href="https://wa.me/5573999990001"');
    expect(home).not.toContain('href="/equipe"');
    expect((await app.inject({ url: "/equipe" })).statusCode).toBe(404);

    const bruno = await addPerson(owner, "Bruno Exemplo", {
      whatsapp: "(73) 99999-0002",
      instagram: "instagram.com/bruno.exemplo",
    });
    home = (await app.inject({ url: "/" })).body;
    expect(home).toContain('<a href="/equipe">Equipe</a>');

    const page = await app.inject({ url: "/equipe" });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('aria-label="Conversar com Bruno Exemplo no WhatsApp"');
    expect(page.body).toContain('href="https://wa.me/5573999990002"');
    expect(page.body).toContain('href="https://instagram.com/bruno.exemplo"');
    expect(page.body.indexOf("Ana &lt;Exemplo>")).toBeLessThan(page.body.indexOf("Bruno Exemplo"));

    // Subir muda a ordem na página.
    expect((await post(owner, `/painel/site/equipe/${bruno}/subir`)).statusCode).toBe(303);
    const reordered = (await app.inject({ url: "/equipe" })).body;
    expect(reordered.indexOf("Bruno Exemplo")).toBeLessThan(reordered.indexOf("Ana &lt;Exemplo>"));

    // Ocultar uma pessoa tira a página do menu.
    await post(owner, `/painel/site/equipe/${bruno}`, person("Bruno Exemplo", { isPublic: "" }));
    expect((await app.inject({ url: "/equipe" })).statusCode).toBe(404);
    expect((await app.inject({ url: "/" })).body).not.toContain('href="/equipe"');
  });

  it("sem foto, mostra as iniciais, fora do leitor de tela; com foto, a imagem", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const id = await addPerson(owner, "Carla de Exemplo");
    const initials = /class="member-nophoto"><svg[^>]*aria-hidden="true">.*?>\s*CE\s*<\/text>/s;
    expect((await app.inject({ url: "/" })).body).toMatch(initials);
    expect((await browse(app, owner, { url: "/painel/site/equipe" })).body).toMatch(initials);

    const csrf = await csrfToken(app, owner, "/painel/seguranca");
    const body = multipart({ _csrf: csrf }, [
      { field: "imagem", filename: "c.jpg", data: gradientJpeg(600, 600) },
    ]);
    await app.inject({
      method: "POST",
      url: `/painel/site/equipe/${id}/foto`,
      headers: { cookie: owner.header(), "content-type": body.contentType },
      payload: body.payload,
    });
    const home = (await app.inject({ url: "/" })).body;
    expect(home).toContain('alt="Foto de Carla de Exemplo"');
    expect(home).not.toContain("member-nophoto");
    // Os testes seguintes contam os arquivos guardados.
    await post(owner, `/painel/site/equipe/${id}/foto/remover`);
  });

  it("no Contato, o bloco da equipe some quando só repete o WhatsApp do site", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    await db.insert(appSettings).values({ key: "site.whatsapp", value: "5573999990001" });
    const contact = async () => (await app.inject({ url: "/contato" })).body;
    const block = "Prefere alguém da equipe?";

    const ana = await addPerson(owner, "Ana Exemplo");
    expect(await contact()).not.toContain(block);

    // Uma pessoa com outro WhatsApp continua.
    await post(
      owner,
      `/painel/site/equipe/${ana}`,
      person("Ana Exemplo", { whatsapp: "(73) 99999-0009" }),
    );
    expect(await contact()).toContain(block);

    await post(owner, `/painel/site/equipe/${ana}`, person("Ana Exemplo"));
    await addPerson(owner, "Bruno Exemplo");
    expect(await contact()).toContain(block);
  });

  it("excluir pede confirmação e apaga a foto com as variantes", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const id = await addPerson(owner, "Carla Exemplo");

    const csrf = await csrfToken(app, owner, "/painel/seguranca");
    const body = multipart({ _csrf: csrf }, [
      { field: "imagem", filename: "carla.jpg", data: jpegWithMetadata(gradientJpeg(600, 600), 1) },
    ]);
    const sent = await app.inject({
      method: "POST",
      url: `/painel/site/equipe/${id}/foto`,
      headers: { cookie: owner.header(), "content-type": body.contentType },
      payload: body.payload,
    });
    expect(sent.statusCode).toBe(303);
    const [member] = await db.select().from(teamMembers);
    const uuid = String(member?.photoKey).slice(0, 36);
    const photo = await app.inject({ url: `/equipe/fotos/${uuid}-400.jpg` });
    expect(photo.statusCode).toBe(200);
    for (const marker of SECRET_MARKERS) {
      expect(photo.rawPayload.toString("latin1")).not.toContain(marker);
    }
    expect(stored()).toHaveLength(2);

    // A confirmação vem antes; sem o POST, nada é apagado.
    const confirm = await browse(app, owner, { url: `/painel/site/equipe/${id}/excluir` });
    expect(confirm.statusCode).toBe(200);
    expect(confirm.body).toContain("Excluir Carla Exemplo da equipe?");
    expect(await listTeam(db)).toHaveLength(1);

    const removed = await post(owner, `/painel/site/equipe/${id}/remover`);
    expect(removed.headers.location).toBe("/painel/site/equipe?aviso=pessoa-excluida");
    expect(await listTeam(db)).toHaveLength(0);
    expect(stored()).toHaveLength(0);
  });

  it("remover a foto pede confirmação, com o diálogo e a página sem JavaScript", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const id = await addPerson(owner, "Carla Exemplo");
    const base = `/painel/site/equipe/${id}`;
    // Sem foto, a confirmação volta à tela com o aviso.
    expect((await browse(app, owner, { url: `${base}/foto/excluir` })).headers.location).toBe(
      `${base}?aviso=sem-foto`,
    );

    const before = stored().length;
    const csrf = await csrfToken(app, owner, "/painel/seguranca");
    const surplus = multipart({ _csrf: csrf }, [
      {
        field: "imagem",
        filename: "sobra.png",
        data: patternPng({ width: 40, height: 30, colorType: 6, depth: 8, interlaced: true }, 1),
      },
    ]);
    const refused = await app.inject({
      method: "POST",
      url: `${base}/foto`,
      headers: { cookie: owner.header(), "content-type": surplus.contentType },
      payload: surplus.payload,
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.body).toContain("O arquivo está corrompido ou incompleto.");
    expect(stored()).toHaveLength(before);

    const body = multipart({ _csrf: csrf }, [
      { field: "imagem", filename: "carla.jpg", data: gradientJpeg(600, 600) },
    ]);
    const sent = await app.inject({
      method: "POST",
      url: `${base}/foto`,
      headers: { cookie: owner.header(), "content-type": body.contentType },
      payload: body.payload,
    });
    expect(sent.statusCode).toBe(303);
    expect(stored()).toHaveLength(before + 1);

    const screen = (await browse(app, owner, { url: base })).body;
    expect(screen).toContain(`href="${base}/foto/excluir"`);
    expect(screen).toContain('data-confirm="Remover a foto de Carla Exemplo?"');
    // O diálogo diz a mesma consequência da página sem JavaScript (#274).
    const consequence = "A foto sai do site e é apagada. Não dá para desfazer.";
    expect(screen).toContain(`data-confirm-text="${consequence}"`);
    const confirmation = await browse(app, owner, { url: `${base}/foto/excluir` });
    expect(confirmation.body).toContain(consequence);
    expect(screen).toContain(`data-confirm-action="${base}/foto/remover"`);
    expect(screen).not.toContain(`<form method="post" action="${base}/foto/remover"`);

    const confirm = await browse(app, owner, { url: `${base}/foto/excluir` });
    expect(confirm.statusCode).toBe(200);
    expect(confirm.body).toContain('<h1 id="confirmar">Remover a foto de Carla Exemplo?</h1>');
    expect(confirm.body).toContain(`<a class="btn btn-secondary" href="${base}">`);
    expect(confirm.body).toContain(`<form method="post" action="${base}/foto/remover">`);
    expect(stored()).toHaveLength(before + 1);

    const assistant = await loginWithLink(app, mailer, users.assistant.email);
    expect((await browse(app, assistant, { url: `${base}/foto/excluir` })).statusCode).toBe(403);

    const removed = await post(owner, `${base}/foto/remover`);
    expect(removed.headers.location).toBe(`${base}?aviso=foto-removida`);
    expect(stored()).toHaveLength(before);
  });

  it("não serve no site a foto de quem está oculto", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const id = await addPerson(owner, "Davi Exemplo", { isPublic: "" });
    const csrf = await csrfToken(app, owner, "/painel/seguranca");
    const body = multipart({ _csrf: csrf }, [
      { field: "imagem", filename: "d.jpg", data: gradientJpeg(300, 300) },
    ]);
    await app.inject({
      method: "POST",
      url: `/painel/site/equipe/${id}/foto`,
      headers: { cookie: owner.header(), "content-type": body.contentType },
      payload: body.payload,
    });
    const [member] = await db.select().from(teamMembers);
    const key = String(member?.photoKey);
    expect((await app.inject({ url: `/equipe/fotos/${key}` })).statusCode).toBe(404);
    const panel = await browse(app, owner, { url: `/painel/site/equipe/fotos/${key}` });
    expect(panel.statusCode).toBe(200);
  });
});
