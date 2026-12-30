import { MAX_THEME_ZIP_BYTES } from "../themes/archive.js";
import type { StagedTheme, ThemeInstallStatus } from "../themes/install.js";
import type { ThemeProblem } from "../themes/reader.js";
import { ActionButton, CsrfField, Section } from "./forms.js";
import { Icon } from "./icons.js";
import { Problems, THEME_INSTALL_PATH } from "./themes.js";

/** Telas da instalação de um tema por ZIP (ADR-030 §7, #594): o envio e a confirmação. */

const MAX_MEGABYTES = MAX_THEME_ZIP_BYTES / (1024 * 1024);

export const ZIP_TOO_BIG = `O arquivo passa de ${MAX_MEGABYTES} MB, o máximo de um tema.`;

/** O que um tema pode fazer com o site, antes de enviar e antes de confirmar. */
function TrustNotice(): JSX.Element {
  return (
    <div class="alert alert-warn" role="note">
      <Icon name="alert" />
      <span>
        <b>Instale só temas de alguém de confiança.</b> O tema muda a aparência de todas as páginas
        do site e pode esconder ou acrescentar textos. Ele não alcança o painel nem os seus dados.
      </span>
    </div>
  );
}

/** Formulário do envio, com os motivos da última recusa. */
export function ThemeUpload({
  csrf,
  problems = [],
}: {
  csrf: string;
  problems?: readonly ThemeProblem[] | undefined;
}): JSX.Element {
  return (
    <Section title="Enviar o ZIP do tema">
      {problems.length > 0 ? (
        <div class="alert alert-err" role="alert" data-theme-problems>
          <Icon name="x-circle" />
          <div class="stack theme-problems">
            <b>O tema não foi instalado. Nada mudou no site.</b>
            <Problems problems={problems} />
          </div>
        </div>
      ) : (
        ""
      )}
      <TrustNotice />
      <form
        method="post"
        action={`${THEME_INSTALL_PATH}/enviar`}
        enctype="multipart/form-data"
        class="stack"
      >
        <CsrfField token={csrf} />
        <label class="label">
          {"Arquivo do tema "}
          <input type="file" name="tema" accept=".zip,application/zip" required />
        </label>
        <p class="hint" safe>
          {`Arquivo .zip de até ${MAX_MEGABYTES} MB, como o autor publicou. Antes de instalar, você vê o nome, o autor e a versão. Se o tema já está no site, a versão enviada entra no lugar dele.`}
        </p>
        <div>
          <button type="submit" class="btn btn-primary">
            Enviar e conferir
          </button>
        </div>
      </form>
    </Section>
  );
}

/** Por que este site não recebe temas pelo painel. */
export function ThemeInstallClosed({
  status,
}: {
  status: Exclude<ThemeInstallStatus, { open: true }>;
}): JSX.Element {
  return (
    <div class="alert alert-info" role="status" data-themes-closed={status.cause}>
      <Icon name="info" />
      <span>
        <span safe>{status.reason}</span> Os temas que já estão no site continuam em Tema do site.
      </span>
    </div>
  );
}

/** O que muda com a confirmação: um tema novo ou a troca da versão. */
function versionChange({ theme, installed }: StagedTheme): string {
  const { version } = theme.sheet;
  if (!installed) return "Tema novo: ele entra na lista, e o tema do site não muda.";
  if (installed.version === null) {
    return `Este tema já está no site, mas não passou na conferência. A versão ${version} entra no lugar dele.`;
  }
  return installed.version === version
    ? `Este tema já está no site, na mesma versão, ${version}. Os arquivos enviados entram no lugar dos atuais.`
    : `Este tema já está no site. A versão ${installed.version} será trocada pela ${version}.`;
}

/** Confirmação do envio: a ficha do tema, a miniatura e o que vai mudar. */
export function ThemeReview({
  staged,
  token,
  csrf,
}: {
  staged: StagedTheme;
  token: string;
  csrf: string;
}): JSX.Element {
  const { sheet, preview } = staged.theme;
  const action = `${THEME_INSTALL_PATH}/envio/${token}`;
  return (
    <Section title={sheet.name}>
      <div class="theme-review">
        {preview ? (
          <img
            class="theme-preview"
            src={`${action}/miniatura`}
            width="320"
            height="240"
            alt={`Miniatura do tema ${sheet.name}`}
          />
        ) : (
          <span class="theme-preview theme-no-preview small">Sem miniatura</span>
        )}
        <dl class="theme-sheet">
          <dt>Autor</dt>
          <dd safe>{sheet.author}</dd>
          <dt>Versão</dt>
          <dd safe>{sheet.version}</dd>
          <dt>Licença</dt>
          <dd safe>{sheet.license}</dd>
        </dl>
      </div>
      <p data-theme-change safe>
        {versionChange(staged)}
      </p>
      <TrustNotice />
      <p class="hint">
        O site conferiu os arquivos e o contraste das cores. Depois de usar o tema, abra o site e
        confira o CRECI, os avisos de privacidade e os formulários.
      </p>
      <div class="row">
        <form method="post" action={`${action}/instalar`}>
          <CsrfField token={csrf} />
          <button type="submit" class="btn btn-primary">
            {staged.installed ? "Atualizar tema" : "Instalar tema"}
          </button>
        </form>
        <ActionButton action={`${action}/descartar`} csrf={csrf} label="Cancelar" />
      </div>
    </Section>
  );
}
