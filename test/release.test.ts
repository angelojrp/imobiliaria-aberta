import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type ConventionalCommit,
  contractNotes,
  envVariables,
  LEGACY_NOTES_MARKER,
  mergeNotes,
  NOTES_MARKER,
  parseCommitMessage,
  parseGitInput,
  parseVersion,
  releaseSections,
} from "../scripts/release/conventional.js";
import {
  LINE_LENGTH,
  publishedMarks,
  releaseMarks,
  SECTION_LINES,
} from "../scripts/release/marks.js";
import type { Variable } from "../scripts/variables/catalog.js";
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

/** Variável fictícia, com a explicação completa. */
const variable = (changes: Partial<Variable>): Variable => ({
  name: "EXEMPLO",
  audience: "site",
  required: false,
  purpose: "Limita as fotos.",
  default: "30",
  values: "um número",
  example: "10",
  without: "Vale o padrão.",
  ...changes,
});

describe("seções das notas da release", () => {
  const base = {
    previousTag: "v0.3.2",
    migrations: [] as string[],
    configAdded: [] as Variable[],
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
      configAdded: [variable({ name: "MAX_PHOTOS" })],
      configRemoved: ["OLD_FLAG"],
    });
    const headings = [...sections.matchAll(/^### (.+)$/gm)].map((match) => match[1]);
    expect(headings).toEqual(["Segurança", "Migrações", "Configuração"]);
    expect(sections.startsWith(NOTES_MARKER)).toBe(true);
    expect(sections).toContain("- Escapa o nome do site no título.");
    expect(sections).toContain("- **Incompatível:** Renomeia a tabela de fotos.");
    expect(sections).toContain("- `drizzle/0007_bairros.sql`.");
    expect(sections).toContain("- Limite de fotos por anúncio.");
    // A explicação do catálogo vai na mesma linha (#435).
    expect(sections).toContain(
      "- Variável nova: `MAX_PHOTOS` (opcional, não precisa criar). Limita as fotos. Valores aceitos: um número. Padrão: `30`. Exemplo: `10`. Sem ela: vale o padrão.",
    );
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
      configAdded: [variable({ name: "DATABASE_URL", required: true })],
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

  it("reconhece a marca das releases anteriores à troca do nome (#327)", () => {
    expect(NOTES_MARKER).toBe("<!-- imobiliaria-aberta:notas -->");
    const old = `## [0.6.0]\n\n${LEGACY_NOTES_MARKER}\n### Migrações\n\n- x\n`;
    expect(mergeNotes(old, "SECOES\n")).toBe(old);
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

describe("contrato dos temas nas notas da versão", () => {
  const contract = (version: number, variables: string[], classes: string[]) =>
    JSON.stringify({
      version,
      variables: variables.map((name) => ({ name })),
      classes: classes.map((name) => ({ name })),
    });
  const first = contract(1, ["--bg"], ["card"]);

  it("avisa quando a versão do contrato sobe", () => {
    const [line] = contractNotes(first, contract(2, ["--bg"], ["cartao"]));
    expect(line).toContain("passou da versão 1 para a 2");
    expect(line).toContain("mostra o Reto");
  });

  it("lista os itens novos da mesma versão", () => {
    expect(contractNotes(first, contract(1, ["--bg", "--warn"], ["card", "chip"]))).toEqual([
      "- Itens novos no contrato 1: `--warn`, `.chip`. Os temas atuais continuam valendo.",
    ]);
  });

  it("não diz nada sem mudança ou sem a versão anterior", () => {
    expect(contractNotes(first, first)).toEqual([]);
    expect(contractNotes(undefined, first)).toEqual([]);
    expect(contractNotes("", first)).toEqual([]);
  });

  it("vira a seção Contrato do tema, com os dados lidos do git", () => {
    const { previousContract } = parseGitInput(`tag\x1fv0.3.2\x1econtract\x1f${first}\n\x1e`);
    const sections = releaseSections({
      previousTag: "v0.3.2",
      commits: [],
      migrations: [],
      configAdded: [],
      configRemoved: [],
      previousContract,
      contract: contract(2, [], []),
    });
    expect(sections).toContain("### Contrato do tema\n\n- O contrato dos temas passou");
  });
});

describe("marcas das versões publicadas (release.json do wizard)", () => {
  it("lê as três seções pelo título exato", () => {
    const body =
      "## 0.4.0\n\n### Segurança\n\n- x\n\n### Migrações\n\n- y\n\n### Configuração\n\n- z\n";
    expect(releaseMarks({ tag_name: "v0.4.0", body })).toEqual({
      tag: "v0.4.0",
      migrations: true,
      config: true,
      security: true,
      notes: { migrations: ["- y"], config: ["- z"] },
    });
  });

  it("guarda o texto das seções Migrações e Configuração, até o próximo título", () => {
    const body = [
      "## [0.5.0](https://github.com/exemplo/compare) (2026-12-01)",
      "",
      "<!-- open-real-estate:notas -->",
      "### Migrações",
      "",
      "Esta versão altera o banco.",
      "",
      "- `drizzle/0009_bairros.sql`.",
      "### Configuração",
      "",
      "- Variável nova: `EXEMPLO_NOVA`.",
      "- Variável removida: `EXEMPLO_ANTIGA`.",
      "",
      "### Novidades",
      "",
      "* busca por bairro",
    ].join("\r\n");
    expect(releaseMarks({ tag_name: "v0.5.0", body }).notes).toEqual({
      migrations: ["Esta versão altera o banco.", "- `drizzle/0009_bairros.sql`."],
      config: ["- Variável nova: `EXEMPLO_NOVA`.", "- Variável removida: `EXEMPLO_ANTIGA`."],
    });
  });

  it("limita o número e o tamanho das linhas de cada seção", () => {
    const items = Array.from({ length: 40 }, (_, i) => `- item ${i} ${"x".repeat(600)}`);
    const notes = releaseMarks({
      tag_name: "v0.5.1",
      body: `### Migrações\n\n${items.join("\n")}`,
    }).notes;
    expect(notes.migrations).toHaveLength(SECTION_LINES);
    expect(notes.migrations.every((line) => line.length <= LINE_LENGTH)).toBe(true);
    expect(notes.migrations[0]?.endsWith("…")).toBe(true);
  });

  it("com texto demais, guarda primeiro as linhas de variável nova e removida", () => {
    const items = Array.from({ length: 40 }, (_, i) => `- ajuste ${i}`);
    const body = `### Configuração\n\n${items.join("\n")}\n- Variável nova: \`NOVA_CHAVE\`.\n- Variável removida: \`CHAVE_VELHA\`.`;
    const { config } = releaseMarks({ tag_name: "v0.5.2", body }).notes;
    expect(config).toHaveLength(SECTION_LINES);
    expect(config.slice(-2)).toEqual([
      "- Variável nova: `NOVA_CHAVE`.",
      "- Variável removida: `CHAVE_VELHA`.",
    ]);
    expect(config[0]).toBe("- ajuste 0");
  });

  it("versão sem as seções sai com as três marcas falsas", () => {
    const expected = {
      tag: "v0.1.0",
      migrations: false,
      config: false,
      security: false,
      notes: { migrations: [], config: [] },
    };
    expect(releaseMarks({ tag_name: "v0.1.0", body: "### Features\n\n- busca" })).toEqual(expected);
    expect(releaseMarks({ tag_name: "v0.1.0", body: null })).toEqual(expected);
    expect(releaseMarks({ tag_name: "v0.1.0" })).toEqual(expected);
  });

  it("tolera notas editadas à mão no GitHub", () => {
    const body = "Intro\r\n\r\n## segurança  \r\n- a\r\n\r\n#### Migrações ####\r\n- b\r\n";
    const marks = releaseMarks({ tag_name: "v0.2.0", body });
    expect(marks).toMatchObject({ security: true, migrations: true, config: false });
  });

  it("não confunde título parecido, texto corrido nem bloco de código", () => {
    const body = [
      "### Configurações extras",
      "A seção Segurança está abaixo.",
      "Veja ### Migrações no guia",
      "    ### Migrações (código indentado)",
    ].join("\n");
    expect(releaseMarks({ tag_name: "v0.2.1", body })).toMatchObject({
      migrations: false,
      config: false,
      security: false,
    });
  });

  it("lista só versões publicadas, sem rascunhos nem pré-releases", () => {
    const list = publishedMarks([
      { tag_name: "v0.3.0", body: "### Migrações" },
      { tag_name: "v0.4.0-rc.1", body: "### Segurança", prerelease: true },
      { tag_name: "v0.4.0", body: "### Segurança", draft: true },
      { tag_name: "v0.2.0", body: "" },
    ]);
    expect(list.map((r) => r.tag)).toEqual(["v0.3.0", "v0.2.0"]);
    expect(list[0]?.migrations).toBe(true);
  });

  it("guarda o nome do ZIP anexado, novo ou anterior à troca do nome (#327)", () => {
    const asset = (name: string) => ({ name });
    const zip = (tag: string, names: string[]) =>
      releaseMarks({ tag_name: tag, assets: names.map(asset) }).zip;
    expect(zip("v0.8.0", ["imobiliaria-aberta-v0.8.0.zip", "outro.txt"])).toBe(
      "imobiliaria-aberta-v0.8.0.zip",
    );
    expect(zip("v0.7.0", ["open-real-estate-v0.7.0.zip"])).toBe("open-real-estate-v0.7.0.zip");
    // O ZIP de outra versão ou de outro projeto não conta.
    expect(zip("v0.7.0", ["imobiliaria-aberta-v0.6.0.zip", "outro-v0.7.0.zip"])).toBeUndefined();
    expect(releaseMarks({ tag_name: "v0.7.0", assets: null })).not.toHaveProperty("zip");
  });
});

describe("ZIP da release", () => {
  // Sem a barra, "site/" vale em qualquer nível e o git archive deixa src/site/ de fora:
  // o ZIP não compila e a release fica em rascunho (#227).
  it("só deixa de fora pastas indicadas a partir da raiz", () => {
    const patterns = readFileSync(".gitattributes", "utf8")
      .split("\n")
      .filter((line) => !line.startsWith("#") && line.includes("export-ignore"))
      .map((line) => line.split(/\s+/)[0] ?? "");
    expect(patterns).toContain("/wizard/");
    expect(patterns.filter((pattern) => !pattern.startsWith("/"))).toEqual([]);
  });
});
