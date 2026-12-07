/**
 * Confere se as mensagens de commit e o título do PR seguem o padrão
 * "tipo(escopo opcional): descrição". Uso (via make commit-check):
 *   sh scripts/git-input.sh commits <intervalo> | PR_TITLE="..." npm run check:commits
 * Sai com código 1 se alguma mensagem estiver fora do padrão.
 */
import { readFileSync } from "node:fs";
import { parseCommitMessage, parseGitInput } from "./release/conventional.js";

const { commits } = parseGitInput(readFileSync(0, "utf8"));
const errors: string[] = [];

for (const { hash, message } of commits) {
  const result = parseCommitMessage(message);
  if (!result.ok) errors.push(`commit ${hash.slice(0, 7)}: ${result.error}`);
}

const title = process.env.PR_TITLE?.trim();
if (title) {
  const result = parseCommitMessage(title);
  if (!result.ok) errors.push(`título do PR: ${result.error}`);
}

if (errors.length > 0) {
  console.error(errors.join("\n"));
  console.error(
    '\nUse tipo(escopo opcional): descrição, com tipo feat, fix, perf, refactor, docs, test, build, ci, style, chore ou revert, e "!" antes dos dois-pontos para mudança incompatível. Veja docs/guides/releasing.md.',
  );
  process.exit(1);
}

const checked = `${commits.length} commit${commits.length === 1 ? "" : "s"}`;
console.log(`Commits: ${checked}${title ? " e o título do PR" : ""} no padrão.`);
