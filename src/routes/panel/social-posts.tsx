import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { OFFER_PURPOSE_LABELS } from "../../catalog/model.js";
import type { SiteSettings } from "../../site/settings.js";
import { MAX_POST_PHOTOS } from "../../social/model.js";
import { type SocialPosts, socialPostPath } from "../../social/posts.js";
import { Notice, type NoticeMessage, noticeFor, ok, warn } from "../../views/forms.js";
import { PanelHead, PanelPage, panelShell } from "../../views/panel.js";
import { propertyTabUrl } from "../../views/property-tabs.js";
import { SOCIAL_PANEL_PATH } from "../../views/social.js";
import { PostContent } from "../../views/social-post.js";
import { panelOf } from "./context.js";

/** Avisos por código fixo; nunca refletidos da URL. */
const NOTICES: Record<string, NoticeMessage> = {
  aprovada: ok("Aprovada. O envio começou."),
  mudou: warn("O anúncio mudou depois que a página abriu. Confira a prévia nova e aprove de novo."),
  "nao-pronta": warn("Ainda não dá para postar. Veja abaixo o que falta."),
  "outra-aba": warn("A situação da postagem mudou em outra aba. Nada foi feito agora."),
  conferir: warn("Confira o Instagram e marque a caixa antes de tentar de novo."),
  dispensada: ok("Postagem dispensada. Nada foi postado."),
  saiu: ok("Anotado: a postagem saiu."),
  consultando: ok("O site está consultando a situação de novo."),
  "mudou-de-novo": warn("O anúncio mudou depois que a página abriu. Confira o Instagram de novo."),
  tratada: ok("Anotado. O aviso saiu das pendências."),
};

const Params = Type.Object(
  { id: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const PhotoParams = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    photo: Type.Integer({ minimum: 1, maximum: MAX_POST_PHOTOS }),
  },
  { additionalProperties: false },
);
const PageQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const PhotoQuery = Type.Object(
  { v: Type.Optional(Type.String({ maxLength: 20 })) },
  { additionalProperties: false },
);
const Csrf = Type.Optional(Type.String({ maxLength: 200 }));
const CsrfBody = Type.Object({ _csrf: Csrf }, { additionalProperties: false });
const PrepareBody = Type.Object(
  { _csrf: Csrf, oferta: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
/** Situação e pedido que a tela mostrou (attemptOf). */
const Attempt = Type.String({ maxLength: 60 });
const DecideBody = Type.Object(
  { _csrf: Csrf, tentativa: Attempt },
  { additionalProperties: false },
);
const ChangeBody = Type.Object(
  { _csrf: Csrf, mudanca: Type.String({ maxLength: 40 }) },
  { additionalProperties: false },
);
const ApproveBody = Type.Object(
  {
    _csrf: Csrf,
    tentativa: Attempt,
    previa: Type.String({ pattern: "^[0-9a-f]{64}$" }),
    conferi: Type.Optional(Type.Literal("1")),
  },
  { additionalProperties: false },
);

/**
 * Postagem de um imóvel (/painel/redes-sociais/postagens/:id, ADR-028, #465): a
 * prévia, a aprovação e a situação. Registrada dentro de socialPanelRoutes, que
 * exige o dono. Nenhuma rota chama o integrador: a aprovação grava a linha, e o
 * envio começa depois da resposta (src/social/delivery.ts).
 */
export const socialPostRoutes: FastifyPluginAsyncTypebox<{
  site: SiteSettings;
  posts: SocialPosts;
}> = async (app, { site, posts }) => {
  const back = (id: string, notice: string) => `${socialPostPath(id)}?aviso=${notice}`;

  // Botão da tela Divulgar.
  app.post("/", { schema: { body: PrepareBody } }, async (request, reply) => {
    const id = await posts.prepare(request.body.oferta);
    return reply.redirect(id ? socialPostPath(id) : `${SOCIAL_PANEL_PATH}?aviso=sem-postagem`, 303);
  });

  app.get(
    "/:id",
    { schema: { params: Params, querystring: PageQuery } },
    async (request, reply) => {
      const page = await posts.page(request.params.id);
      if (!page) return reply.errorPage("not-found");
      const shell = panelShell(request, reply, (await site.identity()).name);
      const html = await (
        <PanelPage shell={shell} title="Postagem no Instagram" current="imoveis">
          <PanelHead
            title="Postagem no Instagram"
            back={{ href: propertyTabUrl(page.propertyId), label: page.title }}
          />
          <Notice notice={noticeFor(NOTICES, request.query.aviso)} />
          <p class="t2" safe>{`${page.title} · ${OFFER_PURPOSE_LABELS[page.purpose]}`}</p>
          <PostContent page={page} csrf={shell.csrf} />
        </PanelPage>
      );
      return reply.type("text/html; charset=utf-8").send(html);
    },
  );

  app.get(
    "/:id/fotos/:photo",
    { schema: { params: PhotoParams, querystring: PhotoQuery } },
    async (request, reply) => {
      const { id, photo } = request.params;
      const file = await posts.photo(id, photo - 1);
      if (!file) return reply.code(404).type("text/plain; charset=utf-8").send("Sem foto.");
      return reply
        .header("cache-control", "private, max-age=3600")
        .header("x-content-type-options", "nosniff")
        .type("image/jpeg")
        .send(file);
    },
  );

  app.post(
    "/:id/aprovar",
    { schema: { params: Params, body: ApproveBody } },
    async (request, reply) => {
      const { id } = request.params;
      const { previa: digest, tentativa: attempt, conferi } = request.body;
      const by = panelOf(request).user.id;
      const checked = conferi === "1";
      switch (await posts.approve(id, { digest, attempt, checked, ownerId: by })) {
        case "approved":
          request.log.info({ post: id, by }, "redes sociais: postagem aprovada pelo dono");
          return reply.redirect(back(id, "aprovada"), 303);
        case "changed":
          return reply.redirect(back(id, "mudou"), 303);
        case "not-ready":
          return reply.redirect(back(id, "nao-pronta"), 303);
        case "unchecked":
          return reply.redirect(back(id, "conferir"), 303);
        case "stale":
          return reply.redirect(back(id, "outra-aba"), 303);
      }
    },
  );

  /** Decisões do dono sobre a tentativa que a tela mostrou. */
  const DECISIONS = [
    ["dispensar", posts.dismiss, "dispensada"],
    ["saiu", posts.confirmPosted, "saiu"],
  ] as const;
  for (const [path, decide, notice] of DECISIONS) {
    app.post(
      `/:id/${path}`,
      { schema: { params: Params, body: DecideBody } },
      async (request, reply) => {
        const { id } = request.params;
        const done = await decide(id, request.body.tentativa);
        return reply.redirect(back(id, done ? notice : "outra-aba"), 303);
      },
    );
  }

  app.post(
    "/:id/tratada",
    { schema: { params: Params, body: ChangeBody } },
    async (request, reply) => {
      const { id } = request.params;
      const done = await posts.markChangeSeen(id, request.body.mudanca);
      return reply.redirect(back(id, done ? "tratada" : "mudou-de-novo"), 303);
    },
  );

  app.post(
    "/:id/consultar",
    { schema: { params: Params, body: CsrfBody } },
    async (request, reply) => {
      const { id } = request.params;
      return reply.redirect(back(id, (await posts.recheck(id)) ? "consultando" : "outra-aba"), 303);
    },
  );
};
