import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { appSettings } from "../src/db/schema.js";
import { identityRows, parseSiteProfile, SITE_KEYS } from "../src/site/settings.js";
import {
  browse,
  type CookieJar,
  csrfToken,
  loginWithLink,
  type SeededUsers,
  seedUsers,
} from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

const base = {
  name: "Imobiliária Exemplo",
  color: "#1f5f8b",
  cities: "Cidade Exemplo",
  whatsapp: "",
  instagram: "",
  facebook: "",
  youtube: "",
};

describe("validação dos contatos", () => {
  it("aceita e normaliza e-mail, telefone, endereço e horário", () => {
    const result = parseSiteProfile({
      ...base,
      email: " Contato@Imobiliaria.EXAMPLE ",
      phone: "(73) 3288-0000",
      address: "  Rua Exemplo,   100 · Centro ",
      hours: "Segunda a sexta, 9h às 18h\r\n\r\nSábado, 9h às 13h\nDomingo\nFeriados",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.profile.email).toBe("Contato@imobiliaria.example");
    expect(result.profile.phone).toBe("557332880000");
    expect(result.profile.address).toBe("Rua Exemplo, 100 · Centro");
    // Até 3 linhas, sem linhas vazias.
    expect(result.profile.hours).toBe("Segunda a sexta, 9h às 18h\nSábado, 9h às 13h\nDomingo");
  });

  it("recusa e-mail, telefone e tamanhos inválidos", () => {
    const result = parseSiteProfile({
      ...base,
      email: "contato@<script>",
      phone: "123",
      address: "x".repeat(201),
      hours: "y".repeat(201),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual(["address", "email", "hours", "phone"]);
    }
  });
});

describe("página Contato", async () => {
  const { app, db, mailer } = await createTestApp();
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

  async function save(jar: CookieJar, values: Record<string, string>) {
    const csrf = await csrfToken(app, jar, "/painel/site");
    return browse(app, jar, {
      method: "POST",
      url: "/painel/site",
      form: { _csrf: csrf, ...base, ...values },
    });
  }

  async function setting(key: string) {
    const [row] = await db.select().from(appSettings).where(eq(appSettings.key, key));
    return row?.value;
  }

  it("sem nenhum meio de contato, responde 404 e não aparece no menu", async () => {
    expect((await app.inject({ url: "/contato" })).statusCode).toBe(404);
    expect((await app.inject({ url: "/" })).body).not.toContain('href="/contato"');
  });

  it("mostra os contatos com escape, sem formulário e sem mapa de terceiros", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const saved = await save(owner, {
      whatsapp: "(73) 99999-0000",
      email: "contato@imobiliaria.example",
      phone: "(73) 3288-0000",
      address: "Rua <Exemplo>, 100 & Centro",
      hours: "Segunda a sexta, 9h às 18h\nSábado, 9h às 13h",
    });
    expect(saved.statusCode).toBe(303);
    expect(await setting(SITE_KEYS.phone)).toBe("557332880000");

    const page = await app.inject({ url: "/contato" });
    expect(page.statusCode).toBe(200);
    const body = page.body;
    expect(body).toContain('href="https://wa.me/5573999990000"');
    expect(body).toContain('href="tel:+557332880000"');
    expect(body).toContain('href="mailto:contato@imobiliaria.example"');
    expect(body).toContain("Rua &lt;Exemplo>, 100 &amp; Centro");
    expect(body).toContain('href="geo:0,0?q=Rua%20%3CExemplo%3E%2C%20100%20%26%20Centro"');
    expect(body).toContain(
      'href="https://www.openstreetmap.org/search?query=Rua%20%3CExemplo%3E%2C%20100%20%26%20Centro"',
    );
    expect(body).toContain("Segunda a sexta, 9h às 18h\nSábado, 9h às 13h");
    // Nenhum dado de visitante é coletado: a página não tem formulário nem iframe.
    expect(body).not.toMatch(/<form|<iframe/);
    expect((await app.inject({ url: "/" })).body).toContain('<a href="/contato">Contato</a>');
  });

  it("um só meio de contato basta para a página existir", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    await save(owner, { email: "contato@imobiliaria.example" });
    const page = await app.inject({ url: "/contato" });
    expect(page.statusCode).toBe(200);
    expect(page.body).not.toContain("wa.me");
  });

  it("recusa dados inválidos no painel e mantém o digitado", async () => {
    const owner = await loginWithLink(app, mailer, users.owner.email);
    const response = await save(owner, { email: "sem-arroba", phone: "12" });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("Informe um e-mail válido");
    expect(response.body).toContain("Informe o telefone com DDD");
    expect(response.body).toContain('value="sem-arroba"');
    expect(await setting(SITE_KEYS.email)).toBeUndefined();
  });
});
