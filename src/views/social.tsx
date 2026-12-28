import type { ConnectionProblem, ConnectionView } from "../social/connection.js";
import type {
  CompatibleService,
  Integrator,
  IntegratorLink,
  SocialAccount,
} from "../social/integrator.js";
import { serviceDigest } from "../social/integrators/compatible/service.js";
import { CsrfField, FieldError, formatDate, invalidAttrs } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip, type Confirmation } from "./panel.js";

/** Tela "Redes sociais" das Configurações (ADR-028, #464). */
export const SOCIAL_PANEL_PATH = "/painel/redes-sociais";
export const SOCIAL_ACCOUNT_PATH = `${SOCIAL_PANEL_PATH}/conta`;
export const SOCIAL_CHECK_PATH = `${SOCIAL_PANEL_PATH}/verificar`;
export const SOCIAL_DISCONNECT_PATH = `${SOCIAL_PANEL_PATH}/desligar`;
/** Serviço compatível, pelo endereço (#466). */
export const SOCIAL_SERVICE_PATH = `${SOCIAL_PANEL_PATH}/ligar/outro-servico`;
export const SOCIAL_AUTHORIZE_PATH = `${SOCIAL_SERVICE_PATH}/autorizar`;
/** Contrato público, para quem oferece um serviço. */
const CONTRACT_URL =
  "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/api/social-integrator/README.md";
export const socialConnectPath = (integrator: Integrator) =>
  integrator.service ? SOCIAL_SERVICE_PATH : `${SOCIAL_PANEL_PATH}/ligar/${integrator.id}`;
/** Onde colar outra chave; num serviço compatível, depois de conferir o endereço de novo. */
const pasteKeyPath = (integrator: Integrator) =>
  integrator.service ? SOCIAL_SERVICE_PATH : `${socialConnectPath(integrator)}#chave`;

/** Tamanho máximo dos campos da chave e do endereço. */
export const SOCIAL_KEY_MAX = 300;
export const SOCIAL_ADDRESS_MAX = 500;

/** Link para o serviço do dono, em outra aba. */
function ServiceLink({ href, label }: IntegratorLink): JSX.Element {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" safe>
      {label}
    </a>
  );
}

/** Nome do perfil; com @ só quando parece um nome de usuário. */
export const accountLabel = (name: string) => (/^[\w.]+$/.test(name) ? `@${name}` : name);

/** O que aconteceu, e onde resolver: no integrador ou nesta tela. */
function problemContent(
  problem: ConnectionProblem,
  { integrator, account }: ConnectionView,
): { text: string; fix?: IntegratorLink; here?: IntegratorLink } {
  const { name, links } = integrator;
  const profile = account ? `O Instagram ${accountLabel(account.name)}` : "O Instagram escolhido";
  const newKey = { href: links.keys, label: `Criar outra chave no ${name}` };
  const pasteKey = { href: pasteKeyPath(integrator), label: "Colar a chave nova" };
  switch (problem) {
    case "invalid-key":
      return {
        text: `A chave do ${name} deixou de valer: ela venceu ou foi revogada.`,
        fix: newKey,
        here: pasteKey,
      };
    case "missing-permission":
      return {
        text: `A chave do ${name} não tem mais todas as permissões de que o site precisa.`,
        fix: newKey,
        here: pasteKey,
      };
    case "plan-required":
      return {
        text: `A sua conta no ${name} está sem plano ativo.`,
        fix: { href: links.accounts, label: `Abrir o ${name}` },
      };
    case "account-expired":
      return {
        text: `${profile} perdeu a autorização no ${name} e precisa ser ligado de novo lá.`,
        fix: { href: links.accounts, label: `Ligar de novo no ${name}` },
      };
    case "account-missing":
      return {
        text: `${profile} não está mais ligado no ${name}.`,
        fix: { href: links.accounts, label: `Ligar no ${name}` },
        here: { href: SOCIAL_ACCOUNT_PATH, label: "Escolher outro Instagram" },
      };
    case "account-personal":
      return {
        text: `${profile} passou a ser uma conta pessoal, e só a conta profissional posta sozinha. Mude para comercial ou de criador de conteúdo no aplicativo do Instagram e ligue de novo no ${name}.`,
        fix: { href: links.accounts, label: `Ligar de novo no ${name}` },
        here: { href: SOCIAL_ACCOUNT_PATH, label: "Escolher outro Instagram" },
      };
    case "account-locked":
      return {
        text: `${profile} está bloqueado no ${name}, em geral pelo limite de canais do plano.`,
        fix: { href: links.accounts, label: `Abrir o ${name}` },
        here: { href: SOCIAL_ACCOUNT_PATH, label: "Escolher outro Instagram" },
      };
    case "unreadable-key":
      return {
        text: "A chave guardada não pode mais ser lida, porque a chave secreta do site (AUTH_SECRET) mudou.",
        here: { href: pasteKeyPath(integrator), label: "Colar a chave de novo" },
      };
  }
}

/**
 * Aviso de que a chave ou a conta deixou de valer, com o link para resolver.
 * Aparece na tela e no Início do dono; no Início, leva também à tela.
 */
export function SocialProblem({
  view,
  home = false,
}: {
  view: ConnectionView | null;
  home?: boolean;
}): JSX.Element {
  if (!view?.problem) return "";
  const { text, fix, here } = problemContent(view.problem, view);
  return (
    <div class="alert alert-warn" role="status" data-social-problem={view.problem}>
      <Icon name="alert" />
      <span>
        <b>O site não consegue postar no Instagram.</b> <span safe>{text}</span>{" "}
        {fix ? <ServiceLink {...fix} /> : ""}
        {fix && here ? " · " : ""}
        {here ? (
          <a href={here.href} safe>
            {here.label}
          </a>
        ) : (
          ""
        )}
        {home ? (
          <>
            {" · "}
            <a href={SOCIAL_PANEL_PATH}>Ver em Redes sociais</a>
          </>
        ) : (
          ""
        )}
      </span>
    </div>
  );
}

/** Texto comum: o que a ligação faz e o que é preciso ter. */
export function SocialIntro(): JSX.Element {
  return (
    <div class="stack">
      <p>
        O site prepara a postagem do imóvel, e você aprova aqui no painel. Nada é postado sem a sua
        aprovação.
      </p>
      <p>
        Quem publica é um <b>integrador</b>: um serviço que você contrata e que já tem a autorização
        do Instagram. A conta nele é sua, com preço e termos próprios. O projeto Imobiliária Aberta
        não recebe nada por isso.
      </p>
      <div class="alert alert-info">
        <Icon name="info" />
        <span>
          <b>O seu Instagram precisa ser uma conta comercial ou de criador de conteúdo.</b> Conta
          pessoal não serve. A troca é gratuita, nas configurações do aplicativo do Instagram.
        </span>
      </div>
    </div>
  );
}

/** Restrições do ADR-028 §7, iguais para todo integrador, e os documentos dele. */
export function SocialTerms({ integrator }: { integrator: Integrator }): JSX.Element {
  const { name, links, notes = [] } = integrator;
  return (
    <div class="stack" data-social-terms>
      <ul class="stats-fields">
        <li safe>
          {`A conta e o contrato são seus. O ${name} pode suspender a conta e mudar o preço e os termos.`}
        </li>
        <li>Os dados podem ser guardados fora do Brasil, por fornecedores dele.</li>
        <li>
          Cancelar a assinatura pode não apagar o que já foi enviado, que pode ficar guardado por
          anos. Peça a exclusão direto a ele.
        </li>
        <li>
          Se a chave vazar, revogue-a nele e avise-o. Os termos podem dar um prazo curto para o
          aviso.
        </li>
        <li>Desligar neste painel não apaga o que já foi postado no Instagram.</li>
        {notes.map((note) => (
          <li safe>{note}</li>
        ))}
      </ul>
      <p>
        <ServiceLink href={links.terms} label="Termos de serviço" />
        {" · "}
        <ServiceLink href={links.privacy} label="Política de privacidade" />
        {" · "}
        <ServiceLink href={links.service} label={`Conhecer o ${name}`} />
      </p>
    </div>
  );
}

/** O que acontece com as postagens ao trocar de integrador (ADR-028 §9). */
export function SwitchNotice({ current }: { current: Integrator }): JSX.Element {
  return (
    <div class="stack" data-social-switch>
      <p
        safe
      >{`Ao ligar outro integrador, a chave do ${current.name} é apagada deste site. Revogue-a também lá.`}</p>
      <ul class="stats-fields">
        <li>As postagens que já saíram continuam no painel, com o nome de quem as publicou.</li>
        <li>As que esperam por você continuam à espera, para sair pelo integrador novo.</li>
        <li>Uma aprovada que ainda não foi enviada não sai: é preciso aprovar de novo.</li>
        <li>Uma já enviada e sem confirmação fica como não confirmada. Confira o Instagram.</li>
        <li>Um rascunho que tenha ficado no integrador anterior continua lá, sem ficar público.</li>
      </ul>
    </div>
  );
}

/** Lista para escolher ou trocar; `current` é o integrador já ligado. */
export function IntegratorList({
  integrators,
  current,
}: {
  integrators: readonly Integrator[];
  current?: Integrator | undefined;
}): JSX.Element {
  return (
    <ul class="shortcuts" data-integrators>
      {integrators.map((integrator) => (
        <li>
          <a class="box shortcut" href={socialConnectPath(integrator)}>
            <Icon name={integrator === current ? "refresh" : "share"} size={24} />
            <span>
              <b safe>{integrator.name}</b>
              <span class="small t2">
                {integrator === current ? "Trocar a chave" : "Ver o passo a passo para ligar"}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Entrada para um serviço fora da lista; `current` quando o ligado é um deles. */
export function OtherServiceLink({
  current,
}: {
  current?: CompatibleService | undefined;
}): JSX.Element {
  const hint = current
    ? `Trocar a chave do ${current.name} ou usar outro endereço`
    : "Informar o endereço do serviço que você contratou";
  return (
    <ul class="shortcuts" data-other-service>
      <li>
        <a class="box shortcut" href={SOCIAL_SERVICE_PATH}>
          <Icon name={current ? "refresh" : "share"} size={24} />
          <span>
            <b>Outro serviço compatível</b>
            <span class="small t2" safe>
              {hint}
            </span>
          </span>
        </a>
      </li>
    </ul>
  );
}

/** Endereço do serviço compatível. */
export function ServiceAddressForm({
  address,
  csrf,
  error,
}: {
  address: string;
  csrf: string;
  error?: string | undefined;
}): JSX.Element {
  return (
    <form method="post" action={SOCIAL_SERVICE_PATH} class="pn-form">
      <CsrfField token={csrf} />
      <label class="field">
        <span class="label">Endereço do serviço</span>
        <input
          class="input"
          name="endereco"
          type="text"
          inputmode="url"
          required
          maxlength={String(SOCIAL_ADDRESS_MAX)}
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
          placeholder="integrador.exemplo.com.br"
          value={address}
          {...invalidAttrs("erro-endereco", error)}
        />
        <FieldError id="erro-endereco" message={error} />
        <span class="hint">
          O serviço informa este endereço a quem o contrata. Nada é ligado agora: antes, você
          confere quem ele é e o que será enviado.
        </span>
      </label>
      <button type="submit" class="btn btn-primary">
        Conferir o serviço
      </button>
      <p class="hint">
        Você oferece um serviço desses?{" "}
        <ServiceLink href={CONTRACT_URL} label="Veja o contrato para integradores" />
      </p>
    </form>
  );
}

/** O que o dono precisa ver antes de autorizar um serviço fora da lista. */
export function ServiceReview({ service }: { service: CompatibleService }): JSX.Element {
  return (
    <div class="stack" data-service-review>
      <dl class="dl">
        <div>
          <dt>Endereço</dt>
          <dd class="dl-address" data-service-origin safe>
            {service.origin}
          </dd>
        </div>
        <div>
          <dt>Nome que ele informa</dt>
          <dd safe>{service.name}</dd>
        </div>
      </dl>
      <div class="alert alert-warn">
        <Icon name="alert" />
        <span>
          <b>O projeto Imobiliária Aberta não avaliou este serviço.</b> Continue só se foi você que
          o contratou e se o endereço acima é o dele. Com a chave, ele publica no seu Instagram.
        </span>
      </div>
    </div>
  );
}

/** O que sai da instalação para o serviço, e quando (ADR-028 §6). */
export function ServiceData({ service }: { service: CompatibleService }): JSX.Element {
  return (
    <div class="stack" data-service-data>
      <ul class="stats-fields">
        <li>
          <b>Ao ligar e uma vez por dia:</b> a chave, para conferir se ela vale e ler as contas do
          Instagram ligadas lá.
        </li>
        <li>
          <b>Em cada postagem que você aprovar:</b> as fotos do anúncio, a legenda e o link do
          anúncio.
        </li>
        <li>
          <b>Nunca:</b> dados de interessados, proprietários e clientes, a referência interna e as
          coordenadas do imóvel.
        </li>
      </ul>
      <p>
        O que ele faz com esses dados está na política dele:{" "}
        <ServiceLink
          href={service.links.privacy}
          label={`Política de privacidade do ${service.name}`}
        />
      </p>
    </div>
  );
}

/** Guia fora do painel, para quem está decidindo ou travou num passo. */
function GuideLink({ integrator: { name, guide } }: { integrator: Integrator }): JSX.Element {
  if (!guide) return "";
  return (
    <p data-social-guide>
      <ServiceLink href={guide} label={`Guia do ${name}, do cadastro à primeira postagem`} />
    </p>
  );
}

/** Passo a passo do integrador, com as permissões da chave. */
export function IntegratorSteps({ integrator }: { integrator: Integrator }): JSX.Element {
  return (
    <>
      <GuideLink integrator={integrator} />
      <ol class="guide-steps" data-social-steps>
        {integrator.steps.map(({ title, items, link, permissions }) => (
          <li>
            <b safe>{title}</b>
            <ul>
              {items.map((item) => (
                <li safe>{item}</li>
              ))}
            </ul>
            {permissions ? (
              <div class="form-grid two">
                <div data-social-keep>
                  <p class="label">Deixe marcadas</p>
                  <ul>
                    {permissions.keep.map((item) => (
                      <li safe>{item}</li>
                    ))}
                  </ul>
                </div>
                <div data-social-uncheck>
                  <p class="label">Desmarque</p>
                  <ul>
                    {permissions.uncheck.map((item) => (
                      <li safe>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : (
              ""
            )}
            {link ? (
              <p>
                <ServiceLink {...link} />
              </p>
            ) : (
              ""
            )}
          </li>
        ))}
      </ol>
    </>
  );
}

/**
 * Campo da chave, só de escrita: o que foi digitado nunca volta à página. Num
 * serviço compatível, leva também o endereço e o resumo do que o dono viu.
 */
export function SocialKeyForm({
  integrator,
  csrf,
  error,
}: {
  integrator: Integrator;
  csrf: string;
  error?: string | undefined;
}): JSX.Element {
  const { service } = integrator;
  return (
    <form
      method="post"
      action={service ? SOCIAL_AUTHORIZE_PATH : socialConnectPath(integrator)}
      class="pn-form"
    >
      <CsrfField token={csrf} />
      {service ? (
        <>
          <input type="hidden" name="endereco" value={service.origin} />
          <input type="hidden" name="apresentacao" value={serviceDigest(service)} />
        </>
      ) : (
        ""
      )}
      <label class="field">
        <span class="label" safe>{`Chave do ${integrator.name}`}</span>
        <input
          class="input"
          name="chave"
          type="password"
          required
          maxlength={String(SOCIAL_KEY_MAX)}
          autocomplete="off"
          {...invalidAttrs("erro-chave", error)}
        />
        <FieldError id="erro-chave" message={error} />
        <span class="hint" safe>
          {`${integrator.keyHint} O site a guarda cifrada e nunca mais a mostra.`}
        </span>
      </label>
      <button type="submit" class="btn btn-primary">
        {service ? "Autorizar e ligar" : "Conferir e salvar"}
      </button>
    </form>
  );
}

const ACCOUNT_BLOCKERS = {
  personal:
    "Conta pessoal: só a conta profissional posta sozinha. No aplicativo do Instagram, mude para comercial ou de criador de conteúdo e ligue de novo no integrador.",
  locked: "Bloqueada no integrador, em geral pelo limite do plano. Resolva lá.",
} as const;

/** Escolha do Instagram do site entre as contas ligadas no integrador. */
export function AccountForm({
  accounts,
  selected,
  csrf,
  error,
}: {
  accounts: readonly SocialAccount[];
  selected: string | undefined;
  csrf: string;
  error?: string | undefined;
}): JSX.Element {
  const isUsable = (account: SocialAccount) => account.active && !account.blocker;
  const usable = accounts.filter(isUsable);
  // Com uma conta só, não há o que escolher: basta confirmar.
  const checked = usable.length === 1 ? usable[0]?.id : selected;
  return (
    <form method="post" action={SOCIAL_ACCOUNT_PATH} class="pn-form">
      <CsrfField token={csrf} />
      <fieldset class="stack" {...invalidAttrs("erro-conta", error)}>
        <legend class="label">Instagram do site</legend>
        {accounts.map((account) => (
          <label class="radio-card">
            <input
              type="radio"
              name="conta"
              value={account.id}
              required
              checked={isUsable(account) && account.id === checked}
              disabled={!isUsable(account)}
            />
            <span class="stack">
              <b safe>{accountLabel(account.name)}</b>
              {account.project.name ? (
                <span class="small t2" safe>{`Projeto ${account.project.name}`}</span>
              ) : (
                ""
              )}
              {isUsable(account) ? (
                ""
              ) : (
                <span class="small" data-account-unusable={account.blocker ?? "expired"}>
                  {!account.active
                    ? "Perdeu a autorização. Ligue de novo no integrador."
                    : ACCOUNT_BLOCKERS[account.blocker ?? "locked"]}
                </span>
              )}
            </span>
          </label>
        ))}
        <FieldError id="erro-conta" message={error} />
      </fieldset>
      <button type="submit" class="btn btn-primary" disabled={usable.length === 0}>
        Usar este Instagram
      </button>
    </form>
  );
}

/** Situação da ligação, com o que dá para fazer nela. */
export function SocialSituation({
  view,
  csrf,
}: {
  view: ConnectionView;
  csrf: string;
}): JSX.Element {
  const { integrator, account, problem } = view;
  const instagram = account ? accountLabel(account.name) : "Nenhum escolhido";
  return (
    <div class="stack" data-social-state={problem ? "problem" : account ? "on" : "no-account"}>
      <p>
        {problem ? (
          <Chip tone="warn" icon="alert">
            Precisa de atenção
          </Chip>
        ) : account ? (
          <Chip tone="ok" icon="check-circle">
            Ligado
          </Chip>
        ) : (
          <Chip tone="warn" icon="alert">
            Falta escolher o Instagram
          </Chip>
        )}
      </p>
      <dl class="dl">
        <div>
          <dt>Integrador</dt>
          <dd safe>{integrator.name}</dd>
        </div>
        {integrator.service ? (
          <div>
            <dt>Endereço</dt>
            <dd class="dl-address" safe>
              {integrator.service.origin}
            </dd>
          </div>
        ) : (
          ""
        )}
        <div>
          <dt>Instagram</dt>
          <dd safe>{instagram}</dd>
        </div>
        <div>
          <dt>Última conferência</dt>
          <dd safe>{formatDate(view.checkedAt)}</dd>
        </div>
      </dl>
      <GuideLink integrator={integrator} />
      {view.lastAttemptFailed ? (
        <p class="hint" data-social-unavailable safe>
          {`O ${integrator.name} não respondeu à última tentativa. A situação acima é a anterior, e o site tenta de novo mais tarde.`}
        </p>
      ) : (
        ""
      )}
      <div class="row">
        <a
          class={`btn btn-sm ${account ? "btn-secondary" : "btn-primary"}`}
          href={SOCIAL_ACCOUNT_PATH}
        >
          {account ? "Trocar o Instagram" : "Escolher o Instagram"}
        </a>
        <form method="post" action={SOCIAL_CHECK_PATH} class="inline">
          <CsrfField token={csrf} />
          <button type="submit" class="btn btn-secondary btn-sm">
            Verificar agora
          </button>
        </form>
      </div>
    </div>
  );
}

/** Confirmação de desligar: a mesma consequência no diálogo e na página. */
export const disconnectConfirmation = ({ integrator }: ConnectionView): Confirmation => ({
  title: `Desligar o ${integrator.name}?`,
  text: `A chave é apagada deste site, e ele deixa de postar no Instagram. O que já foi postado continua lá. Depois, revogue a chave também no ${integrator.name}.`,
  confirmLabel: "Desligar",
  icon: "x-circle",
});
