import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  bumpFor,
  type ConventionalCommit,
  envVariables,
  nextVersion,
  notesProblems,
  parseCommitMessage,
  parseGitInput,
  parseVersion,
  releaseBody,
  renderNotes,
  setLockVersion,
  setTopLevelVersion,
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
});

describe("cálculo da versão", () => {
  it("usa o maior aumento pedido pelos commits", () => {
    expect(bumpFor([commit("docs: guia"), commit("test: casos")])).toBeNull();
    expect(bumpFor([commit("docs: guia"), commit("fix: erro")])).toBe("patch");
    expect(bumpFor([commit("perf: consulta")])).toBe("patch");
    expect(bumpFor([commit("fix: erro"), commit("feat: busca")])).toBe("minor");
    expect(bumpFor([commit("feat: busca"), commit("fix!: muda resposta")])).toBe("major");
  });

  it("em 0.x, uma mudança incompatível sobe o número do meio", () => {
    expect(nextVersion([0, 3, 2], "major")).toEqual([0, 4, 0]);
    expect(nextVersion([0, 3, 2], "minor")).toEqual([0, 4, 0]);
    expect(nextVersion([0, 3, 2], "patch")).toEqual([0, 3, 3]);
    expect(nextVersion([0, 0, 0], "minor")).toEqual([0, 1, 0]);
    expect(nextVersion([1, 3, 2], "major")).toEqual([2, 0, 0]);
    expect(nextVersion([1, 3, 2], "minor")).toEqual([1, 4, 0]);
  });

  it("lê só X.Y.Z, com v opcional", () => {
    expect(parseVersion("v1.2.3")).toEqual([1, 2, 3]);
    expect(parseVersion("0.10.0")).toEqual([0, 10, 0]);
    expect(parseVersion("1.2.3-rc.1")).toBeNull();
    expect(parseVersion("01.2.3")).toBeNull();
  });
});

describe("rascunho das notas", () => {
  const base = {
    version: "0.4.0",
    previousTag: "v0.3.2",
    migrations: [] as string[],
    configAdded: [] as string[],
    configRemoved: [] as string[],
    configChanged: false,
  };

  it("separa segurança, migrações, configuração, novidades e correções", () => {
    const notes = renderNotes({
      ...base,
      commits: [
        commit("feat: busca por bairro"),
        commit("fix: foto principal some ao reordenar"),
        commit("fix(security): escapa o nome do site no título"),
        commit("feat(config): limite de fotos por anúncio"),
        commit("docs: atualiza o roteiro"),
        commit("feat!: novo formato do feed"),
      ],
      migrations: ["drizzle/0007_bairros.sql"],
      configAdded: ["MAX_PHOTOS"],
      configRemoved: ["OLD_FLAG"],
      configChanged: true,
    });
    const headings = [...notes.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    expect(headings).toEqual(["Segurança", "Migrações", "Configuração", "Novidades", "Correções"]);
    expect(notes).toMatch(/^# Versão 0\.4\.0$/m);
    expect(notes).toContain("## Segurança\n\n- Escapa o nome do site no título.");
    expect(notes).toContain("- `drizzle/0007_bairros.sql`.");
    expect(notes).toContain("- Limite de fotos por anúncio.");
    expect(notes).toContain("- Variável nova: `MAX_PHOTOS`.");
    expect(notes).toContain("- Variável removida: `OLD_FLAG`.");
    expect(notes).toContain("- **Incompatível:** Novo formato do feed.");
    expect(notes).not.toContain("roteiro");
    expect(notesProblems(notes)).toEqual(["ainda há marcas REVISAR para revisar e apagar"]);
  });

  it("sem correção de segurança, não cria a seção que dispara o alerta no painel", () => {
    const notes = renderNotes({ ...base, commits: [commit("fix: erro de digitação")] });
    expect(notes).not.toContain("Segurança");
    expect(notes).not.toContain("## Migrações");
    expect(notes).not.toContain("## Configuração");
  });

  it("mostra mudança incompatível de qualquer tipo", () => {
    const notes = renderNotes({ ...base, commits: [commit("refactor!: remove a API antiga")] });
    expect(notes).toContain("## Novidades\n\n- **Incompatível:** Remove a API antiga.");
  });

  it("pede revisão da configuração quando só o config.ts mudou", () => {
    const notes = renderNotes({ ...base, commits: [commit("fix: erro")], configChanged: true });
    expect(notes).toContain("## Configuração\n\n<!-- REVISAR:");
  });

  it("na primeira versão, não lista migrações nem variáveis", () => {
    const notes = renderNotes({
      ...base,
      previousTag: undefined,
      commits: [commit("feat: catálogo")],
      migrations: ["drizzle/0000_init.sql"],
      configAdded: ["DATABASE_URL"],
    });
    expect(notes).toContain("primeira versão publicada");
    expect(notes).not.toContain("## Migrações");
    expect(notes).not.toContain("## Configuração");
  });

  it("notas revisadas viram o corpo da release, que o painel reconhece como de segurança", () => {
    const reviewed = "# Versão 0.4.1\n\n## Segurança\n\n- Corrige o escape do título.\n";
    expect(notesProblems(reviewed)).toEqual([]);
    const body = releaseBody(reviewed);
    expect(body).toBe("## Segurança\n\n- Corrige o escape do título.\n");
    const [release] = parseReleases([
      {
        tag_name: "v0.4.1",
        html_url: "https://versoes.exemplo.test/releases/tag/v0.4.1",
        draft: false,
        prerelease: false,
        body,
      },
    ]);
    expect(release).toMatchObject({ version: "0.4.1", security: true });
  });

  it("recusa notas sem seção", () => {
    expect(notesProblems("# Versão 0.4.1\n\nSem seções.\n")).toEqual(["nenhuma seção (## Título)"]);
  });
});

describe("arquivos do npm", () => {
  it("troca a versão do package.json e do package-lock.json sem reformatar", () => {
    const pkg = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    const lock = readFileSync(new URL("../package-lock.json", import.meta.url), "utf8");
    const newPkg = setTopLevelVersion(pkg, "9.8.7");
    const newLock = setLockVersion(lock, "9.8.7");
    expect(JSON.parse(newPkg).version).toBe("9.8.7");
    expect(JSON.parse(newLock).version).toBe("9.8.7");
    expect(JSON.parse(newLock).packages[""].version).toBe("9.8.7");
    // Só as linhas de versão mudam; as dependências continuam com as versões delas.
    const changed = (a: string, b: string) =>
      a.split("\n").filter((line, index) => line !== b.split("\n")[index]).length;
    expect(changed(pkg, newPkg)).toBe(1);
    expect(changed(lock, newLock)).toBe(2);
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
