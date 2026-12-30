import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import type { Database } from "../../db/client.js";
import { sanitizeImage } from "../../media/images.js";
import type { MediaStorage } from "../../media/storage.js";
import { CRECI_PLACEHOLDER } from "../../site/creci.js";
import type { SiteSettings } from "../../site/settings.js";
import { formatWhatsapp } from "../../site/settings.js";
import {
  createMember,
  deleteMember,
  findMember,
  findMemberPhoto,
  listTeam,
  MAX_TEAM_MEMBERS,
  MEMBER_CRECI_MAX,
  MEMBER_NAME_MAX,
  MEMBER_PHOTO_VARIANTS,
  MEMBER_ROLE_MAX,
  type MemberErrors,
  type MemberInput,
  type MemberMove,
  moveMember,
  parseMember,
  removeMemberPhoto,
  setMemberPhoto,
  TEAM_PAGE_MIN,
  type TeamMember,
  updateMember,
} from "../../site/team.js";
import {
  ActionButton,
  CsrfField,
  err,
  FieldError,
  invalidAttrs,
  NOT_SAVED,
  NOT_SAVED_FIELDS,
  Notice,
  type NoticeMessage,
  noticeFor,
  ok,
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
  type PanelShell,
  panelShell,
  SETTINGS_BACK,
  TeamTabs,
} from "../../views/panel.js";
import { MemberPhoto } from "../../views/team.js";
import { imageFilePattern, requestedImage, sendStoredImage } from "../photos.js";
import { requireOwner } from "./context.js";
import { REJECTIONS, UPLOAD_ERRORS, uploadedFile } from "./site.js";

const removePhoto = (name: string): Confirmation => ({
  title: `Remover a foto de ${name}?`,
  text: "A foto sai do site e é apagada. Não dá para desfazer.",
  confirmLabel: "Remover",
});
const removeMember = (name: string): Confirmation => ({
  title: `Excluir ${name} da equipe?`,
  text: "A pessoa sai do site, a foto dela é apagada, e os imóveis dela ficam sem responsável. Não dá para desfazer.",
});

/** Endereço base da equipe no painel. */
const BASE = "/painel/site/equipe";
/** Fotos da equipe no painel: qualquer pessoa, inclusive as ocultas. */
const PANEL_PHOTO_PREFIX = `${BASE}/fotos`;

const NOTICES = {
  "pessoa-criada": ok("Pessoa acrescentada à equipe."),
  "pessoa-salva": ok("Dados salvos."),
  "pessoa-excluida": ok("Pessoa excluída da equipe."),
  "foto-salva": ok("Foto salva."),
  "foto-removida": ok("Foto removida."),
  "sem-foto": warn("Não havia foto para remover."),
  "pessoa-movida": ok("Ordem salva."),
  "pessoa-no-lugar": warn("A pessoa já está nessa ponta da lista."),
  "equipe-cheia": err(`A equipe já tem ${MAX_TEAM_MEMBERS} pessoas, o máximo.`),
} satisfies Record<string, NoticeMessage>;
type NoticeCode = keyof typeof NOTICES;

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const IdParams = Type.Object(
  { id: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const FileParams = Type.Object(
  { file: Type.String({ pattern: imageFilePattern(MEMBER_PHOTO_VARIANTS) }) },
  { additionalProperties: false },
);
const MemberBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    name: Type.Optional(Type.String({ maxLength: 500 })),
    role: Type.Optional(Type.String({ maxLength: 500 })),
    creci: Type.Optional(Type.String({ maxLength: 200 })),
    whatsapp: Type.Optional(Type.String({ maxLength: 100 })),
    instagram: Type.Optional(Type.String({ maxLength: 1000 })),
    isPublic: Type.Optional(Type.String({ maxLength: 5 })),
  },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);
const ImageBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })), imagem: Type.Optional(Type.Unknown()) },
  { additionalProperties: false },
);

const EMPTY: MemberInput = {
  name: "",
  role: "",
  creci: "",
  whatsapp: "",
  instagram: "",
  isPublic: "1",
};

function valuesOf(member: TeamMember): MemberInput {
  return {
    name: member.name,
    role: member.role,
    creci: member.creci ?? "",
    whatsapp: formatWhatsapp(member.whatsapp),
    instagram: member.instagram ?? "",
    isPublic: member.isPublic ? "1" : "",
  };
}

/** Campos de uma pessoa, usados para acrescentar e para editar. */
function MemberFields({ values, errors }: { values: MemberInput; errors: MemberErrors }) {
  return (
    <>
      <p>
        <label>
          Nome{" "}
          <input
            name="name"
            {...invalidAttrs("campo-name-erro", errors.name)}
            value={values.name}
            maxlength={String(MEMBER_NAME_MAX)}
            required
          />
        </label>
        <FieldError id="campo-name-erro" message={errors.name} />
      </p>
      <p>
        <label>
          Função (opcional){" "}
          <input
            name="role"
            {...invalidAttrs("campo-role-erro", errors.role)}
            value={values.role}
            maxlength={String(MEMBER_ROLE_MAX)}
            placeholder="Locação residencial"
          />
        </label>
        <FieldError id="campo-role-erro" message={errors.role} />
      </p>
      <p>
        <label>
          CRECI (opcional){" "}
          <input
            name="creci"
            {...invalidAttrs("campo-creci-erro", errors.creci)}
            value={values.creci}
            maxlength={String(MEMBER_CRECI_MAX)}
            placeholder={CRECI_PLACEHOLDER}
          />
        </label>
        <FieldError id="campo-creci-erro" message={errors.creci} />
      </p>
      <p>
        <label>
          WhatsApp com DDD{" "}
          <input
            name="whatsapp"
            {...invalidAttrs("campo-whatsapp-erro", errors.whatsapp)}
            type="tel"
            value={values.whatsapp}
            maxlength="25"
            placeholder="(DD) 99999-0000"
            required
          />
        </label>
        <FieldError id="campo-whatsapp-erro" message={errors.whatsapp} />
      </p>
      <p>
        <label>
          Instagram (opcional){" "}
          <input
            name="instagram"
            {...invalidAttrs("campo-instagram-erro", errors.instagram)}
            type="url"
            value={values.instagram}
            maxlength="300"
            placeholder="https://instagram.com/..."
          />
        </label>
        <FieldError id="campo-instagram-erro" message={errors.instagram} />
      </p>
      <p>
        <label>
          <input type="checkbox" name="isPublic" value="1" checked={values.isPublic === "1"} />{" "}
          Mostrar no site
        </label>
      </p>
    </>
  );
}

function TeamPage({
  shell,
  team,
  notice,
  values = EMPTY,
  errors = {},
}: {
  shell: PanelShell;
  team: TeamMember[];
  notice?: NoticeMessage | undefined;
  values?: MemberInput;
  errors?: MemberErrors;
}): JSX.Element {
  const csrf = shell.csrf;
  const visible = team.filter((member) => member.isPublic).length;
  return (
    <PanelPage shell={shell} title="Equipe" current="configuracoes">
      <PanelHead title="Equipe e usuários" back={SETTINGS_BACK} />
      <TeamTabs current="equipe" />
      {Object.keys(errors).length > 0 ? (
        <div class="alert alert-err" role="alert">
          <Icon name="x-circle" />
          <span>
            A pessoa não foi acrescentada. <a href="#nova-pessoa">Corrigir os campos indicados</a>
          </span>
        </div>
      ) : (
        <Notice notice={notice} />
      )}
      <p class="t2">
        {visible >= TEAM_PAGE_MIN
          ? `${visible} pessoas aparecem na página Equipe do site.`
          : visible === 1
            ? "Com uma pessoa visível, o cartão dela aparece na página inicial. A página Equipe entra no site a partir de 2 pessoas."
            : "Ninguém aparece no site ainda. A página Equipe entra no site a partir de 2 pessoas visíveis."}
      </p>
      {team.length > 0 ? (
        <ol class="box prop-list">
          {team.map((member, index) => (
            <li class="prop-row team-row">
              <div class="th th-square">
                <MemberPhoto member={member} size={64} prefix={PANEL_PHOTO_PREFIX} />
              </div>
              <div class="stack prop-name">
                <a class="prop-title" href={`${BASE}/${member.id}`} safe>
                  {member.name}
                </a>
                <span class="row">
                  {member.role ? (
                    <span class="small t2" safe>
                      {member.role}
                    </span>
                  ) : (
                    ""
                  )}
                  {member.isPublic ? (
                    <Chip tone="ok" icon="eye">
                      No site
                    </Chip>
                  ) : (
                    <Chip tone="neutral" icon="eye-off">
                      Oculta
                    </Chip>
                  )}
                </span>
              </div>
              <div class="acts">
                <a class="btn btn-secondary btn-sm" href={`${BASE}/${member.id}`}>
                  <Icon name="edit" size={18} />
                  Editar
                </a>
                {index > 0 ? (
                  <ActionButton
                    action={`${BASE}/${member.id}/subir`}
                    csrf={csrf}
                    label="Subir"
                    ariaLabel={`Subir ${member.name}`}
                  />
                ) : (
                  ""
                )}
                {index < team.length - 1 ? (
                  <ActionButton
                    action={`${BASE}/${member.id}/descer`}
                    csrf={csrf}
                    label="Descer"
                    ariaLabel={`Descer ${member.name}`}
                  />
                ) : (
                  ""
                )}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        ""
      )}
      <Section title="Acrescentar pessoa" id="nova-pessoa">
        <form method="post" action={BASE} class="pn-form">
          <CsrfField token={csrf} />
          <MemberFields values={values} errors={errors} />
          <button type="submit" class="btn btn-primary">
            Acrescentar à equipe
          </button>
        </form>
      </Section>
    </PanelPage>
  );
}

function MemberPage({
  shell,
  member,
  notice,
  values,
  errors = {},
  photoError,
  invalidForm = false,
}: {
  shell: PanelShell;
  member: TeamMember;
  notice?: NoticeMessage | undefined;
  values?: MemberInput;
  errors?: MemberErrors;
  photoError?: string;
  /** Envio fora do formato do formulário: aviso geral, sem refletir o corpo. */
  invalidForm?: boolean;
}): JSX.Element {
  const csrf = shell.csrf;
  const action = `${BASE}/${member.id}`;
  // No topo: quem envia do fim da página vê o resultado na primeira tela.
  const failure = photoError
    ? err(`A foto não foi salva. ${photoError}`)
    : invalidForm
      ? NOT_SAVED
      : Object.keys(errors).length > 0
        ? NOT_SAVED_FIELDS
        : undefined;
  return (
    <PanelPage shell={shell} title={member.name} current="configuracoes">
      <PanelHead title={member.name} back={{ href: BASE, label: "Equipe" }} />
      <Notice notice={failure ?? notice} />
      <Section title="Dados">
        <form method="post" action={action} class="pn-form">
          <CsrfField token={csrf} />
          <MemberFields values={values ?? valuesOf(member)} errors={errors} />
          <button type="submit" class="btn btn-primary">
            Salvar
          </button>
        </form>
      </Section>
      <Section title="Foto">
        <p>Prefira uma foto quadrada, de rosto. O site apaga a localização e os dados da câmera.</p>
        <div class="member-preview">
          <MemberPhoto member={member} size={160} prefix={PANEL_PHOTO_PREFIX} />
        </div>
        <form method="post" action={`${action}/foto`} enctype="multipart/form-data" class="drop">
          <CsrfField token={csrf} />
          <label class="label">
            Escolher foto{" "}
            <input type="file" name="imagem" accept="image/jpeg,image/png,image/webp" required />
          </label>
          <button type="submit" class="btn btn-primary btn-sm">
            Enviar
          </button>
        </form>
        {member.photoKey ? (
          <ConfirmLink
            {...removePhoto(member.name)}
            href={`${action}/foto/excluir`}
            action={`${action}/foto/remover`}
            csrf={csrf}
            label="Remover foto"
          />
        ) : (
          ""
        )}
      </Section>
      <Section title="Excluir">
        <p>A pessoa sai da equipe e do site. Os imóveis não mudam.</p>
        <ConfirmLink
          {...removeMember(member.name)}
          href={`${action}/excluir`}
          action={`${action}/remover`}
          csrf={csrf}
          label="Excluir da equipe"
        />
      </Section>
    </PanelPage>
  );
}

/** Confirmação antes de excluir; funciona sem JavaScript. */
function ConfirmDeletePage({ shell, member }: { shell: PanelShell; member: TeamMember }) {
  return (
    <PanelPage shell={shell} title={`Excluir ${member.name}`} current="configuracoes">
      <ConfirmContent
        {...removeMember(member.name)}
        action={`${BASE}/${member.id}/remover`}
        csrf={shell.csrf}
        cancelHref={`${BASE}/${member.id}`}
      />
    </PanelPage>
  );
}

/** Confirmação antes de remover a foto; funciona sem JavaScript. */
function ConfirmPhotoPage({ shell, member }: { shell: PanelShell; member: TeamMember }) {
  return (
    <PanelPage shell={shell} title="Remover foto" current="configuracoes">
      <ConfirmContent
        {...removePhoto(member.name)}
        action={`${BASE}/${member.id}/foto/remover`}
        csrf={shell.csrf}
        cancelHref={`${BASE}/${member.id}`}
      />
    </PanelPage>
  );
}

export interface TeamRoutesOptions {
  db: Database;
  site: SiteSettings;
  storage: MediaStorage;
}

function inputOf(body: Partial<Record<keyof MemberInput, string>>): MemberInput {
  return {
    name: body.name ?? "",
    role: body.role ?? "",
    creci: body.creci ?? "",
    whatsapp: body.whatsapp ?? "",
    instagram: body.instagram ?? "",
    isPublic: body.isPublic ?? "",
  };
}

/**
 * Equipe no painel (/painel/site/equipe, #67): acrescentar, editar, ordenar,
 * foto e excluir com confirmação. Só o dono (ADR-003).
 */
export const teamPanelRoutes: FastifyPluginAsyncTypebox<TeamRoutesOptions> = async (
  app,
  { db, site, storage },
) => {
  app.addHook("onRequest", requireOwner);
  const shellOf = async (reply: FastifyReply) =>
    panelShell(reply.request, reply, (await site.identity()).name);

  const html = (reply: FastifyReply, page: JSX.Element, status = 200) =>
    Promise.resolve(page).then((body) =>
      reply.code(status).type("text/html; charset=utf-8").send(body),
    );
  const back = (reply: FastifyReply, path: string, notice: NoticeCode) =>
    reply.redirect(`${path}?aviso=${notice}`, 303);
  const noticeOf = (code: string | undefined) => noticeFor(NOTICES, code);
  const notFound = (reply: FastifyReply) => reply.errorPage("not-found");

  // Limites do multipart estourados antes do handler: volta à página da pessoa com a mensagem.
  app.setErrorHandler(async (error, request, reply) => {
    const reason = UPLOAD_ERRORS[(error as { code?: string }).code ?? ""];
    const id = /\/equipe\/([0-9a-f-]{36})\/foto$/.exec(request.url.split("?")[0] ?? "")?.[1];
    const member = reason && id ? await findMember(db, id) : null;
    if (!reason || !member) throw error;
    return html(
      reply,
      <MemberPage member={member} shell={await shellOf(reply)} photoError={REJECTIONS[reason]} />,
      413,
    );
  });

  app.get("/", { schema: { querystring: Query } }, async (request, reply) =>
    html(
      reply,
      <TeamPage
        team={await listTeam(db)}
        shell={await shellOf(reply)}
        notice={noticeOf(request.query.aviso)}
      />,
    ),
  );

  app.post(
    "/",
    { schema: { body: MemberBody }, attachValidation: true },
    async (request, reply) => {
      const values = request.validationError ? EMPTY : inputOf(request.body);
      const parsed = parseMember(values);
      if (!parsed.ok) {
        return html(
          reply,
          <TeamPage
            team={await listTeam(db)}
            shell={await shellOf(reply)}
            values={values}
            errors={parsed.errors}
          />,
          400,
        );
      }
      const id = await createMember(db, parsed.member);
      if (!id) return back(reply, BASE, "equipe-cheia");
      request.log.info("equipe: pessoa acrescentada");
      return back(reply, BASE, "pessoa-criada");
    },
  );

  // Fotos para o painel, inclusive de pessoas ocultas, sob sessão.
  app.get("/fotos/:file", { schema: { params: FileParams } }, async (request, reply) => {
    const { keys, variant } = requestedImage(request.params.file, MEMBER_PHOTO_VARIANTS);
    const photo = await findMemberPhoto(db, keys, false);
    if (!photo)
      return reply.code(404).type("text/plain; charset=utf-8").send("Foto não encontrada.");
    return sendStoredImage(request, reply, storage, photo, variant, MEMBER_PHOTO_VARIANTS);
  });

  app.get("/:id", { schema: { params: IdParams, querystring: Query } }, async (request, reply) => {
    const member = await findMember(db, request.params.id);
    if (!member) return notFound(reply);
    return html(
      reply,
      <MemberPage
        member={member}
        shell={await shellOf(reply)}
        notice={noticeOf(request.query.aviso)}
      />,
    );
  });

  app.post(
    "/:id",
    { schema: { params: IdParams, body: MemberBody }, attachValidation: true },
    async (request, reply) => {
      const member = await findMember(db, request.params.id);
      if (!member) return notFound(reply);
      if (request.validationError) {
        // Envio fora do formulário: nada é salvo, e a página volta com os dados gravados.
        return html(
          reply,
          <MemberPage member={member} shell={await shellOf(reply)} invalidForm />,
          400,
        );
      }
      const values = inputOf(request.body);
      const parsed = parseMember(values);
      if (!parsed.ok) {
        return html(
          reply,
          <MemberPage
            member={member}
            shell={await shellOf(reply)}
            values={values}
            errors={parsed.errors}
          />,
          400,
        );
      }
      await updateMember(db, member.id, parsed.member);
      request.log.info("equipe: dados salvos");
      return back(reply, `${BASE}/${member.id}`, "pessoa-salva");
    },
  );

  for (const [path, move] of [
    ["subir", "up"],
    ["descer", "down"],
  ] as const satisfies readonly (readonly [string, MemberMove])[]) {
    app.post(
      `/:id/${path}`,
      { schema: { params: IdParams, body: CsrfBody } },
      async (request, reply) => {
        const result = await moveMember(db, request.params.id, move);
        if (result === "not-found") return notFound(reply);
        return back(reply, BASE, result === "moved" ? "pessoa-movida" : "pessoa-no-lugar");
      },
    );
  }

  app.post(
    "/:id/foto",
    { schema: { params: IdParams, body: ImageBody }, attachValidation: true },
    async (request, reply) => {
      const member = await findMember(db, request.params.id);
      if (!member) return notFound(reply);
      const fail = async (reason: keyof typeof REJECTIONS) =>
        html(
          reply,
          <MemberPage
            member={member}
            shell={await shellOf(reply)}
            photoError={REJECTIONS[reason]}
          />,
          400,
        );
      if (request.validationError) return fail("invalid-upload");
      const file = uploadedFile(request.body.imagem);
      if (typeof file === "string") return fail(file);
      if (file.length === 0) return fail("empty");
      const result = await sanitizeImage(file);
      if (!result.ok) return fail(result.reason);
      await setMemberPhoto(db, storage, member.id, result);
      request.log.info("equipe: foto salva");
      return back(reply, `${BASE}/${member.id}`, "foto-salva");
    },
  );

  // Confirmação antes de remover a foto, para quem navega sem JavaScript (com ele, um <dialog>).
  app.get("/:id/foto/excluir", { schema: { params: IdParams } }, async (request, reply) => {
    const member = await findMember(db, request.params.id);
    if (!member) return notFound(reply);
    if (!member.photoKey) return back(reply, `${BASE}/${member.id}`, "sem-foto");
    return html(reply, <ConfirmPhotoPage member={member} shell={await shellOf(reply)} />);
  });

  app.post(
    "/:id/foto/remover",
    { schema: { params: IdParams, body: CsrfBody } },
    async (request, reply) => {
      const member = await findMember(db, request.params.id);
      if (!member) return notFound(reply);
      const removed = await removeMemberPhoto(db, storage, member.id);
      return back(reply, `${BASE}/${member.id}`, removed ? "foto-removida" : "sem-foto");
    },
  );

  app.get("/:id/excluir", { schema: { params: IdParams } }, async (request, reply) => {
    const member = await findMember(db, request.params.id);
    if (!member) return notFound(reply);
    return html(reply, <ConfirmDeletePage member={member} shell={await shellOf(reply)} />);
  });

  app.post(
    "/:id/remover",
    { schema: { params: IdParams, body: CsrfBody } },
    async (request, reply) => {
      const removed = await deleteMember(db, storage, request.params.id);
      if (!removed) return notFound(reply);
      request.log.info("equipe: pessoa excluída");
      return back(reply, BASE, "pessoa-excluida");
    },
  );
};
