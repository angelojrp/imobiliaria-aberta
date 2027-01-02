import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { parseCommitMessage } from "../scripts/release/conventional.js";
import { releaseMarks } from "../scripts/release/marks.js";
import { composeErrors, dockerfileErrors, workflowErrors } from "../scripts/workflows/rules.js";

const SHA = "a".repeat(40);
const DIGEST = `sha256:${"b".repeat(64)}`;
const noScript = () => undefined;

/** Workflow mínimo com um job; `job` entra com a indentação de um job. */
const workflow = (job: string, permissions = "permissions:\n  contents: read\n") =>
  `on: push\n${permissions}jobs:\n  x:\n    runs-on: ubuntu-24.04\n${job}`;
const step = (line: string, permissions = "") =>
  workflow(`${permissions}    steps:\n      - ${line}\n`);
const WRITE = "    permissions:\n      contents: write\n";

describe("actions pelo SHA", () => {
  it("aceita o SHA com a versão no comentário e a action do próprio repositório", () => {
    const pinned = step(`uses: owner/action/sub@${SHA} # v1.2.3`);
    expect(workflowErrors("w.yml", pinned, noScript)).toEqual([]);
    expect(workflowErrors("w.yml", step("uses: ./.github/actions/x"), noScript)).toEqual([]);
  });

  it.each([
    "owner/action@v4",
    "owner/action@main",
    "owner/action",
    `owner/action@${"a".repeat(39)}`,
  ])("recusa %s, com a linha", (action) => {
    const errors = workflowErrors("w.yml", step(`uses: ${action} # v4.0.0`), noScript);
    expect(errors).toEqual([expect.stringContaining(`w.yml:8: ${action} sem o SHA`)]);
  });

  it("recusa o SHA sem a versão, o workflow reutilizável por tag e a imagem sem digest", () => {
    expect(workflowErrors("w.yml", step(`uses: owner/action@${SHA}`), noScript)).toEqual([
      expect.stringContaining("sem a versão no comentário"),
    ]);
    const reusable =
      "on: push\npermissions: {}\njobs:\n  x:\n    uses: o/r/.github/workflows/w.yml@v1\n";
    expect(workflowErrors("w.yml", reusable, noScript)).toHaveLength(1);
    expect(workflowErrors("w.yml", step("uses: docker://alpine:3"), noScript)).toHaveLength(1);
    expect(workflowErrors("w.yml", step(`uses: docker://alpine@${DIGEST}`), noScript)).toEqual([]);
  });
});

describe("permissões dos jobs", () => {
  it.each(["npm ci", "npm install", "npx tsx x.ts", "make install", "docker build ."])(
    "recusa %j com permissão de escrita e aceita só com leitura",
    (command) => {
      expect(workflowErrors("w.yml", step(`run: ${command}`, WRITE), noScript)).toHaveLength(1);
      expect(workflowErrors("w.yml", step(`run: ${command}`), noScript)).toEqual([]);
    },
  );

  it("segue os scripts chamados, inclusive um pelo outro", () => {
    const scripts: Record<string, string> = {
      "scripts/a.sh": "# npm ci num comentário não conta\nsh scripts/b.sh",
      "scripts/b.sh": "npm ci",
      "scripts/ok.sh": "git push",
    };
    const read = (path: string) => scripts[path];
    expect(workflowErrors("w.yml", step("run: sh scripts/a.sh", WRITE), read)).toEqual([
      expect.stringContaining("scripts/a.sh scripts/b.sh usa o gerenciador de pacotes"),
    ]);
    expect(workflowErrors("w.yml", step("run: sh scripts/ok.sh", WRITE), read)).toEqual([]);
    expect(workflowErrors("w.yml", step("run: sh scripts/c.sh", WRITE), read)).toHaveLength(1);
  });

  it("vale para write-all e exige as permissões do topo, só de leitura", () => {
    const all = step("run: npm ci", "    permissions: write-all\n");
    expect(workflowErrors("w.yml", all, noScript)).toHaveLength(1);
    const steps = "    steps:\n      - run: echo\n";
    expect(workflowErrors("w.yml", workflow(steps, ""), noScript)).toHaveLength(1);
    const top = "permissions:\n  contents: write\n";
    expect(workflowErrors("w.yml", workflow(steps, top), noScript)).toHaveLength(1);
  });

  it("exige o checkout sem a credencial", () => {
    const checkout = `uses: actions/checkout@${SHA} # v4.4.0`;
    expect(workflowErrors("w.yml", step(checkout), noScript)).toHaveLength(1);
    const safe = `${checkout}\n        with:\n          persist-credentials: false`;
    expect(workflowErrors("w.yml", step(safe), noScript)).toEqual([]);
  });
});

describe("imagens-base pelo digest", () => {
  it("confere cada FROM, menos os que usam uma etapa anterior", () => {
    const pinned = `FROM --platform=$BUILDPLATFORM node:24@${DIGEST} AS build\nFROM build\n`;
    expect(dockerfileErrors("Dockerfile", pinned)).toEqual([]);
    expect(dockerfileErrors("Dockerfile", `${pinned}FROM node:24\n`)).toEqual([
      "Dockerfile:3: node:24 sem o digest (@sha256:...).",
    ]);
  });

  it("confere as imagens fixas do Compose, e não as que vêm de variável", () => {
    const compose = (image: string) => `services:\n  app:\n    image: ${image}\n`;
    expect(composeErrors("c.yaml", compose("node:24"))).toHaveLength(1);
    expect(composeErrors("c.yaml", compose(`node:24@${DIGEST}`))).toEqual([]);
    expect(composeErrors("c.yaml", compose("$" + "{DB_IMAGE:-mysql:8.4}"))).toEqual([]);
  });
});

describe("arquivos do repositório", () => {
  const read = (path: string) => readFileSync(path, "utf8");

  it("seguem as regras", () => {
    const readScript = (path: string) => (existsSync(path) ? read(path) : undefined);
    for (const name of readdirSync(".github/workflows")) {
      const file = `.github/workflows/${name}`;
      expect(workflowErrors(file, read(file), readScript)).toEqual([]);
    }
    expect(dockerfileErrors("Dockerfile", read("Dockerfile"))).toEqual([]);
    expect(composeErrors("compose.dev.yaml", read("compose.dev.yaml"))).toEqual([]);
  });

  it("o Dependabot abre PRs agrupados, para a branch padrão e com título no padrão", () => {
    const { updates } = parse(read(".github/dependabot.yml"));
    const ecosystems = updates.map((u: Record<string, unknown>) => u["package-ecosystem"]);
    expect(ecosystems).toEqual(["github-actions", "npm", "docker", "docker-compose"]);
    for (const update of updates) {
      // Com target-branch, as correções de segurança sairiam sem esta configuração.
      expect(update).not.toHaveProperty("target-branch");
      expect(Object.keys(update.groups).length).toBeGreaterThan(0);
      const prefix = update["commit-message"].prefix;
      expect(parseCommitMessage(`${prefix}(deps): bump x from 1 to 2`).ok).toBe(true);
    }
  });

  it("o arquivo com o SHA-256 não muda o ZIP que o assistente encontra", () => {
    const assets = ["SHA256SUMS.txt", "hosting-package.sh", "imobiliaria-aberta-v0.20.0.zip"];
    const release = (names: string[]) =>
      releaseMarks({ tag_name: "v0.20.0", assets: names.map((name) => ({ name })) }).zip;
    expect(release(assets)).toBe("imobiliaria-aberta-v0.20.0.zip");
    // As versões publicadas antes não têm o arquivo nem o atestado.
    expect(release(assets.slice(1))).toBe("imobiliaria-aberta-v0.20.0.zip");
  });
});
