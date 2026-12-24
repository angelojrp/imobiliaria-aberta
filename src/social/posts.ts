import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, ne, or } from "drizzle-orm";
import type { OfferPurpose } from "../catalog/model.js";
import type { Database } from "../db/client.js";
import { offers, properties, socialPosts, users } from "../db/schema.js";
import type { MediaStorage } from "../media/storage.js";
import type { PushService } from "../push/service.js";
import type { ConnectionView, SocialConnection } from "./connection.js";
import type { Integrator } from "./integrator.js";
import type { ListingChange, PostStatus } from "./model.js";
import {
  buildPreview,
  findOfferListing,
  type PostPreview,
  type PostTarget,
  previewPhoto,
} from "./preview.js";

/**
 * Postagens dos imóveis à espera do dono, aprovadas e enviadas (ADR-028, #465).
 * Este módulo só grava e lê a instalação: o envio fica em src/social/delivery.ts
 * e começa pela linha que `approve` grava.
 */

export type SocialPost = typeof socialPosts.$inferSelect;

/** Página da postagem no painel, também aberta pelo aviso no celular. */
export const SOCIAL_POSTS_PATH = "/painel/redes-sociais/postagens";
export const socialPostPath = (id: string) => `${SOCIAL_POSTS_PATH}/${id}`;

/** Situações que ainda pedem algo do dono ou do site. */
const OPEN: readonly PostStatus[] = ["pending", "sending", "failed", "unconfirmed"];
/** Situações em que o dono pode aprovar o envio. */
const APPROVABLE: readonly PostStatus[] = ["pending", "failed", "unconfirmed"];

/** Uma postagem e a oferta dela. */
export interface PostItem {
  post: SocialPost;
  propertyId: string;
  title: string;
  purpose: OfferPurpose;
  /** A oferta está no ar. */
  onAir: boolean;
  /** Mudança depois de postada que o dono ainda não tratou. */
  change: ListingChange | null;
}

/** Tudo o que a tela da postagem mostra. */
export interface PostPage extends PostItem {
  connection: ConnectionView | null;
  /**
   * O que recebeu a aprovação ou, antes dela, o ligado agora. Falta depois de
   * trocar ou desligar um serviço compatível: resta o nome.
   */
  integrator: Integrator | undefined;
  /** Nome dele, como estava na aprovação. */
  integratorName: string;
  /** Como a postagem sairia agora; null sem ligação ou com a oferta fora do ar. */
  preview: PostPreview | null;
}

/**
 * - `approved`: gravada; o envio começa depois da resposta;
 * - `changed`: a prévia mudou, e o dono precisa conferir a nova;
 * - `not-ready`: sem ligação que funcione, fora do ar, sem foto ou com a legenda longa;
 * - `stale`: a postagem já saiu desse estado, em outra aba ou aparelho.
 */
export type ApproveResult = "approved" | "changed" | "not-ready" | "stale";

export interface SocialPosts {
  /** Há um integrador ligado, com o Instagram escolhido. Não o chama. */
  connected(): Promise<boolean>;
  /**
   * Primeira publicação da oferta: deixa a postagem à espera do dono e o avisa
   * no celular. Não faz nada sem integrador ou se a oferta já teve postagem.
   */
  prepareFirst(offerId: string): Promise<void>;
  /** Pelo botão da tela Divulgar: a postagem em aberto da oferta ou uma nova; null se não dá. */
  prepare(offerId: string): Promise<string | null>;
  page(id: string): Promise<PostPage | null>;
  /** Foto da prévia, recortada como vai sair. */
  photo(id: string, index: number): Promise<Buffer | null>;
  approve(id: string, digest: string, ownerId: string): Promise<ApproveResult>;
  dismiss(id: string): Promise<boolean>;
  /** O dono conferiu na rede social que a postagem não confirmada saiu. */
  confirmPosted(id: string): Promise<boolean>;
  /** Consulta de novo a situação de uma postagem não confirmada que o integrador aceitou. */
  recheck(id: string): Promise<boolean>;
  /** O dono já corrigiu ou apagou a postagem do anúncio que mudou. */
  markChangeSeen(id: string): Promise<boolean>;
  /** Por oferta: a última postagem e as que ficaram diferentes do anúncio. */
  ofOffers(offerIds: readonly string[]): Promise<Map<string, PostItem[]>>;
  /** O que espera o dono, para o Início. */
  waiting(): Promise<PostItem[]>;
}

export interface SocialPostsOptions {
  db: Database;
  storage: MediaStorage;
  connection: SocialConnection;
  push: Pick<PushService, "notifyUsers">;
  /** BASE_URL, para o link curto da legenda. */
  baseUrl: string;
  /** false na demonstração: nenhuma postagem é preparada nem enviada (ADR-017). */
  enabled: boolean;
  /** Dispara uma tarefa depois da resposta (createBackgroundTasks). */
  run: (task: () => Promise<void>) => void;
  /** Pede ao despachante uma rodada depois da resposta. */
  wake: () => void;
  now?: () => Date;
}

/** Onde a postagem sairia agora, ou null sem Instagram escolhido. */
export function targetOf(view: ConnectionView | null): PostTarget | null {
  if (!view?.account) return null;
  return { integrator: view.integrator.id, account: view.account, limits: view.limits };
}

/** Avisa os donos no celular. O texto só leva o título público do anúncio. */
export async function notifyOwners(
  { db, push }: Pick<SocialPostsOptions, "db" | "push">,
  postId: string,
  title: string,
  body: string,
): Promise<void> {
  const owners = await db.select({ id: users.id }).from(users).where(eq(users.role, "owner"));
  await push.notifyUsers(
    owners.map((owner) => owner.id),
    { title, body, path: socialPostPath(postId), tag: `postagem-${postId}` },
  );
}

/** O que o anúncio tem de diferente da postagem e o dono ainda não tratou. */
function changeOf(
  post: SocialPost,
  offer: { onAir: boolean; priceCents: number },
): ListingChange | null {
  if (post.status !== "posted") return null;
  if (!offer.onAir) return post.changeSeen === "offline" ? null : "offline";
  return offer.priceCents === post.priceCents ? null : "price";
}

export function createSocialPosts(options: SocialPostsOptions): SocialPosts {
  const { db, storage, connection, baseUrl, enabled, run, wake, now = () => new Date() } = options;

  const itemQuery = () =>
    db
      .select({
        post: socialPosts,
        propertyId: properties.id,
        title: properties.title,
        purpose: offers.purpose,
        status: offers.status,
        available: offers.available,
        priceCents: offers.priceCents,
      })
      .from(socialPosts)
      .innerJoin(offers, eq(offers.id, socialPosts.offerId))
      .innerJoin(properties, eq(properties.id, offers.propertyId))
      .$dynamic();
  type Row = Awaited<ReturnType<typeof itemQuery>>[number];

  const offerOf = (row: Row) => ({
    onAir: row.status === "published" && row.available,
    priceCents: row.priceCents,
  });

  function toItem(row: Row): PostItem {
    const { post, propertyId, title, purpose } = row;
    const offer = offerOf(row);
    return { post, propertyId, title, purpose, onAir: offer.onAir, change: changeOf(post, offer) };
  }

  async function find(id: string): Promise<Row | undefined> {
    const [row] = await itemQuery().where(eq(socialPosts.id, id)).limit(1);
    return row;
  }

  /** Mudança de situação que só vale a partir do estado que a tela mostrou. */
  async function move(
    id: string,
    from: PostStatus,
    set: Partial<typeof socialPosts.$inferInsert>,
  ): Promise<boolean> {
    const [result] = await db
      .update(socialPosts)
      .set({ ...set, updatedAt: now() })
      .where(and(eq(socialPosts.id, id), eq(socialPosts.status, from)));
    return result.affectedRows === 1;
  }

  const connected = async () => enabled && targetOf(await connection.view()) !== null;

  /**
   * Cria a postagem à espera do dono. A linha da oferta fica travada na
   * transação: dois pedidos ao mesmo tempo não criam duas.
   */
  async function create(offerId: string, first: boolean): Promise<{ id: string; made: boolean }> {
    return db.transaction(async (tx) => {
      await tx.select({ id: offers.id }).from(offers).where(eq(offers.id, offerId)).for("update");
      const [last] = await tx
        .select({ id: socialPosts.id, status: socialPosts.status })
        .from(socialPosts)
        .where(eq(socialPosts.offerId, offerId))
        .orderBy(desc(socialPosts.createdAt), desc(socialPosts.id))
        .limit(1);
      if (last && (first || OPEN.includes(last.status))) return { id: last.id, made: false };
      const at = now();
      const id = randomUUID();
      await tx
        .insert(socialPosts)
        .values({ id, offerId, status: "pending", createdAt: at, updatedAt: at });
      return { id, made: true };
    });
  }

  /** Recorta as fotos antes de o dono abrir a tela: cada uma leva cerca de um segundo. */
  async function warmPhotos(offerId: string): Promise<void> {
    const target = targetOf(await connection.view());
    const preview = target ? await buildPreview(db, offerId, baseUrl, target) : null;
    for (let index = 0; preview && index < preview.photos.length; index++) {
      await previewPhoto(storage, preview, index);
    }
  }

  async function previewOf(offerId: string, view: ConnectionView | null) {
    const target = targetOf(view);
    return target ? buildPreview(db, offerId, baseUrl, target) : null;
  }

  return {
    connected,

    async prepareFirst(offerId) {
      if (!(await connected())) return;
      const listing = await findOfferListing(db, offerId);
      if (!listing) return;
      const { id, made } = await create(offerId, true);
      if (!made) return;
      run(async () => {
        await notifyOwners(options, id, "Postagem para aprovar", listing.property.title);
        await warmPhotos(offerId);
      });
    },

    async prepare(offerId) {
      if (!(await connected()) || !(await findOfferListing(db, offerId))) return null;
      const { id, made } = await create(offerId, false);
      if (made) run(() => warmPhotos(offerId));
      return id;
    },

    async page(id) {
      const row = await find(id);
      if (!row) return null;
      const view = await connection.view();
      const preview = await previewOf(row.post.offerId, view);
      const { integrator: approved, integratorName } = row.post;
      const integrator =
        !approved || approved === view?.integrator.id
          ? view?.integrator
          : connection.find(approved);
      return {
        ...toItem(row),
        connection: view,
        integrator,
        integratorName: integratorName ?? integrator?.name ?? "integrador",
        preview,
      };
    },

    async photo(id, index) {
      const row = await find(id);
      const preview = row ? await previewOf(row.post.offerId, await connection.view()) : null;
      return preview ? previewPhoto(storage, preview, index) : null;
    },

    async approve(id, digest, ownerId) {
      const row = await find(id);
      if (!enabled || !row || !APPROVABLE.includes(row.post.status)) return "stale";
      const view = await connection.view();
      const target = targetOf(view);
      const preview = await previewOf(row.post.offerId, view);
      if (!view || !target || !preview || view.problem || preview.problem) return "not-ready";
      if (preview.digest !== digest) return "changed";
      const at = now();
      const saved = await move(id, row.post.status, {
        status: "sending",
        approvedAt: at,
        approvedBy: ownerId,
        digest,
        integrator: target.integrator,
        integratorName: view.integrator.name,
        accountId: target.account.id,
        accountName: target.account.name,
        projectId: target.account.project.id,
        caption: preview.caption,
        priceCents: preview.priceCents,
        // Cada aprovação é um pedido novo: o integrador não o confunde com o anterior.
        requestKey: randomUUID(),
        mediaIds: null,
        requestBody: null,
        requestedAt: null,
        externalId: null,
        url: null,
        postedAt: null,
        failure: null,
        attempts: 0,
        dueAt: at,
        claim: null,
        claimedUntil: null,
        changeSeen: null,
      });
      if (!saved) return "stale";
      wake();
      return "approved";
    },

    dismiss: (id) => move(id, "pending", { status: "dismissed", failure: null }),

    async confirmPosted(id) {
      const row = await find(id);
      if (!row) return false;
      // O dono só sabe que saiu: a data é a do pedido de publicação.
      const postedAt = row.post.requestedAt ?? now();
      return move(id, "unconfirmed", { status: "posted", postedAt, failure: null });
    },

    async recheck(id) {
      const row = await find(id);
      if (!row?.post.externalId) return false;
      const moved = await move(id, "unconfirmed", {
        status: "sending",
        failure: null,
        attempts: 0,
        dueAt: now(),
        claim: null,
        claimedUntil: null,
      });
      if (moved) wake();
      return moved;
    },

    async markChangeSeen(id) {
      const row = await find(id);
      const change = row ? toItem(row).change : null;
      if (!row || !change) return false;
      // Preço tratado: a próxima comparação é com ele, e não com o da aprovação.
      return change === "price"
        ? move(id, "posted", { priceCents: row.priceCents, changeSeen: null })
        : move(id, "posted", { changeSeen: "offline" });
    },

    async ofOffers(offerIds) {
      const byOffer = new Map<string, PostItem[]>();
      if (offerIds.length === 0) return byOffer;
      const rows = await itemQuery()
        .where(inArray(socialPosts.offerId, [...offerIds]))
        .orderBy(desc(socialPosts.createdAt), desc(socialPosts.id));
      if (rows.length === 0) return byOffer;
      const live = await connected();
      const seen = new Set<string>();
      for (const row of rows) {
        const item = toItem(row);
        const { offerId, status } = item.post;
        const latest = !seen.has(offerId);
        seen.add(offerId);
        // Desligado o integrador, só fica o que já foi (ou pode ter ido) à rede social.
        const reached = status === "posted" || status === "unconfirmed" || status === "sending";
        if (!(latest && (live || reached)) && !item.change) continue;
        byOffer.set(offerId, [...(byOffer.get(offerId) ?? []), item]);
      }
      return byOffer;
    },

    async waiting() {
      const rows = await itemQuery()
        .where(
          or(
            inArray(socialPosts.status, ["pending", "failed", "unconfirmed"]),
            and(
              eq(socialPosts.status, "posted"),
              or(
                ne(offers.status, "published"),
                eq(offers.available, false),
                ne(offers.priceCents, socialPosts.priceCents),
              ),
            ),
          ),
        )
        .orderBy(asc(socialPosts.createdAt), asc(socialPosts.id));
      if (rows.length === 0) return [];
      const live = await connected();
      return rows
        .map(toItem)
        .filter(({ post, onAir, change }) =>
          post.status === "posted"
            ? change !== null
            : post.status === "unconfirmed" || (live && onAir),
        );
    },
  };
}
