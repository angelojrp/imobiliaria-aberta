import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import { hasPersonalData } from "../contacts/contacts.js";
import { verifyLinkToken } from "../contacts/link-token.js";
import { ERASE_PATH } from "../contacts/notify.js";
import { eraseContactPerson } from "../customers/customers.js";
import type { Database } from "../db/client.js";
import type { SiteIdentity, SiteSettings } from "../site/settings.js";
import { CsrfField } from "../views/forms.js";
import { Icon } from "../views/icons.js";
import { PublicPage } from "../views/site.js";

export interface ErasureOptions {
  db: Database;
  site: SiteSettings;
  /** AUTH_SECRET: confere o token do link. */
  secret: string;
}

const Query = Type.Object(
  {
    c: Type.Optional(Type.String({ maxLength: 60 })),
    t: Type.Optional(Type.String({ maxLength: 100 })),
  },
  { additionalProperties: false },
);

const Body = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

/**
 * "Apagar meus dados" (#167, ADR-011 §4): o link do e-mail de confirmação
 * apaga o contato sem login, e a ficha de cliente dele, se houver (#487). O token é um HMAC sem estado e o "uso único" vem do
 * registro: depois de apagado, o mesmo link cai na página neutra, igual à de um
 * link inválido, que nunca diz se o registro existiu. O GET só mostra a página
 * de confirmação (leitores automáticos de e-mail visitam links); só o POST apaga.
 * A página não mostra dado pessoal, não é indexada e não vai para o cache.
 */
export const contactErasureRoutes: FastifyPluginAsyncTypebox<ErasureOptions> = async (
  app,
  { db, site, secret },
) => {
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("cache-control", "no-store");
    reply.header("x-robots-tag", "noindex");
  });

  async function page(
    reply: FastifyReply,
    identity: SiteIdentity,
    status: number,
    body: JSX.Element,
  ) {
    const html = await (
      <PublicPage identity={identity} title={`Apagar meus dados · ${identity.name}`} current="">
        <div class="wrap page-body">
          <section class="box stack confirm" aria-labelledby="apagar-h">
            {body}
          </section>
        </div>
      </PublicPage>
    );
    return reply.code(status).type("text/html; charset=utf-8").send(html);
  }

  /** Link inválido, adulterado ou já usado: a mesma resposta nos três casos. */
  const neutral = (reply: FastifyReply, identity: SiteIdentity) =>
    page(
      reply,
      identity,
      404,
      <>
        <h1 id="apagar-h">Link sem dados</h1>
        <p>Não encontramos dados para este link. Eles podem já ter sido apagados.</p>
        <p>
          Se você pediu para anunciar um imóvel e ele já foi cadastrado, peça a exclusão pelos
          canais da página <a href="/privacidade">Como cuidamos dos seus dados</a>.
        </p>
      </>,
    );

  /** O id e o token conferem e o contato ainda tem dados pessoais? */
  async function erasable(c: string | undefined, t: string | undefined): Promise<string | null> {
    if (!c || !t || !verifyLinkToken(secret, "contact-erase", c, t)) return null;
    return (await hasPersonalData(db, c)) ? c : null;
  }

  app.get(
    ERASE_PATH,
    {
      schema: { querystring: Query },
      attachValidation: true,
      config: { rateLimit: { max: 20, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      const identity = await site.identity();
      if (request.validationError) return neutral(reply, identity);
      const { c, t } = request.query;
      const id = await erasable(c, t);
      if (!id || !t) return neutral(reply, identity);
      const action = `${ERASE_PATH}?${new URLSearchParams({ c: id, t }).toString()}`;
      return page(
        reply,
        identity,
        200,
        <>
          <h1 id="apagar-h">Apagar meus dados</h1>
          <p>
            Vamos apagar seu nome, telefone, e-mail e a mensagem do pedido que você fez neste site.
            Depois disso, o corretor não consegue mais ver quem pediu. Isso não pode ser desfeito.
          </p>
          <p>
            Se quem atende você criou uma <a href="/privacidade#cliente">ficha de cliente</a> a
            partir deste pedido, ela também é apagada, com os outros pedidos e visitas ligados a
            ela.
          </p>
          <div class="dlg-acts">
            <a class="btn btn-secondary" href="/">
              Cancelar
            </a>
            <form method="post" action={action}>
              <CsrfField token={reply.generateCsrf()} />
              <button type="submit" class="btn btn-danger">
                <Icon name="trash" />
                Apagar meus dados
              </button>
            </form>
          </div>
        </>,
      );
    },
  );

  app.post(
    ERASE_PATH,
    {
      schema: { querystring: Query, body: Body },
      attachValidation: true,
      preValidation: app.csrfProtection,
      config: { rateLimit: { max: 10, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      const identity = await site.identity();
      if (request.validationError) return neutral(reply, identity);
      const id = await erasable(request.query.c, request.query.t);
      if (!id) return neutral(reply, identity);
      await eraseContactPerson(db, id);
      return page(
        reply,
        identity,
        200,
        <>
          <h1 id="apagar-h">Dados apagados</h1>
          <div class="alert alert-ok" role="status">
            <Icon name="check-circle" />
            <span>
              Apagamos seus dados deste pedido e a ficha de cliente ligada a ele, se havia uma. Se
              você ainda quiser falar com a gente, é só fazer um novo pedido pelo site.
            </span>
          </div>
        </>,
      );
    },
  );
};
