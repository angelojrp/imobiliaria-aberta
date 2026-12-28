import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { SiteSettings } from "../../site/settings.js";
import { CHECK_ON_OPEN_MS, type SocialConnection } from "../../social/connection.js";
import {
  type CompatibleService,
  type Integrator,
  IntegratorError,
  type SocialAccount,
} from "../../social/integrator.js";
import {
  type ServiceRefusal,
  serviceDigest,
  serviceRefusalMessage,
} from "../../social/integrators/compatible/service.js";
import type { SocialPosts } from "../../social/posts.js";
import {
  err,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  okKeep,
  Section,
  warn,
} from "../../views/forms.js";
import {
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
  SETTINGS_BACK,
} from "../../views/panel.js";
import {
  AccountForm,
  disconnectConfirmation,
  IntegratorList,
  IntegratorSteps,
  OtherServiceLink,
  ServiceAddressForm,
  ServiceData,
  ServiceReview,
  SOCIAL_ACCOUNT_PATH,
  SOCIAL_ADDRESS_MAX,
  SOCIAL_DISCONNECT_PATH,
  SOCIAL_KEY_MAX,
  SOCIAL_PANEL_PATH,
  SOCIAL_SERVICE_PATH,
  SocialIntro,
  SocialKeyForm,
  SocialProblem,
  SocialSituation,
  SocialTerms,
  SwitchNotice,
} from "../../views/social.js";
import { panelOf, requireOwner } from "./context.js";
import { socialPostRoutes } from "./social-posts.js";

/** Avisos por código fixo; nunca refletidos da URL. */
const NOTICES: Record<string, NoticeMessage> = {
  ligado: ok("Pronto. O Instagram do site está escolhido."),
  "chave-salva": ok("Chave conferida e salva. Agora escolha o Instagram do site."),
  "chave-trocada": okKeep(
    "Chave trocada, e a anterior foi apagada deste site. Revogue-a também no integrador.",
  ),
  desligado: okKeep("Desligado. A chave foi apagada deste site. Revogue-a também no integrador."),
  verificado: ok("Situação conferida."),
  "sem-resposta": warn("O integrador não respondeu. Tente de novo em alguns minutos."),
  limite: warn(
    "O integrador informou que o limite de pedidos do seu plano acabou por enquanto. Tente de novo mais tarde.",
  ),
  mudou: warn("A ligação mudou em outra aba. Confira a situação e tente de novo."),
  "sem-postagem": warn(
    "Não deu para preparar a postagem. Confira se o anúncio está no ar e se o Instagram está escolhido.",
  ),
};

const PageQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const Csrf = Type.Optional(Type.String({ maxLength: 200 }));
const CsrfBody = Type.Object({ _csrf: Csrf }, { additionalProperties: false });
const IntegratorParams = Type.Object(
  { integrator: Type.String({ maxLength: 50 }) },
  { additionalProperties: false },
);
const KeyBody = Type.Object(
  { _csrf: Csrf, chave: Type.String({ maxLength: SOCIAL_KEY_MAX }) },
  { additionalProperties: false },
);
const AddressBody = Type.Object(
  { _csrf: Csrf, endereco: Type.String({ maxLength: SOCIAL_ADDRESS_MAX }) },
  { additionalProperties: false },
);
const AuthorizeBody = Type.Object(
  {
    _csrf: Csrf,
    endereco: Type.String({ maxLength: SOCIAL_ADDRESS_MAX }),
    apresentacao: Type.String({ maxLength: 64 }),
    chave: Type.String({ maxLength: SOCIAL_KEY_MAX }),
  },
  { additionalProperties: false },
);
const AccountBody = Type.Object(
  { _csrf: Csrf, conta: Type.String({ minLength: 1, maxLength: 100 }) },
  { additionalProperties: false },
);

/** Cada envio chama o integrador, que limita os pedidos por minuto. */
const RATE_LIMIT = { rateLimit: { max: 10, timeWindow: "15 minutes" } };

const back = (notice: string) => `${SOCIAL_PANEL_PATH}?aviso=${notice}`;

/** Mensagem fixa por falha, com o nome do serviço; nunca o texto da resposta dele. */
function failureMessage(error: IntegratorError, { name }: Integrator): string {
  switch (error.code) {
    case "invalid-key":
      return `O ${name} recusou a chave. Confira se você a copiou inteira e se ela não venceu nem foi revogada.`;
    case "missing-permission":
      return `Falta permissão na chave: ${error.permissions.join(", ")}. Crie outra chave com as permissões do passo a passo.`;
    case "plan-required":
      return `A sua conta no ${name} está sem plano ativo. Ative um plano lá e tente de novo.`;
    case "limit-reached":
      return `O limite de pedidos do seu plano no ${name} acabou por enquanto. Tente de novo mais tarde.`;
    case "unavailable":
    case "rejected":
      return `O ${name} não respondeu. Tente de novo em alguns minutos.`;
  }
}

/**
 * Tela "Redes sociais" (/painel/redes-sociais, ADR-028, #464), só do dono:
 * escolha do integrador com o passo a passo, chave, Instagram do site, troca e
 * desligamento. As postagens ficam em `/postagens` (#465).
 */
export const socialPanelRoutes: FastifyPluginAsyncTypebox<{
  site: SiteSettings;
  social: SocialConnection;
  posts: SocialPosts;
}> = async (app, { site, social, posts }) => {
  app.addHook("onRequest", requireOwner);
  await app.register(socialPostRoutes, { site, posts, prefix: "/postagens" });

  const shellOf = async (request: FastifyRequest, reply: FastifyReply) =>
    panelShell(request, reply, (await site.identity()).name);

  app.get("/", { schema: { querystring: PageQuery } }, async (request, reply) => {
    await social.check(CHECK_ON_OPEN_MS);
    const view = await social.view();
    const shell = await shellOf(request, reply);
    const html = await (
      <PanelPage shell={shell} title="Redes sociais" current="configuracoes">
        <PanelHead title="Redes sociais" back={SETTINGS_BACK} />
        <Notice notice={noticeFor(NOTICES, request.query.aviso)} />
        <SocialProblem view={view} />
        {view ? (
          <>
            <Section title="Situação" id="situacao">
              <SocialSituation view={view} csrf={shell.csrf} />
            </Section>
            <Section title="Trocar" id="trocar">
              <p>A chave nova entra no lugar da atual, que é apagada deste site.</p>
              <IntegratorList integrators={social.integrators} current={view.integrator} />
              <OtherServiceLink current={view.integrator.service} />
              <SwitchNotice current={view.integrator} />
            </Section>
            <Section title="Desligar" id="desligar">
              <p>Desligar apaga a chave deste site. O que já foi postado continua no Instagram.</p>
              <p>
                <ConfirmLink
                  {...disconnectConfirmation(view)}
                  href={SOCIAL_DISCONNECT_PATH}
                  action={SOCIAL_DISCONNECT_PATH}
                  csrf={shell.csrf}
                  label="Desligar"
                />
              </p>
            </Section>
            <Section title="Antes de usar" id="termos">
              <SocialTerms integrator={view.integrator} />
            </Section>
          </>
        ) : (
          <>
            <Section title="Como funciona">
              <SocialIntro />
            </Section>
            <Section title="Escolha o integrador" id="integradores">
              <p class="hint">
                Em ordem alfabética. Todos cumprem os mesmos requisitos, e nenhum paga para
                aparecer.
              </p>
              <IntegratorList integrators={social.integrators} />
              <p class="hint">Contratou um serviço que não está na lista?</p>
              <OtherServiceLink />
            </Section>
          </>
        )}
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });

  async function renderConnect(
    request: FastifyRequest,
    reply: FastifyReply,
    integrator: Integrator,
    error?: string,
  ) {
    const shell = await shellOf(request, reply);
    const current = (await social.view())?.integrator;
    const title = `Ligar o ${integrator.name}`;
    return (
      <PanelPage shell={shell} title={title} current="configuracoes">
        <PanelHead title={title} back={{ href: SOCIAL_PANEL_PATH, label: "Redes sociais" }} />
        <Notice notice={error ? err("Nada foi salvo. Confira a chave.") : undefined} />
        <Section title="Antes de começar">
          <SocialIntro />
          <SocialTerms integrator={integrator} />
        </Section>
        {current && current.id !== integrator.id ? (
          <Section title="Ao trocar" id="troca">
            <SwitchNotice current={current} />
          </Section>
        ) : (
          ""
        )}
        <Section title="Passo a passo" id="passos">
          <IntegratorSteps integrator={integrator} />
        </Section>
        <Section title="Cole a chave" id="chave">
          <SocialKeyForm integrator={integrator} csrf={shell.csrf} error={error} />
        </Section>
      </PanelPage>
    );
  }

  // Serviço compatível (ADR-028 §8, #466): o dono informa o endereço, confere
  // quem é e o que será enviado, e só então autoriza com a chave.
  async function renderAddress(
    request: FastifyRequest,
    reply: FastifyReply,
    address: string,
    error?: string,
  ) {
    const shell = await shellOf(request, reply);
    const title = "Outro serviço compatível";
    return (
      <PanelPage shell={shell} title={title} current="configuracoes">
        <PanelHead title={title} back={{ href: SOCIAL_PANEL_PATH, label: "Redes sociais" }} />
        <Notice notice={error ? err("Nada foi ligado. Confira o endereço.") : undefined} />
        <Section title="Antes de começar">
          <SocialIntro />
        </Section>
        <Section title="Informe o endereço" id="endereco">
          <ServiceAddressForm address={address} csrf={shell.csrf} error={error} />
        </Section>
      </PanelPage>
    );
  }

  async function renderAuthorize(
    request: FastifyRequest,
    reply: FastifyReply,
    integrator: Integrator,
    service: CompatibleService,
    state: { notice?: NoticeMessage; error?: string } = {},
  ) {
    const shell = await shellOf(request, reply);
    const current = (await social.view())?.integrator;
    // O nome é o que o serviço diz de si: o endereço, que o dono digitou, vem antes dele.
    const title = "Autorizar o serviço";
    return (
      <PanelPage shell={shell} title={title} current="configuracoes">
        <PanelHead
          title={title}
          back={{ href: SOCIAL_SERVICE_PATH, label: "Outro serviço compatível" }}
        />
        <Notice notice={state.notice} />
        <Section title="Confira o serviço" id="servico">
          <ServiceReview service={service} />
        </Section>
        <Section title="O que será enviado" id="dados">
          <ServiceData service={service} />
        </Section>
        <Section title="Antes de autorizar" id="termos">
          <SocialTerms integrator={integrator} />
        </Section>
        {current && current.id !== integrator.id ? (
          <Section title="Ao trocar" id="troca">
            <SwitchNotice current={current} />
          </Section>
        ) : (
          ""
        )}
        <Section title="Passo a passo" id="passos">
          <IntegratorSteps integrator={integrator} />
        </Section>
        <Section title="Autorize com a chave" id="chave">
          <SocialKeyForm integrator={integrator} csrf={shell.csrf} error={state.error} />
        </Section>
      </PanelPage>
    );
  }

  const refuseAddress = async (
    request: FastifyRequest,
    reply: FastifyReply,
    address: string,
    refusal: ServiceRefusal,
  ) => {
    request.log.warn(
      { reason: refusal.reason, ...(refusal.reason === "fetch" ? { code: refusal.code } : {}) },
      "redes sociais: serviço compatível não aceito",
    );
    return reply
      .code(422)
      .type("text/html; charset=utf-8")
      .send(await renderAddress(request, reply, address, serviceRefusalMessage(refusal)));
  };

  app.get("/ligar/outro-servico", async (request, reply) => {
    const address = (await social.view())?.integrator.service?.origin ?? "";
    const html = await renderAddress(request, reply, address);
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.post(
    "/ligar/outro-servico",
    { schema: { body: AddressBody }, attachValidation: true, config: RATE_LIMIT },
    async (request, reply) => {
      const address = request.validationError ? "" : request.body.endereco;
      const service = await social.compatible.read(address);
      if ("reason" in service) return refuseAddress(request, reply, address, service);
      const integrator = social.compatible.open(service);
      const html = await renderAuthorize(request, reply, integrator, service);
      return reply.type("text/html; charset=utf-8").send(html);
    },
  );

  app.post(
    "/ligar/outro-servico/autorizar",
    { schema: { body: AuthorizeBody }, attachValidation: true, config: RATE_LIMIT },
    async (request, reply) => {
      if (request.validationError) return reply.redirect(SOCIAL_SERVICE_PATH, 303);
      const { endereco, apresentacao, chave } = request.body;
      const service = await social.compatible.read(endereco);
      if ("reason" in service) return refuseAddress(request, reply, endereco, service);
      const integrator = social.compatible.open(service);
      const refuse = async (status: number, state: { notice?: NoticeMessage; error?: string }) =>
        reply
          .code(status)
          .type("text/html; charset=utf-8")
          .send(await renderAuthorize(request, reply, integrator, service, state));
      // A autorização vale para o que a tela mostrou, como na prévia da postagem.
      if (serviceDigest(service) !== apresentacao) {
        return refuse(409, {
          notice: warn("O serviço mudou a apresentação dele. Nada foi salvo. Confira de novo."),
        });
      }
      const failed = err("Nada foi salvo. Confira a chave.");
      const key = chave.trim();
      if (!integrator.isKey(key)) {
        const error = `Isto não parece uma chave. ${integrator.keyHint}`;
        return refuse(400, { notice: failed, error });
      }
      return connectWith(request, reply, integrator, key, (error) =>
        refuse(422, { notice: failed, error }),
      );
    },
  );

  /** Confere e grava a chave, e leva à escolha do Instagram. */
  async function connectWith(
    request: FastifyRequest,
    reply: FastifyReply,
    integrator: Integrator,
    key: string,
    refuse: (message: string) => Promise<FastifyReply>,
  ) {
    const by = panelOf(request).user.id;
    try {
      const { account, replaced } = await social.connect(integrator, key);
      request.log.info({ integrator: integrator.id, by }, "redes sociais: chave salva");
      const notice = replaced ? "chave-trocada" : "chave-salva";
      return reply.redirect(account ? back(notice) : `${SOCIAL_ACCOUNT_PATH}?aviso=${notice}`, 303);
    } catch (error) {
      if (!(error instanceof IntegratorError)) throw error;
      request.log.warn(
        { integrator: integrator.id, code: error.code },
        "redes sociais: chave não aceita",
      );
      return refuse(failureMessage(error, integrator));
    }
  }

  app.get(
    "/ligar/:integrator",
    { schema: { params: IntegratorParams } },
    async (request, reply) => {
      const integrator = social.find(request.params.integrator);
      if (!integrator) return reply.errorPage("not-found");
      const html = await renderConnect(request, reply, integrator);
      return reply.type("text/html; charset=utf-8").send(html);
    },
  );

  app.post(
    "/ligar/:integrator",
    {
      schema: { params: IntegratorParams, body: KeyBody },
      attachValidation: true,
      config: RATE_LIMIT,
    },
    async (request, reply) => {
      const integrator = social.find(request.params.integrator);
      if (!integrator) return reply.errorPage("not-found");
      const refuse = async (status: number, message: string) =>
        reply
          .code(status)
          .type("text/html; charset=utf-8")
          .send(await renderConnect(request, reply, integrator, message));
      const key = request.validationError ? "" : request.body.chave.trim();
      if (!integrator.isKey(key)) {
        return refuse(
          400,
          `Isto não parece uma chave do ${integrator.name}. ${integrator.keyHint}`,
        );
      }
      return connectWith(request, reply, integrator, key, (message) => refuse(422, message));
    },
  );

  /** Escolha do Instagram, com a lista lida na hora. */
  async function renderAccounts(
    request: FastifyRequest,
    reply: FastifyReply,
    state: { notice?: NoticeMessage | undefined; error?: string } = {},
  ) {
    let accounts: SocialAccount[] | null = null;
    let failure: IntegratorError | null = null;
    try {
      accounts = await social.accounts();
    } catch (error) {
      if (!(error instanceof IntegratorError)) throw error;
      failure = error;
    }
    // Lida depois da consulta, para já trazer o que ela descobriu.
    const view = await social.view();
    if (!view) return null;
    const { integrator } = view;
    const shell = await shellOf(request, reply);
    return (
      <PanelPage shell={shell} title="Instagram do site" current="configuracoes">
        <PanelHead
          title="Instagram do site"
          back={{ href: SOCIAL_PANEL_PATH, label: "Redes sociais" }}
        />
        <Notice notice={state.notice} />
        <SocialProblem view={view} />
        <Section title="Escolha o Instagram" id="contas">
          {accounts && accounts.length > 0 ? (
            <>
              <p
                safe
              >{`Estas são as contas ligadas no ${integrator.name}. As postagens dos imóveis saem na que você escolher.`}</p>
              <AccountForm
                accounts={accounts}
                selected={view.account?.id}
                csrf={shell.csrf}
                error={state.error}
              />
            </>
          ) : (
            <p data-social-empty safe>
              {accounts
                ? `Nenhum Instagram está ligado no ${integrator.name}. Ligue o seu lá, como no segundo passo do passo a passo, e procure de novo.`
                : failure
                  ? failureMessage(failure, integrator)
                  : "Sem a chave, não dá para ver as contas."}
            </p>
          )}
          <p class="row">
            <a class="btn btn-secondary btn-sm" href={SOCIAL_ACCOUNT_PATH}>
              Procurar de novo
            </a>
            <a href={integrator.links.accounts} target="_blank" rel="noopener noreferrer" safe>
              {`Abrir o ${integrator.name}`}
            </a>
          </p>
        </Section>
      </PanelPage>
    );
  }

  app.get("/conta", { schema: { querystring: PageQuery } }, async (request, reply) => {
    const notice = noticeFor(NOTICES, request.query.aviso);
    const html = await renderAccounts(request, reply, { notice });
    if (!html) return reply.redirect(SOCIAL_PANEL_PATH, 303);
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.post(
    "/conta",
    { schema: { body: AccountBody }, attachValidation: true, config: RATE_LIMIT },
    async (request, reply) => {
      const refuse = async (error: string) => {
        const html = await renderAccounts(request, reply, { error });
        if (!html) return reply.redirect(SOCIAL_PANEL_PATH, 303);
        return reply.code(400).type("text/html; charset=utf-8").send(html);
      };
      if (request.validationError) return refuse("Escolha um Instagram da lista.");
      try {
        switch (await social.chooseAccount(request.body.conta)) {
          case "saved":
            request.log.info(
              { by: panelOf(request).user.id },
              "redes sociais: Instagram do site escolhido",
            );
            return reply.redirect(back("ligado"), 303);
          case "changed":
            return reply.redirect(back("mudou"), 303);
          case "expired":
            return refuse("Este Instagram perdeu a autorização. Ligue-o de novo no integrador.");
          case "personal":
            return refuse(
              "Este Instagram é uma conta pessoal, e só a conta profissional posta sozinha.",
            );
          case "locked":
            return refuse("Este Instagram está bloqueado no integrador. Resolva lá.");
          case "not-found":
            return refuse("Este Instagram não está mais na lista. Escolha outro.");
        }
      } catch (error) {
        if (!(error instanceof IntegratorError)) throw error;
        // A tela mostra a situação que a conferência gravar.
        await social.check(0);
        const notice =
          error.code === "unavailable"
            ? back("sem-resposta")
            : error.code === "limit-reached"
              ? back("limite")
              : SOCIAL_PANEL_PATH;
        return reply.redirect(notice, 303);
      }
    },
  );

  app.post(
    "/verificar",
    { schema: { body: CsrfBody }, config: RATE_LIMIT },
    async (_request, reply) => {
      await social.check(0);
      const view = await social.view();
      if (!view) return reply.redirect(SOCIAL_PANEL_PATH, 303);
      return reply.redirect(back(view.lastAttemptFailed ? "sem-resposta" : "verificado"), 303);
    },
  );

  app.get("/desligar", async (request, reply) => {
    const view = await social.view();
    if (!view) return reply.redirect(SOCIAL_PANEL_PATH, 303);
    const shell = await shellOf(request, reply);
    const html = await (
      <PanelPage shell={shell} title="Desligar o integrador" current="configuracoes">
        <ConfirmContent
          {...disconnectConfirmation(view)}
          action={SOCIAL_DISCONNECT_PATH}
          csrf={shell.csrf}
          cancelHref={SOCIAL_PANEL_PATH}
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.post("/desligar", { schema: { body: CsrfBody } }, async (request, reply) => {
    if (!(await social.disconnect())) return reply.redirect(SOCIAL_PANEL_PATH, 303);
    request.log.info(
      { by: panelOf(request).user.id },
      "redes sociais: integrador desligado e chave apagada",
    );
    return reply.redirect(back("desligado"), 303);
  });
};
