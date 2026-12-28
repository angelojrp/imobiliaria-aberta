import { createHash, randomUUID } from "node:crypto";
import { and, eq, isNotNull, isNull, lte, or } from "drizzle-orm";
import type { BackgroundTasks } from "../contacts/background.js";
import { offers, properties, socialPosts } from "../db/schema.js";
import { type NoticeTimers, realTimers } from "../marketplace/notices.js";
import { type TaskGuard, unguarded } from "../tasks/runs.js";
import { isConnectionError, SendRefused } from "./connection.js";
import { IntegratorError, type PhotoState } from "./integrator.js";
import {
  CHECK_DELAYS_MS,
  DRAFT_CHECKS,
  POST_CLAIM_MS,
  type PostFailure,
  RESEND_LIMIT_MS,
  retryDelay,
  URL_CHECKS,
} from "./model.js";
import { notifyOwners, type SocialPost, type SocialPostsOptions, targetOf } from "./posts.js";
import { buildPreview, previewPhoto } from "./preview.js";

/**
 * Envio das postagens aprovadas (ADR-028 §4, #465), depois da resposta ao dono
 * e sem cron, no modelo do aviso de mudança (ADR-023).
 *
 * 1. As fotos vão uma a uma, com um identificador próprio cada.
 * 2. O identificador e o corpo exato do pedido que publica são gravados antes
 *    de ele sair, e toda nova tentativa repete os dois.
 * 3. O site consulta a situação até a postagem sair ou falhar.
 *
 * Num integrador de duas etapas (`publishPost`, #470), o passo 2 cria um rascunho,
 * grava o id dele e só então pede a publicação desse id. O pedido é registrado
 * antes de sair, como sem resposta (`requestedAt` e `failure`), e só é repetido
 * depois de o integrador dizer que a postagem continua rascunho.
 *
 * Até o passo 2, nada foi publicado: uma falha definitiva é `failed`. Depois
 * dele, sem resposta segura, a postagem pode ter saído: `unconfirmed`, e só o
 * dono tenta de novo. As funções que chamam o integrador conferem a aprovação
 * gravada (src/social/connection.ts).
 */

/** Intervalo máximo entre leituras do banco, para ver o que outro processo deixou. */
const POLL_INTERVAL_MS = 60_000;

type Changes = Partial<typeof socialPosts.$inferInsert>;

export interface DeliveryOptions
  extends Pick<SocialPostsOptions, "db" | "storage" | "connection" | "push" | "baseUrl" | "site"> {
  log: {
    info(details: object, message: string): void;
    warn(details: object, message: string): void;
  };
  now?: () => Date;
}

/** Outro processo assumiu a linha, ou ela foi apagada: esta rodada não grava mais nada. */
class ClaimLost extends Error {}
/** O processo está desligando: o próximo continua do ponto gravado. */
class Stopping extends Error {}

/** O pedido não foi atendido agora, mas pode ser depois. */
const isTransient = ({ code }: IntegratorError) =>
  code === "unavailable" || code === "limit-reached";

const after = (at: Date, ms: number) => new Date(at.getTime() + ms);

/** Identificador do envio de uma foto; muda com o arquivo, porque o corpo mudaria. */
function photoKey(requestKey: string, index: number, file: Buffer): string {
  const hash = createHash("sha256").update(file).digest("hex").slice(0, 16);
  return `${requestKey}-${index + 1}-${hash}`;
}

function readIds(json: string | null): string[] {
  try {
    const value: unknown = JSON.parse(json ?? "[]");
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
}

export function createDelivery(options: DeliveryOptions, stopped: () => boolean = () => false) {
  const { db, storage, connection, baseUrl, site, log, now = () => new Date() } = options;
  const { sender } = connection;

  const failed = (failure: PostFailure): Changes => ({ status: "failed", failure, dueAt: null });
  const unconfirmed = (failure: PostFailure): Changes => ({
    status: "unconfirmed",
    failure,
    dueAt: null,
  });
  /** O anúncio ou a conta mudou antes do envio: a aprovação não vale mais. */
  const askAgain: Changes = {
    status: "pending",
    failure: "changed",
    approvedAt: null,
    approvedBy: null,
    digest: null,
    requestKey: null,
    mediaIds: null,
    requestBody: null,
    requestedAt: null,
    externalId: null,
    dueAt: null,
  };

  /** O envio não começou; `sent` diz se um pedido anterior já pode ter publicado. */
  function refused({ code }: SendRefused, sent: boolean): Changes {
    if (code === "not-approved") return sent ? unconfirmed("unavailable") : askAgain;
    return sent ? unconfirmed(code) : failed(code);
  }

  /** Próxima tentativa, ou a desistência quando ela passaria do prazo. */
  function retry({ attempts }: SocialPost, since: Date, giveUp: Changes): Changes {
    const dueAt = after(now(), retryDelay(attempts));
    if (dueAt >= after(since, RESEND_LIMIT_MS)) return giveUp;
    return { attempts: attempts + 1, dueAt, failure: giveUp.failure };
  }

  /** O integrador atendeu o pedido que publica: começam as consultas da situação. */
  const accepted = ({ requestedAt }: SocialPost): Changes => ({
    requestedAt: requestedAt ?? now(),
    failure: null,
    attempts: 0,
    dueAt: after(now(), CHECK_DELAYS_MS[0] as number),
  });

  /** O integrador confirmou que saiu; a data é a da primeira confirmação. */
  const posted = ({ postedAt }: SocialPost, url: string | null): Changes => ({
    status: "posted",
    url,
    postedAt: postedAt ?? now(),
    failure: null,
    dueAt: null,
  });

  /** Próxima consulta, ou `unconfirmed` quando elas acabam. */
  function checkAgain({ attempts }: SocialPost): Changes {
    const delay = CHECK_DELAYS_MS[attempts + 1];
    if (delay === undefined) return unconfirmed("unavailable");
    return { attempts: attempts + 1, dueAt: after(now(), delay) };
  }

  const currentPreview = async (offerId: string) => {
    const target = targetOf(await connection.view());
    if (!target) throw new SendRefused("not-connected");
    return buildPreview(db, offerId, baseUrl, await site.identity(), target);
  };

  function guard(): void {
    if (stopped()) throw new Stopping();
  }

  /** Passos 1 e 2: fotos, corpo gravado e o pedido que publica. */
  async function publish(
    post: SocialPost,
    save: (changes: Changes) => Promise<void>,
  ): Promise<Changes> {
    const { id, requestKey, approvedAt } = post;
    if (!requestKey || !approvedAt) return askAgain;
    let { requestedAt } = post;
    // O pedido já saiu numa rodada anterior: a postagem pode existir.
    const resend = requestedAt !== null;
    try {
      if (!requestedAt) {
        if (now() >= after(approvedAt, RESEND_LIMIT_MS)) return failed("unavailable");
        const preview = await currentPreview(post.offerId);
        if (preview?.digest !== post.digest) return askAgain;

        const ids = readIds(post.mediaIds).slice(0, preview.photos.length);
        // De uma foto enviada em outra rodada, não se sabe a situação.
        let ready = ids.length === 0;
        for (let index = ids.length; index < preview.photos.length; index++) {
          const file = await previewPhoto(storage, preview, index);
          if (
            !file ||
            file.length > (targetOf(await connection.view())?.limits.photoMaxBytes ?? 0)
          ) {
            return failed("photo");
          }
          guard();
          const photo = await sender.uploadPhoto(id, {
            name: `foto-${index + 1}.jpg`,
            file,
            idempotencyKey: photoKey(requestKey, index, file),
          });
          if (photo.state === "failed") return failed("photo");
          if (photo.state === "processing") ready = false;
          ids.push(photo.id);
          await save({ mediaIds: JSON.stringify(ids) });
        }
        if (!ready) {
          const states: PhotoState[] = [];
          for (const photoId of ids) states.push(await sender.photoState(id, photoId));
          if (states.includes("failed")) return failed("photo");
          if (states.includes("processing")) {
            return retry(post, approvedAt, failed("photo"));
          }
        }
        // O envio das fotos leva tempo: a prévia ainda precisa ser a aprovada.
        if ((await currentPreview(post.offerId))?.digest !== post.digest) return askAgain;
        // O resumo cobre o integrador: aqui, o ligado é o aprovado.
        const integrator = (await connection.view())?.integrator;
        if (integrator?.id !== post.integrator || !post.accountId || !post.projectId) {
          return askAgain;
        }
        const requestBody = integrator.postBody({
          accountId: post.accountId,
          projectId: post.projectId,
          caption: preview.caption,
          photoIds: ids,
        });
        guard();
        if (integrator.publishPost) {
          await save({ requestBody });
          // Sem resposta, a próxima rodada cria outro: o que sobrar não é público.
          const draft = await sender.createPost(id);
          const created = { externalId: draft.id, attempts: 0, failure: null };
          await save(created);
          return publishDraft({ ...post, ...created }, save);
        }
        const at = now();
        await save({ requestBody, requestedAt: at });
        requestedAt = at;
      } else if (now() >= after(requestedAt, RESEND_LIMIT_MS)) {
        // A proteção contra duplicação pode ter vencido: não reenvia.
        return unconfirmed("unavailable");
      }
      guard();
      const created = await sender.createPost(id);
      return {
        ...accepted({ ...post, requestedAt }),
        externalId: created.id.slice(0, 100),
      };
    } catch (error) {
      if (error instanceof SendRefused) return refused(error, resend);
      if (!(error instanceof IntegratorError)) throw error;
      if (isTransient(error)) {
        return requestedAt
          ? retry(post, requestedAt, unconfirmed(error.code))
          : retry(post, approvedAt, failed(error.code));
      }
      // Recusa: num reenvio, não diz o que aconteceu com o pedido anterior.
      return resend ? unconfirmed(error.code) : failed(error.code);
    }
  }

  /**
   * Segunda etapa: pede a publicação do rascunho gravado. Só é chamada logo depois
   * de criá-lo ou de o integrador dizer que ele continua rascunho ({@link check}).
   */
  async function publishDraft(
    post: SocialPost,
    save: (changes: Changes) => Promise<void>,
  ): Promise<Changes> {
    const { id, approvedAt } = post;
    if (!approvedAt) return askAgain;
    const resend = post.requestedAt !== null;
    const requestedAt = post.requestedAt ?? now();
    if (now() >= after(post.requestedAt ?? approvedAt, RESEND_LIMIT_MS)) {
      return resend ? unconfirmed("unavailable") : failed("unavailable");
    }
    try {
      if ((await currentPreview(post.offerId))?.digest !== post.digest) {
        // O pedido anterior pode ter sido atendido, e a consulta ainda não o mostrar:
        // outra aprovação criaria outra postagem. O dono confere a rede social antes.
        return resend ? unconfirmed("changed") : askAgain;
      }
      guard();
      // Sem resposta até prova em contrário: uma queda aqui não deixa o pedido esquecido.
      await save({ requestedAt, failure: "unavailable" });
      await sender.publishPost(id);
      return accepted({ ...post, requestedAt });
    } catch (error) {
      if (error instanceof SendRefused) return refused(error, resend);
      if (!(error instanceof IntegratorError)) throw error;
      if (isTransient(error)) return retry(post, requestedAt, unconfirmed(error.code));
      if (error.code !== "rejected") return resend ? unconfirmed(error.code) : failed(error.code);
      return afterRefusal({ ...post, requestedAt }, resend);
    }
  }

  /** O integrador recusou publicar o rascunho: a situação diz se é porque ele já saiu. */
  async function afterRefusal(post: SocialPost, resend: boolean): Promise<Changes> {
    try {
      const result = await sender.postState(post.id);
      if (result.state === "published") {
        // A confirmação já vale, mesmo que só falte o link.
        return result.url ? posted(post, result.url) : { ...accepted(post), postedAt: now() };
      }
      if (result.state === "failed") return failed("not-published");
      if (result.state === "publishing") return accepted(post);
      return resend ? unconfirmed("rejected") : failed("rejected");
    } catch (error) {
      if (error instanceof SendRefused) return refused(error, true);
      if (!(error instanceof IntegratorError)) throw error;
      return retry(post, post.requestedAt ?? now(), unconfirmed("rejected"));
    }
  }

  /**
   * Passo 3: o que o integrador diz da postagem aceita. `postedAt` é gravado na
   * primeira resposta de que ela saiu, mesmo sem o link: daí em diante, uma
   * falha só impede de achar o link, e nunca volta a pôr a postagem em dúvida.
   *
   * No envio em duas etapas, também decide se o rascunho ainda precisa ser
   * publicado: só quando nenhum pedido saiu ou o último ficou sem resposta.
   */
  async function check(
    post: SocialPost,
    save: (changes: Changes) => Promise<void>,
  ): Promise<Changes> {
    const { postedAt, requestedAt, approvedAt } = post;
    if (!approvedAt) return askAgain;
    const sent = requestedAt !== null;
    const unanswered = !postedAt && (!sent || post.failure !== null);
    // Sem resposta, `attempts` conta os pedidos, e não as consultas.
    const seekUrl = unanswered || post.attempts < URL_CHECKS;
    const checkNext = () => (unanswered ? accepted(post) : checkAgain(post));
    try {
      if (!sent && (await currentPreview(post.offerId))?.digest !== post.digest) return askAgain;
      const result = await sender.postState(post.id);
      if (result.state === "published") {
        if (result.url || !seekUrl) return posted(post, result.url);
        return { ...checkNext(), postedAt: postedAt ?? now() };
      }
      if (postedAt) return seekUrl ? checkAgain(post) : posted(post, null);
      if (result.state === "failed") return failed("not-published");
      if (result.state === "publishing") return checkNext();
      if (unanswered) return publishDraft(post, save);
      return post.attempts < DRAFT_CHECKS ? checkAgain(post) : unconfirmed("unavailable");
    } catch (error) {
      const refusal = error instanceof SendRefused;
      if (!refusal && !(error instanceof IntegratorError)) throw error;
      const final = refusal || isConnectionError(error);
      if (postedAt) return final || !seekUrl ? posted(post, null) : checkAgain(post);
      if (refusal) return refused(error, sent);
      const giveUp = sent ? unconfirmed(error.code) : failed(error.code);
      if (isConnectionError(error)) return giveUp;
      return unanswered ? retry(post, requestedAt ?? approvedAt, giveUp) : checkAgain(post);
    }
  }

  /** O que mudou para o dono: registro sem chave nem legenda, e aviso no celular. */
  async function report(post: SocialPost, changes: Changes): Promise<void> {
    const { status, failure } = changes;
    if (!status) return;
    if (status === "posted") {
      log.info({ post: post.id }, "redes sociais: postagem publicada");
      return;
    }
    log.warn({ post: post.id, status, failure }, "redes sociais: postagem não concluída");
    const [offer] = await db
      .select({ title: properties.title })
      .from(offers)
      .innerJoin(properties, eq(properties.id, offers.propertyId))
      .where(eq(offers.id, post.offerId))
      .limit(1);
    const title =
      status === "pending"
        ? "Postagem precisa de nova aprovação"
        : status === "failed"
          ? "A postagem não saiu"
          : "Confira a postagem no Instagram";
    if (offer) await notifyOwners(options, post.id, title, offer.title);
    // Chave ou plano: a tela Redes sociais e o Início passam a mostrar o problema.
    if (
      failure === "invalid-key" ||
      failure === "plan-required" ||
      failure === "missing-permission"
    ) {
      await connection.check(0);
    }
  }

  /** Uma rodada de uma postagem: reserva, avança o que der e grava o resultado. */
  async function deliver(id: string, onFailure: (reason: unknown) => void): Promise<void> {
    const claim = randomUUID();
    const at = now();
    const [claimed] = await db
      .update(socialPosts)
      .set({ claim, claimedUntil: after(at, POST_CLAIM_MS) })
      .where(and(eq(socialPosts.id, id), due(at)));
    if (claimed.affectedRows === 0) return;
    const mine = and(
      eq(socialPosts.id, id),
      eq(socialPosts.claim, claim),
      eq(socialPosts.status, "sending"),
    );
    const save = async (changes: Changes) => {
      const time = now();
      const [result] = await db
        .update(socialPosts)
        .set({ claimedUntil: after(time, POST_CLAIM_MS), ...changes, updatedAt: time })
        .where(mine);
      if (result.affectedRows === 0) throw new ClaimLost();
    };
    const [post] = await db.select().from(socialPosts).where(mine).limit(1);
    if (!post) return;
    try {
      const changes = post.externalId ? await check(post, save) : await publish(post, save);
      await save({ ...changes, claim: null, claimedUntil: null });
      // Não saiu, ou não se sabe: a tela Tarefas agendadas também mostra (#502).
      if (changes.status === "failed" || changes.status === "unconfirmed") {
        onFailure(changes.failure ?? changes.status);
      }
      await report(post, changes);
    } catch (error) {
      if (error instanceof ClaimLost) return;
      if (!(error instanceof Stopping)) throw error;
      await save({ dueAt: now(), claim: null, claimedUntil: null });
    }
  }

  const due = (at: Date) =>
    and(
      eq(socialPosts.status, "sending"),
      lte(socialPosts.dueAt, at),
      or(isNull(socialPosts.claimedUntil), lte(socialPosts.claimedUntil, at)),
    );

  return {
    /** Avança as postagens vencidas, uma por vez: o integrador limita os envios por minuto. */
    async deliverDue(onFailure: (error: unknown) => void = () => undefined): Promise<void> {
      const rows = await db
        .select({ id: socialPosts.id })
        .from(socialPosts)
        .where(due(now()))
        .orderBy(socialPosts.dueAt);
      for (const { id } of rows) {
        if (stopped()) return;
        try {
          await deliver(id, onFailure);
        } catch (error) {
          // Só o tipo do erro: a mensagem do banco levaria a legenda.
          const { name, cause } = error as { name?: string; cause?: { code?: string } };
          log.warn({ post: id, name, code: cause?.code }, "redes sociais: envio interrompido");
          onFailure(cause?.code ?? name);
        }
      }
    },

    /** Próximo momento com algo a fazer: o prazo, ou o fim da reserva de outro processo. */
    async nextDue(): Promise<Date | null> {
      const rows = await db
        .select({ dueAt: socialPosts.dueAt, claimedUntil: socialPosts.claimedUntil })
        .from(socialPosts)
        .where(and(eq(socialPosts.status, "sending"), isNotNull(socialPosts.dueAt)));
      const times = rows.map((row) =>
        Math.max(row.dueAt?.getTime() ?? 0, row.claimedUntil?.getTime() ?? 0),
      );
      return times.length > 0 ? new Date(Math.min(...times)) : null;
    },
  };
}

export interface DispatcherOptions {
  timers?: NoticeTimers;
  background?: BackgroundTasks;
  /** Resultado da tarefa (#502); a reserva de cada postagem continua aqui. */
  guard?: TaskGuard;
}

/**
 * Disparo do envio sem cron. A aprovação chama `wake`, e o hook onResponse chama
 * `trigger`: a rodada começa depois da resposta ao dono. Ao fim de cada uma, o
 * temporizador é programado para o próximo prazo. Uma rodada por vez no processo;
 * a reserva no banco evita o envio repetido entre processos.
 */
export class SocialPostDispatcher {
  private running: Promise<void> | null = null;
  private awake = true;
  private nextCheckAt = 0;
  private timer: unknown = null;
  private closed = false;
  private readonly delivery: ReturnType<typeof createDelivery>;

  constructor(
    private readonly deps: DeliveryOptions,
    private readonly options: DispatcherOptions = {},
  ) {
    this.delivery = createDelivery(deps, () => this.closed);
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private get timers(): NoticeTimers {
    return this.options.timers ?? realTimers;
  }

  /** Há postagem aprovada a enviar: a próxima chamada de `trigger` começa uma rodada. */
  wake(): void {
    this.awake = true;
  }

  /** Começa uma rodada se houver o que fazer; nunca espera por ela. */
  trigger(): void {
    if (this.closed || this.running) return;
    if (!this.awake && this.now().getTime() < this.nextCheckAt) return;
    this.awake = false;
    const guard = this.options.guard ?? unguarded;
    const round = guard(this.now(), (run) => this.round(run.fail))
      .then(() => undefined)
      .catch((error: unknown) => {
        const { name } = error as { name?: string };
        this.deps.log.warn({ name }, "redes sociais: falha ao procurar postagens a enviar");
        // Banco fora do ar, por exemplo: tenta de novo sem depender de outro acesso.
        this.schedule(after(this.now(), POLL_INTERVAL_MS));
      })
      .finally(() => {
        this.running = null;
        if (this.awake) this.trigger();
      });
    this.running = round;
    this.options.background?.run(() => round);
  }

  private async round(onFailure: (error: unknown) => void): Promise<void> {
    await this.delivery.deliverDue(onFailure);
    this.schedule(await this.delivery.nextDue());
  }

  private schedule(next: Date | null): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
    const at = this.now().getTime();
    this.nextCheckAt = Math.min(next?.getTime() ?? Number.POSITIVE_INFINITY, at + POLL_INTERVAL_MS);
    if (!next || this.closed) return;
    this.timer = this.timers.set(
      () => {
        this.timer = null;
        this.wake();
        this.trigger();
      },
      Math.max(0, next.getTime() - at),
    );
  }

  /** Espera a rodada em andamento, se houver (testes). */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  /** Desligamento: cancela o temporizador e espera só o pedido em andamento. */
  async close(): Promise<void> {
    this.closed = true;
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
    await this.idle();
  }
}
