import { describe, expect, it } from "vitest";
import {
  type ConventionalCommit,
  envVariables,
  mergeNotes,
  NOTES_MARKER,
  parseCommitMessage,
  parseGitInput,
  parseVersion,
  releaseSections,
} from "../scripts/release/conventional.js";
import { parseReleases } from "../src/updates/releases.js";

function commit(message: string): ConventionalCommit {
  const result = parseCommitMessage(message);
  if (!result.ok) throw new Error(result.error);
  return result.commit;
}

describe("padrão das mensagens de commit", () => {
  it("aceita tipo, escopo opcional e descrição", () => {
    expect(commit("feat: catálogo público com busca")).toEqual({
      type: "feat",
      scope: undefined,
      breaking: false,
      description: "catálogo público com busca",
    });
    expect(commit("fix(security): limita tentativas de login").scope).toBe("security");
    expect(commit('Revert "feat: busca"').type).toBe("revert");
    expect(commit("chore(main): release 0.13.0").type).toBe("chore");
  });

  it("marca mudança incompatível com ! ou com o rodapé BREAKING CHANGE", () => {
    expect(commit("feat!: troca o formato do feed").breaking).toBe(true);
    expect(commit("refactor(db)!: renomeia tabelas").breaking).toBe(true);
    expect(commit("feat: novo feed\n\nBREAKING CHANGE: o formato antigo sai.").breaking).toBe(true);
    expect(commit("feat: novo feed\n\nCorpo sem quebra.").breaking).toBe(false);
  });

  it.each([
    "Adota a licença Apache-2.0",
    "Épico #2: instalação e configuração do site",
    "feature: busca",
    "feat:sem espaço",
    "feat(Escopo): maiúscula",
    "fixup! feat: busca",
    `feat: ${"x".repeat(100)}`,
  ])("recusa %j", (message) => {
    expect(parseCommitMessage(message).ok).toBe(false);
  });

  it("lê só versões X.Y.Z, com v opcional", () => {
    expect(parseVersion("v1.2.3")).toEqual([1, 2, 3]);
    expect(parseVersion("0.10.0")).toEqual([0, 10, 0]);
    expect(parseVersion("1.2.3-rc.1")).toBeNull();
    expect(parseVersion("01.2.3")).toBeNull();
  });
});

describe("seções das notas da release", () => {
  const base = {
    previousTag: "v0.3.2",
    migrations: [] as string[],
    configAdded: [] as string[],
    configRemoved: [] as string[],
  };

  it("separa segurança, migrações e configuração", () => {
    const sections = releaseSections({
      ...base,
      commits: [
        commit("feat: busca por bairro"),
        commit("fix(security): escapa o nome do site no título"),
        commit("feat(config): limite de fotos por anúncio"),
        commit("refactor(db)!: renomeia a tabela de fotos"),
        commit("docs: atualiza o roteiro"),
      ],
      migrations: ["drizzle/0007_bairros.sql"],
      configAdded: ["MAX_PHOTOS"],
      configRemoved: ["OLD_FLAG"],
    });
    const headings = [...sections.matchAll(/^### (.+)$/gm)].map((match) => match[1]);
    expect(headings).toEqual(["Segurança", "Migrações", "Configuração"]);
    expect(sections.startsWith(NOTES_MARKER)).toBe(true);
    expect(sections).toContain("- Escapa o nome do site no título.");
    expect(sections).toContain("- **Incompatível:** Renomeia a tabela de fotos.");
    expect(sections).toContain("- `drizzle/0007_bairros.sql`.");
    expect(sections).toContain("- Limite de fotos por anúncio.");
    expect(sections).toContain("- Variável nova: `MAX_PHOTOS`.");
    expect(sections).toContain("- Variável removida: `OLD_FLAG`.");
    expect(sections).not.toContain("bairro.");
    expect(sections).not.toContain("Atualiza o roteiro");
  });

  it("sem segurança, migração nem configuração, não acrescenta nada", () => {
    expect(
      releaseSections({ ...base, commits: [commit("feat: busca"), commit("fix: erro")] }),
    ).toBe("");
  });

  it("na primeira versão, não lista migrações nem variáveis", () => {
    const sections = releaseSections({
      ...base,
      previousTag: undefined,
      commits: [commit("feat: catálogo")],
      migrations: ["drizzle/0000_init.sql"],
      configAdded: ["DATABASE_URL"],
    });
    expect(sections).toBe("");
  });

  it("entram depois do título da versão, e o painel reconhece a correção de segurança", () => {
    const body =
      "## [0.4.1](https://exemplo.test/compare/v0.4.0...v0.4.1) (2026-11-29)\n\n\n### Correções\n\n* **security:** escapa o título\n";
    const sections = releaseSections({
      ...base,
      commits: [commit("fix(security): escapa o título")],
    });
    const notes = mergeNotes(body, sections);
    expect(notes.split("\n")[0]).toBe(body.split("\n")[0]);
    expect(notes.indexOf("### Segurança")).toBeLessThan(notes.indexOf("### Correções"));
    expect(notes).toContain("* **security:** escapa o título");
    // Num re-run do job, as seções não se repetem.
    expect(mergeNotes(notes, sections)).toBe(notes);

    const [release] = parseReleases([
      {
        tag_name: "v0.4.1",
        html_url: "https://versoes.exemplo.test/releases/tag/v0.4.1",
        draft: false,
        prerelease: false,
        body: notes,
      },
    ]);
    expect(release).toMatchObject({ version: "0.4.1", security: true });
  });

  it("notas sem título de versão recebem as seções no início; sem seções, ficam iguais", () => {
    expect(mergeNotes("* item\n", "SECOES\n")).toBe("SECOES\n\n* item\n");
    expect(mergeNotes("## [0.1.0]\n\n* item", "")).toBe("## [0.1.0]\n\n* item\n");
  });

  it("lê as variáveis do .env.example, inclusive as comentadas", () => {
    const names = envVariables("# Comentário\nPORT=3000\n# SMTP_HOST=smtp.exemplo.com.br\nx=1\n");
    expect([...names]).toEqual(["PORT", "SMTP_HOST"]);
  });
});

describe("dados do git", () => {
  it("lê tag, commits, arquivos e o .env.example anterior", () => {
    const raw = [
      "tag\x1fv0.3.2",
      "\ncommit\x1fabc1234\x1ffeat: busca\n\nCorpo.\n",
      "file\x1fA\x1fdrizzle/0007_bairros.sql",
      "env\x1fPORT=3000\n",
      "",
    ].join("\x1e");
    expect(parseGitInput(raw)).toEqual({
      previousTag: "v0.3.2",
      commits: [{ hash: "abc1234", message: "feat: busca\n\nCorpo." }],
      files: [["A", "drizzle/0007_bairros.sql"]],
      previousEnv: "PORT=3000\n",
    });
    expect(parseGitInput("tag\x1f\x1e").previousTag).toBeUndefined();
  });
});
