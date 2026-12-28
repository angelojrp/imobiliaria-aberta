import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { AppMailer } from "../../auth/mailer.js";
import { readStalledDays } from "../../contacts/stalled.js";
import type { Database } from "../../db/client.js";
import { readStaleDays } from "../../pending/pending.js";
import type { SiteSettings } from "../../site/settings.js";
import { Notice, type NoticeMessage, noticeFor, ok, Section } from "../../views/forms.js";
import { PanelHead, PanelPage, panelShell, SETTINGS_BACK } from "../../views/panel.js";
import { StaleDaysSection, StalledDaysSection } from "../../views/pending.js";
import {
  EmailBody,
  type EmailFormErrors,
  type EmailFormValues,
  EmailSettingsContent,
  statusValues,
  submitEmailSettings,
  typedEmailValues,
} from "../email-settings.js";
import { panelOf, requireOwner } from "./context.js";

/** Avisos depois de cada ação; a URL só carrega o código, nunca o texto. */
const NOTICES: Record<string, NoticeMessage> = {
  "email-configurado": ok("E-mail de teste enviado e configuração salva. O site já envia e-mails."),
  "prazo-salvo": ok("Prazo de reconfirmação salvo."),
  "parados-salvo": ok("Prazo do contato parado salvo."),
};

const EmailQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);

export interface EmailPanelOptions {
  db: Database;
  site: SiteSettings;
  email: AppMailer;
}

/**
 * Tela "E-mails e avisos" (/painel/email, issue #107), só do dono, com
 * o servidor de envio e o prazo de reconfirmação (#254). As SMTP_* da
 * hospedagem têm precedência: com elas, a tela fica só para leitura.
 */
export const emailPanelRoutes: FastifyPluginAsyncTypebox<EmailPanelOptions> = async (
  app,
  { db, site, email },
) => {
  app.addHook("onRequest", requireOwner);

  const render = async (
    request: FastifyRequest,
    reply: FastifyReply,
    state: {
      values: EmailFormValues;
      notice?: NoticeMessage | undefined;
      error?: string | undefined;
      errors?: EmailFormErrors | undefined;
      invalidDays?: boolean;
      invalidStalledDays?: boolean;
    },
  ) => {
    const { user } = panelOf(request);
    const [identity, staleDays, stalledDays] = await Promise.all([
      site.identity(),
      readStaleDays(db),
      readStalledDays(db),
    ]);
    const shell = panelShell(request, reply, identity.name);
    return (
      <PanelPage shell={shell} title="E-mails e avisos" current="configuracoes">
        <PanelHead title="E-mails e avisos" back={SETTINGS_BACK} />
        <Notice notice={state.notice} />
        <Section title="E-mail que o site usa para enviar mensagens">
          <EmailSettingsContent
            status={email.status()}
            csrf={shell.csrf}
            action="/painel/email"
            ownerEmail={user.email}
            siteName={identity.name}
            values={state.values}
            error={state.error}
            errors={state.errors}
          />
        </Section>
        <StaleDaysSection
          staleDays={staleDays}
          invalid={state.invalidDays ?? false}
          csrf={shell.csrf}
        />
        <StalledDaysSection
          stalledDays={stalledDays}
          invalid={state.invalidStalledDays ?? false}
          csrf={shell.csrf}
        />
      </PanelPage>
    );
  };

  app.get("/", { schema: { querystring: EmailQuery } }, async (request, reply) => {
    const notice = noticeFor(NOTICES, request.query.aviso);
    const html = await render(request, reply, {
      values: statusValues(email.status(), (await site.identity()).name),
      notice,
      invalidDays: request.query.aviso === "prazo-invalido",
      invalidStalledDays: request.query.aviso === "parados-invalido",
    });
    return reply.type("text/html; charset=utf-8").send(html);
  });

  // Cada envio abre uma conexão SMTP: limite curto, como o pedido de link.
  app.post(
    "/",
    {
      schema: { body: EmailBody },
      attachValidation: true,
      config: { rateLimit: { max: 5, timeWindow: "15 minutes" } },
    },
    async (request, reply) => {
      const { user } = panelOf(request);
      const identity = await site.identity();
      const result = await submitEmailSettings({
        request,
        email,
        ownerEmail: user.email,
        ownerId: user.id,
        siteName: identity.name,
      });
      if (result.ok) return reply.redirect("/painel/email?aviso=email-configurado", 303);
      const html = await render(request, reply, {
        values:
          result.status === 409
            ? statusValues(email.status(), identity.name)
            : typedEmailValues(request.body),
        error: result.error,
        errors: result.errors,
      });
      return reply.code(result.status).type("text/html; charset=utf-8").send(html);
    },
  );
};
