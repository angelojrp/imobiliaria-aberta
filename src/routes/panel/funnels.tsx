import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import {
  CONTACT_LISTS,
  type ContactConfig,
  type ContactList,
  editContactList,
  FIXED_STAGES,
  FUNNEL_LABELS,
  type Funnel,
  ITEM_LABEL_MAX,
  ITEM_LABEL_MIN,
  type ListEdit,
  type ListItem,
  listItems,
  MAX_REASONS,
  MAX_STAGES,
  maxActive,
  readContactConfig,
  repliedStage,
} from "../../contacts/funnels.js";
import type { Database } from "../../db/client.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  ActionButton,
  CsrfField,
  err,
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
import {
  Chip,
  PanelHead,
  PanelPage,
  PanelTabs,
  panelShell,
  SETTINGS_BACK,
} from "../../views/panel.js";
import { requireOwner } from "./context.js";

export const FUNNELS_PATH = "/painel/configuracoes/etapas";

/** Funil na URL, nesta tela e em Contatos (`?funil=`). */
export const FUNNEL_SLUGS: Record<Funnel, string> = {
  sale: "venda",
  rent: "locacao",
  owner: "captacao",
};
const LIST_SLUGS: Record<ContactList, string> = { ...FUNNEL_SLUGS, lost_reason: "motivos" };

/** Avisos fixos depois de uma ação: nada da URL é refletido. */
const NOTICES: Record<string, NoticeMessage> = {
  acrescentado: ok("Acrescentado."),
  "nome-salvo": ok("Nome salvo. Os contatos antigos também mostram o nome novo."),
  "ordem-salva": ok("Ordem salva."),
  desativado: ok("Desativado. Os contatos que já estão nele continuam contando."),
  ativado: ok("Reativado."),
};

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const ListParams = Type.Object(
  { list: Type.String({ maxLength: 20 }) },
  { additionalProperties: false },
);
const ItemParams = Type.Object(
  { list: Type.String({ maxLength: 20 }), code: Type.String({ maxLength: 20 }) },
  { additionalProperties: false },
);
const LabelBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    // Folga para espaços sobrando; o limite do nome é conferido depois.
    nome: Type.String({ maxLength: ITEM_LABEL_MAX * 4 }),
  },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

/** Nome recusado: volta no campo de onde veio, com o motivo. */
interface Draft {
  /** Código do item renomeado; null no campo de acrescentar. */
  code: string | null;
  label: string;
  error: string;
}

const listOf = (slug: string): ContactList | undefined =>
  CONTACT_LISTS.find((list) => LIST_SLUGS[list] === slug);
const listPath = (list: ContactList) => `${FUNNELS_PATH}/${LIST_SLUGS[list]}`;
const listLabel = (list: ContactList) =>
  list === "lost_reason" ? "Motivos de perda" : FUNNEL_LABELS[list];

/** O que o sistema faz sozinho com a etapa, para o dono saber antes de mexer nela. */
function stageHint(config: ContactConfig, list: ContactList, item: ListItem): string | null {
  if (list === "lost_reason") {
    return item.code === "no_reply"
      ? "O sistema usa este motivo no contato aberto que passa do prazo de guarda, mesmo desativado."
      : null;
  }
  const hints = [
    item.code === repliedStage(config, list) && item.active
      ? "O contato respondido no WhatsApp vem para esta etapa."
      : "",
    item.code === "visit_scheduled" && list !== "owner"
      ? "Marcar uma visita na agenda traz o contato para cá, se a etapa estiver ativa."
      : "",
  ].filter(Boolean);
  return hints.length > 0 ? hints.join(" ") : null;
}

function FixedRow({ item, note }: { item: ListItem; note: string }): JSX.Element {
  return (
    <li class="prop-row funnel-row">
      <div class="stack prop-name">
        <b safe>{item.label}</b>
        <span class="small t2" safe>
          {note}
        </span>
      </div>
    </li>
  );
}

function ItemRow({
  item,
  url,
  csrf,
  hint,
  first,
  last,
  draft,
}: {
  item: ListItem;
  /** Endereço da lista. */
  url: string;
  csrf: string;
  hint: string | null;
  first: boolean;
  last: boolean;
  draft: Draft | undefined;
}): JSX.Element {
  const action = `${url}/${item.code}`;
  const errorId = `erro-${item.code}`;
  return (
    <li class="prop-row funnel-row">
      <div class="stack prop-name">
        <form method="post" action={action} class="funnel-name">
          <CsrfField token={csrf} />
          <input
            class="input"
            name="nome"
            value={draft?.label ?? item.label}
            aria-label={`Nome: ${item.label}`}
            maxlength={String(ITEM_LABEL_MAX)}
            required
            autocomplete="off"
            {...invalidAttrs(errorId, draft?.error)}
          />
          <button
            type="submit"
            class="btn btn-secondary btn-sm"
            aria-label={`Salvar o nome de ${item.label}`}
          >
            Salvar nome
          </button>
        </form>
        <FieldError id={errorId} message={draft?.error} />
        {item.active ? (
          ""
        ) : (
          <span class="row">
            <Chip tone="neutral" icon="eye-off">
              Desativado
            </Chip>
          </span>
        )}
        {hint ? (
          <span class="small t2" safe>
            {hint}
          </span>
        ) : (
          ""
        )}
      </div>
      <div class="acts">
        {first ? (
          ""
        ) : (
          <ActionButton
            action={`${action}/subir`}
            csrf={csrf}
            label="Subir"
            ariaLabel={`Subir ${item.label}`}
          />
        )}
        {last ? (
          ""
        ) : (
          <ActionButton
            action={`${action}/descer`}
            csrf={csrf}
            label="Descer"
            ariaLabel={`Descer ${item.label}`}
          />
        )}
        <ActionButton
          action={`${action}/${item.active ? "desativar" : "ativar"}`}
          csrf={csrf}
          label={item.active ? "Desativar" : "Reativar"}
          ariaLabel={`${item.active ? "Desativar" : "Reativar"} ${item.label}`}
        />
      </div>
    </li>
  );
}

/**
 * Etapas do atendimento (/painel/configuracoes/etapas, #491): uma aba por funil e
 * uma para os motivos da perda. Só o dono vê e altera. Cada mudança é um
 * formulário POST, sem JavaScript.
 */
export const funnelPanelRoutes: FastifyPluginAsyncTypebox<{
  db: Database;
  site: SiteSettings;
}> = async (app, { db, site }) => {
  app.addHook("onRequest", requireOwner);

  const page = async (
    request: FastifyRequest,
    reply: FastifyReply,
    list: ContactList,
    { draft, notice }: { draft?: Draft; notice?: NoticeMessage | undefined } = {},
  ) => {
    const [identity, config] = await Promise.all([site.identity(), readContactConfig(db)]);
    const shell = panelShell(request, reply, identity.name);
    const items = listItems(config, list);
    const active = items.filter((item) => item.active).length;
    const reasons = list === "lost_reason";
    const url = listPath(list);
    const [arrival, won, lost] = FIXED_STAGES;
    const added = draft?.code === null ? draft : undefined;
    const html = await (
      <PanelPage shell={shell} title="Etapas do atendimento" current="configuracoes">
        <PanelHead title="Etapas do atendimento" back={SETTINGS_BACK} />
        <PanelTabs
          label="Funis e motivos"
          tabs={CONTACT_LISTS.map((item) => ({ href: listPath(item), label: listLabel(item) }))}
          current={url}
        />
        <Notice notice={notice} />
        <p class="t2">
          {reasons
            ? `Quem marca um contato como perdido escolhe um destes motivos. Eles valem para os três funis. Até ${MAX_REASONS} ativos.`
            : list === "sale"
              ? `Pedidos sobre ofertas de venda. Até ${MAX_STAGES} etapas ativas, contando as três fixas.`
              : list === "rent"
                ? `Pedidos sobre ofertas de aluguel e de temporada. Até ${MAX_STAGES} etapas ativas, contando as três fixas.`
                : `Proprietários que querem vender, alugar ou avaliar um imóvel. Até ${MAX_STAGES} etapas ativas, contando as três fixas.`}
        </p>
        <ol class="box prop-list" aria-label={listLabel(list)}>
          {!reasons && arrival ? (
            <FixedRow item={arrival} note="Fixa: a chegada do contato." />
          ) : (
            ""
          )}
          {items.map((item, index) => (
            <ItemRow
              item={item}
              url={url}
              csrf={shell.csrf}
              hint={stageHint(config, list, item)}
              first={index === 0}
              last={index === items.length - 1}
              draft={draft?.code === item.code ? draft : undefined}
            />
          ))}
          {!reasons && won && lost ? (
            <>
              <FixedRow item={won} note="Fixa: o prazo de guarda dos dados começa aqui." />
              <FixedRow item={lost} note="Fixa: pede o motivo, e o prazo de guarda começa aqui." />
            </>
          ) : (
            ""
          )}
        </ol>
        <Section title={reasons ? "Novo motivo" : "Nova etapa"} id="acrescentar">
          {active >= maxActive(list) && !added ? (
            <p class="t2">A lista está no limite. Desative um item antes de acrescentar outro.</p>
          ) : (
            <form method="post" action={url} class="pn-form">
              <CsrfField token={shell.csrf} />
              <label class="field">
                <span class="label">Nome</span>
                <input
                  class="input"
                  name="nome"
                  value={added?.label ?? ""}
                  maxlength={String(ITEM_LABEL_MAX)}
                  required
                  autocomplete="off"
                  {...invalidAttrs("erro-novo", added?.error)}
                />
                <span class="hint">
                  {`De ${ITEM_LABEL_MIN} a ${ITEM_LABEL_MAX} caracteres. Entra no fim da lista; depois, use Subir.`}
                </span>
              </label>
              <FieldError id="erro-novo" message={added?.error} />
              <button type="submit" class="btn btn-primary">
                Acrescentar
              </button>
            </form>
          )}
        </Section>
      </PanelPage>
    );
    return reply
      .code(draft || notice?.tone === "err" ? 400 : 200)
      .type("text/html; charset=utf-8")
      .send(html);
  };

  /** Aplica a mudança e volta para a lista com o aviso, ou mostra por que não deu. */
  const change = async (
    request: FastifyRequest,
    reply: FastifyReply,
    slug: string,
    edit: ListEdit,
    done: string,
  ) => {
    const list = listOf(slug);
    if (!list) return reply.callNotFound();
    const result = await editContactList(db, list, edit);
    if (result.ok) {
      request.log.info("contatos: etapas ou motivos alterados");
      return reply.redirect(`${listPath(list)}?aviso=${done}`, 303);
    }
    if (result.error === "not-found") return reply.callNotFound();
    if ("label" in edit) {
      const code = edit.action === "rename" ? edit.code : null;
      const draft = { code, label: edit.label, error: result.error };
      return page(request, reply, list, { draft, notice: FORM_ERROR });
    }
    return page(request, reply, list, { notice: err(result.error) });
  };

  app.get("/", (request, reply) => page(request, reply, "sale"));

  app.get(
    "/:list",
    { schema: { params: ListParams, querystring: Query } },
    async (request, reply) => {
      const list = listOf(request.params.list);
      if (!list) return reply.callNotFound();
      return page(request, reply, list, { notice: noticeFor(NOTICES, request.query.aviso) });
    },
  );

  app.post(
    "/:list",
    { schema: { params: ListParams, body: LabelBody }, attachValidation: true },
    async (request, reply) => {
      const list = listOf(request.params.list);
      if (!list) return reply.callNotFound();
      if (request.validationError) return page(request, reply, list, { notice: INVALID_FORM });
      const edit = { action: "add", label: request.body.nome } as const;
      return change(request, reply, request.params.list, edit, "acrescentado");
    },
  );

  app.post(
    "/:list/:code",
    { schema: { params: ItemParams, body: LabelBody }, attachValidation: true },
    async (request, reply) => {
      const list = listOf(request.params.list);
      if (!list) return reply.callNotFound();
      if (request.validationError) return page(request, reply, list, { notice: INVALID_FORM });
      const edit = {
        action: "rename",
        code: request.params.code,
        label: request.body.nome,
      } as const;
      return change(request, reply, request.params.list, edit, "nome-salvo");
    },
  );

  for (const [path, action, done] of [
    ["subir", "up", "ordem-salva"],
    ["descer", "down", "ordem-salva"],
    ["desativar", "disable", "desativado"],
    ["ativar", "enable", "ativado"],
  ] as const) {
    app.post(
      `/:list/:code/${path}`,
      { schema: { params: ItemParams, body: CsrfBody } },
      async (request, reply) =>
        change(request, reply, request.params.list, { action, code: request.params.code }, done),
    );
  }
};
