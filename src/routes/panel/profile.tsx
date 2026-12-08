import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { Database } from "../../db/client.js";
import { sanitizeImage } from "../../media/images.js";
import type { MediaStorage } from "../../media/storage.js";
import { CRECI_PLACEHOLDER } from "../../site/creci.js";
import { formatWhatsapp, type SiteSettings } from "../../site/settings.js";
import {
  type ContactInput,
  findMember,
  MEMBER_CRECI_MAX,
  MEMBER_PHOTO_VARIANTS,
  type MemberErrors,
  memberPhoto,
  parseMemberContact,
  removeMemberPhoto,
  setMemberPhoto,
  type TeamMember,
  updateMemberContact,
} from "../../site/team.js";
import { CsrfField, Notice, Section } from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import {
  ACCOUNT_BACK,
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  type PanelShell,
  panelShell,
} from "../../views/panel.js";
import { MemberPhoto } from "../../views/team.js";
import { imageFilePattern, requestedImage, sendStoredImage } from "../photos.js";
import { panelOf } from "./context.js";
import { REJECTIONS, UPLOAD_ERRORS, uploadedFile } from "./site.js";

/** Endereço do próprio perfil no painel. */
const BASE = "/painel/perfil";
/** Fotos do próprio perfil no painel, só da pessoa ligada ao acesso. */
const PHOTO_PREFIX = `${BASE}/fotos`;

const NOTICES = {
  "perfil-salvo": "Dados salvos. O site já usa o WhatsApp novo nos seus anúncios.",
  "foto-salva": "Foto salva.",
  "foto-removida": "Foto removida.",
  "sem-foto": "Não havia foto para remover.",
} as const;
type NoticeCode = keyof typeof NOTICES;

const Query = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);
const ContactBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    creci: Type.Optional(Type.String({ maxLength: 200 })),
    whatsapp: Type.Optional(Type.String({ maxLength: 100 })),
    instagram: Type.Optional(Type.String({ maxLength: 1000 })),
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
const FileParams = Type.Object(
  { file: Type.String({ pattern: imageFilePattern(MEMBER_PHOTO_VARIANTS) }) },
  { additionalProperties: false },
);

function valuesOf(member: TeamMember): ContactInput {
  return {
    creci: member.creci ?? "",
    whatsapp: formatWhatsapp(member.whatsapp),
    instagram: member.instagram ?? "",
  };
}

function FieldError({ message }: { message: string | undefined }): JSX.Element {
  return message ? (
    <span role="alert" safe>
      {` ${message}`}
    </span>
  ) : (
    ""
  );
}

function ProfilePage({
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
  notice?: string | undefined;
  values?: ContactInput;
  errors?: MemberErrors;
  photoError?: string;
  invalidForm?: boolean;
}): JSX.Element {
  const csrf = shell.csrf;
  const form = values ?? valuesOf(member);
  return (
    <PanelPage shell={shell} title="Meu perfil" current="conta">
      <PanelHead title="Meu perfil" back={ACCOUNT_BACK} />
      <Notice message={notice} />
      <p class="t2">
        Você aparece na Equipe como <b safe>{member.name}</b>
        {member.isPublic ? "." : ", oculto no site."} O nome, a função e a visibilidade no site
        ficam com o dono.
      </p>
      <Section title="Contatos">
        {invalidForm ? (
          <p class="alert alert-err" role="alert">
            Nada foi salvo. Confira os dados e envie de novo.
          </p>
        ) : Object.keys(errors).length > 0 ? (
          <p role="alert">Nada foi salvo. Corrija os campos indicados.</p>
        ) : (
          ""
        )}
        <form method="post" action={BASE} class="pn-form">
          <CsrfField token={csrf} />
          <p>
            <label>
              WhatsApp com DDD{" "}
              <input
                name="whatsapp"
                type="tel"
                value={form.whatsapp}
                maxlength="25"
                placeholder="(DD) 99999-0000"
                required
              />
            </label>
            <FieldError message={errors.whatsapp} />
          </p>
          <p class="hint">Os contatos dos anúncios dos quais você é o responsável vão para ele.</p>
          <p>
            <label>
              Instagram (opcional){" "}
              <input
                name="instagram"
                type="url"
                value={form.instagram}
                maxlength="300"
                placeholder="https://instagram.com/..."
              />
            </label>
            <FieldError message={errors.instagram} />
          </p>
          <p>
            <label>
              CRECI (opcional){" "}
              <input
                name="creci"
                value={form.creci}
                maxlength={String(MEMBER_CRECI_MAX)}
                placeholder={CRECI_PLACEHOLDER}
              />
            </label>
            <FieldError message={errors.creci} />
          </p>
          <button type="submit" class="btn btn-primary">
            Salvar
          </button>
        </form>
      </Section>
      <Section title="Foto">
        <p>Prefira uma foto quadrada, de rosto. O site apaga os metadados da imagem.</p>
        {photoError ? (
          <p class="alert alert-err" role="alert" safe>
            {`A foto não foi salva. ${photoError}`}
          </p>
        ) : (
          ""
        )}
        <div class="member-preview">
          <MemberPhoto member={member} size={160} prefix={PHOTO_PREFIX} />
        </div>
        <form method="post" action={`${BASE}/foto`} enctype="multipart/form-data" class="drop">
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
            href={`${BASE}/foto/excluir`}
            action={`${BASE}/foto/remover`}
            csrf={csrf}
            message="Remover a sua foto?"
            label="Remover foto"
            confirmLabel="Remover"
          />
        ) : (
          ""
        )}
      </Section>
    </PanelPage>
  );
}

/** Corretor sem pessoa da Equipe (o dono a excluiu): nada a editar. */
function UnlinkedPage({ shell }: { shell: PanelShell }): JSX.Element {
  return (
    <PanelPage shell={shell} title="Meu perfil" current="conta">
      <PanelHead title="Meu perfil" back={ACCOUNT_BACK} />
      <div class="alert alert-info" role="status">
        <Icon name="info" />
        <span>
          Seu acesso não está ligado a uma pessoa da Equipe. Peça ao dono para cadastrar você na
          Equipe.
        </span>
      </div>
    </PanelPage>
  );
}

function contactOf(body: Partial<Record<keyof ContactInput, string>>): ContactInput {
  return {
    creci: body.creci ?? "",
    whatsapp: body.whatsapp ?? "",
    instagram: body.instagram ?? "",
  };
}

export interface ProfileRoutesOptions {
  db: Database;
  site: SiteSettings;
  storage: MediaStorage;
}

/**
 * Próprio perfil do corretor na Equipe (/painel/perfil, #139): foto, WhatsApp,
 * Instagram e CRECI da pessoa ligada ao acesso. Nome, função, ordem,
 * visibilidade e exclusão continuam com o dono, em /painel/site/equipe. A
 * pessoa vem sempre da sessão (memberId), nunca da URL.
 */
export const profileRoutes: FastifyPluginAsyncTypebox<ProfileRoutesOptions> = async (
  app,
  { db, site, storage },
) => {
  // Só o corretor tem uma pessoa da Equipe ligada ao acesso.
  app.addHook("onRequest", async (request, reply) => {
    if (panelOf(request).user.role !== "broker") {
      return reply.code(403).type("text/plain; charset=utf-8").send("Tela do perfil do corretor.");
    }
  });

  const shellOf = async (reply: FastifyReply) =>
    panelShell(reply.request, reply, (await site.identity()).name);
  const html = (reply: FastifyReply, page: JSX.Element, status = 200) =>
    Promise.resolve(page).then((body) =>
      reply.code(status).type("text/html; charset=utf-8").send(body),
    );
  const back = (reply: FastifyReply, notice: NoticeCode) =>
    reply.redirect(`${BASE}?aviso=${notice}`, 303);
  const noticeOf = (code: string | undefined) =>
    code && code in NOTICES ? NOTICES[code as NoticeCode] : undefined;
  /** Pessoa ligada ao corretor desta requisição, ou null. */
  const ownMember = async (request: FastifyRequest) => {
    const { memberId } = panelOf(request);
    return memberId ? findMember(db, memberId) : null;
  };
  const unlinked = async (reply: FastifyReply) =>
    html(reply, <UnlinkedPage shell={await shellOf(reply)} />, 404);

  // Limites do multipart estourados antes do handler: a página volta com a mensagem.
  app.setErrorHandler(async (error, request, reply) => {
    const reason = UPLOAD_ERRORS[(error as { code?: string }).code ?? ""];
    const member = reason ? await ownMember(request) : null;
    if (!reason || !member) throw error;
    return html(
      reply,
      <ProfilePage member={member} shell={await shellOf(reply)} photoError={REJECTIONS[reason]} />,
      413,
    );
  });

  app.get("/", { schema: { querystring: Query } }, async (request, reply) => {
    const member = await ownMember(request);
    if (!member) return unlinked(reply);
    return html(
      reply,
      <ProfilePage
        member={member}
        shell={await shellOf(reply)}
        notice={noticeOf(request.query.aviso)}
      />,
    );
  });

  app.post(
    "/",
    { schema: { body: ContactBody }, attachValidation: true },
    async (request, reply) => {
      const member = await ownMember(request);
      if (!member) return unlinked(reply);
      if (request.validationError) {
        return html(
          reply,
          <ProfilePage member={member} shell={await shellOf(reply)} invalidForm />,
          400,
        );
      }
      const values = contactOf(request.body);
      const parsed = parseMemberContact(values);
      if (!parsed.ok) {
        return html(
          reply,
          <ProfilePage
            member={member}
            shell={await shellOf(reply)}
            values={values}
            errors={parsed.errors}
          />,
          400,
        );
      }
      await updateMemberContact(db, member.id, parsed.contact);
      request.log.info("perfil: contatos salvos pelo corretor");
      return back(reply, "perfil-salvo");
    },
  );

  app.get("/fotos/:file", { schema: { params: FileParams } }, async (request, reply) => {
    const member = await ownMember(request);
    const photo = member ? memberPhoto(member) : undefined;
    const { keys, variant } = requestedImage(request.params.file, MEMBER_PHOTO_VARIANTS);
    if (!photo || !keys.includes(photo.key)) {
      return reply.code(404).type("text/plain; charset=utf-8").send("Foto não encontrada.");
    }
    return sendStoredImage(request, reply, storage, photo, variant, MEMBER_PHOTO_VARIANTS);
  });

  app.post(
    "/foto",
    { schema: { body: ImageBody }, attachValidation: true },
    async (request, reply) => {
      const member = await ownMember(request);
      if (!member) return unlinked(reply);
      const fail = async (reason: keyof typeof REJECTIONS) =>
        html(
          reply,
          <ProfilePage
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
      const result = sanitizeImage(file);
      if (!result.ok) return fail(result.reason);
      await setMemberPhoto(db, storage, member.id, result);
      request.log.info("perfil: foto salva pelo corretor");
      return back(reply, "foto-salva");
    },
  );

  // Confirmação antes de remover a foto, para quem navega sem JavaScript (com ele, um <dialog>).
  app.get("/foto/excluir", async (request, reply) => {
    const member = await ownMember(request);
    if (!member) return unlinked(reply);
    if (!member.photoKey) return back(reply, "sem-foto");
    const shell = await shellOf(reply);
    return html(
      reply,
      <PanelPage shell={shell} title="Remover foto" current="conta">
        <ConfirmContent
          title="Remover a sua foto?"
          text="A foto sai do site e do armazenamento, com as versões reduzidas. Não dá para desfazer."
          action={`${BASE}/foto/remover`}
          csrf={shell.csrf}
          cancelHref={BASE}
          confirmLabel="Remover"
        />
      </PanelPage>,
    );
  });

  app.post("/foto/remover", { schema: { body: CsrfBody } }, async (request, reply) => {
    const member = await ownMember(request);
    if (!member) return unlinked(reply);
    const removed = await removeMemberPhoto(db, storage, member.id);
    return back(reply, removed ? "foto-removida" : "sem-foto");
  });
};
