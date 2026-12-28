import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyRequest } from "fastify";
import { Type } from "typebox";
import { describeUserAgent } from "../../auth/user-agent.js";
import type { Database } from "../../db/client.js";
import {
  listDevices,
  MAX_DEVICES_PER_USER,
  removeDevice,
  saveDevice,
  syncDevice,
} from "../../push/devices.js";
import { MAX_ENDPOINT_LENGTH } from "../../push/endpoints.js";
import type { PushMessage, PushService } from "../../push/service.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  ActionButton,
  CsrfField,
  err,
  formatDate,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
  okKeep,
  Section,
  warn,
} from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import {
  ACCOUNT_BACK,
  Chip,
  PanelHead,
  PanelPage,
  PUSH_PATH,
  panelShell,
} from "../../views/panel.js";
import { REMINDER_DELAY } from "../../views/service-tasks.js";
import { SOCIAL_PANEL_PATH } from "../../views/social.js";
import { APP_INSTALL_PATH } from "./app-install.js";
import { panelOf } from "./context.js";

const NOTICES: Record<string, NoticeMessage> = {
  ativado: okKeep(
    "Avisos ativados neste aparelho. Envie um aviso de teste, abaixo, para conferir se ele chega.",
  ),
  invalido: err(
    "Não foi possível ativar os avisos: este navegador usa um serviço de notificação que o site não reconhece.",
  ),
  limite: err(
    `Você já tem ${MAX_DEVICES_PER_USER} aparelhos ativados. Remova um deles para ativar este.`,
  ),
  removido: ok("Aparelho removido: ele não recebe mais os avisos."),
  "teste-enviado": ok("Aviso de teste enviado. Ele aparece no aparelho em instantes."),
  "teste-falhou": err(
    "O aviso de teste não saiu: o serviço de notificação não respondeu ou recusou o envio. Tente de novo em alguns minutos.",
  ),
  "aparelho-inativo": warn(
    "O serviço de notificação informou que esse aparelho não recebe mais avisos, e ele saiu da lista. Para voltar a receber, ative os avisos de novo nele.",
  ),
  "nao-encontrado": err("Aparelho não encontrado."),
};

const PushQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);

const IdParams = Type.Object(
  { id: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);

const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

/** `PushSubscription.toJSON()` do navegador; o conteúdo é conferido em src/push/devices.ts. */
const DeviceBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    endpoint: Type.String({ minLength: 1, maxLength: MAX_ENDPOINT_LENGTH }),
    p256dh: Type.String({ minLength: 1, maxLength: 100 }),
    auth: Type.String({ minLength: 1, maxLength: 40 }),
  },
  { additionalProperties: false },
);

/** O limite do aviso de teste é por pessoa: sem TRUST_PROXY, o IP é o mesmo para todos. */
const testRateKey = (request: FastifyRequest) =>
  `push-test:${request.panel?.user.id ?? request.ip}`;

export interface PushPanelOptions {
  db: Database;
  site: SiteSettings;
  push: PushService;
  /** AUTH_SECRET: cifra o segredo de cada aparelho. */
  secret: string;
  /** Endereço público do site: os avisos ficam presos a ele. */
  baseUrl: string;
}

/**
 * Avisos no celular (#234, ADR-022): a pessoa ativa as notificações no aparelho em
 * que está, vê os aparelhos ativados, envia um aviso de teste e remove. Para todos os
 * papéis: o assistente não recebe o aviso de contato novo (#232), mas recebe o lembrete
 * das tarefas dele (#499).
 */
export const pushPanelRoutes: FastifyPluginAsyncTypebox<PushPanelOptions> = async (
  app,
  { db, site, push, secret, baseUrl },
) => {
  const back = (aviso: keyof typeof NOTICES) => `${PUSH_PATH}?aviso=${aviso}`;
  const ownerOf = (request: FastifyRequest) => {
    const { user, session } = panelOf(request);
    return { userId: user.id, sessionId: session.id };
  };

  app.get("/", { schema: { querystring: PushQuery } }, async (request, reply) => {
    const { user, session } = panelOf(request);
    const [identity, devices, publicKey] = await Promise.all([
      site.identity(),
      listDevices(db, user.id),
      push.publicKey(),
    ]);
    const active = devices.some((device) => device.sessionId === session.id);
    const address = new URL(baseUrl).host;
    const shell = panelShell(request, reply, identity.name);
    const csrf = shell.csrf;
    const html = (
      <PanelPage shell={shell} title="Avisos no celular" current="conta">
        <PanelHead title="Avisos no celular" back={ACCOUNT_BACK} />
        {user.role === "assistant" ? (
          <p class="t2">
            O lembrete das suas tarefas aparece na tela do celular, mesmo com o painel fechado, e o
            toque abre a tarefa. Ele diz só o horário e o imóvel: o que fazer e os dados do cliente
            ficam no painel, que pede login. O lembrete por e-mail continua valendo. Chega também um
            aviso quando um imóvel novo combina com as procuras que você cadastrou.
          </p>
        ) : (
          <p class="t2">
            Quando chega um contato pelo site, a notificação aparece na tela do celular, mesmo com o
            painel fechado, e o toque abre o contato. Ela diz só o tipo do pedido e o imóvel: os
            dados de quem pediu ficam no painel, que pede login. O aviso por e-mail continua
            valendo. Chegam também o lembrete das suas tarefas, com o horário e o imóvel, e um aviso
            quando um imóvel novo combina com as suas procuras, só com a quantidade e o título do
            anúncio.
          </p>
        )}
        <Notice notice={noticeFor(NOTICES, request.query.aviso)} />

        <Section title="Neste aparelho" id="neste-aparelho">
          {active ? (
            <div class="alert alert-ok" role="status" data-push-on>
              <Icon name="check-circle" />
              <span>Este aparelho recebe os avisos.</span>
            </div>
          ) : (
            ""
          )}

          {/* Visível sem JavaScript; o script esconde quando o navegador tem suporte. */}
          <div class="alert alert-warn" role="note" data-push-state="unsupported">
            <Icon name="alert" />
            <span>
              Este navegador não mostra notificações de sites, ou está com o JavaScript desligado,
              então os avisos não podem ser ativados aqui. O painel continua funcionando
              normalmente, e o aviso por e-mail não muda. No Android, use o Chrome. No iPhone, é
              preciso o iOS 16.4 ou mais novo e o painel instalado na Tela de Início.
            </span>
          </div>

          <div class="alert alert-info" role="note" data-push-state="ios-install" hidden>
            <Icon name="info" />
            <span>
              No iPhone, os avisos só chegam com o painel instalado na Tela de Início (iOS 16.4 ou
              mais novo). Instale, abra o painel pelo ícone e volte a esta tela.{" "}
              <a href={APP_INSTALL_PATH}>Ver como instalar</a>
            </span>
          </div>

          <div class="alert alert-warn" role="note" data-push-state="denied" hidden>
            <Icon name="alert" />
            <span>
              As notificações deste site estão bloqueadas neste aparelho. Libere-as nas
              configurações do navegador (ou, no painel instalado, nas notificações do aparelho) e
              volte a esta tela. O painel continua funcionando normalmente.
            </span>
          </div>

          <div class="alert alert-err" role="alert" data-push-state="error" hidden>
            <Icon name="x-circle" />
            <span>
              Não foi possível ativar os avisos neste aparelho. Confira a internet e tente de novo.
            </span>
          </div>

          <form
            method="post"
            action={`${PUSH_PATH}/aparelhos`}
            class="pn-form"
            data-push-form
            data-push-key={publicKey}
            data-push-active={active ? "1" : undefined}
          >
            <CsrfField token={csrf} />
            <input type="hidden" name="endpoint" />
            <input type="hidden" name="p256dh" />
            <input type="hidden" name="auth" />
            {/* A permissão do navegador só é pedida depois do toque neste botão. */}
            <button type="button" class="btn btn-primary" data-push-enable hidden>
              <Icon name="phone" />
              Receber avisos neste celular
            </button>
          </form>
        </Section>

        <Section title="Aparelhos ativados" id="aparelhos">
          {devices.length === 0 ? (
            <p class="small t2" data-push-empty>
              Nenhum aparelho ativado. Abra esta tela no celular e toque em{" "}
              <b>Receber avisos neste celular</b>.
            </p>
          ) : (
            <ul class="list" data-push-devices>
              {devices.map((device) => {
                const current = device.sessionId === session.id;
                return (
                  <li>
                    <Icon name="phone" />
                    <span class="grow">
                      <b safe>{describeUserAgent(device.userAgent)}</b>
                      {current ? (
                        <Chip tone="ok" icon="check">
                          Este aparelho
                        </Chip>
                      ) : (
                        ""
                      )}
                      <span class="small t2 session-meta" safe>
                        {`ativado em ${formatDate(device.createdAt)}`}
                      </span>
                    </span>
                    <ActionButton
                      action={`${PUSH_PATH}/aparelhos/${device.id}/testar`}
                      csrf={csrf}
                      label="Enviar aviso de teste"
                    />
                    <form
                      method="post"
                      action={`${PUSH_PATH}/aparelhos/${device.id}/remover`}
                      class="inline"
                      data-push-unsubscribe={current ? "" : undefined}
                    >
                      <CsrfField token={csrf} />
                      <button type="submit" class="btn btn-secondary btn-sm">
                        Remover
                      </button>
                    </form>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <Section title="Bom saber">
          <ul class="how-to">
            {user.role === "assistant" ? (
              ""
            ) : (
              <li>
                {user.role === "owner"
                  ? "O aviso de contato chega para os mesmos pedidos do e-mail: os que não têm corretor com acesso ao painel."
                  : "O aviso de contato chega para os mesmos pedidos do e-mail: os atribuídos a você."}
              </li>
            )}
            <li>{REMINDER_DELAY}</li>
            {user.role === "owner" ? (
              <li>
                Com um integrador de <a href={SOCIAL_PANEL_PATH}>redes sociais</a> ligado, chega
                também um aviso quando uma postagem espera a sua aprovação ou não sai.
              </li>
            ) : (
              ""
            )}
            <li>
              Os avisos valem para o endereço atual do site, <b safe>{address}</b>. Se o endereço
              mudar, ative os avisos de novo em cada aparelho.
            </li>
            <li>
              Sair da conta neste aparelho, encerrar a sessão dele em Minha conta ou perder o acesso
              ao painel desliga os avisos nele. Depois de entrar de novo, ative outra vez.
            </li>
            <li>
              No Android, não é preciso instalar o painel. No iPhone, é: os avisos só funcionam no
              painel aberto pelo ícone da Tela de Início.
            </li>
          </ul>
        </Section>
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(await html);
  });

  // Ativar: o navegador já pediu a permissão e criou a inscrição (assets/avisos-celular.js).
  app.post("/aparelhos", { schema: { body: DeviceBody } }, async (request, reply) => {
    const { endpoint, p256dh, auth } = request.body;
    const result = await saveDevice(db, secret, ownerOf(request), { endpoint, p256dh, auth });
    if (result === "saved") request.log.info("painel: avisos no celular ativados num aparelho");
    return reply.redirect(
      back(result === "saved" ? "ativado" : result === "limit" ? "limite" : "invalido"),
      303,
    );
  });

  // Conferência ao abrir o painel num aparelho já inscrito: nunca ativa um aparelho novo
  // e responde sempre igual, para não dizer se o endereço é conhecido.
  app.post("/conferir", { schema: { body: DeviceBody } }, async (request, reply) => {
    const { endpoint, p256dh, auth } = request.body;
    await syncDevice(db, secret, ownerOf(request), { endpoint, p256dh, auth });
    return reply.code(204).send();
  });

  app.post(
    "/aparelhos/:id/testar",
    {
      schema: { params: IdParams, body: CsrfBody },
      config: {
        rateLimit: { max: 10, timeWindow: "10 minutes", keyGenerator: testRateKey },
      },
    },
    async (request, reply) => {
      const identity = await site.identity();
      const message: PushMessage = {
        title: "Aviso de teste",
        body: `Os avisos de ${identity.name} chegam neste aparelho.`,
        path: PUSH_PATH,
        tag: "teste",
      };
      const outcome = await push.notifyDevice(panelOf(request).user.id, request.params.id, message);
      if (outcome === null) return reply.redirect(back("nao-encontrado"), 303);
      return reply.redirect(
        back(
          outcome === "sent"
            ? "teste-enviado"
            : outcome === "gone"
              ? "aparelho-inativo"
              : "teste-falhou",
        ),
        303,
      );
    },
  );

  app.post(
    "/aparelhos/:id/remover",
    { schema: { params: IdParams, body: CsrfBody } },
    async (request, reply) => {
      const removed = await removeDevice(db, panelOf(request).user.id, request.params.id);
      return reply.redirect(back(removed ? "removido" : "nao-encontrado"), 303);
    },
  );
};
