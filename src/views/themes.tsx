import { assetUrl } from "../routes/assets.js";
import type { ThemeProblemNotice } from "../themes/choice.js";
import { BASE_THEME_ID, BASE_THEME_NAME } from "../themes/model.js";
import type { RefusedTheme, Theme, ThemeCatalog, ThemeProblem } from "../themes/reader.js";
import { themeFileUrl } from "../themes/stylesheet.js";
import { FieldError, invalidAttrs, Section } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip } from "./panel.js";

/** Escolha do tema em Identidade e a pendência no Início (ADR-030, #590). */

/** Bloco da escolha, para o link da pendência. */
export const THEME_FIELD_ID = "tema";

const THEMES_GUIDE_URL =
  "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/guides/updating.md#pasta-dos-temas-em-sites-já-instalados";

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

function Refused({ theme }: { theme: RefusedTheme }): JSX.Element {
  const rest = theme.problems.slice(SHOWN_PROBLEMS);
  return (
    <li data-theme-refused={theme.folder}>
      <b safe>{theme.name ?? theme.folder}</b>{" "}
      <span class="small t2" safe>{`pasta ${theme.folder}`}</span>
      <ProblemList problems={theme.problems.slice(0, SHOWN_PROBLEMS)} />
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
    </li>
  );
}

/** Temas que não podem ser escolhidos, com o motivo, e como usar temas de fora. */
export function ThemesSection({
  catalog: { refused, external },
}: {
  catalog: ThemeCatalog;
}): JSX.Element {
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
      <p>
        {external.status === "ready"
          ? "Copie a pasta do tema para a pasta dos temas deste site e abra esta página de novo: ele aparece na lista acima."
          : "Para usar temas feitos por outras pessoas, quem cuida da hospedagem cria uma pasta só para eles e informa o caminho na variável THEMES_DIR."}{" "}
        <a href={THEMES_GUIDE_URL} target="_blank" rel="noopener noreferrer">
          Ver o guia
        </a>
        .
      </p>
      {refused.length > 0 ? (
        <>
          <h3>Temas que não podem ser usados</h3>
          <ul class="theme-refused">
            {refused.map((theme) => (
              <Refused theme={theme} />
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
