import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { CatalogActor } from "../../catalog/access.js";
import type { Database } from "../../db/client.js";
import type { HistoryTarget } from "../../history/entries.js";
import {
  type AddResult,
  findRemovableEntry,
  type PersonEntry,
  removeEntry,
} from "../../history/history.js";
import { isReturnKind, NOTE_MAX, parseNote } from "../../history/model.js";
import { type NoticeMessage, ok } from "../../views/forms.js";
import { eraseEntryConfirmation, type RefusedNote } from "../../views/history.js";
import { ConfirmContent, PanelPage, type PanelSection, panelShell } from "../../views/panel.js";
import { catalogActorOf } from "./context.js";

/** Avisos depois de registrar no histórico, para o mapa da tela do contato e o da ficha. */
export const HISTORY_NOTICES: Record<string, NoticeMessage> = {
  retorno: ok("Retorno registrado."),
  nota: ok("Nota salva."),
  "nota-apagada": ok("Nota apagada."),
  "retorno-apagado": ok("Retorno apagado."),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const strict = { additionalProperties: false } as const;
const csrf = { _csrf: Type.Optional(Type.String({ maxLength: 200 })) };
const Params = Type.Object({ id: Type.String({ maxLength: 60 }) }, strict);
const EntryParams = Type.Object(
  { id: Type.String({ maxLength: 60 }), entrada: Type.String({ maxLength: 60 }) },
  strict,
);
const ReturnBody = Type.Object({ ...csrf, tipo: Type.String({ maxLength: 12 }) }, strict);
/** Com folga: quem confere o tamanho, com a mensagem ao lado do campo, é parseNote. */
const NoteBody = Type.Object({ ...csrf, texto: Type.String({ maxLength: NOTE_MAX * 8 }) }, strict);
const CsrfBody = Type.Object(csrf, strict);

/** O que muda entre o contato e a ficha de cliente. `R` é o registro já carregado. */
export interface HistoryRouteOptions<R extends { id: string }> {
  db: Database;
  siteName: () => Promise<string>;
  /** Endereço da lista: "/painel/contatos" ou "/painel/clientes". */
  base: string;
  /** Item do menu. */
  current: PanelSection;
  /** Nome da área no log. */
  area: string;
  /** O registro da URL que o usuário vê, pela matriz de acesso dele, ou null. */
  load: (request: FastifyRequest, id: string) => Promise<R | null>;
  hidden: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
  target: (record: R) => HistoryTarget;
  add: (record: R, entry: PersonEntry, actor: CatalogActor) => Promise<AddResult>;
  /** A tela do registro, com a nota recusada. */
  detail: (
    request: FastifyRequest,
    reply: FastifyReply,
    record: R,
    refused: RefusedNote,
  ) => Promise<unknown>;
}

/**
 * Rotas do histórico (#498), iguais no contato e na ficha: retorno de um toque, nota e
 * apagar uma das duas. Registro alheio, inexistente ou vencido, e linha que a pessoa
 * não pode apagar, dão o mesmo 404. O log nunca leva o texto.
 */
export const historyPanelRoutes = <R extends { id: string }>(
  options: HistoryRouteOptions<R>,
): FastifyPluginAsyncTypebox => {
  const { db, base, area, load, hidden, target } = options;
  const save = async (
    request: FastifyRequest,
    reply: FastifyReply,
    record: R,
    entry: PersonEntry,
  ) => {
    const result = await options.add(record, entry, catalogActorOf(request));
    if (result === "not-found") return hidden(request, reply);
    const notice = entry.kind === "note" ? "nota" : "retorno";
    if (result === "added") request.log.info(`${area}: ${notice} no histórico`);
    return reply.redirect(`${base}/${record.id}?aviso=${notice}`, 303);
  };

  return async (app) => {
    app.post(
      "/:id/retorno",
      { schema: { params: Params, body: ReturnBody } },
      async (request, reply) => {
        const record = await load(request, request.params.id);
        if (!record) return hidden(request, reply);
        const { tipo } = request.body;
        if (!isReturnKind(tipo)) return reply.redirect(`${base}/${record.id}`, 303);
        return save(request, reply, record, { kind: tipo });
      },
    );

    app.post(
      "/:id/nota",
      { schema: { params: Params, body: NoteBody } },
      async (request, reply) => {
        const record = await load(request, request.params.id);
        if (!record) return hidden(request, reply);
        const parsed = parseNote(request.body.texto);
        if ("error" in parsed) {
          return options.detail(request, reply.code(400), record, {
            value: request.body.texto,
            error: parsed.error,
          });
        }
        return save(request, reply, record, { kind: "note", note: parsed.note });
      },
    );

    app.get(
      "/:id/historico/:entrada/apagar",
      { schema: { params: EntryParams } },
      async (request, reply) => {
        const { id, entrada } = request.params;
        const record = await load(request, id);
        const entry =
          record && UUID.test(entrada)
            ? await findRemovableEntry(db, catalogActorOf(request), target(record), entrada)
            : null;
        if (!record || !entry) return hidden(request, reply);
        const shell = panelShell(request, reply, await options.siteName());
        const url = `${base}/${record.id}`;
        const html = await (
          <PanelPage shell={shell} title="Apagar do histórico" current={options.current}>
            <ConfirmContent
              {...eraseEntryConfirmation(entry.kind)}
              action={`${url}/historico/${entry.id}/apagar`}
              csrf={shell.csrf}
              cancelHref={url}
            />
          </PanelPage>
        );
        return reply.type("text/html; charset=utf-8").send(html);
      },
    );

    app.post(
      "/:id/historico/:entrada/apagar",
      { schema: { params: EntryParams, body: CsrfBody } },
      async (request, reply) => {
        const { id, entrada } = request.params;
        const record = await load(request, id);
        const actor = catalogActorOf(request);
        const entry =
          record && UUID.test(entrada)
            ? await findRemovableEntry(db, actor, target(record), entrada)
            : null;
        if (!record || !entry || !(await removeEntry(db, actor, target(record), entry.id))) {
          return hidden(request, reply);
        }
        request.log.info(`${area}: linha do histórico apagada`);
        const notice = entry.kind === "note" ? "nota-apagada" : "retorno-apagado";
        return reply.redirect(`${base}/${record.id}?aviso=${notice}`, 303);
      },
    );
  };
};
