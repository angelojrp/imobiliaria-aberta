import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setAgentAccess } from "../src/agents/settings.js";
import { appSettings } from "../src/db/schema.js";
import { identityRows } from "../src/site/settings.js";
import { browse, loginWithLink, type SeededUsers, seedUsers } from "./auth-helpers.js";
import { createTestApp, resetAuthData } from "./helpers.js";

/** Siglas, formatos e nomes que o corretor não entende (#529). */
const JARGON = [/\bMCP\b/, /\bSMTP\b/, /\bVRSync\b/, /\bPNG\b/, /\bSVG\b/, /[Dd]emandas?\b/];

/**
 * Texto que a pessoa lê sem abrir nada: sem scripts, sem os blocos "Avançado"
 * fechados, sem os endereços em campo de texto e sem as marcas.
 */
function visibleText(html: string): string {
  return html
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/g, " ")
    .replace(/<details class="fold"(?![^>]*\bopen\b)[\s\S]*?<\/details>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

describe("palavras do painel (#529)", async () => {
  const { app, db, mailer } = await createTestApp();
  let users: SeededUsers;
  let owner: Awaited<ReturnType<typeof loginWithLink>>;
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetAuthData(db);
    users = await seedUsers(db);
    await db
      .insert(appSettings)
      .values(
        identityRows({ name: "Imobiliária Exemplo", city: "Cidade Exemplo", color: "#1f5f8b" }),
      );
    owner = await loginWithLink(app, mailer, users.owner.email);
  });

  const page = async (url: string) => (await browse(app, owner, { url })).body;

  it("não mostra sigla nem nome de formato nas telas do painel", async () => {
    await setAgentAccess(db, true);
    for (const url of [
      "/painel",
      "/painel/mais",
      "/painel/seguranca",
      "/painel/aplicativo",
      "/painel/demandas",
      "/painel/demandas/nova",
      "/painel/clientes",
      "/painel/selecoes",
      "/painel/modelos",
      "/painel/destinos",
      "/painel/agentes",
      "/painel/email",
      "/painel/configuracoes",
    ]) {
      const text = visibleText(await page(url));
      for (const term of JARGON) expect(text, `${url}: ${term}`).not.toMatch(term);
    }
  });

  it("passkey aparece só entre parênteses, uma vez, na entrada e em Minha conta", async () => {
    const login = (await app.inject({ url: "/entrar" })).body;
    for (const html of [login, await page("/painel/seguranca")]) {
      const text = visibleText(html);
      expect(text.match(/passkey/gi)).toHaveLength(1);
      expect(text).toContain("com a digital ou o rosto (passkey)");
    }
  });

  it("explica a diferença entre portal e marketplace", async () => {
    const text = visibleText(await page("/painel/destinos"));
    expect(text).toContain("Portal é um site de anúncios");
    expect(text).toContain("Marketplace é um site que você conecta");
    expect(text).toContain("Envia seus anúncios aos portais");
  });

  it("guarda o endereço para agentes de IA no bloco Avançado", async () => {
    await setAgentAccess(db, true);
    const html = await page("/painel/agentes");
    expect(html).toMatch(/<summary>Avançado<\/summary>[\s\S]*id="endereco-mcp"/);
  });

  it("diz para que serve o servidor de envio", async () => {
    const text = visibleText(await page("/painel/email"));
    expect(text).toContain("E-mail que o site usa para enviar mensagens");
  });
});
