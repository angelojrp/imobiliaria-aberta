import { createHmac, hkdfSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptSecret } from "../src/auth/email-settings.js";
import { loadConfig } from "../src/config.js";
import { checkFormStamp } from "../src/contacts/form-guard.js";
import { verifyLinkToken } from "../src/contacts/link-token.js";
import type { Database } from "../src/db/client.js";
import { PROJECT_LINK_PREFIXES } from "../src/news/trust.js";
import { EXPORT_FORMAT } from "../src/portability/format.js";
import { createPortalKeys } from "../src/portals/keys.js";
import { DEFAULT_REPOSITORY } from "../wizard/app.js";
import { AUTO_STORAGE_KEY, STORAGE_KEY } from "../wizard/lib/progress.js";
import { zipUrl } from "../wizard/lib/releases.js";

/**
 * Troca do nome do projeto (#220, ADR-015 §1): os endereços mudaram, mas os
 * identificadores gravados em dados ou usados em criptografia continuam com o
 * nome antigo. Os valores fixos abaixo foram calculados com os parâmetros da
 * 0.4.0: se um teste falhar, um site já instalado perde dados ou links.
 */
const SECRET = "segredo-ficticio-de-teste-com-32-caracteres";
const ID = "00000000-0000-4000-8000-000000000001";

describe("dados de sites instalados antes da troca do nome", () => {
  it("lê a senha SMTP já cifrada", () => {
    const stored = "v1.BwcHBwcHBwcHBwcH.VhB75rvjiTa7NW8GuoykFA.VNh-COIezi4bUKNzSTc";
    expect(decryptSecret(stored, SECRET)).toBe("senha-ficticia");
  });

  it("aceita os links por e-mail já enviados", () => {
    const token = "2iIxM4O4-O0FdQmDpV9AHJS01IfoGrOO-j9MoJD77Fs";
    expect(verifyLinkToken(SECRET, "contact-erase", ID, token)).toBe(true);
  });

  it("aceita o formulário aberto antes da atualização", () => {
    const stamp = "1796655600000.O65senJ5CcZvD4-7E5zrnC-zTeBf4sZ5ejFa8BiaBZ4";
    expect(checkFormStamp(SECRET, stamp, new Date(1796655600000 + 60_000))).toBe(true);
  });

  it("mantém o endereço do feed dos portais", async () => {
    const db = { transaction: async () => undefined } as unknown as Database;
    const feed = await createPortalKeys(SECRET, "https://site.exemplo.test").rotate(db, ID);
    const derived = Buffer.from(
      hkdfSync("sha256", SECRET, "open-real-estate", "portal-feed-key", 32),
    );
    expect(new URL(feed.url).searchParams.get("chave")).toBe(
      createHmac("sha256", derived).update(feed.id).digest("base64url"),
    );
  });

  it("mantém o formato da exportação, o progresso do instalador e o nome do ZIP", () => {
    expect(EXPORT_FORMAT).toBe("open-real-estate/site-export");
    expect(STORAGE_KEY).toBe("open-real-estate:wizard:v1");
    expect(AUTO_STORAGE_KEY).toBe("open-real-estate:wizard:auto:v1");
    expect(zipUrl("dono/projeto", "v1.2.3")).toMatch(/\/open-real-estate-v1\.2\.3\.zip$/);
  });
});

describe("nome e endereços padrão", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("usam o nome e o repositório novos", () => {
    // O env-schema também lê o process.env: um .env local não pode esconder o padrão.
    for (const name of ["SITE_NAME", "UPDATE_CHECK_URL", "UPDATE_WIZARD_URL"]) {
      vi.stubEnv(name, undefined);
    }
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: "mysql://u:p@db.exemplo.test/site",
      BASE_URL: "https://site.exemplo.test",
      AUTH_SECRET: SECRET,
    });
    expect(config.SITE_NAME).toBe("Imobiliária Aberta");
    expect(DEFAULT_REPOSITORY).toBe("angelojrp/imobiliaria-aberta");
    expect(config.UPDATE_CHECK_URL).toBe(
      "https://api.github.com/repos/angelojrp/imobiliaria-aberta/releases?per_page=20",
    );
    expect(config.UPDATE_WIZARD_URL).toBe("https://angelojrp.github.io/imobiliaria-aberta/wizard/");
    expect(PROJECT_LINK_PREFIXES).toEqual([
      "https://github.com/angelojrp/imobiliaria-aberta/",
      "https://angelojrp.github.io/imobiliaria-aberta/",
    ]);
  });
});
