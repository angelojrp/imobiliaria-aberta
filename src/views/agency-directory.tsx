import { type Static, Type } from "typebox";
import { DIRECTORY_CONSENT_TEXT, DIRECTORY_CONSENT_VERSION } from "../agency-directory/consent.js";
import {
  AGENCY_PROFILE_PATH,
  type AgencyProfile,
  type DirectoryStatusValue,
} from "../agency-directory/contract.js";
import type { MissingData } from "../agency-directory/profile.js";
import {
  DIRECTORY_DAY_MS,
  type DirectoryOverview,
  type NoticeState,
} from "../agency-directory/sync.js";
import { CsrfField, formatDate } from "./forms.js";
import type { IconName } from "./icons.js";
import { Chip } from "./panel.js";

/** Tela do dono para a lista pública de imobiliárias (ADR-025 §2 e §4, #418). */
export const DIRECTORY_PANEL_PATH = "/painel/lista-de-imobiliarias";

export const DirectoryEnableBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    /** Caixa do texto do aceite, desmarcada por padrão. */
    aceite: Type.Optional(Type.Literal(DIRECTORY_CONSENT_VERSION)),
    /** Resumo da prévia mostrada: o aceite vale para o que o dono viu. */
    previa: Type.String({ pattern: "^[0-9a-f]{64}$" }),
  },
  { additionalProperties: false },
);
export type DirectoryEnableBody = Static<typeof DirectoryEnableBody>;

const STATUS: Record<
  DirectoryStatusValue,
  { label: string; tone: "ok" | "warn" | "err" | "neutral"; icon: IconName; text: string }
> = {
  under_review: {
    label: "Em análise",
    tone: "warn",
    icon: "clock",
    text: "Quem mantém a lista confere cada site antes de publicar. Uma mudança de nome ou de CRECI também passa por essa análise.",
  },
  listed: {
    label: "Na lista",
    tone: "ok",
    icon: "check-circle",
    text: "O seu site aparece na lista pública.",
  },
  refused: {
    label: "Recusado",
    tone: "err",
    icon: "x-circle",
    text: "Quem mantém a lista recusou ou retirou o seu site. Para saber o motivo, use o canal informado na página da lista.",
  },
  not_listed: {
    label: "Fora da lista",
    tone: "neutral",
    icon: "info",
    text: "O serviço não tem o seu site. O site avisa de novo, no máximo uma vez por dia.",
  },
};

const MISSING: Record<MissingData, { label: string; href?: string; link?: string }> = {
  site: {
    label:
      "O endereço do site precisa começar com https:// e ter um domínio. Ele é definido na hospedagem, na variável BASE_URL.",
  },
  name: { label: "O nome comercial.", href: "/painel/site", link: "Preencher em Marca" },
  creci: { label: "O CRECI.", href: "/painel/site/sobre", link: "Preencher em Sobre" },
  cities: {
    label: "Ao menos uma cidade de atuação que esteja na lista de municípios do IBGE.",
    href: "/painel/site/inicio",
    link: "Preencher em Início",
  },
};

/** O que falta para o site poder aparecer, com o caminho para completar. */
export function MissingList({ missing }: { missing: readonly MissingData[] }): JSX.Element {
  return (
    <ul class="stats-fields" data-directory-missing>
      {missing.map((item) => {
        const { label, href, link } = MISSING[item];
        return (
          <li data-missing={item}>
            <span safe>{label}</span> {href ? <a href={href} safe>{`${link}`}</a> : ""}
          </li>
        );
      })}
    </ul>
  );
}

/** Exatamente o que o site publica, vindo da função que responde ao serviço. */
export function DirectoryPreview({
  profile,
  unmatchedCities,
}: {
  profile: AgencyProfile;
  unmatchedCities: readonly string[];
}): JSX.Element {
  return (
    <>
      <ul class="stats-fields" data-directory-preview>
        <li>
          Nome: <b safe>{profile.name}</b>
        </li>
        <li>
          CRECI: <b safe>{profile.creci}</b>
        </li>
        <li>
          Cidades de atuação:{" "}
          <b safe>{profile.cities.map((city) => `${city.name} – ${city.state}`).join("; ")}</b>
        </li>
        <li>
          Link para o site: <b safe>{profile.site}</b>
        </li>
      </ul>
      {unmatchedCities.length > 0 ? (
        <p class="hint" data-directory-unmatched>
          Ficam de fora, porque não estão na lista de municípios do IBGE ou existem em mais de uma
          UF: <span safe>{unmatchedCities.join("; ")}</span>.{" "}
          <a href="/painel/site/inicio">Corrigir as cidades</a>
        </p>
      ) : (
        ""
      )}
      <details class="fold">
        <summary>Ver o conteúdo exato</summary>
        <p class="hint">
          <span>{`É o que o site responde em ${AGENCY_PROFILE_PATH}. O código é o do município no IBGE.`}</span>
        </p>
        <pre class="stats-json" data-directory-json safe>
          {JSON.stringify(profile, null, 2)}
        </pre>
      </details>
    </>
  );
}

function NoticeLine({ notice }: { notice: NoticeState | null }): JSX.Element {
  if (!notice || notice.delivered) return "";
  const tried = notice.attemptAt
    ? `A última tentativa, em ${formatDate(new Date(notice.attemptAt))}, falhou. O site tenta de novo uma hora depois.`
    : "Ele sai em até uma hora, num acesso ao site.";
  const limit = new Date(Date.parse(notice.requestedAt) + DIRECTORY_DAY_MS);
  return (
    <p data-directory-notice="pending">
      <span safe>{`O aviso à lista ainda não foi entregue. ${tried}`}</span>
      {notice.option === "off" ? (
        <span safe>
          {` As tentativas param em ${formatDate(limit)}. A saída não depende do aviso: o serviço confere o site todo dia.`}
        </span>
      ) : (
        ""
      )}
    </p>
  );
}

function StatusChip({ value }: { value: DirectoryStatusValue }): JSX.Element {
  const { label, tone, icon } = STATUS[value];
  return (
    <Chip tone={tone} icon={icon}>
      <span data-directory-status={value} safe>
        {label}
      </span>
    </Chip>
  );
}

/** Situação do site na lista. Sem o aceite, ou faltando um dado, ela é local. */
export function DirectorySituation({ view }: { view: DirectoryOverview }): JSX.Element {
  if (view.option !== "on") {
    return (
      <>
        <p>
          <StatusChip value="not_listed" />
        </p>
        <p>
          {view.option === "stale"
            ? "O endereço do site, o da lista ou o texto do aceite mudou, e o aceite anterior deixou de valer. Nada é publicado nem enviado. Para aparecer, aceite de novo."
            : "Você não participa da lista. Nada é publicado nem enviado."}
        </p>
        {view.notice?.option === "off" ? <NoticeLine notice={view.notice} /> : ""}
      </>
    );
  }
  if (!view.draft.profile) {
    return (
      <>
        <p>
          <StatusChip value="not_listed" />
        </p>
        <p>
          A opção está ligada, mas falta um dado obrigatório. O site deixou de publicar os dados e
          sai da lista em até 24 horas. Complete para voltar:
        </p>
        <MissingList missing={view.draft.missing} />
      </>
    );
  }
  const { status, notice } = view;
  return (
    <>
      {status?.status ? (
        <>
          <p>
            <StatusChip value={status.status} />
          </p>
          <p safe>{STATUS[status.status].text}</p>
        </>
      ) : (
        <p data-directory-status="unknown">
          Ainda não há resposta da lista. A situação aparece aqui a partir de uma hora depois do
          aviso.
        </p>
      )}
      {status?.readAt ? (
        <p class="hint" safe>{`Situação lida em ${formatDate(new Date(status.readAt))}.`}</p>
      ) : (
        ""
      )}
      {status && !status.ok ? (
        <p class="hint" data-directory-status-failed safe>
          {`A consulta de ${formatDate(new Date(status.checkedAt))} não teve resposta. A próxima sai ao abrir esta página, uma hora depois.`}
        </p>
      ) : (
        ""
      )}
      <NoticeLine notice={notice} />
    </>
  );
}

/** Onde aparece, quem responde, o que a lista não faz e como sair. */
export function DirectoryExplanation({ service }: { service: string }): JSX.Element {
  return (
    <ul class="stats-fields" data-directory-explanation>
      <li>
        <b>Onde aparece:</b> numa página aberta a todos e aos buscadores, com as imobiliárias e os
        corretores que usam a Imobiliária Aberta. Cada site passa por uma análise antes de aparecer.
      </li>
      <li>
        <b>Quem responde pela lista:</b> quem mantém o serviço em <span safe>{service}</span>,
        identificado na página da lista. Você continua respondendo pelo seu site.
      </li>
      <li>
        <b>O que o site envia:</b> só o endereço dele, para avisar quando você liga ou desliga e
        para consultar a situação. O serviço lê o resto no seu site.
      </li>
      <li>
        <b>O que nunca aparece:</b> WhatsApp, telefone, e-mail, endereço do escritório, equipe e
        imóveis.
      </li>
      <li>
        <b>O que você não autoriza:</b> a leitura dos seus imóveis nem a conexão a um marketplace.
      </li>
      <li>
        <b>Como sair:</b> use o botão Sair da lista, que fica nesta página. O site para de publicar
        os dados na hora, e eles são apagados da lista em até 24 horas. Cópias feitas antes disso
        por buscadores ou por outras pessoas podem continuar no ar.
      </li>
      <li>
        <b>Estatísticas anônimas:</b> são outra escolha, e uma não muda a outra. O mesmo serviço
        pode receber as duas, mas separadas: elas nunca saem do site com menos de uma hora de
        intervalo, e nada liga uma à outra.
      </li>
    </ul>
  );
}

export function DirectoryEnableForm({
  csrf,
  digest,
  error,
}: {
  csrf: string;
  digest: string;
  error?: string | undefined;
}): JSX.Element {
  return (
    <form
      method="post"
      action={`${DIRECTORY_PANEL_PATH}/ligar`}
      class="stack"
      data-directory-enable
    >
      <CsrfField token={csrf} />
      <input type="hidden" name="previa" value={digest} />
      {error ? (
        <p class="alert alert-err" role="alert" safe>
          {error}
        </p>
      ) : (
        ""
      )}
      <label class="check">
        <input type="checkbox" name="aceite" value={DIRECTORY_CONSENT_VERSION} required />{" "}
        <span>{DIRECTORY_CONSENT_TEXT}</span>
      </label>
      <div class="row">
        <button type="submit" class="btn btn-primary">
          Aparecer na lista
        </button>
      </div>
    </form>
  );
}

export function DirectoryDisableForm({ csrf }: { csrf: string }): JSX.Element {
  return (
    <form method="post" action={`${DIRECTORY_PANEL_PATH}/desligar`} data-directory-disable>
      <CsrfField token={csrf} />
      <button type="submit" class="btn btn-secondary">
        Sair da lista
      </button>
    </form>
  );
}
