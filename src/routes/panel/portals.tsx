import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { listPortalOffers, listProperties } from "../../catalog/catalog.js";
import type { Database } from "../../db/client.js";
import {
  MAX_PORTAL_NAME_LENGTH,
  MAX_PORTALS,
  type Portal,
  type PortalKeys,
} from "../../portals/keys.js";
import { offerIssues, type PortalIssue, siteIssues } from "../../portals/vrsync.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  CsrfField,
  err,
  FieldError,
  formatDate,
  invalidAttrs,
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
  Chip,
  type Confirmation,
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  panelShell,
} from "../../views/panel.js";
import { type PropertyTab, propertyTabUrl } from "../../views/property-tabs.js";
import { SharingForm, sharingRows } from "../../views/sharing.js";
import { assetUrl } from "../assets.js";
import { panelOf, requireOwner } from "./context.js";
import { COPY_SCRIPT } from "./google.js";
import { parseConnectionName } from "./marketplace.js";
import { SharingBody, saveSharing } from "./sharing.js";

/** Endereços da tela. */
export const PORTALS_PANEL_PATH = "/painel/portais";
const ADD_PATH = `${PORTALS_PANEL_PATH}/adicionar`;
const SHARING_PATH = `${PORTALS_PANEL_PATH}/ofertas`;
const renamePath = (id: string) => `${PORTALS_PANEL_PATH}/${id}/nome`;
const keyPath = (id: string) => `${PORTALS_PANEL_PATH}/${id}/chave`;
const disablePath = (id: string) => `${PORTALS_PANEL_PATH}/${id}/desligar`;

const disableConfirmation = (portal: Portal): Confirmation => ({
  title: `Desligar o envio para ${portal.name}?`,
  text: "O endereço deste portal deixa de funcionar na hora, e ele para de receber as ofertas deste site. Os outros portais continuam. Você pode adicioná-lo de novo depois, com outro endereço.",
  confirmLabel: "Desligar",
  icon: "x-circle",
});

const LIMIT_REACHED = `Limite de ${MAX_PORTALS} portais atingido. Desligue um para adicionar outro.`;
const NAME_REQUIRED = "Dê um nome ao portal, para reconhecê-lo na lista.";

const NOTICES: Record<string, NoticeMessage> = {
  adicionado: okKeep("Portal adicionado. Copie o endereço e cole na área de integração dele."),
  limite: err(`O portal não foi adicionado. ${LIMIT_REACHED}`),
  renomeado: ok("Nome salvo. O endereço do portal não mudou."),
  "sem-nome": err(`O nome não foi salvo. ${NAME_REQUIRED}`),
  "chave-trocada": okKeep(
    "Endereço trocado. O endereço antigo deixou de funcionar: informe o novo no portal.",
  ),
  desligado: ok("Portal desligado. O endereço dele deixou de funcionar, e os outros continuam."),
  "nao-ligado": warn("Esse portal já estava desligado."),
  salva: ok("Escolha salva. Os portais recebem a mudança na próxima leitura."),
};

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);
const NameBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    nome: Type.Optional(Type.String({ maxLength: 400 })),
  },
  { additionalProperties: false },
);
const PortalParams = Type.Object(
  { id: Type.String({ pattern: "^[0-9a-f-]{36}$" }) },
  { additionalProperties: false },
);

export interface PortalPanelOptions {
  db: Database;
  site: SiteSettings;
  portals: PortalKeys;
}

/** "lido há 3 h": quanto tempo faz a última leitura do portal. */
export function readAgo(lastReadAt: Date | null, now = new Date()): string {
  if (!lastReadAt) return "ainda não lido";
  const minutes = Math.max(0, Math.floor((now.getTime() - lastReadAt.getTime()) / 60_000));
  if (minutes < 10) return "lido há poucos minutos";
  if (minutes < 60) return `lido há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `lido há ${hours} h`;
  const days = Math.floor(hours / 24);
  return `lido há ${days} ${days === 1 ? "dia" : "dias"}`;
}

/** Aba do imóvel que resolve cada pendência. */
const ISSUE_TABS: Record<PortalIssue["code"], PropertyTab> = {
  city: "localizacao",
  neighborhood: "localizacao",
  "postal-code": "localizacao",
  subtype: "dados",
  title: "dados",
  description: "dados",
  "living-area": "dados",
  "lot-area": "dados",
  bedrooms: "dados",
  bathrooms: "dados",
  photos: "fotos",
  "photo-size": "fotos",
};

/** Um portal ligado: situação, endereço para copiar e as ações, que só valem para ele. */
function PortalItem({ portal, csrf }: { portal: Portal; csrf: string }): JSX.Element {
  const nameId = `nome-${portal.id}`;
  return (
    <li data-portal={portal.id}>
      <span class="grow stack">
        <b safe>{portal.name}</b>
        <span class="row">
          <Chip tone="ok" icon="check-circle">
            <span safe>{`Ligado · ${readAgo(portal.lastReadAt)}`}</span>
          </Chip>
          <span class="small t2" safe>
            {portal.lastReadAt
              ? `Última leitura em ${formatDate(portal.lastReadAt)}`
              : `Adicionado em ${formatDate(portal.createdAt)}`}
          </span>
        </span>
        <span class="row" data-copy>
          <input
            id={`endereco-${portal.id}`}
            class="input"
            readonly
            value={portal.url}
            aria-label={`Endereço para ${portal.name}`}
            size="60"
            autocomplete="off"
            spellcheck="false"
          />
        </span>
        <details>
          <summary class="small">Mudar o nome</summary>
          <form method="post" action={renamePath(portal.id)} class="stack">
            <CsrfField token={csrf} />
            <div class="field">
              <label class="label" for={nameId} safe>
                {`Novo nome de ${portal.name}`}
              </label>
              <input
                id={nameId}
                class="input"
                name="nome"
                value={portal.name}
                maxlength={String(MAX_PORTAL_NAME_LENGTH)}
                required
              />
            </div>
            <p>
              <button type="submit" class="btn btn-secondary btn-sm">
                Salvar o nome
              </button>
            </p>
          </form>
        </details>
        <span class="row">
          <a
            class="btn btn-secondary btn-sm"
            href={keyPath(portal.id)}
            aria-label={`Trocar o endereço de ${portal.name}`}
          >
            Trocar o endereço
          </a>
          <ConfirmLink
            {...disableConfirmation(portal)}
            href={disablePath(portal.id)}
            action={disablePath(portal.id)}
            csrf={csrf}
            label="Desligar"
            ariaLabel={`Desligar ${portal.name}`}
          />
        </span>
      </span>
    </li>
  );
}

/** Nome do portal novo; o endereço é gerado ao adicionar. */
function AddForm({
  csrf,
  name = "",
  error,
}: {
  csrf: string;
  name?: string | undefined;
  error?: string | undefined;
}): JSX.Element {
  return (
    <form method="post" action={ADD_PATH} class="stack" data-add-portal>
      <CsrfField token={csrf} />
      <div class="field">
        <label class="label" for="nome-portal">
          Nome do portal
        </label>
        <input
          id="nome-portal"
          class="input"
          name="nome"
          value={name}
          maxlength={String(MAX_PORTAL_NAME_LENGTH)}
          placeholder="Portal Exemplo"
          required
          {...invalidAttrs("nome-portal-erro", error)}
        />
        <FieldError id="nome-portal-erro" message={error} />
        <span class="hint">Para você reconhecer o portal na lista.</span>
      </div>
      <p>
        <button type="submit" class="btn btn-primary">
          Adicionar portal
        </button>
      </p>
    </form>
  );
}

/**
 * Tela "Publicar em portais" (/painel/portais, #174 e #320), só do dono: os
 * portais, cada um com o próprio endereço do feed VRSync (adicionar, copiar,
 * trocar, desligar), e a escolha das ofertas enviadas, que vale para todos eles,
 * com a situação e as pendências de cada uma.
 */
export const portalPanelRoutes: FastifyPluginAsyncTypebox<PortalPanelOptions> = async (
  app,
  { db, site, portals },
) => {
  app.addHook("onRequest", requireOwner);

  async function render(
    request: FastifyRequest,
    reply: FastifyReply,
    state: { notice?: NoticeMessage | undefined; name?: string; nameError?: string } = {},
  ) {
    const [identity, connected, properties, published] = await Promise.all([
      site.identity(),
      portals.list(db),
      listProperties(db),
      listPortalOffers(db),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const issues = new Map(
      published.map((offer) => [
        offer.id,
        offerIssues(offer).map((issue) => ({
          message: issue.message,
          href: propertyTabUrl(offer.propertyId, ISSUE_TABS[issue.code]),
        })),
      ]),
    );
    const rows = sharingRows(properties, "shareOnPortals", issues);
    return (
      <PanelPage
        shell={shell}
        title="Publicar em portais"
        current="google"
        scripts={[assetUrl(COPY_SCRIPT)]}
      >
        <PanelHead title="Publicar em portais" back={{ href: "/painel/google", label: "Google" }} />
        <Notice notice={state.notice} />
        <p class="t2">
          Cadastre uma vez aqui e os portais copiam os anúncios. Vai só o que o site mostra, mais o
          CEP; nada do proprietário nem dos interessados.
        </p>
        {siteIssues(identity).map((message) => (
          <div class="alert alert-warn" role="status">
            <Icon name="alert" />
            <span>
              <span safe>{message}</span>. Sem ele, nenhum anúncio vai.{" "}
              <a href="/painel/site/canais">Informar o e-mail</a>
            </span>
          </div>
        ))}
        {connected.length > 0 ? (
          <Section title="Portais">
            <p class="small t2">
              Cole o endereço na área de integração do portal. Se ele perguntar o formato, é VRSync.
              Use um endereço para cada portal: assim você troca ou desliga um sem parar os outros.
            </p>
            <ul class="list" data-portals>
              {connected.map((portal) => (
                <PortalItem portal={portal} csrf={shell.csrf} />
              ))}
            </ul>
            <p class="hint" data-portal-count safe>
              {`${connected.length} de ${MAX_PORTALS} portais.`}
            </p>
            {connected.length >= MAX_PORTALS ? (
              <div class="alert alert-warn" role="status">
                <Icon name="alert" />
                <span>{LIMIT_REACHED}</span>
              </div>
            ) : (
              <AddForm csrf={shell.csrf} name={state.name} error={state.nameError} />
            )}
          </Section>
        ) : (
          // Nenhum portal: só como ligar. Nada é dito sobre ofertas, porque nenhuma sai do site.
          <Section title="Como ligar">
            <ol class="how-to">
              <li>Adicione o portal em que você anuncia. O painel mostra um endereço só dele.</li>
              <li>Cole o endereço na área de integração do portal.</li>
              <li>O portal passa a ler seus anúncios e a atualizar sozinho.</li>
            </ol>
            <AddForm csrf={shell.csrf} name={state.name} error={state.nameError} />
          </Section>
        )}
        {connected.length > 0 ? (
          <Section title="Ofertas" id="ofertas">
            <SharingForm action={SHARING_PATH} csrf={shell.csrf} rows={rows} />
          </Section>
        ) : (
          ""
        )}
      </PanelPage>
    );
  }

  app.get("/", { schema: { querystring: Query } }, async (request, reply) => {
    const { aviso } = request.query;
    const notice = noticeFor(NOTICES, aviso);
    return reply.type("text/html; charset=utf-8").send(await render(request, reply, { notice }));
  });

  const back = (aviso: string) => `${PORTALS_PANEL_PATH}?aviso=${aviso}`;

  /** O portal ligado do id, ou undefined. */
  async function findActive(id: string): Promise<Portal | undefined> {
    return (await portals.list(db)).find((portal) => portal.id === id);
  }

  app.post("/adicionar", { schema: { body: NameBody } }, async (request, reply) => {
    const name = parseConnectionName(request.body.nome);
    if (!name) {
      const html = await render(request, reply, {
        notice: err("O portal não foi adicionado. Confira o nome."),
        name: request.body.nome ?? "",
        nameError: NAME_REQUIRED,
      });
      return reply.code(422).type("text/html; charset=utf-8").send(html);
    }
    const added = await portals.add(db, panelOf(request).user.id, name);
    if (added === "limit") return reply.redirect(back("limite"), 303);
    request.log.info("portais: portal adicionado");
    return reply.redirect(back("adicionado"), 303);
  });

  app.post(
    "/:id/nome",
    { schema: { params: PortalParams, body: NameBody } },
    async (request, reply) => {
      const name = parseConnectionName(request.body.nome);
      if (!name) return reply.redirect(back("sem-nome"), 303);
      const renamed = await portals.rename(db, request.params.id, name);
      return reply.redirect(back(renamed ? "renomeado" : "nao-ligado"), 303);
    },
  );

  app.get("/:id/chave", { schema: { params: PortalParams } }, async (request, reply) => {
    const portal = await findActive(request.params.id);
    if (!portal) return reply.redirect(back("nao-ligado"), 303);
    const identity = await site.identity();
    const shell = panelShell(request, reply, identity.name);
    const html = (
      <PanelPage shell={shell} title="Trocar o endereço" current="google">
        <ConfirmContent
          title={`Trocar o endereço de ${portal.name}?`}
          text="O endereço atual deixa de funcionar na hora. Depois, informe o novo no portal. Os outros portais continuam com o endereço deles."
          action={keyPath(portal.id)}
          csrf={shell.csrf}
          cancelHref={PORTALS_PANEL_PATH}
          confirmLabel="Trocar o endereço"
          icon="refresh"
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(await html);
  });

  app.post(
    "/:id/chave",
    { schema: { params: PortalParams, body: CsrfBody } },
    async (request, reply) => {
      const rotated = await portals.rotate(db, request.params.id, panelOf(request).user.id);
      if (rotated) request.log.info("portais: endereço de um portal trocado");
      return reply.redirect(back(rotated ? "chave-trocada" : "nao-ligado"), 303);
    },
  );

  app.get("/:id/desligar", { schema: { params: PortalParams } }, async (request, reply) => {
    const portal = await findActive(request.params.id);
    if (!portal) return reply.redirect(back("nao-ligado"), 303);
    const identity = await site.identity();
    const shell = panelShell(request, reply, identity.name);
    const html = (
      <PanelPage shell={shell} title="Desligar portal" current="google">
        <ConfirmContent
          {...disableConfirmation(portal)}
          action={disablePath(portal.id)}
          csrf={shell.csrf}
          cancelHref={PORTALS_PANEL_PATH}
        />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(await html);
  });

  app.post(
    "/:id/desligar",
    { schema: { params: PortalParams, body: CsrfBody } },
    async (request, reply) => {
      const disabled = await portals.disable(db, request.params.id);
      if (disabled) request.log.info("portais: portal desligado");
      return reply.redirect(back(disabled ? "desligado" : "nao-ligado"), 303);
    },
  );

  app.post("/ofertas", { schema: { body: SharingBody } }, async (request, reply) => {
    const { oferta, enviar = [] } = request.body;
    await saveSharing(db, "shareOnPortals", oferta, enviar);
    return reply.redirect(`${PORTALS_PANEL_PATH}?aviso=salva`, 303);
  });
};
