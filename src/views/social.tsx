import type { ConnectionProblem, ConnectionView } from "../social/connection.js";
import type { Integrator, IntegratorLink, SocialAccount } from "../social/integrator.js";
import { CsrfField, FieldError, formatDate, invalidAttrs } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip, type Confirmation } from "./panel.js";

/** Tela "Redes sociais" das Configurações (ADR-028, #464). */
export const SOCIAL_PANEL_PATH = "/painel/redes-sociais";
export const SOCIAL_ACCOUNT_PATH = `${SOCIAL_PANEL_PATH}/conta`;
export const SOCIAL_CHECK_PATH = `${SOCIAL_PANEL_PATH}/verificar`;
export const SOCIAL_DISCONNECT_PATH = `${SOCIAL_PANEL_PATH}/desligar`;
export const socialConnectPath = (integrator: Integrator) =>
  `${SOCIAL_PANEL_PATH}/ligar/${integrator.id}`;

/** Tamanho máximo do campo da chave. */
export const SOCIAL_KEY_MAX = 300;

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
  const pasteKey = { href: `${socialConnectPath(integrator)}#chave`, label: "Colar a chave nova" };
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
    case "unreadable-key":
      return {
        text: "A chave guardada não pode mais ser lida, porque a chave secreta do site (AUTH_SECRET) mudou.",
        here: { href: `${socialConnectPath(integrator)}#chave`, label: "Colar a chave de novo" },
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
  const { name, links } = integrator;
  return (
    <div class="stack" data-social-terms>
      <ul class="stats-fields">
        <li safe>
          {`A conta e o contrato são seus. O ${name} pode suspender a conta e mudar o preço e os termos.`}
        </li>
        <li>Os dados podem ser guardados fora do Brasil, por fornecedores dele.</li>
        <li>
          Cancelar a assinatura pode não apagar o que já foi enviado. Peça a exclusão direto a ele.
        </li>
        <li>Desligar neste painel não apaga o que já foi postado no Instagram.</li>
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

/** Passo a passo do integrador, com as permissões da chave. */
export function IntegratorSteps({ integrator }: { integrator: Integrator }): JSX.Element {
  return (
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
  );
}

/** Campo da chave, só de escrita: o que foi digitado nunca volta à página. */
export function SocialKeyForm({
  integrator,
  csrf,
  error,
}: {
  integrator: Integrator;
  csrf: string;
  error?: string | undefined;
}): JSX.Element {
  return (
    <form method="post" action={socialConnectPath(integrator)} class="pn-form">
      <CsrfField token={csrf} />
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
        Conferir e salvar
      </button>
    </form>
  );
}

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
  const usable = accounts.filter((account) => account.active);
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
              checked={account.active && account.id === checked}
              disabled={!account.active}
            />
            <span class="stack">
              <b safe>{accountLabel(account.name)}</b>
              {account.project.name ? (
                <span class="small t2" safe>{`Projeto ${account.project.name}`}</span>
              ) : (
                ""
              )}
              {account.active ? (
                ""
              ) : (
                <span class="small">Perdeu a autorização. Ligue de novo no integrador.</span>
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
        <div>
          <dt>Instagram</dt>
          <dd safe>{instagram}</dd>
        </div>
        <div>
          <dt>Última conferência</dt>
          <dd safe>{formatDate(view.checkedAt)}</dd>
        </div>
      </dl>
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
