import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { Database } from "../../db/client.js";
import {
  isMessageSituation,
  MESSAGE_FIELDS,
  MESSAGE_SITUATIONS,
  type MessageSituation,
  normalizeTemplate,
  SITUATION_LABELS,
  TEMPLATE_MAX,
  templateError,
} from "../../messages/model.js";
import {
  type EffectiveTemplate,
  loadTemplates,
  resetTemplate,
  saveTemplate,
} from "../../messages/templates.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  CsrfField,
  FieldError,
  FORM_ERROR,
  INVALID_FORM,
  invalidAttrs,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  Section,
} from "../../views/forms.js";
import { PanelHead, PanelPage, panelShell } from "../../views/panel.js";
import { panelOf } from "./context.js";

export const MESSAGES_PATH = "/painel/modelos";

const NOTICES: Record<string, NoticeMessage> = {
  "modelo-salvo": ok("Modelo salvo."),
  "modelo-restaurado": ok("O texto voltou ao padrão."),
};

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const Params = Type.Object(
  { situation: Type.String({ maxLength: 30 }) },
  { additionalProperties: false },
);
const SaveBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    // Folga para as quebras de linha em CRLF; o limite do texto é conferido depois.
    texto: Type.String({ maxLength: TEMPLATE_MAX * 2 }),
  },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

interface Draft {
  situation: MessageSituation;
  text: string;
  error: string;
}

function TemplateForm({
  situation,
  template,
  csrf,
  own,
  draft,
}: {
  situation: MessageSituation;
  template: EffectiveTemplate;
  csrf: string;
  /** A tela é do corretor, que edita os próprios modelos. */
  own: boolean;
  draft: Draft | undefined;
}): JSX.Element {
  const id = `modelo-${situation}`;
  const url = `${MESSAGES_PATH}/${situation}`;
  const changed = template.source === (own ? "own" : "site");
  const status = changed
    ? own
      ? "Seu modelo."
      : "Modelo do site."
    : template.source === "site"
      ? "Usando o modelo do site."
      : "Usando o modelo inicial.";
  return (
    <Section title={SITUATION_LABELS[situation]} id={id}>
      <p class="small t2">{status}</p>
      <form method="post" action={url} class="pn-form">
        <CsrfField token={csrf} />
        <label class="field">
          <span class="sr-only" safe>{`Texto: ${SITUATION_LABELS[situation]}`}</span>
          <textarea
            class="textarea"
            name="texto"
            rows="4"
            maxlength={String(TEMPLATE_MAX)}
            required
            {...invalidAttrs(`${id}-erro`, draft?.error)}
            safe
          >
            {draft?.text ?? template.body}
          </textarea>
        </label>
        <FieldError id={`${id}-erro`} message={draft?.error} />
        <button type="submit" class="btn btn-primary btn-sm">
          Salvar
        </button>
      </form>
      {changed ? (
        <form method="post" action={`${url}/restaurar`}>
          <CsrfField token={csrf} />
          <button type="submit" class="btn btn-secondary btn-sm">
            {own ? "Voltar ao modelo do site" : "Voltar ao modelo inicial"}
          </button>
        </form>
      ) : (
        ""
      )}
    </Section>
  );
}

/**
 * Modelos de mensagem do WhatsApp (/painel/modelos, #494). O dono edita os do
 * site; o corretor, os próprios, ligados à pessoa dele na Equipe. O assistente
 * usa os do site.
 */
export const messagePanelRoutes: FastifyPluginAsyncTypebox<{
  db: Database;
  site: SiteSettings;
}> = async (app, { db, site }) => {
  app.addHook("onRequest", async (request, reply) => {
    if (panelOf(request).user.role === "assistant") return reply.errorPage("owner-only");
  });

  /** Dono dos modelos desta tela: null nos do site; undefined no corretor sem pessoa da Equipe. */
  const scopeOf = (request: FastifyRequest): string | null | undefined => {
    const { user, memberId } = panelOf(request);
    return user.role === "owner" ? null : (memberId ?? undefined);
  };

  const page = async (
    request: FastifyRequest,
    reply: FastifyReply,
    { draft, notice }: { draft?: Draft; notice?: NoticeMessage | undefined } = {},
  ) => {
    const memberId = scopeOf(request);
    const own = memberId !== null;
    const shell = panelShell(request, reply, (await site.identity()).name);
    const templates = memberId === undefined ? null : await loadTemplates(db, memberId);
    const html = await (
      <PanelPage
        shell={shell}
        title="Modelos de mensagem"
        current={shell.role === "owner" ? "configuracoes" : "contatos"}
      >
        <PanelHead
          title="Modelos de mensagem"
          back={
            shell.role === "owner"
              ? { href: "/painel/configuracoes", label: "Configurações" }
              : { href: "/painel/contatos", label: "Contatos" }
          }
        />
        <Notice notice={notice} />
        {templates ? (
          <>
            <p>
              {own
                ? "Estes textos são só seus. O que você não mudar segue o modelo do site."
                : "Estes textos valem para todos. Cada corretor pode ter os próprios."}{" "}
              O WhatsApp abre com o texto pronto, e você revisa antes de enviar.
            </p>
            <details>
              <summary>Campos que o sistema preenche</summary>
              <ul>
                {Object.entries(MESSAGE_FIELDS).map(([name, meaning]) => (
                  <li safe>{`{${name}}: ${meaning}`}</li>
                ))}
              </ul>
              <p class="small t2">
                O que estiver entre colchetes some quando o campo não tem valor. Exemplo: Olá[,{" "}
                {"{nome}"}]! O título e o link só entram com o anúncio no ar.
              </p>
            </details>
            {MESSAGE_SITUATIONS.map((situation) => (
              <TemplateForm
                situation={situation}
                template={templates[situation]}
                csrf={shell.csrf}
                own={own}
                draft={draft?.situation === situation ? draft : undefined}
              />
            ))}
          </>
        ) : (
          <p>
            Seu acesso não está ligado a uma pessoa da Equipe. Peça ao dono para cadastrar você na
            Equipe.
          </p>
        )}
      </PanelPage>
    );
    return reply
      .code(draft || notice === INVALID_FORM ? 400 : 200)
      .type("text/html; charset=utf-8")
      .send(html);
  };

  app.get("/", { schema: { querystring: Query } }, async (request, reply) =>
    page(request, reply, { notice: noticeFor(NOTICES, request.query.aviso) }),
  );

  app.post(
    "/:situation",
    { schema: { params: Params, body: SaveBody }, attachValidation: true },
    async (request, reply) => {
      if (request.validationError) return page(request, reply, { notice: INVALID_FORM });
      const { situation } = request.params;
      const memberId = scopeOf(request);
      if (!isMessageSituation(situation) || memberId === undefined) return reply.callNotFound();
      const text = normalizeTemplate(request.body.texto);
      const error = templateError(text);
      if (error) {
        const draft = { situation, text: request.body.texto, error };
        return page(request, reply, { draft, notice: FORM_ERROR });
      }
      await saveTemplate(db, memberId, situation, text);
      return reply.redirect(`${MESSAGES_PATH}?aviso=modelo-salvo`, 303);
    },
  );

  app.post(
    "/:situation/restaurar",
    { schema: { params: Params, body: CsrfBody } },
    async (request, reply) => {
      const { situation } = request.params;
      const memberId = scopeOf(request);
      if (!isMessageSituation(situation) || memberId === undefined) return reply.callNotFound();
      await resetTemplate(db, memberId, situation);
      return reply.redirect(`${MESSAGES_PATH}?aviso=modelo-restaurado`, 303);
    },
  );
};
