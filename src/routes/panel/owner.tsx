import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import type { FieldErrors, FormValues } from "../../catalog/forms.js";
import type { Database } from "../../db/client.js";
import { type OwnerFormInput, parseOwnerForm } from "../../owners/model.js";
import { eraseOwner, findOwner, saveOwner } from "../../owners/owners.js";
import { renewReportLink, revokeReportLink } from "../../owners/report.js";
import { ConfirmContent, PanelPage, type PanelShell } from "../../views/panel.js";
import { catalogActorOf } from "./context.js";

/** Campos do formulário "Proprietário" (#171), na ordem da tela. */
export const OWNER_FIELDS = [
  "name",
  "phone",
  "email",
  "notes",
  "authType",
  "startsOn",
  "expiresOn",
  "commission",
  "notify",
] as const;

const text = (maxLength: number) => Type.Optional(Type.String({ maxLength }));

const OwnerParams = Type.Object(
  { id: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const OwnerBody = Type.Object(
  {
    _csrf: text(200),
    name: text(400),
    phone: text(60),
    email: text(400),
    notes: text(2000),
    authType: text(30),
    startsOn: text(20),
    expiresOn: text(20),
    commission: text(20),
    notify: text(10),
  },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

export interface OwnerRoutesOptions {
  db: Database;
  /** AUTH_SECRET: cifra a chave do link do relatório (#177). */
  secret: string;
  /** Mostra a página do imóvel de novo, com o formulário do proprietário que falhou. */
  rerender: (
    reply: FastifyReply,
    id: string,
    owner: { values: FormValues; errors: FieldErrors },
    notice: "invalid" | "fields",
  ) => Promise<FastifyReply>;
  /** Volta à aba do proprietário com o aviso (só o código vai na URL). */
  redirectTo: (reply: FastifyReply, id: string, notice: string) => FastifyReply;
  notFound: (reply: FastifyReply) => FastifyReply;
  shellOf: (reply: FastifyReply) => Promise<PanelShell>;
}

/**
 * Proprietário e autorização de venda (#171, ADR-011). Registrado dentro do
 * plugin do catálogo: o hook de acesso dele já responde 404 ao corretor que
 * não mantém o imóvel, antes de ler o corpo. Cada função de dados confere o
 * acesso de novo (canManageProperty) e falha fechado.
 */
export const ownerRoutes: FastifyPluginAsyncTypebox<OwnerRoutesOptions> = async (
  app,
  { db, secret, rerender, redirectTo, notFound, shellOf },
) => {
  const base = (id: string) => `/painel/imoveis/${id}/proprietario`;

  app.post(
    "/:id/proprietario",
    { schema: { params: OwnerParams, body: OwnerBody }, attachValidation: true },
    async (request, reply) => {
      const { id } = request.params;
      const body = (request.body ?? {}) as Record<string, string | undefined>;
      const values: FormValues = {};
      for (const field of OWNER_FIELDS) values[field] = body[field] ?? "";
      if (request.validationError) {
        return rerender(reply, id, { values, errors: {} }, "invalid");
      }
      const input: OwnerFormInput = {
        name: values.name ?? "",
        phone: values.phone ?? "",
        email: values.email ?? "",
        notes: values.notes ?? "",
        authType: values.authType ?? "",
        startsOn: values.startsOn ?? "",
        expiresOn: values.expiresOn ?? "",
        commission: values.commission ?? "",
        notify: values.notify === "1",
      };
      const parsed = parseOwnerForm(input);
      if (!parsed.ok) return rerender(reply, id, { values, errors: parsed.errors }, "fields");
      const result = await saveOwner(db, catalogActorOf(request), id, parsed.value);
      if (result === "not-found") return notFound(reply);
      // Sem nome, telefone, e-mail nem observações no log (ADR-011).
      request.log.info("proprietário: dados salvos");
      return redirectTo(reply, id, "proprietario-salvo");
    },
  );

  app.get(
    "/:id/proprietario/apagar",
    { schema: { params: OwnerParams } },
    async (request, reply) => {
      const { id } = request.params;
      const owner = await findOwner(db, catalogActorOf(request), id);
      if (!owner) return redirectTo(reply, id, "proprietario-sem-dados");
      const shell = await shellOf(reply);
      const html = await (
        <PanelPage shell={shell} title="Apagar dados do proprietário" current="imoveis">
          <ConfirmContent
            title="Apagar os dados do proprietário?"
            text="O nome, o telefone, o e-mail, as observações e a autorização de venda somem agora e não voltam. O imóvel e o anúncio não mudam."
            action={`${base(id)}/apagar`}
            csrf={shell.csrf}
            cancelHref={`/painel/imoveis/${id}#proprietario`}
            confirmLabel="Apagar agora"
          />
        </PanelPage>
      );
      return reply.type("text/html; charset=utf-8").send(html);
    },
  );

  app.post(
    "/:id/proprietario/apagar",
    { schema: { params: OwnerParams, body: CsrfBody } },
    async (request, reply) => {
      const { id } = request.params;
      if (!(await eraseOwner(db, catalogActorOf(request), id))) return notFound(reply);
      request.log.info("proprietário: dados apagados");
      return redirectTo(reply, id, "proprietario-apagado");
    },
  );

  // ── Relatório ao proprietário (#177) ───────────────────────────────────────

  // Gera o link ou troca o que existe: o endereço antigo para na hora.
  app.post(
    "/:id/proprietario/relatorio",
    { schema: { params: OwnerParams, body: CsrfBody } },
    async (request, reply) => {
      const { id } = request.params;
      const key = await renewReportLink(db, catalogActorOf(request), id, secret);
      if (!key) return notFound(reply);
      // Sem a chave no log (ADR-011).
      request.log.info("relatório do proprietário: link gerado");
      return redirectTo(reply, id, "relatorio-gerado");
    },
  );

  app.get(
    "/:id/proprietario/relatorio/revogar",
    { schema: { params: OwnerParams } },
    async (request, reply) => {
      const { id } = request.params;
      const shell = await shellOf(reply);
      const html = await (
        <PanelPage shell={shell} title="Revogar o link do relatório" current="imoveis">
          <ConfirmContent
            title="Revogar o link do relatório?"
            text="Quem tem o link deixa de abrir o relatório agora. Você pode gerar um link novo depois."
            action={`${base(id)}/relatorio/revogar`}
            csrf={shell.csrf}
            cancelHref={`/painel/imoveis/${id}#proprietario`}
            confirmLabel="Revogar link"
          />
        </PanelPage>
      );
      return reply.type("text/html; charset=utf-8").send(html);
    },
  );

  app.post(
    "/:id/proprietario/relatorio/revogar",
    { schema: { params: OwnerParams, body: CsrfBody } },
    async (request, reply) => {
      const { id } = request.params;
      if (!(await revokeReportLink(db, catalogActorOf(request), id))) return notFound(reply);
      request.log.info("relatório do proprietário: link revogado");
      return redirectTo(reply, id, "relatorio-revogado");
    },
  );
};
