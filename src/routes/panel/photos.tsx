import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import { PHOTO_FOCUS_LABELS, PHOTO_FOCUSES } from "../../catalog/model.js";
import {
  addPhotos,
  deletePhoto,
  findPropertyPhoto,
  landscapeAlternative,
  listPhotos,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS_PER_PROPERTY,
  MAX_PHOTOS_PER_UPLOAD,
  movePhoto,
  type Photo,
  type PhotoMove,
  replacePhoto,
  setPhotoFocus,
} from "../../catalog/photos.js";
import type { Database } from "../../db/client.js";
import {
  type ImageRejection,
  MAX_IMAGE_SIDE,
  type SanitizedImage,
  sanitizeImage,
} from "../../media/images.js";
import type { MediaStorage } from "../../media/storage.js";
import { PHOTO_VARIANTS } from "../../media/variants.js";
import {
  ActionButton,
  CsrfField,
  type NoticeMessage,
  ok,
  Section,
  warn,
} from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { focusClass, responsivePhoto } from "../../views/images.js";
import {
  type Confirmation,
  ConfirmContent,
  ConfirmLink,
  PanelPage,
  type PanelShell,
} from "../../views/panel.js";
import { propertyTabUrl } from "../../views/property-tabs.js";
import { imageFilePattern, requestedImage, sendStoredImage } from "../photos.js";

const confirmDelete = (which: string): Confirmation => ({
  title: `Excluir ${which}?`,
  text: "A foto sai do anúncio e é apagada. Não dá para desfazer.",
});

/** Script que reduz as fotos no navegador antes do envio (assets/photos.js). */
export const PHOTO_SCRIPTS = ["/assets/photos.js"];

const ACCEPT = "image/jpeg,image/png,image/webp";
const MAX_MEGABYTES = MAX_PHOTO_BYTES / (1024 * 1024);
const integer = new Intl.NumberFormat("pt-BR");

/** Mensagens fixas por motivo de recusa; o nome do arquivo vai antes, escapado. */
const REJECTIONS: Record<ImageRejection | "empty" | "too-big", string> = {
  unsupported: "não é uma foto em JPEG, PNG ou WebP. SVG e outros formatos não são aceitos.",
  invalid: "está corrompido ou incompleto. Exporte a foto de novo e tente outra vez.",
  animated: "é uma imagem animada. Envie uma foto sem animação.",
  dimensions: `é grande demais (mais de ${integer.format(MAX_IMAGE_SIDE)} pixels de lado ou 50 megapixels). Reduza a foto e tente de novo.`,
  empty: "está vazio.",
  "too-big": `passa de ${MAX_MEGABYTES} MB. Reduza a foto e tente de novo.`,
};

export const PHOTO_NOTICES = {
  "fotos-adicionadas": ok("Fotos adicionadas à galeria."),
  "foto-substituida": ok("Foto substituída. Ela continua na mesma posição."),
  "foto-removida": ok("Foto excluída."),
  "foto-principal": ok("Foto principal escolhida."),
  "foto-movida": ok("Ordem das fotos salva."),
  "capa-enquadrada": ok("Enquadramento da capa salvo."),
  "foto-no-lugar": warn("A foto já estava nessa posição."),
} satisfies Record<string, NoticeMessage>;

const NO_FILE = "Escolha ao menos uma foto.";
const FULL_GALLERY = `O imóvel já tem ${MAX_PHOTOS_PER_PROPERTY} fotos, o máximo. Exclua alguma para enviar outra.`;
const TOO_MANY_FILES = `Envie no máximo ${MAX_PHOTOS_PER_UPLOAD} fotos por vez.`;
const INVALID_UPLOAD = "Não foi possível ler o envio. Escolha as fotos e tente de novo.";
const limitMessage = (current: number) =>
  `O imóvel pode ter até ${MAX_PHOTOS_PER_PROPERTY} fotos e já tem ${current}. Exclua alguma ou envie menos.`;

/** Arquivo recebido pelo multipart (src/routes/panel/index.tsx, onFile). */
export interface UploadedFile {
  filename: string;
  data: Buffer;
}

function isUploadedFile(value: unknown): value is UploadedFile {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as UploadedFile).filename === "string" &&
    Buffer.isBuffer((value as UploadedFile).data)
  );
}

/** Arquivos escolhidos; um campo de arquivo vazio (nada escolhido) fica de fora. */
function uploadedFiles(value: unknown): UploadedFile[] {
  const list = Array.isArray(value) ? value : value === undefined ? [] : [value];
  return list.filter(isUploadedFile).filter((file) => file.filename !== "" || file.data.length > 0);
}

const displayName = (file: { filename: string }, index: number) =>
  file.filename.trim().slice(0, 100) || `Arquivo ${index + 1}`;

/** Confere cada arquivo; devolve as imagens limpas ou as mensagens de recusa. */
async function checkFiles(
  files: UploadedFile[],
): Promise<{ ok: true; images: SanitizedImage[] } | { ok: false; errors: string[] }> {
  const images: SanitizedImage[] = [];
  const errors: string[] = [];
  // Um arquivo por vez, para não somar a memória das conferências.
  for (const [index, file] of files.entries()) {
    if (file.data.length === 0) {
      errors.push(`${displayName(file, index)}: ${REJECTIONS.empty}`);
      continue;
    }
    const result = await sanitizeImage(file.data);
    if (result.ok) images.push(result);
    else errors.push(`${displayName(file, index)}: ${REJECTIONS[result.reason]}`);
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, images };
}

/** Tamanho de exibição no painel, sem CSS: largura fixa e altura proporcional. */
function thumbnailSize(photo: Pick<Photo, "width" | "height">, width = 240) {
  return { width, height: Math.max(1, Math.round((width * photo.height) / photo.width)) };
}

export const panelPhotoUrl = (propertyId: string, storageKey: string) =>
  `/painel/imoveis/${propertyId}/fotos/${storageKey}`;

const panelPhotoPrefix = (propertyId: string) => `/painel/imoveis/${propertyId}/fotos`;

export interface PhotosSectionProps {
  propertyId: string;
  photos: Photo[];
  csrf: string;
  errors?: string[] | undefined;
}

/** Galeria do imóvel no painel: ordem, foto principal, envio, troca e exclusão. */
export function PhotosSection({ propertyId, photos, csrf, errors = [] }: PhotosSectionProps) {
  const action = `/painel/imoveis/${propertyId}/fotos`;
  const remaining = MAX_PHOTOS_PER_PROPERTY - photos.length;
  return (
    <Section title="Fotos" id="fotos">
      <p class="small t2" safe>
        {`A primeira foto é a principal: ela abre o anúncio no site. As demais aparecem na galeria, nesta ordem. ${photos.length} de ${MAX_PHOTOS_PER_PROPERTY} fotos.`}
      </p>
      {errors.length > 0 ? (
        <div class="alert alert-err" role="alert">
          <Icon name="x-circle" />
          <div>
            <p>
              <b>Corrigir.</b> Nenhuma foto deste envio foi salva:
            </p>
            <ul>
              {errors.map((error) => (
                <li safe>{error}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        ""
      )}
      {remaining > 0 ? (
        <form
          method="post"
          action={action}
          enctype="multipart/form-data"
          data-photo-upload
          data-unsaved
          class="drop"
        >
          <CsrfField token={csrf} />
          <Icon name="photo" size={28} />
          <label class="label">
            Adicionar fotos <input type="file" name="fotos" accept={ACCEPT} multiple required />
          </label>
          <p class="hint" safe>
            {`JPEG, PNG ou WebP, até ${MAX_PHOTOS_PER_UPLOAD} por vez e ${MAX_MEGABYTES} MB cada. Cabem mais ${remaining}. O site reduz as fotos grandes e apaga a localização gravada pela câmera.`}
          </p>
          <button type="submit" class="btn btn-primary btn-sm">
            Enviar fotos
          </button>
          <span role="status" data-photo-status></span>
        </form>
      ) : (
        <p>{FULL_GALLERY}</p>
      )}
      {photos.length === 0 ? (
        <p class="t2">Nenhuma foto ainda.</p>
      ) : (
        <>
          <CoverFraming propertyId={propertyId} photos={photos} csrf={csrf} />
          <ol class="ph-grid">
            {photos.map((photo, index) => {
              const size = thumbnailSize(photo);
              const image = responsivePhoto(panelPhotoPrefix(propertyId), photo, size.width);
              const label = index === 0 ? "Foto principal" : `Foto ${index + 1}`;
              return (
                <li class="ph-item">
                  <div class="ph-img">
                    <img
                      src={image.src}
                      srcset={image.srcset}
                      sizes={`${size.width}px`}
                      width={String(size.width)}
                      height={String(size.height)}
                      alt={label}
                      loading="lazy"
                    />
                    <span class="ph-n" aria-hidden="true" safe>
                      {String(index + 1)}
                    </span>
                  </div>
                  <div class="ph-bar">
                    {index === 0 ? (
                      <span class="chip chip-brand">Principal</span>
                    ) : (
                      <span class="small t2" safe>
                        {label}
                      </span>
                    )}
                  </div>
                  <PhotoMenu
                    action={`${action}/${photo.id}`}
                    csrf={csrf}
                    photo={photo}
                    position={index + 1}
                    last={index === photos.length - 1}
                  />
                </li>
              );
            })}
          </ol>
        </>
      )}
    </Section>
  );
}

/** Proporção da moldura do cartão (.card-media). */
const CARD_RATIO = 4 / 3;

/**
 * Prévia da capa como sai no cartão e escolha da parte à vista (#615). A prévia
 * acompanha a opção marcada só com CSS; sem :has(), mostra a que está salva.
 */
function CoverFraming({
  propertyId,
  photos,
  csrf,
}: Pick<PhotosSectionProps, "propertyId" | "photos" | "csrf">): JSX.Element {
  const [cover] = photos;
  if (!cover) return "";
  const action = `/painel/imoveis/${propertyId}/fotos`;
  const image = responsivePhoto(panelPhotoPrefix(propertyId), cover, 400);
  const suggestion = landscapeAlternative(photos);
  const position = suggestion ? photos.indexOf(suggestion) + 1 : 0;
  const wide = cover.width / cover.height >= CARD_RATIO;
  return (
    <div class="box cover-frame">
      <h3>Capa no cartão do site</h3>
      <form
        method="post"
        action={`${action}/${cover.id}/enquadrar`}
        class="cover-form"
        data-unsaved
      >
        <CsrfField token={csrf} />
        <div class="cover-preview">
          <img
            class={focusClass(cover.focus)}
            src={image.src}
            srcset={image.srcset}
            sizes="(min-width: 560px) 320px, 100vw"
            width={image.width}
            height={image.height}
            alt="Prévia da capa, cortada como no cartão"
          />
        </div>
        <div class="cover-options">
          <div
            class="seg"
            role="radiogroup"
            aria-label="Parte da capa que aparece"
            aria-describedby="capa-dica"
          >
            {PHOTO_FOCUSES.map((focus) => (
              <label class="seg-opt">
                <input type="radio" name="focus" value={focus} checked={cover.focus === focus} />
                <span safe>{PHOTO_FOCUS_LABELS[focus]}</span>
              </label>
            ))}
          </div>
          <p class="hint" id="capa-dica">
            {wide
              ? "Esta foto já aparece na altura toda no cartão. A escolha só pode mudar a foto do topo da página inicial."
              : "Escolha a parte da foto que aparece no cartão e no topo da página inicial. A foto original e a galeria não mudam."}
          </p>
          <button type="submit" class="btn btn-primary btn-sm">
            Salvar enquadramento
          </button>
        </div>
      </form>
      {suggestion ? (
        <div class="alert alert-info">
          <Icon name="info" />
          <div class="stack">
            <p safe>
              {`A capa está em pé, e o cartão corta boa parte dela. A foto ${position} está deitada e aparece melhor.`}
            </p>
            <ActionButton
              action={`${action}/${suggestion.id}/principal`}
              csrf={csrf}
              label={`Trocar pela foto ${position}`}
            />
          </div>
        </div>
      ) : (
        ""
      )}
    </div>
  );
}

/**
 * Opções de uma foto: um <details>, que abre sem JavaScript e pelo teclado.
 * Cada ação cita a posição da foto no rótulo acessível.
 */
function PhotoMenu({
  action,
  csrf,
  photo,
  position,
  last,
}: {
  action: string;
  csrf: string;
  photo: Photo;
  position: number;
  last: boolean;
}): JSX.Element {
  const which = `a foto ${position}`;
  const move = (path: string, label: string) => (
    <ActionButton
      action={`${action}/${path}`}
      csrf={csrf}
      label={label}
      ariaLabel={`${label} ${which}`}
    />
  );
  return (
    <details class="ph-menu">
      <summary class="icon-btn sq" aria-label={`Opções d${which}`}>
        <span aria-hidden="true">⋯</span>
      </summary>
      <div class="ph-opts">
        <span
          class="xs muted"
          safe
        >{`Foto ${position} · ${photo.width} × ${photo.height} px`}</span>
        {position > 1 ? (
          <>
            {move("principal", "Tornar principal")}
            {move("subir", "Subir")}
          </>
        ) : (
          ""
        )}
        {last ? "" : move("descer", "Descer")}
        <form
          method="post"
          action={`${action}/substituir`}
          enctype="multipart/form-data"
          data-photo-upload
          data-unsaved
          class="ph-replace"
        >
          <CsrfField token={csrf} />
          <input
            type="file"
            name="foto"
            accept={ACCEPT}
            required
            aria-label={`Arquivo para substituir ${which}`}
          />
          <button type="submit" class="btn btn-secondary btn-sm" aria-label={`Substituir ${which}`}>
            Substituir
          </button>
          <span role="status" data-photo-status></span>
        </form>
        <ConfirmLink
          {...confirmDelete(which)}
          href={`${action}/excluir`}
          action={`${action}/remover`}
          csrf={csrf}
          label="Excluir"
          ariaLabel={`Excluir ${which}`}
        />
      </div>
    </details>
  );
}

const PropertyParams = Type.Object(
  { id: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const PhotoParams = Type.Object(
  { id: Type.String({ format: "uuid" }), photoId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const FileParams = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    file: Type.String({ pattern: imageFilePattern(PHOTO_VARIANTS) }),
  },
  { additionalProperties: false },
);
const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);
const FocusBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    focus: Type.Enum(PHOTO_FOCUSES),
  },
  { additionalProperties: false },
);
/** Arquivo do multipart: a forma é conferida em uploadedFiles. */
const FileField = Type.Unknown();
const UploadBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    fotos: Type.Optional(FileField),
  },
  { additionalProperties: false },
);
const ReplaceBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    foto: Type.Optional(FileField),
  },
  { additionalProperties: false },
);

/** Códigos de erro do @fastify/multipart que viram mensagem na página. */
const UPLOAD_ERRORS: Record<string, (filename?: string) => string> = {
  FST_REQ_FILE_TOO_LARGE: (filename) =>
    `${filename?.trim().slice(0, 100) || "Um dos arquivos"}: ${REJECTIONS["too-big"]}`,
  FST_FILES_LIMIT: () => TOO_MANY_FILES,
  FST_PARTS_LIMIT: () => TOO_MANY_FILES,
  FST_FIELDS_LIMIT: () => INVALID_UPLOAD,
  FST_PROTO_VIOLATION: () => INVALID_UPLOAD,
};

export interface PhotoRoutesOptions {
  db: Database;
  storage: MediaStorage;
  /** Página do imóvel de novo, com as mensagens do envio que falhou. */
  rerender: (
    reply: FastifyReply,
    propertyId: string,
    photoErrors: string[],
    status: number,
  ) => Promise<FastifyReply>;
  redirectTo: (
    reply: FastifyReply,
    propertyId: string,
    notice: keyof typeof PHOTO_NOTICES,
  ) => FastifyReply;
  notFound: (reply: FastifyReply) => FastifyReply;
  /** Cabeçalho do painel, para a página de confirmação. */
  shellOf: (reply: FastifyReply) => Promise<PanelShell>;
}

/**
 * Fotos do imóvel no painel (/painel/imoveis/:id/fotos). Dono e assistente
 * têm acesso a todos os imóveis; o corretor, só aos que canManageProperty
 * libera, conferidos pelo hook de catalogRoutes antes de qualquer rota daqui
 * (ADR-003, #139). Os arquivos chegam inteiros pelo multipart, já com os
 * limites aplicados, e só são gravados depois de conferidos e limpos.
 */
export const photoRoutes: FastifyPluginAsyncTypebox<PhotoRoutesOptions> = async (
  app,
  { db, storage, rerender, redirectTo, notFound, shellOf },
) => {
  // Limites do multipart estourados antes do handler: a página volta com a mensagem.
  app.setErrorHandler(async (error, request, reply) => {
    const code = (error as { code?: string }).code ?? "";
    const message = UPLOAD_ERRORS[code];
    const id = (request.params as { id?: unknown }).id;
    if (!message || typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw error;
    const filename = (error as { part?: { filename?: string } }).part?.filename;
    request.log.info({ code }, "fotos: envio recusado pelos limites");
    return rerender(reply, id, [message(filename)], 413);
  });

  app.post(
    "/:id/fotos",
    { schema: { params: PropertyParams, body: UploadBody }, attachValidation: true },
    async (request, reply) => {
      const { id } = request.params;
      if (request.validationError) return rerender(reply, id, [INVALID_UPLOAD], 400);
      const files = uploadedFiles(request.body.fotos);
      if (files.length === 0) return rerender(reply, id, [NO_FILE], 400);
      const checked = await checkFiles(files);
      if (!checked.ok) {
        request.log.info({ refused: checked.errors.length }, "fotos: arquivos recusados");
        return rerender(reply, id, checked.errors, 400);
      }
      const result = await addPhotos(db, storage, id, checked.images, request.server.photoVariants);
      if (result === "not-found") return notFound(reply);
      if (result === "limit") {
        const current = (await listPhotos(db, id)).length;
        return rerender(reply, id, [limitMessage(current)], 400);
      }
      request.log.info({ count: checked.images.length }, "fotos: adicionadas");
      return redirectTo(reply, id, "fotos-adicionadas");
    },
  );

  app.post(
    "/:id/fotos/:photoId/substituir",
    { schema: { params: PhotoParams, body: ReplaceBody }, attachValidation: true },
    async (request, reply) => {
      const { id, photoId } = request.params;
      if (request.validationError) return rerender(reply, id, [INVALID_UPLOAD], 400);
      const files = uploadedFiles(request.body.foto);
      if (files.length !== 1) {
        return rerender(reply, id, [files.length === 0 ? NO_FILE : INVALID_UPLOAD], 400);
      }
      const checked = await checkFiles(files);
      if (!checked.ok) return rerender(reply, id, checked.errors, 400);
      const [image] = checked.images;
      if (
        !image ||
        !(await replacePhoto(db, storage, id, photoId, image, request.server.photoVariants))
      )
        return notFound(reply);
      request.log.info("fotos: substituída");
      return redirectTo(reply, id, "foto-substituida");
    },
  );

  // Confirmação antes de excluir, para quem navega sem JavaScript (com ele, um <dialog>).
  app.get(
    "/:id/fotos/:photoId/excluir",
    { schema: { params: PhotoParams } },
    async (request, reply) => {
      const { id, photoId } = request.params;
      const photos = await listPhotos(db, id);
      const index = photos.findIndex((photo) => photo.id === photoId);
      if (index === -1) return notFound(reply);
      const shell = await shellOf(reply);
      const back = propertyTabUrl(id, "fotos");
      const html = await (
        <PanelPage shell={shell} title="Excluir foto" current="imoveis">
          <ConfirmContent
            {...confirmDelete(`a foto ${index + 1}`)}
            action={`/painel/imoveis/${id}/fotos/${photoId}/remover`}
            csrf={shell.csrf}
            cancelHref={back}
          />
        </PanelPage>
      );
      return reply.type("text/html; charset=utf-8").send(html);
    },
  );

  app.post(
    "/:id/fotos/:photoId/remover",
    { schema: { params: PhotoParams, body: CsrfBody } },
    async (request, reply) => {
      const { id, photoId } = request.params;
      if (!(await deletePhoto(db, storage, id, photoId))) return notFound(reply);
      request.log.info("fotos: excluída");
      return redirectTo(reply, id, "foto-removida");
    },
  );

  for (const [path, move, notice] of [
    ["principal", "first", "foto-principal"],
    ["subir", "up", "foto-movida"],
    ["descer", "down", "foto-movida"],
  ] as const satisfies readonly (readonly [string, PhotoMove, keyof typeof PHOTO_NOTICES])[]) {
    app.post(
      `/:id/fotos/:photoId/${path}`,
      { schema: { params: PhotoParams, body: CsrfBody } },
      async (request, reply) => {
        const { id, photoId } = request.params;
        const result = await movePhoto(db, id, photoId, move);
        if (result === "not-found") return notFound(reply);
        return redirectTo(reply, id, result === "moved" ? notice : "foto-no-lugar");
      },
    );
  }

  app.post(
    "/:id/fotos/:photoId/enquadrar",
    { schema: { params: PhotoParams, body: FocusBody } },
    async (request, reply) => {
      const { id, photoId } = request.params;
      if (!(await setPhotoFocus(db, id, photoId, request.body.focus))) return notFound(reply);
      return redirectTo(reply, id, "capa-enquadrada");
    },
  );

  // Arquivo da foto para o painel, de qualquer imóvel que o ator mantém (inclusive rascunho), sob sessão.
  app.get("/:id/fotos/:file", { schema: { params: FileParams } }, async (request, reply) => {
    const { id, file } = request.params;
    const { keys, variant } = requestedImage(file, PHOTO_VARIANTS);
    const photo = await findPropertyPhoto(db, id, keys);
    if (!photo) {
      return reply.code(404).type("text/plain; charset=utf-8").send("Foto não encontrada.");
    }
    return sendStoredImage(
      request,
      reply,
      storage,
      { ...photo, key: photo.storageKey },
      variant,
      PHOTO_VARIANTS,
    );
  });
};
