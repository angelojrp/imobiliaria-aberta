import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings } from "../src/db/schema.js";
import { identityRows } from "../src/site/settings.js";
import { browse, csrfToken, loginWithLink, type SeededUsers, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

describe("aparência do site", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetAuthData(db);
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#e3b23c" }),
      );
  });

  const profile = {
    name: "Imobiliária Exemplo",
    color: "#e3b23c",
    cities: "Cidade Exemplo",
    whatsapp: "",
    instagram: "",
    facebook: "",
    youtube: "",
  };

  async function choose(appearance: string) {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const csrf = await csrfToken(app, owner, "/painel/site");
    return browse(app, owner, {
      method: "POST",
      url: "/painel/site",
      form: { _csrf: csrf, ...profile, appearance },
    });
  }

  it("é automática por padrão: o site segue o aparelho", async () => {
    const home = await app.inject({ url: "/" });
    expect(home.body).toContain('<html lang="pt-BR">');
    // O painel e o instalador continuam claros.
    const login = await app.inject({ url: "/entrar" });
    expect(login.body).toContain('<html lang="pt-BR" data-aparencia="clara">');
  });

  it.each(["clara", "escura"])("o dono fixa a aparência %s", async (appearance) => {
    expect((await choose(appearance)).statusCode).toBe(303);
    const home = await app.inject({ url: "/" });
    expect(home.body).toContain(`<html lang="pt-BR" data-aparencia="${appearance}">`);
    // Voltar para automática tira o atributo.
    await choose("auto");
    expect((await app.inject({ url: "/" })).body).toContain('<html lang="pt-BR">');
  });

  it("recusa um valor fora da lista", async () => {
    const response = await choose("neon");
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Escolha uma das aparências da lista.");
  });

  it("o CSS base aplica os neutros escuros no modo automático e no forçado", async () => {
    const css = (await app.inject({ url: "/assets/site.css" })).body;
    expect(css).toContain(':root[data-aparencia="escura"] {');
    expect(css).toContain(
      '@media (prefers-color-scheme: dark) {\n  :root:not([data-aparencia="clara"]) {',
    );
    // O tema traz as variantes escuras da cor.
    const theme = (await app.inject({ url: "/tema.css" })).body;
    expect(theme).toMatch(/--brand-ink-d:#[0-9a-f]{6}/);
    expect(theme).toMatch(/--brand-soft-d:#[0-9a-f]{6}/);
  });
});
