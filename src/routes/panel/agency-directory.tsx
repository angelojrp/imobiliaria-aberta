import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { AgencyDirectoryService } from "../../agency-directory/sync.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  DIRECTORY_PANEL_PATH,
  DirectoryDisableForm,
  DirectoryEnableBody,
  DirectoryEnableForm,
  DirectoryExplanation,
  DirectoryPreview,
  DirectorySituation,
  MissingList,
} from "../../views/agency-directory.js";
import {
  err,
  formatDate,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  Section,
} from "../../views/forms.js";
import { PanelHead, PanelPage, panelShell, SETTINGS_BACK } from "../../views/panel.js";
import { panelOf, requireOwner } from "./context.js";

/** Avisos da página, por código fixo; nunca refletidos da URL. */
const NOTICES = {
  ligada: ok("Pronto. O site avisa a lista, e a análise começa depois disso."),
  desligada: ok("Você saiu da lista. O site já não publica os dados para ela."),
  incompleta: err("Nada foi ligado: falta um dado obrigatório. Veja abaixo o que completar."),
} satisfies Record<string, NoticeMessage>;

const PageQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);

const DisableBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

/**
 * Aparecer na lista de imobiliárias (/painel/lista-de-imobiliarias, ADR-025,
 * #418), só do dono: a prévia, o aceite, a situação e a saída. Só é registrada
 * com AGENCY_DIRECTORY_URL e fora da demonstração.
 */
export const agencyDirectoryPanelRoutes: FastifyPluginAsyncTypebox<{
  site: SiteSettings;
  directory: AgencyDirectoryService;
}> = async (app, { site, directory }) => {
  app.addHook("onRequest", requireOwner);

  async function render(
    request: FastifyRequest,
    reply: FastifyReply,
    state: { notice?: NoticeMessage | undefined; error?: string } = {},
  ) {
    const identity = await site.identity();
    const view = await directory.overview(identity);
    const { draft, digest, consent } = view;
    const shell = panelShell(request, reply, identity.name);
    const on = view.option === "on";
    return (
      <PanelPage shell={shell} title="Lista de imobiliárias" current="configuracoes">
        <PanelHead title="Aparecer na lista de imobiliárias" back={SETTINGS_BACK} />
        <Notice notice={state.notice} />
        <Section title="Situação" id="situacao">
          <DirectorySituation view={view} />
          {on ? (
            <>
              {consent ? (
                <p class="hint" safe>
                  {`Aceite dado em ${formatDate(new Date(consent.acceptedAt))}.`}
                </p>
              ) : (
                ""
              )}
              <DirectoryDisableForm csrf={shell.csrf} />
            </>
          ) : (
            ""
          )}
        </Section>
        <Section title="Como funciona">
          <p>
            A lista pública ajuda quem procura um imóvel a encontrar o seu site. Participar é
            opcional, e você sai quando quiser.
          </p>
          <DirectoryExplanation service={directory.origins.service} />
        </Section>
        {draft.profile ? (
          <Section title={on ? "O que o site publica" : "O que será publicado"} id="previa">
            <DirectoryPreview profile={draft.profile} unmatchedCities={draft.unmatchedCities} />
            {!on && digest ? (
              <DirectoryEnableForm csrf={shell.csrf} digest={digest} error={state.error} />
            ) : (
              ""
            )}
          </Section>
        ) : on ? (
          ""
        ) : (
          <Section title="Complete os dados para aparecer" id="completar">
            <p>A lista mostra o nome, o CRECI e as cidades de atuação. Falta:</p>
            <MissingList missing={draft.missing} />
          </Section>
        )}
      </PanelPage>
    );
  }

  app.get("/", { schema: { querystring: PageQuery } }, async (request, reply) => {
    await directory.refreshStatus(await site.identity());
    const notice = noticeFor(NOTICES, request.query.aviso);
    return reply.type("text/html; charset=utf-8").send(await render(request, reply, { notice }));
  });

  app.post(
    "/ligar",
    { schema: { body: DirectoryEnableBody }, attachValidation: true },
    async (request, reply) => {
      const refuse = async (error: string) =>
        reply
          .code(400)
          .type("text/html; charset=utf-8")
          .send(await render(request, reply, { error }));
      if (request.validationError || !request.body.aceite) {
        return refuse("Marque a caixa para autorizar a publicação.");
      }
      const { user } = panelOf(request);
      const result = await directory.enable(await site.identity(), user.id, request.body.previa);
      if (result === "changed") {
        return refuse("Os dados mudaram depois que a página abriu. Confira de novo e aceite.");
      }
      if (result === "missing") {
        return reply.redirect(`${DIRECTORY_PANEL_PATH}?aviso=incompleta`, 303);
      }
      if (result === "enabled") request.log.info("lista de imobiliárias: aceite do dono gravado");
      return reply.redirect(`${DIRECTORY_PANEL_PATH}?aviso=ligada`, 303);
    },
  );

  app.post("/desligar", { schema: { body: DisableBody } }, async (request, reply) => {
    await directory.disable();
    request.log.info("lista de imobiliárias: desligada pelo dono");
    return reply.redirect(`${DIRECTORY_PANEL_PATH}?aviso=desligada`, 303);
  });
};
