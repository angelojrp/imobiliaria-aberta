import type { PostStatus } from "../social/model.js";
import { type PostItem, socialPostPath } from "../social/posts.js";
import { formatDate } from "./forms.js";
import { Icon, type IconName } from "./icons.js";
import { Chip } from "./panel.js";

/** Situação da postagem no Instagram (#465), no imóvel e nas telas da postagem. */

const STATUS: Record<
  PostStatus,
  { label: string; tone: "ok" | "warn" | "err" | "neutral" | "line"; icon: IconName }
> = {
  pending: { label: "Aguardando aprovação", tone: "warn", icon: "clock" },
  dismissed: { label: "Dispensada", tone: "line", icon: "close" },
  sending: { label: "Enviando", tone: "neutral", icon: "refresh" },
  posted: { label: "Postada", tone: "ok", icon: "check-circle" },
  failed: { label: "Falhou", tone: "err", icon: "x-circle" },
  unconfirmed: { label: "Não confirmada", tone: "warn", icon: "alert" },
};

export function PostStatusChip({ status }: { status: PostStatus }): JSX.Element {
  const { label, tone, icon } = STATUS[status];
  return (
    <Chip tone={tone} icon={icon}>
      <span data-post-status={status} safe>
        {label}
      </span>
    </Chip>
  );
}

/** O que ficou diferente na rede social, e o site não corrige sozinho. */
export const CHANGE_TEXT = {
  offline: "O anúncio saiu do ar, e a postagem pode continuar no Instagram.",
  price: "O preço mudou no anúncio, e a postagem ainda mostra como estava.",
} as const;

/** Postagens de uma oferta, no Resumo do imóvel. Só o dono vê. */
export function OfferPosts({ posts }: { posts?: readonly PostItem[] | undefined }): JSX.Element {
  if (!posts || posts.length === 0) return "";
  return (
    <div class="small stack" data-offer-posts>
      {posts.map(({ post, change }) => (
        <div class="stack">
          <p class="row">
            <span class="t2">Instagram:</span>
            <PostStatusChip status={post.status} />
            {post.status === "posted" ? <span safe>{`em ${formatDate(post.postedAt)}`}</span> : ""}
            <a href={socialPostPath(post.id)}>
              {post.status === "pending" ? "Ver e aprovar" : "Ver a postagem"}
            </a>
          </p>
          {change ? (
            <div class="alert alert-warn" role="status" data-post-change={change}>
              <Icon name="alert" />
              <span>
                <span>{CHANGE_TEXT[change]}</span>{" "}
                <a href={socialPostPath(post.id)}>Corrigir ou apagar</a>
              </span>
            </div>
          ) : (
            ""
          )}
        </div>
      ))}
    </div>
  );
}
