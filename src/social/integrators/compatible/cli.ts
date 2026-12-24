import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { renderReport, verifyService } from "./verify.js";

/**
 * Verificador do contrato dos integradores de redes sociais (#466), na imagem
 * oficial. Uso, em docs/api/social-integrator/README.md#verificador:
 *
 *   INTEGRATOR_KEY=<chave> node dist/social/integrators/compatible/cli.js <endereço> [opções]
 *
 * A chave vem só do ambiente: num argumento, ficaria no histórico do terminal e
 * na lista de processos. Saída 0: nada reprovado; 1: reprovado; 2: uso errado.
 */
const USAGE = `Uso: INTEGRATOR_KEY=<chave> node dist/social/integrators/compatible/cli.js <endereço> [opções]

  --publish       publica uma postagem de teste na conta (sai de verdade no Instagram)
  --account <id>  conta a usar (padrão: a primeira ativa do Instagram)
  --local         aceita http e endereço interno, para testar no próprio computador
  --json          mostra o relatório em JSON`;

export async function run(
  args: string[],
  env: Record<string, string | undefined>,
  print: (text: string) => void,
): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(args);
  } catch {
    print(USAGE);
    return 2;
  }
  const { values, positionals } = parsed;
  const [address, ...rest] = positionals;
  const key = env.INTEGRATOR_KEY;
  if (!address || rest.length > 0 || !key) {
    print(key ? USAGE : `Defina INTEGRATOR_KEY com uma chave de teste do serviço.\n\n${USAGE}`);
    return 2;
  }
  const report = await verifyService({
    address,
    key,
    account: values.account,
    publish: values.publish,
    local: values.local,
  });
  print(values.json ? JSON.stringify(report, null, 2) : renderReport(report));
  return report.result === "failed" ? 1 : 0;
}

const parse = (args: string[]) =>
  parseArgs({
    args,
    allowPositionals: true,
    options: {
      publish: { type: "boolean", default: false },
      account: { type: "string" },
      local: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
  });

/** Caminho real do script chamado pelo node, ou vazio (node -e, REPL). */
function invokedScript(): string {
  try {
    return process.argv[1] ? realpathSync(process.argv[1]) : "";
  } catch {
    return "";
  }
}

// Só como comando: o make require-check carrega o módulo sem rodar nada.
if (invokedScript() === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2), process.env, console.log).then(
    (code) => {
      process.exitCode = code;
    },
    (failure: unknown) => {
      console.error((failure as Error).message ?? failure);
      process.exitCode = 3;
    },
  );
}
