import type { PropsWithChildren } from "@kitajs/html";
import { assetUrl } from "../routes/assets.js";
import type { ThemeProblemNotice } from "../themes/choice.js";
import { isChosenTheme, type ThemeInstallStatus } from "../themes/install.js";
import { BASE_THEME_ID, BASE_THEME_NAME } from "../themes/model.js";
import type { RefusedTheme, Theme, ThemeCatalog, ThemeProblem } from "../themes/reader.js";
import { themeFileUrl } from "../themes/stylesheet.js";
import { FieldError, invalidAttrs, Section } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip, type Confirmation, ConfirmLink } from "./panel.js";

/** Escolha do tema em Identidade e a pendência no Início (ADR-030, #590). */

/** Bloco da escolha, para o link da pendência. */
export const THEME_FIELD_ID = "tema";

const GUIDES_URL = "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/guides";
const THEMES_FOLDER_GUIDE_URL = `${GUIDES_URL}/updating.md#pasta-dos-temas-em-sites-já-instalados`;
const THEMES_GUIDE_URL = `${GUIDES_URL}/usar-um-tema.md`;

/** Endereço da instalação, em src/routes/panel/themes.tsx. */
export const THEME_INSTALL_PATH = "/painel/site/temas";

/** Endereço de uma ação sobre a subpasta de um tema; o nome dela pode ter qualquer letra. */
export const themeFolderUrl = (action: "excluir" | "remover", folder: string) =>
  `${THEME_INSTALL_PATH}/${action}?pasta=${encodeURIComponent(folder)}`;

export const removeThemeConfirmation = (name: string): Confirmation => ({
  title: `Remover o tema ${name}?`,
  text: "A pasta do tema é apagada deste site. Para usá-lo de novo, será preciso enviar o ZIP.",
  confirmLabel: "Remover",
});

/** Motivos mostrados de um tema recusado; os outros ficam atrás de "mais". */
const SHOWN_PROBLEMS = 3;

function ThemeOption({
  id,
  name,
  details,
  preview,
  checked,
}: {
  id: string;
  name: string;
  details: string;
  /** Endereço da miniatura; sem ela, um quadro com o aviso. */
  preview: string | null;
  checked: boolean;
}): JSX.Element {
  return (
    <label class="radio-card theme-card">
      {preview ? (
        <img class="theme-preview" src={preview} width="320" height="240" alt="" loading="lazy" />
      ) : (
        <span class="theme-preview theme-no-preview small">Sem miniatura</span>
      )}
      <span class="theme-info">
        <input type="radio" name="theme" value={id} checked={checked} />
        <span class="stack">
          <b safe>{name}</b>
          <span class="small t2" safe>
            {details}
          </span>
        </span>
      </span>
    </label>
  );
}

const themeDetails = ({ origin, sheet }: Theme) =>
  `${sheet.author} · versão ${sheet.version}${origin === "external" ? " · tema de fora" : ""}`;

/** Campo Tema: uma opção por tema aceito e, se for o caso, a escolha que não pode ser usada. */
export function ThemeField({
  catalog,
  selected,
  problem,
  error,
}: {
  catalog: ThemeCatalog;
  /** Id marcado: o gravado ou o do envio recusado. */
  selected: string;
  problem: ThemeProblemNotice | null;
  error: string | undefined;
}): JSX.Element {
  const external = catalog.themes.some((theme) => theme.origin === "external");
  return (
    <fieldset id={THEME_FIELD_ID} {...invalidAttrs("campo-theme-erro", error)}>
      <legend>Tema do site</legend>
      <p class="hint">
        Muda os cantos, as sombras, as fontes e os fundos do site. A cor continua a sua, e o painel
        não muda.
      </p>
      <FieldError id="campo-theme-erro" message={error} />
      {problem ? (
        <label class="radio-card" data-theme-missing>
          <input type="radio" name="theme" value={problem.id} checked={selected === problem.id} />
          <span class="stack">
            <b safe>{problem.title}</b>
            <span class="small" safe>
              {problem.text}
            </span>
          </span>
        </label>
      ) : (
        ""
      )}
      <div class="theme-grid">
        <ThemeOption
          id={BASE_THEME_ID}
          name={BASE_THEME_NAME}
          details="Imobiliária Aberta · visual padrão do site"
          preview={assetUrl("/assets/tema-reto.jpg")}
          checked={selected === BASE_THEME_ID}
        />
        {catalog.themes.map((theme) => (
          <ThemeOption
            id={theme.sheet.id}
            name={theme.sheet.name}
            details={themeDetails(theme)}
            preview={theme.preview && themeFileUrl(theme, theme.preview)}
            checked={selected === theme.sheet.id}
          />
        ))}
      </div>
      {external ? (
        <p class="hint">
          Nos temas de fora, o site confere os arquivos e o contraste das cores. O resto do visual é
          de quem fez o tema: depois de trocar, abra o site e confira.
        </p>
      ) : (
        ""
      )}
    </fieldset>
  );
}

const problemText = ({ file, message }: ThemeProblem) => (file ? `${file}: ${message}` : message);

function ProblemList({ problems }: { problems: readonly ThemeProblem[] }): JSX.Element {
  return (
    <ul>
      {problems.map((problem) => (
        <li safe>{problemText(problem)}</li>
      ))}
    </ul>
  );
}

/** Os primeiros motivos de uma recusa, com os outros recolhidos. */
export function Problems({ problems }: { problems: readonly ThemeProblem[] }): JSX.Element {
  const rest = problems.slice(SHOWN_PROBLEMS);
  return (
    <>
      <ProblemList problems={problems.slice(0, SHOWN_PROBLEMS)} />
      {rest.length > 0 ? (
        <details>
          <summary safe>
            {rest.length === 1 ? "Mais 1 motivo" : `Mais ${rest.length} motivos`}
          </summary>
          <ProblemList problems={rest} />
        </details>
      ) : (
        ""
      )}
    </>
  );
}

/** Remover, ou por que não: o tema escolhido para o site fica. */
function RemoveTheme({
  folder,
  name,
  chosen,
  csrf,
}: {
  folder: string;
  name: string;
  chosen: boolean;
  csrf: string;
}): JSX.Element {
  if (chosen) {
    return <p class="small t2">É o tema escolhido. Para remover, escolha outro e salve antes.</p>;
  }
  return (
    <p>
      <ConfirmLink
        {...removeThemeConfirmation(name)}
        href={themeFolderUrl("excluir", folder)}
        action={themeFolderUrl("remover", folder)}
        csrf={csrf}
        label="Remover"
        ariaLabel={`Remover o tema ${name}`}
      />
    </p>
  );
}

function Refused({ theme, children }: PropsWithChildren<{ theme: RefusedTheme }>): JSX.Element {
  return (
    <li data-theme-refused={theme.folder}>
      <b safe>{theme.name ?? theme.folder}</b>{" "}
      <span class="small t2" safe>{`pasta ${theme.folder}`}</span>
      <Problems problems={theme.problems} />
      {children}
    </li>
  );
}

/** Como um tema de fora chega a este site, conforme a pasta e a trava de quem hospeda. */
function InstallIntro({ install }: { install: ThemeInstallStatus }): JSX.Element {
  if (install.open) {
    return (
      <>
        <p>
          Um tema feito por outra pessoa vem num arquivo ZIP. Envie o arquivo para instalar um tema
          novo ou atualizar um que já está aqui.{" "}
          <a href={THEMES_GUIDE_URL} target="_blank" rel="noopener noreferrer">
            Ver o guia
          </a>
          .
        </p>
        <p>
          <a class="btn btn-secondary" href={`${THEME_INSTALL_PATH}/instalar`}>
            <Icon name="palette" />
            Instalar tema
          </a>
        </p>
      </>
    );
  }
  if (install.cause === "unset" || install.cause === "unusable") {
    return (
      <p>
        Para usar temas feitos por outras pessoas, quem cuida da hospedagem cria uma pasta só para
        eles e informa o caminho na variável THEMES_DIR.{" "}
        <a href={THEMES_FOLDER_GUIDE_URL} target="_blank" rel="noopener noreferrer">
          Ver o guia
        </a>
        .
      </p>
    );
  }
  return (
    <p data-themes-closed={install.cause} safe>
      {install.reason}
    </p>
  );
}

/** Temas de fora: instalar, atualizar, remover e os que não podem ser escolhidos, com o motivo. */
export function ThemesSection({
  catalog,
  install,
  chosen,
  csrf,
}: {
  catalog: ThemeCatalog;
  install: ThemeInstallStatus;
  /** Tema gravado, funcionando ou não. */
  chosen: string | undefined;
  csrf: string;
}): JSX.Element {
  const { refused, external } = catalog;
  const installed = install.open
    ? catalog.themes.filter((theme) => theme.origin === "external")
    : [];
  return (
    <Section title="Temas de fora do projeto" id="temas-de-fora">
      {external.status === "unusable" ? (
        <div class="alert alert-warn" role="status" data-themes-folder>
          <Icon name="alert" />
          <span>
            <b>A pasta dos temas de fora não está em uso.</b> <span safe>{external.reason}</span>
          </span>
        </div>
      ) : (
        ""
      )}
      <InstallIntro install={install} />
      {installed.length > 0 ? (
        <>
          <h3>Temas instalados</h3>
          <ul class="theme-refused">
            {installed.map(({ folder, sheet }) => (
              <li data-theme-installed={sheet.id}>
                <b safe>{sheet.name}</b>{" "}
                <span class="small t2" safe>{`versão ${sheet.version}`}</span>
                <RemoveTheme
                  folder={folder}
                  name={sheet.name}
                  chosen={isChosenTheme(catalog, folder, chosen)}
                  csrf={csrf}
                />
              </li>
            ))}
          </ul>
        </>
      ) : (
        ""
      )}
      {refused.length > 0 ? (
        <>
          <h3>Temas que não podem ser usados</h3>
          <ul class="theme-refused">
            {refused.map((theme) => (
              <Refused theme={theme}>
                {install.open && theme.origin === "external" ? (
                  <RemoveTheme
                    folder={theme.folder}
                    name={theme.name ?? theme.folder}
                    chosen={isChosenTheme(catalog, theme.folder, chosen)}
                    csrf={csrf}
                  />
                ) : (
                  ""
                )}
              </Refused>
            ))}
          </ul>
        </>
      ) : (
        ""
      )}
    </Section>
  );
}

/** Pendência do dono no Início: o tema escolhido não pode ser usado. */
export function ThemePending({ problem }: { problem: ThemeProblemNotice | null }): JSX.Element {
  if (!problem) return "";
  return (
    <section class="box pending" data-pending="tema" aria-labelledby="p-tema">
      <div class="pending-h">
        <h2 id="p-tema">Tema do site</h2>
        <Chip tone="warn" icon="alert">
          <span>1</span>
        </Chip>
      </div>
      <ul class="pending-list">
        <li class="pending-item">
          <span class="stack">
            <b safe>{problem.title}</b>
            <span class="small t2" safe>
              {problem.text}
            </span>
          </span>
          <a class="btn btn-secondary btn-sm" href={`/painel/site#${THEME_FIELD_ID}`}>
            Ver os temas
          </a>
        </li>
      </ul>
    </section>
  );
}
