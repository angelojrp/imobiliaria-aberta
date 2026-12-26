/**
 * Relatório do verificador do pacote de mudança (#459). Ele é feito para ser
 * publicado: leva nomes de tabelas e colunas, quantidades, chaves primárias e
 * chaves das mídias, mas nunca o valor de um campo. Nenhuma mensagem copia o
 * texto de um erro do banco, que pode citar o registro.
 */

export const REPORT_FORMAT = "imobiliaria-aberta/hosting-package-report";
export const REPORT_VERSION = "1.0";

export type Level = "error" | "warning" | "info";

export interface Finding {
  level: Level;
  message: string;
}

/** Resultado de uma etapa do verificador, gravado em JSON pela etapa. */
export interface CheckResult {
  id: string;
  title: string;
  /** skipped: a etapa não rodou porque uma anterior impediu. */
  status: "passed" | "failed" | "skipped";
  findings: Finding[];
}

export function check(id: string, title: string, findings: Finding[]): CheckResult {
  const failed = findings.some((finding) => finding.level === "error");
  return { id, title, status: failed ? "failed" : "passed", findings };
}

export const error = (message: string): Finding => ({ level: "error", message });
export const warning = (message: string): Finding => ({ level: "warning", message });
export const info = (message: string): Finding => ({ level: "info", message });

/** Limite de itens por lista, para um pacote muito diferente não gerar um relatório enorme. */
export const LIST_LIMIT = 20;

/** "a, b, c e mais 4": a lista cortada em LIST_LIMIT. */
export function listed(items: readonly string[], limit = LIST_LIMIT): string {
  const shown = items.slice(0, limit).join(", ");
  return items.length > limit ? `${shown} e mais ${items.length - limit}` : shown;
}

export interface Report {
  format: typeof REPORT_FORMAT;
  formatVersion: typeof REPORT_VERSION;
  createdAt: string;
  result: "approved" | "rejected";
  verifier: { version: string };
  package: {
    formatVersion?: string | undefined;
    applicationVersion?: string | undefined;
    modified?: boolean | undefined;
    engine?: string | undefined;
    engineVersion?: string | undefined;
    createdAt?: string | undefined;
  };
  target: { version?: string | undefined; databaseImage?: string | undefined };
  checks: CheckResult[];
}

export function buildReport(
  parts: Omit<Report, "format" | "formatVersion" | "result" | "createdAt">,
  now = new Date(),
): Report {
  const approved =
    parts.checks.length > 0 && parts.checks.every((item) => item.status === "passed");
  return {
    format: REPORT_FORMAT,
    formatVersion: REPORT_VERSION,
    createdAt: now.toISOString(),
    result: approved ? "approved" : "rejected",
    ...parts,
  };
}

const STATUS_LABEL: Record<CheckResult["status"], string> = {
  passed: "aprovado",
  failed: "reprovado",
  skipped: "não conferido",
};
const LEVEL_LABEL: Record<Level, string> = { error: "Erro", warning: "Aviso", info: "Nota" };

/** Versão em Markdown do relatório, para anexar à candidatura. */
export function renderMarkdown(report: Report): string {
  const value = (text: string | undefined) => (text ? `\`${text}\`` : "não informado");
  const lines = [
    "# Relatório do pacote de mudança",
    "",
    `**Resultado: ${report.result === "approved" ? "aprovado" : "reprovado"}**`,
    "",
    "| Item | Valor |",
    "| --- | --- |",
    `| Data da verificação | ${report.createdAt} |`,
    `| Verificador | ${value(report.verifier.version)} |`,
    `| Formato do pacote | ${value(report.package.formatVersion)} |`,
    `| Versão oficial de referência | ${value(report.package.applicationVersion)} |`,
    `| Versão modificada | ${report.package.modified === undefined ? "não informado" : report.package.modified ? "sim" : "não"} |`,
    `| Banco de origem | ${value([report.package.engine, report.package.engineVersion].filter(Boolean).join(" ") || undefined)} |`,
    `| Data do pacote | ${value(report.package.createdAt)} |`,
    `| Versão em que o site subiu | ${value(report.target.version)} |`,
    `| Banco da verificação | ${value(report.target.databaseImage)} |`,
    "",
    "| Etapa | Resultado |",
    "| --- | --- |",
    ...report.checks.map((item) => `| ${item.title} | ${STATUS_LABEL[item.status]} |`),
  ];
  for (const item of report.checks) {
    if (item.findings.length === 0) continue;
    lines.push("", `## ${item.title}`, "");
    for (const finding of item.findings) {
      lines.push(`- **${LEVEL_LABEL[finding.level]}:** ${finding.message}`);
    }
  }
  lines.push(
    "",
    "O relatório não leva valores dos registros: só nomes de tabelas e colunas, quantidades, chaves primárias e chaves das mídias.",
    "",
  );
  return lines.join("\n");
}
