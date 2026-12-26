import { OFFER_PURPOSE_LABELS } from "../catalog/model.js";
import { SOCIAL_VARIANTS } from "../media/variants.js";
import type { PostFailure } from "../social/model.js";
import {
  attemptOf,
  type PostItem,
  type PostPage,
  SOCIAL_POSTS_PATH,
  socialPostPath,
} from "../social/posts.js";
import type { PostPreview } from "../social/preview.js";
import { ActionButton, CsrfField, formatDate, Section } from "./forms.js";
import { Icon } from "./icons.js";
import { Chip } from "./panel.js";
import { MoreLink, PENDING_LIMIT } from "./pending.js";
import { propertyTabUrl } from "./property-tabs.js";
import { accountLabel, SOCIAL_PANEL_PATH, SocialProblem, socialConnectPath } from "./social.js";
import { CHANGE_TEXT, PostStatusChip } from "./social-post-status.js";

/** Postagem do imóvel no Instagram: aprovação, situação e avisos (ADR-028, #465). */

/** Link da postagem na rede social, em outra aba. */
function PostedLink({ url, label }: { url: string; label: string }): JSX.Element {
  return (
    <a
      class="btn btn-secondary btn-sm"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      data-post-link
    >
      <Icon name="external" size={18} />
      <span safe>{label}</span>
    </a>
  );
}

/** O que cada item do Início pede. */
function waitingText({ post, change }: PostItem): { text: string; action: string } {
  if (change) return { text: CHANGE_TEXT[change], action: "Resolver" };
  switch (post.status) {
    case "failed":
      return { text: "A postagem não saiu.", action: "Ver o motivo" };
    case "unconfirmed":
      return { text: "Confira no Instagram se a postagem saiu.", action: "Conferir" };
    default:
      return { text: "Aguardando a sua aprovação.", action: "Ver e aprovar" };
  }
}

/** Grupo aberto por inteiro no Início (`?ver=`). */
export const WAITING_POSTS = "postagens";

/** Postagens que esperam o dono, nas pendências do Início. */
export function WaitingPosts({
  items,
  all,
}: {
  items: readonly PostItem[];
  all: boolean;
}): JSX.Element {
  if (items.length === 0) return "";
  const shown = all ? items : items.slice(0, PENDING_LIMIT);
  return (
    <section class="box pending" data-pending={WAITING_POSTS} aria-labelledby="p-postagens">
      <div class="pending-h">
        <h2 id="p-postagens">Postagens no Instagram</h2>
        <Chip tone="warn" icon="alert">
          <span safe>{String(items.length)}</span>
        </Chip>
      </div>
      <ul class="pending-list">
        {shown.map((item) => {
          const { text, action } = waitingText(item);
          const name = `${item.title}, ${OFFER_PURPOSE_LABELS[item.purpose]}`;
          return (
            <li class="pending-item">
              <span class="stack">
                <a class="pending-title" href={propertyTabUrl(item.propertyId)} safe>
                  {item.title}
                </a>
                <span class="small t2" safe>
                  {`${OFFER_PURPOSE_LABELS[item.purpose]} · ${text}`}
                </span>
              </span>
              <a
                class="btn btn-secondary btn-sm"
                href={socialPostPath(item.post.id)}
                aria-label={`${action}: ${name}`}
                safe
              >
                {action}
              </a>
            </li>
          );
        })}
      </ul>
      {shown.length < items.length ? (
        <MoreLink
          href={`/painel?ver=${WAITING_POSTS}#p-postagens`}
          count={items.length - shown.length}
          label="em Postagens no Instagram"
        />
      ) : (
        ""
      )}
    </section>
  );
}

/** Na tela Divulgar, só para o dono e com o integrador ligado. */
export function SharePost({
  offerId,
  last,
  csrf,
}: {
  offerId: string;
  /** Última postagem da oferta, se houve. */
  last: PostItem | undefined;
  csrf: string;
}): JSX.Element {
  const status = last?.post.status;
  const done = status === "posted" || status === "dismissed";
  return (
    <section class="box pn-sec" aria-labelledby="divulgar-postar" data-share-post>
      <h2 id="divulgar-postar">Postar no Instagram</h2>
      <p class="small t2">
        O site prepara a postagem com as primeiras fotos e a legenda do Instagram desta tela, sem as
        suas edições. Você confere e aprova antes de sair.
      </p>
      {last && status ? (
        <p class="row small">
          <PostStatusChip status={status} />
          {status === "posted" ? <span safe>{`em ${formatDate(last.post.postedAt)}`}</span> : ""}
          <a href={socialPostPath(last.post.id)}>Ver a postagem</a>
        </p>
      ) : (
        ""
      )}
      {!last || done ? (
        <form method="post" action={SOCIAL_POSTS_PATH} class="stack">
          <CsrfField token={csrf} />
          <input type="hidden" name="oferta" value={offerId} />
          {status === "posted" ? (
            <p class="hint">
              Outra postagem não substitui a anterior. Se quiser só uma, apague a antiga no
              Instagram.
            </p>
          ) : (
            ""
          )}
          <p>
            <button type="submit" class="btn btn-primary">
              <Icon name="instagram" />
              {last ? "Preparar outra postagem" : "Preparar a postagem"}
            </button>
          </p>
        </form>
      ) : (
        ""
      )}
    </section>
  );
}

/** Motivo da falha e onde resolver, em texto fixo. */
function failureContent(
  failure: PostFailure | null,
  { integrator, integratorName: name, propertyId, post }: PostPage,
): { text: string; href?: string; label?: string } {
  const screen = { href: SOCIAL_PANEL_PATH, label: "Abrir Redes sociais" };
  const service = integrator
    ? { href: integrator.links.accounts, label: `Abrir o ${name}` }
    : screen;
  switch (failure) {
    case "changed":
      return {
        text: `O anúncio mudou, e o ${name} não confirmou se a postagem com os dados antigos saiu.`,
      };
    case "invalid-key":
      return {
        text: `A chave do ${name} deixou de valer: ela venceu ou foi revogada. Crie outra e cole em Redes sociais.`,
        ...screen,
      };
    case "missing-permission":
      return {
        text: `A chave do ${name} não tem uma das permissões que a postagem exige: criar posts, enviar mídias ou ver os posts. Crie outra chave com as permissões do passo a passo.`,
        href: integrator ? socialConnectPath(integrator) : SOCIAL_PANEL_PATH,
        label: "Ver o passo a passo",
      };
    case "plan-required":
      return { text: `A sua conta no ${name} está sem plano ativo.`, ...service };
    case "limit-reached":
      return {
        text:
          post.status === "failed"
            ? `O limite do seu plano no ${name} acabou. Nada foi postado. Espere o limite renovar ou mude de plano, e tente de novo.`
            : `O limite do seu plano no ${name} acabou, e o site não conseguiu confirmar se a postagem saiu.`,
        ...service,
      };
    case "rejected":
      return {
        text: `O ${name} recusou a postagem. Confira se o Instagram continua ligado lá.`,
        ...service,
      };
    case "not-published":
      return {
        text: `O Instagram não aceitou a postagem. O ${name} mostra o motivo.`,
        ...service,
      };
    case "photo":
      return {
        text: "Uma das fotos não pôde ser enviada. Troque a foto e tente de novo.",
        href: propertyTabUrl(propertyId, "fotos"),
        label: "Abrir as fotos",
      };
    case "not-connected":
      return { text: "O integrador foi desligado ou trocado antes da resposta.", ...screen };
    case "account-changed":
      return { text: "O Instagram do site foi trocado antes da resposta.", ...screen };
    default:
      return {
        text:
          post.status === "failed"
            ? `O ${name} não respondeu a tempo. Nada foi postado.`
            : `O ${name} não confirmou se a postagem saiu.`,
      };
  }
}

/** Endereço de uma foto da prévia; o resumo na URL troca a imagem quando a prévia muda. */
const previewPhotoUrl = (id: string, preview: PostPreview, index: number) =>
  `${socialPostPath(id)}/fotos/${index + 1}?v=${preview.digest.slice(0, 12)}`;

/** A conta, as fotos e a legenda como vão sair. */
function PreviewContent({ page, preview }: { page: PostPage; preview: PostPreview }): JSX.Element {
  const { width, height } = SOCIAL_VARIANTS[preview.frame];
  const total = preview.photos.length;
  return (
    <div class="stack" data-post-preview>
      <p>
        <span class="t2">Sai no Instagram </span>
        <b data-post-account safe>
          {accountLabel(preview.account.name)}
        </b>
      </p>
      {total > 0 ? (
        <>
          <ol class="post-photos" aria-label="Fotos da postagem, na ordem">
            {preview.photos.map((_photo, index) => (
              <li>
                <img
                  src={previewPhotoUrl(page.post.id, preview, index)}
                  alt={`Foto ${index + 1} de ${total}`}
                  width={String(width)}
                  height={String(height)}
                  loading={index > 2 ? "lazy" : "eager"}
                />
              </li>
            ))}
          </ol>
          <p class="hint">
            {total === 1
              ? "A foto sai com este recorte. "
              : "As fotos saem nesta ordem e com este recorte, que segue a primeira. "}
            <a href={propertyTabUrl(page.propertyId, "fotos")}>Mudar as fotos do anúncio</a>
          </p>
        </>
      ) : (
        ""
      )}
      <p class="label">Legenda</p>
      <p class="pre post-caption" data-post-caption safe>
        {preview.caption}
      </p>
      <p class="hint">
        A legenda sai dos dados do anúncio.{" "}
        <a href={propertyTabUrl(page.propertyId, "dados")}>Mudar os dados do imóvel</a>
      </p>
    </div>
  );
}

const PREVIEW_PROBLEMS = {
  "no-photos": "O Instagram só aceita postagem com foto. Envie pelo menos uma no anúncio.",
  "caption-too-long":
    "A legenda passa do limite do Instagram. Reduza as características do imóvel ou poste pela tela Divulgar.",
} as const;

/** Prévia com os botões; `retry` quando já houve um envio. */
function ApprovalSection({ page, csrf }: { page: PostPage; csrf: string }): JSX.Element {
  const { post, connection, preview } = page;
  const url = socialPostPath(post.id);
  const retry = post.status !== "pending";
  const ready = preview !== null && !preview.problem && !connection?.problem;
  return (
    <Section title={retry ? "Tentar de novo" : "Como vai sair"} id="previa">
      {!connection?.account ? (
        <p>
          Falta ligar o Instagram do site. <a href={SOCIAL_PANEL_PATH}>Abrir Redes sociais</a>
        </p>
      ) : !preview ? (
        <p data-post-offline>
          O anúncio não está no ar, então não há o que postar.{" "}
          <a href={propertyTabUrl(page.propertyId)}>Abrir o imóvel</a>
        </p>
      ) : (
        <>
          {preview.problem ? (
            <div class="alert alert-warn" role="status" data-preview-problem={preview.problem}>
              <Icon name="alert" />
              <span>{PREVIEW_PROBLEMS[preview.problem]}</span>
            </div>
          ) : (
            ""
          )}
          <PreviewContent page={page} preview={preview} />
        </>
      )}
      {ready ? (
        <form method="post" action={`${url}/aprovar`} class="stack" id="aprovar">
          <CsrfField token={csrf} />
          <input type="hidden" name="previa" value={preview.digest} />
          <input type="hidden" name="tentativa" value={attemptOf(post)} />
          {post.status === "unconfirmed" ? (
            <label class="check">
              <input type="checkbox" name="conferi" value="1" required />
              <span>Conferi o Instagram, e a postagem não saiu.</span>
            </label>
          ) : (
            ""
          )}
          <p>
            <button type="submit" class="btn btn-primary">
              {retry ? "Tentar de novo" : "Aprovar e postar"}
            </button>
          </p>
        </form>
      ) : (
        ""
      )}
      <p>
        <ActionButton
          action={`${url}/dispensar`}
          csrf={csrf}
          label={post.status === "unconfirmed" ? "Não saiu, e não vou tentar" : "Dispensar"}
          fields={{ tentativa: attemptOf(post) }}
        />
      </p>
    </Section>
  );
}

/** Conta, data e legenda do que foi aprovado. */
function ApprovedContent({ post, integratorName }: PostPage): JSX.Element {
  return (
    <>
      <dl class="dl">
        <div>
          <dt>Integrador</dt>
          <dd data-post-integrator safe>
            {integratorName}
          </dd>
        </div>
        <div>
          <dt>Instagram</dt>
          <dd safe>{accountLabel(post.accountName ?? "")}</dd>
        </div>
        <div>
          <dt>Aprovada em</dt>
          <dd safe>{formatDate(post.approvedAt)}</dd>
        </div>
      </dl>
      <details>
        <summary>Legenda aprovada</summary>
        <p class="pre post-caption" safe>
          {post.caption ?? ""}
        </p>
      </details>
    </>
  );
}

/** Corpo da tela da postagem, por situação. */
export function PostContent({ page, csrf }: { page: PostPage; csrf: string }): JSX.Element {
  const { post, change, changeId, integratorName: name } = page;
  const { status } = post;
  const url = socialPostPath(post.id);
  const failure = failureContent(post.failure, page);
  const approvable = status === "pending" || status === "failed" || status === "unconfirmed";
  return (
    <>
      {approvable ? <SocialProblem view={page.connection} home /> : ""}
      <Section title="Situação" id="situacao">
        <p>
          <PostStatusChip status={status} />
        </p>
        {status === "pending" ? (
          post.failure === "changed" ? (
            <div class="alert alert-warn" role="status" data-post-again>
              <Icon name="alert" />
              <span>
                O anúncio ou o Instagram do site mudou depois da sua aprovação, e nada foi postado.
                Confira a prévia e aprove de novo.
              </span>
            </div>
          ) : (
            <p>Nada saiu deste site. A postagem só vai ao Instagram depois da sua aprovação.</p>
          )
        ) : status === "dismissed" ? (
          <p>
            Nada foi postado. Para postar este imóvel, prepare a postagem de novo na{" "}
            <a href={`${propertyTabUrl(page.propertyId)}/divulgar?finalidade=${page.purpose}`}>
              tela Divulgar
            </a>
            .
          </p>
        ) : status === "sending" ? (
          post.attempts > 0 && (!post.externalId || post.failure) ? (
            <p safe>
              {post.failure === "limit-reached"
                ? `O limite do seu plano no ${name} acabou por enquanto. O site tenta de novo sozinho, sem duplicar a postagem.`
                : `O ${name} ainda não respondeu. O site tenta de novo sozinho, sem duplicar a postagem.`}
            </p>
          ) : (
            <p>O envio leva cerca de um minuto. Pode fechar esta página.</p>
          )
        ) : status === "posted" ? (
          <p data-post-posted>
            <span safe>{`Saiu em ${formatDate(post.postedAt)}.`}</span> O site não sabe se ela
            continua no ar: confira no Instagram.
          </p>
        ) : (
          <div class={`alert ${status === "failed" ? "alert-err" : "alert-warn"}`} role="status">
            <Icon name={status === "failed" ? "x-circle" : "alert"} />
            <span data-post-failure={post.failure ?? ""}>
              <span safe>{failure.text}</span>
              {status === "unconfirmed" ? (
                <> Abra o Instagram e veja se ela está lá antes de tentar de novo.</>
              ) : (
                ""
              )}
              {failure.href ? (
                <>
                  {" "}
                  <a href={failure.href} safe>
                    {failure.label ?? ""}
                  </a>
                </>
              ) : (
                ""
              )}
            </span>
          </div>
        )}
        {change ? (
          <div class="alert alert-warn" role="status" data-post-change={change}>
            <Icon name="alert" />
            <span>
              <span>{CHANGE_TEXT[change]}</span> O site não altera o que já foi postado: corrija ou
              apague a postagem no Instagram.
            </span>
          </div>
        ) : (
          ""
        )}
        {post.approvedAt ? <ApprovedContent {...page} /> : ""}
        <div class="row">
          {status === "posted" && post.url ? (
            <PostedLink url={post.url} label="Ver no Instagram" />
          ) : (
            ""
          )}
          {changeId ? (
            <ActionButton
              action={`${url}/tratada`}
              csrf={csrf}
              label="Já corrigi ou apaguei"
              fields={{ mudanca: changeId }}
            />
          ) : (
            ""
          )}
          {status === "sending" ? (
            <a class="btn btn-secondary btn-sm" href={url}>
              Atualizar a situação
            </a>
          ) : (
            ""
          )}
          {status === "unconfirmed" ? (
            <>
              {post.externalId && page.connection?.integrator.id === post.integrator ? (
                <ActionButton
                  action={`${url}/consultar`}
                  csrf={csrf}
                  label={`Consultar o ${name} de novo`}
                />
              ) : (
                ""
              )}
              <ActionButton
                action={`${url}/saiu`}
                csrf={csrf}
                label="A postagem saiu"
                fields={{ tentativa: attemptOf(post) }}
              />
            </>
          ) : (
            ""
          )}
        </div>
      </Section>
      {approvable ? <ApprovalSection page={page} csrf={csrf} /> : ""}
    </>
  );
}
