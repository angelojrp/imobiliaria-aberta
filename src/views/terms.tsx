import type { SiteIdentity } from "../site/settings.js";
import type { DiffPart } from "../terms/diff.js";
import { fillConsent, TERMS, type TermKind, termFields, termTextMax } from "../terms/model.js";
import type { TermNotice } from "../terms/overview.js";
import { type StoredTerm, type TermState, textIfPublished } from "../terms/terms.js";
import { ActionButton, CsrfField, FieldError, formatDate, invalidAttrs, Section } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip, type Confirmation, ConfirmLink } from "./panel.js";
import { TermPageBody } from "./privacy.js";

/** Tela "Termos e privacidade" (#484, ADR-011, emenda da #481), só para o dono. */

export const TERMS_PATH = "/painel/configuracoes/termos";
export const termUrl = (kind: TermKind) => `${TERMS_PATH}/${kind}`;
export const termVersionUrl = (kind: TermKind, version: string) =>
  `${termUrl(kind)}/versoes/${version}`;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Pendências dos termos no Início, só para o dono. */
export function TermsPending({ items }: { items: readonly TermNotice[] }): JSX.Element {
  if (items.length === 0) return "";
  return (
    <section class="box pending" data-pending="termos" aria-labelledby="p-termos">
      <div class="pending-h">
        <h2 id="p-termos">Termos e privacidade</h2>
        <Chip tone="warn" icon="alert">
          <span safe>{String(items.length)}</span>
        </Chip>
      </div>
      <ul class="pending-list">
        {items.map((item) => (
          <li class="pending-item">
            <span class="stack">
              <b safe>{item.title}</b>
              <span class="small t2" safe>
                {item.text}
              </span>
            </span>
            <a class="btn btn-secondary btn-sm" href={termVersionUrl(item.kind, item.latest)}>
              Comparar
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Guia de vazamento e de pedidos sobre dados pessoais (#578). */
export const DATA_INCIDENT_GUIDE_URL =
  "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/guides/vazamento-e-pedido-de-dados.md";

/** Onde o dono acha o que fazer quando os dados vazam ou alguém pergunta por eles. */
export function DataIncidentGuide(): JSX.Element {
  return (
    <Section title="Vazamento e pedidos sobre dados" id="guia-dados">
      <p>
        O que fazer se você acha que dados vazaram, ou se uma pessoa pediu para ver, corrigir ou
        apagar os dela. O aviso de vazamento tem prazo curto.
      </p>
      <div class="row">
        <a
          class="btn btn-secondary btn-sm"
          href={DATA_INCIDENT_GUIDE_URL}
          rel="noopener noreferrer"
          target="_blank"
        >
          Abrir o guia
          <span class="sr-only"> de vazamento e pedidos sobre dados, em outra aba</span>
        </a>
      </div>
    </Section>
  );
}

/** Aviso fixo das telas de termos (ADR-011, emenda da #481 §1). */
export function TermsWarning(): JSX.Element {
  return (
    <div class="alert alert-warn" role="note" data-terms-warning>
      <Icon name="alert" />
      <span>
        <b>Você responde por estes textos.</b> Os que vêm com o sistema são um ponto de partida, não
        orientação jurídica. Peça a um advogado para revisar o que o seu site publica.
      </span>
    </div>
  );
}

/** De quem é o texto em vigor. */
function OriginChip({ term }: { term: StoredTerm }): JSX.Element {
  return term.origin === "owner" ? (
    <Chip tone="brand" icon="edit">
      <span>Texto seu</span>
    </Chip>
  ) : (
    <Chip tone="neutral" icon="info">
      <span>Texto inicial</span>
    </Chip>
  );
}

/** Lista de todos os termos: sai de TERMS, então um tipo novo aparece sozinho. */
export function TermList({
  items,
}: {
  items: readonly { state: TermState; months: number | null }[];
}): JSX.Element {
  return (
    <>
      {items.map(({ state, months }) => {
        const { kind, current, shown, outdated } = state;
        const { label, place, format } = TERMS[kind];
        return (
          <Section title={label} id={`termo-${kind}`}>
            <p class="small t2">{place}</p>
            <div class="row">
              <OriginChip term={current} />
              {outdated ? (
                <Chip tone="warn" icon="alert">
                  <span>Há um texto inicial novo</span>
                </Chip>
              ) : (
                ""
              )}
            </div>
            {format === "consent" ? (
              <blockquote class="term-text" safe>
                {fillConsent(shown, months)}
              </blockquote>
            ) : (
              ""
            )}
            <div class="row">
              <a
                class="btn btn-secondary btn-sm"
                href={termUrl(kind)}
                aria-label={`Editar: ${label}`}
              >
                <Icon name="edit" size={18} />
                Editar
              </a>
            </div>
          </Section>
        );
      })}
    </>
  );
}

/** O que o sistema escreve no lugar de cada campo. */
const FIELD_HELP: Record<string, string> = {
  prazo: "o prazo de guarda em vigor, por exemplo “6 meses”",
  nome: "o nome comercial do site",
  creci: "o CRECI, se estiver preenchido",
  contatos: "a lista dos seus contatos; use sozinho, numa linha",
  "prazo-alerta": "o prazo do alerta não confirmado",
  "prazo-ficha": "o prazo de guarda da ficha de cliente",
};

/** Marcas aceitas na página. */
const MARKS = [
  ["## Título {#endereco}", "título de seção; o {#endereco} é opcional e serve para links"],
  ["- item", "item de lista"],
  ["**palavra**", "negrito"],
  [
    "[texto](https://exemplo.com.br)",
    "link para https, mailto: ou uma página do site, como /sobre",
  ],
  ["linha em branco", "separa os parágrafos"],
] as const;

function TextHelp({ kind }: { kind: TermKind }): JSX.Element {
  const { format, retention } = TERMS[kind];
  const fields = termFields(kind);
  return (
    <div class="hint stack" id="termo-dica">
      <span safe>
        {format === "consent"
          ? `Uma frase curta, em texto simples, com até ${termTextMax(kind)} caracteres.`
          : `Até ${termTextMax(kind).toLocaleString("pt-BR")} caracteres, sem HTML.`}
      </span>
      {fields.length > 0 ? (
        <div>
          <span safe>
            {`O sistema preenche estes campos${retention ? " ({prazo} é obrigatório)" : ""}:`}
          </span>
          <ul>
            {fields.map((field) => (
              <li>
                <code safe>{`{${field}}`}</code>: <span safe>{FIELD_HELP[field] ?? ""}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        ""
      )}
      {format === "page" ? (
        <div>
          <span>Marcas aceitas:</span>
          <ul>
            {MARKS.map(([mark, meaning]) => (
              <li>
                <code>{mark}</code>: {meaning}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        ""
      )}
    </div>
  );
}

/** Como o titular vê o texto: a caixa do formulário ou a página. */
function TermPreview({
  kind,
  text,
  months,
  customerMonths,
  identity,
}: {
  kind: TermKind;
  text: string;
  months: number | null;
  customerMonths: number;
  identity: SiteIdentity;
}): JSX.Element {
  if (TERMS[kind].format === "page") {
    return (
      <div class="term-preview" data-term-preview>
        <TermPageBody
          identity={identity}
          text={text}
          months={months}
          customerMonths={customerMonths}
        />
      </div>
    );
  }
  // Na ficha de cliente, quem atende é que lê o texto e marca a concordância (#487).
  if (kind === "customer") {
    return (
      <div class="term-preview" data-term-preview>
        <blockquote class="term-text" safe>
          {fillConsent(text, months)}
        </blockquote>
      </div>
    );
  }
  return (
    <div class="term-preview" data-term-preview>
      <label class="check small t2">
        <input type="checkbox" disabled />
        <span>
          <span safe>{fillConsent(text, months)}</span> <a href="/privacidade">Privacidade</a>
        </span>
      </label>
    </div>
  );
}

/** "Voltar ao texto inicial": nada é apagado, então dá para publicar o texto de novo. */
export const RESTORE_TERM: Confirmation = {
  title: "Voltar ao texto inicial?",
  text: "O site passa a mostrar o texto que vem com o sistema e a acompanhar as atualizações dele. O seu texto continua guardado nas versões, e quem já aceitou mantém o que leu.",
  confirmLabel: "Voltar ao texto inicial",
  icon: "refresh",
};

function VersionList({ state }: { state: TermState }): JSX.Element {
  const { kind, current, versions } = state;
  return (
    <ul class="pending-list" data-term-versions>
      {versions.map((term) => (
        <li class="pending-item">
          <span class="stack">
            <b safe>{term.version}</b>
            <span class="small t2" safe>
              {`${term.origin === "owner" ? "Texto seu" : "Texto inicial"} · ${formatDate(term.publishedAt)}`}
            </span>
          </span>
          <span class="row">
            {term.version === current.version ? (
              <Chip tone="ok" icon="check-circle">
                <span>Em vigor</span>
              </Chip>
            ) : (
              ""
            )}
            <a
              class="btn btn-secondary btn-sm"
              href={termVersionUrl(kind, term.version)}
              aria-label={`Ver a versão ${term.version}`}
            >
              Ver
            </a>
          </span>
        </li>
      ))}
    </ul>
  );
}

export interface TermForm {
  /** Texto no campo: o que o site mostra, o de outra versão ou o digitado. */
  text: string;
  /**
   * Texto inicial que o dono tinha à vista ao digitar: volta igual na prévia e na
   * recusa, mesmo que uma atualização tenha trazido outro. Sem ele, o mais novo.
   */
  base?: string;
  error?: string;
  /** O texto do campo foi digitado e conferido: a prévia é dele. */
  preview?: boolean;
}

/** Tela de um termo: o texto, como fica no site e as versões. */
export function TermEditor({
  state,
  form,
  months,
  customerMonths,
  identity,
  csrf,
}: {
  state: TermState;
  form: TermForm;
  months: number | null;
  /** Prazo das fichas de cliente, que a página de privacidade também mostra. */
  customerMonths: number;
  identity: SiteIdentity;
  csrf: string;
}): JSX.Element {
  const { kind, current, shown, latest, previous, outdated } = state;
  const { format, place } = TERMS[kind];
  const url = termUrl(kind);
  const base = form.base ?? latest.version;
  const error = form.error && `Não dá para publicar: ${form.error}`;
  const invalid = invalidAttrs("termo-texto-erro", error);
  return (
    <>
      <TermsWarning />
      {outdated ? (
        <div class="alert alert-info alert-act" role="status">
          <Icon name="info" />
          <span>
            O sistema trouxe um texto inicial novo. O seu continua em vigor.
            {shown === current.text ? "" : " As seções novas já aparecem no fim dele."}
          </span>
          <a class="btn btn-secondary btn-sm" href={termVersionUrl(kind, latest.version)}>
            Comparar
          </a>
        </div>
      ) : (
        ""
      )}
      <Section title="Texto">
        <p class="small t2">{place}</p>
        <form class="stack" method="post" action={url}>
          <CsrfField token={csrf} />
          <input type="hidden" name="base" value={base} />
          <div class="field">
            <label class="label" for="termo-texto">
              Texto do termo
            </label>
            <textarea
              class="textarea"
              id="termo-texto"
              name="texto"
              rows={format === "page" ? "24" : "5"}
              maxlength={format === "page" ? undefined : String(termTextMax(kind))}
              required
              aria-invalid={invalid["aria-invalid"]}
              aria-describedby={error ? "termo-texto-erro termo-dica" : "termo-dica"}
              safe
            >
              {form.text}
            </textarea>
            <FieldError id="termo-texto-erro" message={error} />
            <TextHelp kind={kind} />
          </div>
          <p class="small t2">
            Publicar vale na hora para quem ler o site a partir de agora. Quem já deixou os dados
            continua com o texto que aceitou. O site não avisa essas pessoas da mudança: decida se
            você precisa avisar.
          </p>
          <div class="row">
            <button class="btn btn-primary" type="submit">
              Publicar
            </button>
            <button class="btn btn-secondary" type="submit" formaction={`${url}/previa#previa`}>
              <Icon name="eye" />
              Ver como fica
            </button>
          </div>
        </form>
      </Section>
      <Section
        title={
          form.preview
            ? "Como o seu texto fica"
            : kind === "customer"
              ? "Como está no painel"
              : "Como está no site"
        }
        id="previa"
      >
        {form.preview ? <p class="small t2">Ainda não publicado. Para valer, use Publicar.</p> : ""}
        <TermPreview
          kind={kind}
          text={form.preview ? textIfPublished(state, form.text, base) : shown}
          months={months}
          customerMonths={customerMonths}
          identity={identity}
        />
      </Section>
      <Section title="Versões" id="versoes">
        <p class="small t2">
          Nenhuma versão é apagada: cada registro guarda a que a pessoa aceitou.
        </p>
        <VersionList state={state} />
        <div class="row">
          {previous ? (
            <a class="btn btn-secondary btn-sm" href={termVersionUrl(kind, previous.version)}>
              Comparar com a anterior
            </a>
          ) : (
            ""
          )}
          {current.origin === "owner" ? (
            <ConfirmLink
              {...RESTORE_TERM}
              href={`${url}/voltar`}
              action={`${url}/voltar`}
              csrf={csrf}
              label="Voltar ao texto inicial"
            />
          ) : (
            ""
          )}
        </div>
      </Section>
    </>
  );
}

/** Diferenças marcadas por traço e sublinhado, e não só pela cor. */
function Diff({ parts }: { parts: readonly DiffPart[] }): JSX.Element {
  return (
    <div class="term-text term-diff" data-term-diff>
      {parts.map(({ kind, text }) => {
        if (kind === "same") return <span safe>{text}</span>;
        return kind === "removed" ? (
          <del>
            <span class="sr-only">[só na primeira: </span>
            <span safe>{text}</span>
            <span class="sr-only">]</span>
          </del>
        ) : (
          <ins>
            <span class="sr-only">[só na segunda: </span>
            <span safe>{text}</span>
            <span class="sr-only">]</span>
          </ins>
        );
      })}
    </div>
  );
}

function DiffSection({
  title,
  from,
  to,
  parts,
}: {
  title: string;
  from: string;
  to: string;
  parts: readonly DiffPart[];
}): JSX.Element {
  const changed = parts.some((part) => part.kind !== "same");
  return (
    <Section title={title}>
      {changed ? (
        <p class="small t2">
          <del>Riscado</del>: só <span safe>{from}</span>. <ins>Sublinhado</ins>: só{" "}
          <span safe>{to}</span>.
        </p>
      ) : (
        <p>Os dois textos são iguais.</p>
      )}
      {changed ? <Diff parts={parts} /> : ""}
    </Section>
  );
}

/** Uma versão guardada: o texto exato, quantos registros a aceitaram e a comparação. */
export function TermVersionView({
  state,
  term,
  accepted,
  diff,
  initialDiff,
  csrf,
}: {
  state: TermState;
  term: StoredTerm;
  /** Registros que aceitaram a versão; null na página, que ninguém aceita. */
  accepted: number | null;
  /** Desta versão para a em vigor; null se é a própria. */
  diff: readonly DiffPart[] | null;
  /** O que mudou no texto inicial desde o de onde o dono partiu; null fora desse caso. */
  initialDiff: readonly DiffPart[] | null;
  csrf: string;
}): JSX.Element {
  const { kind, current, latest, outdated } = state;
  const inForce = term.version === current.version;
  const toCompare = outdated && term.version === latest.version;
  return (
    <>
      <TermsWarning />
      <Section title="Texto da versão">
        <div class="row">
          <OriginChip term={term} />
          {inForce ? (
            <Chip tone="ok" icon="check-circle">
              <span>Em vigor</span>
            </Chip>
          ) : (
            ""
          )}
          <span class="small t2" safe>
            {formatDate(term.publishedAt)}
          </span>
        </div>
        <div class="term-text" data-term-version safe>
          {term.text}
        </div>
        {accepted === null ? (
          ""
        ) : (
          <p class="small t2" data-term-accepted safe>
            {accepted === 0
              ? "Nenhum registro guardado aceitou esta versão."
              : `${plural(accepted, "registro guardado aceitou", "registros guardados aceitaram")} esta versão.`}
          </p>
        )}
        {TERMS[kind].retention && accepted !== null ? (
          <p class="small t2">
            No lugar de {"{prazo}"}, cada pessoa leu o prazo que valia no dia. A página{" "}
            {kind === "customer" ? "da ficha" : "do contato"} mostra o texto já preenchido.
          </p>
        ) : (
          ""
        )}
      </Section>
      {initialDiff ? (
        <DiffSection
          title="O que mudou no texto inicial"
          from="no texto inicial de onde o seu partiu"
          to="no texto inicial novo"
          parts={initialDiff}
        />
      ) : (
        ""
      )}
      {diff ? (
        <DiffSection
          title="Comparação com o texto em vigor"
          from={`na versão ${term.version}`}
          to={`na versão em vigor (${current.version})`}
          parts={diff}
        />
      ) : (
        ""
      )}
      <div class="row">
        {inForce ? (
          ""
        ) : (
          <a class="btn btn-secondary" href={`${termUrl(kind)}?de=${term.version}`}>
            <Icon name="edit" />
            Editar a partir deste texto
          </a>
        )}
        {toCompare ? (
          <ActionButton
            action={`${termUrl(kind)}/manter`}
            csrf={csrf}
            label="Já comparei, manter o meu texto"
            fields={{ base: latest.version }}
          />
        ) : (
          ""
        )}
      </div>
    </>
  );
}
