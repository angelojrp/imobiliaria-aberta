import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { Database } from "../../db/client.js";
import { retentionInForce } from "../../retention/settings.js";
import type { SiteSettings } from "../../site/settings.js";
import { diffText } from "../../terms/diff.js";
import {
  cleanTermText,
  isTermKind,
  PAGE_TEXT_MAX,
  TERM_VERSION_MAX,
  TERMS,
  type TermKind,
  termTextError,
} from "../../terms/model.js";
import { countAccepted, loadTerms } from "../../terms/overview.js";
import {
  keepOwnerTerm,
  publishTerm,
  readTerm,
  restoreProjectTerm,
  TermVersionsFull,
  textToEdit,
} from "../../terms/terms.js";
import { FORM_ERROR, Notice, type NoticeMessage, noticeFor, ok, warn } from "../../views/forms.js";
import {
  ConfirmContent,
  PanelHead,
  PanelPage,
  panelShell,
  SETTINGS_BACK,
} from "../../views/panel.js";
import {
  DataIncidentGuide,
  RESTORE_TERM,
  TERMS_PATH,
  TermEditor,
  type TermForm,
  TermList,
  TermsWarning,
  TermVersionView,
  termUrl,
} from "../../views/terms.js";
import { panelOf } from "./context.js";

/** Avisos por código fixo; nunca refletidos da URL. */
const NOTICES: Record<string, NoticeMessage> = {
  publicado: ok("Texto publicado. O site já mostra a versão nova."),
  igual: warn("O texto é o mesmo que já estava em vigor. Nada mudou."),
  inicial: ok("O site voltou a mostrar o texto inicial."),
  mantido: ok("Anotado. O seu texto continua em vigor."),
};

const Kind = Type.String({ maxLength: TERM_VERSION_MAX });
const Version = Type.String({ maxLength: TERM_VERSION_MAX });
const Params = Type.Object({ kind: Kind }, { additionalProperties: false });
const VersionParams = Type.Object(
  { kind: Kind, version: Version },
  { additionalProperties: false },
);
const EditQuery = Type.Object(
  {
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    /** Versão guardada que serve de ponto de partida. */
    de: Type.Optional(Version),
  },
  { additionalProperties: false },
);
const Csrf = Type.Optional(Type.String({ maxLength: 200 }));
const CsrfBody = Type.Object({ _csrf: Csrf }, { additionalProperties: false });
const CompareBody = Type.Object({ _csrf: Csrf, base: Version }, { additionalProperties: false });
const TextBody = Type.Object(
  {
    _csrf: Csrf,
    /** Texto inicial que o dono tinha à vista. */
    base: Version,
    // Folga sobre o limite: o texto longo volta na tela com a mensagem, sem se perder.
    texto: Type.String({ maxLength: PAGE_TEXT_MAX * 10 }),
  },
  { additionalProperties: false },
);

/**
 * "Termos e privacidade" (/painel/configuracoes/termos, #484, ADR-011, emenda da
 * #481): o dono edita e publica os textos que o titular lê. Tudo funciona sem
 * JavaScript. Para o assistente e o corretor, a tela não existe (404).
 */
export const termPanelRoutes: FastifyPluginAsyncTypebox<{
  db: Database;
  site: SiteSettings;
}> = async (app, { db, site }) => {
  app.addHook("onRequest", async (request, reply) => {
    if (panelOf(request).user.role !== "owner") return reply.errorPage("not-found");
  });

  const send = (reply: FastifyReply, html: string, status = 200) =>
    reply.code(status).type("text/html; charset=utf-8").send(html);
  const notFound = (reply: FastifyReply) => reply.errorPage("not-found");
  const monthsOf = async (kind: TermKind) => {
    const { retention } = TERMS[kind];
    return retention === null ? null : retentionInForce(db, retention);
  };

  /** Tela de um termo; `form` traz o texto digitado, quando a página volta de um envio. */
  const editor = async (
    request: FastifyRequest,
    reply: FastifyReply,
    kind: TermKind,
    options: { form?: TermForm; from?: string; notice?: NoticeMessage | undefined },
  ) => {
    const [identity, state, months, customerMonths] = await Promise.all([
      site.identity(),
      readTerm(db, kind),
      monthsOf(kind),
      retentionInForce(db, "customer"),
    ]);
    const { form, from } = options;
    const start = from ? state.versions.find((term) => term.version === from) : undefined;
    if (from && !start) return notFound(reply);
    const shell = panelShell(request, reply, identity.name);
    const { label } = TERMS[kind];
    const html = await (
      <PanelPage shell={shell} title={label} current="configuracoes">
        <PanelHead title={label} back={{ href: TERMS_PATH, label: "Termos e privacidade" }} />
        <Notice notice={form?.error ? FORM_ERROR : options.notice} />
        <TermEditor
          state={state}
          form={form ?? { text: textToEdit(state, start) }}
          months={months}
          customerMonths={customerMonths}
          identity={identity}
          csrf={shell.csrf}
        />
      </PanelPage>
    );
    return send(reply, html, form?.error ? 400 : 200);
  };

  app.get("/", async (request, reply) => {
    const [identity, states] = await Promise.all([site.identity(), loadTerms(db)]);
    const items = await Promise.all(
      states.map(async (state) => ({ state, months: await monthsOf(state.kind) })),
    );
    const shell = panelShell(request, reply, identity.name);
    const html = await (
      <PanelPage shell={shell} title="Termos e privacidade" current="configuracoes">
        <PanelHead title="Termos e privacidade" back={SETTINGS_BACK} />
        <TermsWarning />
        <TermList items={items} />
        <DataIncidentGuide />
      </PanelPage>
    );
    return send(reply, html);
  });

  app.get(
    "/:kind",
    { schema: { params: Params, querystring: EditQuery } },
    async (request, reply) => {
      const { kind } = request.params;
      if (!isTermKind(kind)) return notFound(reply);
      const { aviso, de } = request.query;
      return editor(request, reply, kind, {
        ...(de ? { from: de } : {}),
        notice: noticeFor(NOTICES, aviso),
      });
    },
  );

  // Não grava: mostra o texto digitado como o titular o veria.
  app.post(
    "/:kind/previa",
    { schema: { params: Params, body: TextBody } },
    async (request, reply) => {
      const { kind } = request.params;
      if (!isTermKind(kind)) return notFound(reply);
      const text = cleanTermText(kind, request.body.texto);
      const error = termTextError(kind, text);
      return editor(request, reply, kind, {
        form: { text, base: request.body.base, ...(error ? { error } : { preview: true }) },
      });
    },
  );

  app.post("/:kind", { schema: { params: Params, body: TextBody } }, async (request, reply) => {
    const { kind } = request.params;
    if (!isTermKind(kind)) return notFound(reply);
    const { base } = request.body;
    const text = cleanTermText(kind, request.body.texto);
    const error = termTextError(kind, text);
    if (error) return editor(request, reply, kind, { form: { text, base, error } });
    try {
      const result = await publishTerm(db, kind, {
        text,
        base,
        userId: panelOf(request).user.id,
        now: new Date(),
      });
      if (result === "published") request.log.info({ kind }, "termos: versão publicada");
      const notice = result === "published" ? "publicado" : "igual";
      return reply.redirect(`${termUrl(kind)}?aviso=${notice}`, 303);
    } catch (failure) {
      if (!(failure instanceof TermVersionsFull)) throw failure;
      return editor(request, reply, kind, {
        form: { text, base, error: "este termo já tem o máximo de versões." },
      });
    }
  });

  app.get("/:kind/voltar", { schema: { params: Params } }, async (request, reply) => {
    const { kind } = request.params;
    if (!isTermKind(kind)) return notFound(reply);
    const shell = panelShell(request, reply, (await site.identity()).name);
    const html = await (
      <PanelPage shell={shell} title="Voltar ao texto inicial" current="configuracoes">
        <ConfirmContent
          {...RESTORE_TERM}
          action={`${termUrl(kind)}/voltar`}
          csrf={shell.csrf}
          cancelHref={termUrl(kind)}
        />
      </PanelPage>
    );
    return send(reply, html);
  });

  app.post(
    "/:kind/voltar",
    { schema: { params: Params, body: CsrfBody } },
    async (request, reply) => {
      const { kind } = request.params;
      if (!isTermKind(kind)) return notFound(reply);
      if (await restoreProjectTerm(db, kind)) {
        request.log.info({ kind }, "termos: de volta ao texto inicial");
      }
      return reply.redirect(`${termUrl(kind)}?aviso=inicial`, 303);
    },
  );

  // "Já comparei": tira a pendência do texto inicial novo sem mudar o texto do dono.
  app.post(
    "/:kind/manter",
    { schema: { params: Params, body: CompareBody } },
    async (request, reply) => {
      const { kind } = request.params;
      if (!isTermKind(kind)) return notFound(reply);
      const kept = await keepOwnerTerm(db, kind, request.body.base);
      return reply.redirect(kept ? `${termUrl(kind)}?aviso=mantido` : termUrl(kind), 303);
    },
  );

  app.get(
    "/:kind/versoes/:version",
    { schema: { params: VersionParams } },
    async (request, reply) => {
      const { kind, version } = request.params;
      if (!isTermKind(kind)) return notFound(reply);
      const [identity, state] = await Promise.all([site.identity(), readTerm(db, kind)]);
      const term = state.versions.find((item) => item.version === version);
      if (!term) return notFound(reply);
      const { current, shown, latest, base, outdated } = state;
      const accepted =
        TERMS[kind].format === "consent" ? await countAccepted(db, version, new Date()) : null;
      const shell = panelShell(request, reply, identity.name);
      const html = await (
        <PanelPage shell={shell} title={`Versão ${version}`} current="configuracoes">
          <PanelHead
            title={`Versão ${version}`}
            back={{ href: termUrl(kind), label: TERMS[kind].label }}
          />
          <TermVersionView
            state={state}
            term={term}
            accepted={accepted}
            diff={version === current.version ? null : diffText(term.text, shown)}
            initialDiff={
              outdated && base && version === latest.version ? diffText(base.text, term.text) : null
            }
            csrf={shell.csrf}
          />
        </PanelPage>
      );
      return send(reply, html);
    },
  );
};
