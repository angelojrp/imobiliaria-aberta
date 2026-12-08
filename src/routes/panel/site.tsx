import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import { linkLegacyNeighborhoods } from "../../catalog/neighborhoods.js";
import { MAX_PHOTO_BYTES } from "../../catalog/photos.js";
import { linkLegacyCities, listStates, type State } from "../../catalog/places.js";
import type { Database } from "../../db/client.js";
import { type ImageRejection, MAX_IMAGE_SIDE, sanitizeImage } from "../../media/images.js";
import type { MediaStorage } from "../../media/storage.js";
import { CRECI_PLACEHOLDER } from "../../site/creci.js";
import {
  ABOUT_TEXT_MAX,
  ADDRESS_MAX,
  APPEARANCE_LABELS,
  APPEARANCES,
  CITY_MAX,
  CRECI_MAX,
  DEFAULT_REPLY_DEADLINE,
  EMAIL_MAX,
  formatWhatsapp,
  HOURS_MAX,
  MAX_CITIES,
  NAME_MAX,
  parseSiteAbout,
  parseSiteProfile,
  REPLY_DEADLINE_MAX,
  removeSiteImage,
  replaceSiteImage,
  SITE_IMAGE_KINDS,
  type SiteAboutErrors,
  type SiteAboutInput,
  type SiteIdentity,
  type SiteImageKind,
  type SiteProfileErrors,
  type SiteProfileInput,
  type SiteSettings,
  SOCIAL_KEYS,
  SOCIAL_NETWORKS,
  SOCIAL_URL_MAX,
  saveSiteAbout,
  saveSiteProfile,
  TAGLINE_MAX,
} from "../../site/settings.js";
import {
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
  ConfirmContent,
  ConfirmLink,
  PanelHead,
  PanelPage,
  type PanelShell,
  PanelTabs,
  panelShell,
  SETTINGS_BACK,
} from "../../views/panel.js";
import { scaledSize, siteImageUrl } from "../../views/site.js";
import { requireOwner } from "./context.js";

const ACCEPT = "image/jpeg,image/png,image/webp";
const MAX_MEGABYTES = MAX_PHOTO_BYTES / (1024 * 1024);
const integer = new Intl.NumberFormat("pt-BR");

/** Avisos depois de cada ação; a URL só carrega o código, nunca o texto. */
const NOTICES = {
  "dados-salvos": ok("Dados do site salvos. O site público já mostra as alterações."),
  "logo-salvo": ok("Logotipo salvo."),
  "logo-removido": ok("Logotipo removido."),
  "foto-salva": ok("Foto profissional salva."),
  "foto-removida": ok("Foto profissional removida."),
  "capa-salva": ok("Foto de capa salva."),
  "capa-removida": ok("Foto de capa removida."),
  "sobre-salvo": ok("Página Sobre salva. Sem a história, ela sai do site."),
  "foto-sobre-salva": ok("Foto da página Sobre salva."),
  "foto-sobre-removida": ok("Foto da página Sobre removida."),
  "sem-imagem": warn("Não havia imagem para remover."),
} satisfies Record<string, NoticeMessage>;
type NoticeCode = keyof typeof NOTICES;

/** Nome de cada imagem no endereço e nos textos. */
const IMAGES: Record<
  SiteImageKind,
  {
    path: string;
    label: string;
    /** Texto do botão e da pergunta de confirmação. */
    remove: string;
    saved: NoticeCode;
    removed: NoticeCode;
    hint: string;
  }
> = {
  logo: {
    path: "logotipo",
    label: "Logotipo",
    remove: "Remover logotipo",
    saved: "logo-salvo",
    removed: "logo-removido",
    hint: "Aparece no topo do site, ao lado do nome. Prefira PNG com fundo transparente.",
  },
  portrait: {
    path: "foto",
    label: "Foto profissional",
    remove: "Remover foto profissional",
    saved: "foto-salva",
    removed: "foto-removida",
    hint: "Aparece no contato, no fim da página. Prefira uma foto quadrada, de rosto.",
  },
  cover: {
    path: "capa",
    label: "Foto de capa",
    remove: "Remover foto de capa",
    saved: "capa-salva",
    removed: "capa-removida",
    hint: "No computador, abre a página inicial ao lado da busca. Sem ela, o site usa a foto principal do anúncio mais recente.",
  },
  about: {
    path: "foto-sobre",
    label: "Foto da página Sobre",
    remove: "Remover foto da página Sobre",
    saved: "foto-sobre-salva",
    removed: "foto-sobre-removida",
    hint: "Aparece ao lado da história. Sem ela, a página usa a foto profissional.",
  },
};

export const REJECTIONS: Record<
  ImageRejection | "empty" | "too-big" | "missing" | "invalid-upload",
  string
> = {
  unsupported:
    "O arquivo não é uma imagem JPEG, PNG ou WebP. SVG e outros formatos não são aceitos.",
  invalid: "O arquivo está corrompido ou incompleto. Exporte a imagem de novo e tente outra vez.",
  animated: "A imagem é animada. Envie uma imagem sem animação.",
  dimensions: `A imagem é grande demais (mais de ${integer.format(MAX_IMAGE_SIDE)} pixels de lado ou 50 megapixels). Reduza e tente de novo.`,
  empty: "O arquivo está vazio.",
  "too-big": `O arquivo passa de ${MAX_MEGABYTES} MB. Reduza a imagem e tente de novo.`,
  missing: "Escolha uma imagem.",
  "invalid-upload": "Não foi possível ler o envio. Escolha a imagem e tente de novo.",
};

const SiteQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);

/** Limites largos: a conferência fina (e a mensagem por campo) fica em parseSiteProfile. */
const ProfileBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    name: Type.Optional(Type.String({ maxLength: 500 })),
    cities: Type.Optional(Type.String({ maxLength: 3000 })),
    color: Type.Optional(Type.String({ maxLength: 20 })),
    whatsapp: Type.Optional(Type.String({ maxLength: 100 })),
    instagram: Type.Optional(Type.String({ maxLength: 1000 })),
    facebook: Type.Optional(Type.String({ maxLength: 1000 })),
    youtube: Type.Optional(Type.String({ maxLength: 1000 })),
    tagline: Type.Optional(Type.String({ maxLength: 1000 })),
    email: Type.Optional(Type.String({ maxLength: 1000 })),
    phone: Type.Optional(Type.String({ maxLength: 100 })),
    address: Type.Optional(Type.String({ maxLength: 1000 })),
    hours: Type.Optional(Type.String({ maxLength: 1000 })),
    replyDeadline: Type.Optional(Type.String({ maxLength: 1000 })),
    appearance: Type.Optional(Type.String({ maxLength: 20 })),
    state: Type.Optional(Type.String({ maxLength: 10 })),
  },
  { additionalProperties: false },
);

const AboutBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    aboutText: Type.Optional(Type.String({ maxLength: 10000 })),
    activeSince: Type.Optional(Type.String({ maxLength: 20 })),
    creci: Type.Optional(Type.String({ maxLength: 200 })),
  },
  { additionalProperties: false },
);

const ImageBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    /** Arquivo do multipart: a forma é conferida em uploadedFile. */
    imagem: Type.Optional(Type.Unknown()),
  },
  { additionalProperties: false },
);

const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

/** Arquivo recebido pelo multipart do painel (src/routes/panel/index.tsx, onFile). */
export function uploadedFile(value: unknown): Buffer | "missing" | "invalid-upload" {
  if (value === undefined) return "missing";
  if (Array.isArray(value)) return "invalid-upload";
  const file = value as { filename?: unknown; data?: unknown };
  if (typeof file !== "object" || file === null || !Buffer.isBuffer(file.data)) {
    return "invalid-upload";
  }
  if (file.filename === "" && file.data.length === 0) return "missing";
  return file.data;
}

/** Valores do formulário a partir da identidade gravada. */
function profileValues(identity: SiteIdentity): SiteProfileInput {
  return {
    name: identity.name,
    cities: identity.cities.join("\n"),
    color: identity.color,
    whatsapp: identity.whatsapp ? formatWhatsapp(identity.whatsapp) : "",
    instagram: identity.social.instagram ?? "",
    facebook: identity.social.facebook ?? "",
    youtube: identity.social.youtube ?? "",
    tagline: identity.tagline ?? "",
    email: identity.email ?? "",
    phone: identity.phone ? formatWhatsapp(identity.phone) : "",
    address: identity.address ?? "",
    hours: identity.hours ?? "",
    replyDeadline: identity.replyDeadline ?? "",
    appearance: identity.appearance,
    state: identity.defaultState ?? "",
  };
}

interface PageState {
  values?: SiteProfileInput;
  errors?: SiteProfileErrors;
  aboutValues?: SiteAboutInput;
  aboutErrors?: SiteAboutErrors;
  imageErrors?: Partial<Record<SiteImageKind, string>>;
  notice?: NoticeMessage | undefined;
  /** Envio fora do formato do formulário: aviso geral, sem refletir o corpo. */
  invalidForm?: boolean;
}

function ImageSection({
  kind,
  identity,
  csrf,
}: {
  kind: SiteImageKind;
  identity: SiteIdentity;
  csrf: string;
}): JSX.Element {
  const info = IMAGES[kind];
  const image = identity[kind];
  const action = `/painel/site/${info.path}`;
  const size = image ? scaledSize(image, kind === "logo" ? { height: 64 } : { width: 160 }) : null;
  return (
    <Section title={info.label}>
      <p class="small t2" safe>
        {info.hint}
      </p>
      {image && size ? (
        <p>
          <img
            src={siteImageUrl(image)}
            width={String(size.width)}
            height={String(size.height)}
            alt={`${info.label} atual`}
          />
        </p>
      ) : (
        <p>Nenhuma imagem enviada.</p>
      )}
      <form method="post" action={action} enctype="multipart/form-data" class="drop">
        <CsrfField token={csrf} />
        <label class="label">
          {image ? "Trocar por outra imagem " : "Escolher imagem "}
          <input type="file" name="imagem" accept={ACCEPT} required />
        </label>
        <p class="hint">{`JPEG, PNG ou WebP, até ${MAX_MEGABYTES} MB. O site apaga os metadados da imagem.`}</p>
        <button type="submit" class="btn btn-primary btn-sm">
          {image ? "Substituir" : "Enviar"}
        </button>
      </form>
      {image ? (
        <ConfirmLink
          href={`${action}/excluir`}
          action={`${action}/remover`}
          csrf={csrf}
          message={`${info.remove}?`}
          label={info.remove}
          confirmLabel="Remover"
        />
      ) : (
        ""
      )}
    </Section>
  );
}

/** Abas de Identidade (#69): cada uma com o próprio endereço. */
const IDENTITY_TABS = [
  { href: "/painel/site", label: "Dados" },
  { href: "/painel/site/sobre", label: "Sobre" },
];

type SiteTab = "dados" | "sobre";

/** Aba de cada imagem: a foto da página Sobre fica na aba Sobre. */
const IMAGE_TAB: Record<SiteImageKind, SiteTab> = {
  logo: "dados",
  portrait: "dados",
  cover: "dados",
  about: "sobre",
};

function SitePage({
  identity,
  shell,
  tab,
  state,
  states,
}: {
  identity: SiteIdentity;
  shell: PanelShell;
  tab: SiteTab;
  state: PageState;
  /** UFs da lista do IBGE, para a UF padrão (#163). */
  states: readonly State[];
}): JSX.Element {
  const csrf = shell.csrf;
  const values = state.values ?? profileValues(identity);
  const errors = state.errors ?? {};
  // No topo: quem envia do fim da página vê o resultado na primeira tela.
  const refused = SITE_IMAGE_KINDS.find((kind) => state.imageErrors?.[kind]);
  const failure = refused
    ? err(`${IMAGES[refused].label}: a imagem não foi salva. ${state.imageErrors?.[refused]}`)
    : state.invalidForm
      ? NOT_SAVED
      : Object.keys({ ...errors, ...state.aboutErrors }).length > 0
        ? NOT_SAVED_FIELDS
        : undefined;
  return (
    <PanelPage shell={shell} title="Identidade do site" current="configuracoes">
      <PanelHead title="Identidade do site" back={SETTINGS_BACK}>
        <a class="btn btn-secondary btn-sm" href="/">
          <Icon name="external" size={18} />
          Ver o site
        </a>
      </PanelHead>
      <PanelTabs
        label="Identidade do site"
        tabs={IDENTITY_TABS}
        current={tab === "sobre" ? "/painel/site/sobre" : "/painel/site"}
      />
      <Notice notice={failure ?? state.notice} />
      {tab === "dados" ? (
        <Section title="Dados do site" id="dados">
          <form method="post" action="/painel/site" class="pn-form">
            <CsrfField token={csrf} />
            <p>
              <label>
                Nome comercial{" "}
                <input
                  name="name"
                  {...invalidAttrs("campo-name-erro", errors.name)}
                  value={values.name}
                  maxlength={String(NAME_MAX)}
                  required
                  autocomplete="organization"
                />
              </label>
              <FieldError id="campo-name-erro" message={errors.name} />
            </p>
            <p>
              <label>
                Cor principal{" "}
                <input
                  name="color"
                  {...invalidAttrs("campo-color-erro", errors.color)}
                  type="color"
                  value={values.color}
                  required
                />
              </label>
              <FieldError id="campo-color-erro" message={errors.color} />
            </p>
            <p>
              Qualquer cor funciona: o site ajusta os tons de botões e links para manter o texto
              legível.
            </p>
            <p>
              <label>
                Aparência do site{" "}
                <select
                  name="appearance"
                  {...invalidAttrs("campo-appearance-erro", errors.appearance)}
                >
                  {APPEARANCES.map((option) => (
                    <option value={option} selected={(values.appearance || "auto") === option} safe>
                      {APPEARANCE_LABELS[option]}
                    </option>
                  ))}
                </select>
              </label>
              <FieldError id="campo-appearance-erro" message={errors.appearance} />
            </p>
            <p>
              <label>
                <span>{`Cidades de atuação (uma por linha, até ${MAX_CITIES})`}</span>
                <br />
                <textarea
                  name="cities"
                  {...invalidAttrs("campo-cities-erro", errors.cities)}
                  rows="4"
                  cols="40"
                  required
                  safe
                >
                  {values.cities}
                </textarea>
              </label>
              <FieldError id="campo-cities-erro" message={errors.cities} />
            </p>
            <p>{`Cada cidade com até ${CITY_MAX} caracteres. Elas aparecem no topo do site.`}</p>
            <p>
              <label>
                UF padrão{" "}
                <select name="state" {...invalidAttrs("campo-state-erro", errors.state)}>
                  <option value="" selected={!values.state}>
                    Nenhuma
                  </option>
                  {states.map((option) => (
                    <option value={option.code} selected={values.state === option.code} safe>
                      {`${option.name} (${option.code})`}
                    </option>
                  ))}
                </select>
              </label>
              <FieldError id="campo-state-erro" message={errors.state} />
            </p>
            <p class="hint">
              O cadastro de imóveis já começa com a lista de municípios desta UF. Ela também resolve
              os municípios antigos com o mesmo nome em mais de uma UF.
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
                  autocomplete="tel"
                />
              </label>
              <FieldError id="campo-whatsapp-erro" message={errors.whatsapp} />
            </p>
            {SOCIAL_KEYS.map((network) => (
              <p>
                <label>
                  <span>{SOCIAL_NETWORKS[network].label}</span>{" "}
                  <input
                    name={network}
                    {...invalidAttrs(`campo-${network}-erro`, errors[network])}
                    type="url"
                    value={values[network]}
                    maxlength={String(SOCIAL_URL_MAX)}
                    placeholder={`https://${SOCIAL_NETWORKS[network].domains[0]}/...`}
                  />
                </label>
                <FieldError id={`campo-${network}-erro`} message={errors[network]} />
              </p>
            ))}
            <p>Deixe em branco o WhatsApp ou a rede social que não quiser mostrar.</p>
            <p>
              <label>
                {`Chamada da página inicial (opcional, até ${TAGLINE_MAX} caracteres)`}{" "}
                <input
                  name="tagline"
                  {...invalidAttrs("campo-tagline-erro", errors.tagline)}
                  value={values.tagline ?? ""}
                  maxlength={String(TAGLINE_MAX)}
                  placeholder="Imóveis à venda e para alugar em Cidade Exemplo e região"
                />
              </label>
              <FieldError id="campo-tagline-erro" message={errors.tagline} />
            </p>
            <fieldset>
              <legend>Contato (opcional; aparece na página Contato)</legend>
              <p>
                <label>
                  E-mail{" "}
                  <input
                    name="email"
                    {...invalidAttrs("campo-email-erro", errors.email)}
                    type="email"
                    value={values.email ?? ""}
                    maxlength={String(EMAIL_MAX)}
                    autocomplete="email"
                  />
                </label>
                <FieldError id="campo-email-erro" message={errors.email} />
              </p>
              <p>
                <label>
                  Telefone com DDD{" "}
                  <input
                    name="phone"
                    {...invalidAttrs("campo-phone-erro", errors.phone)}
                    type="tel"
                    value={values.phone ?? ""}
                    maxlength="25"
                    placeholder="(DD) 3333-0000"
                  />
                </label>
                <FieldError id="campo-phone-erro" message={errors.phone} />
              </p>
              <p>
                <label>
                  Endereço do escritório{" "}
                  <input
                    name="address"
                    {...invalidAttrs("campo-address-erro", errors.address)}
                    value={values.address ?? ""}
                    maxlength={String(ADDRESS_MAX)}
                    placeholder="Rua Exemplo, 100 · Centro · Cidade Exemplo"
                    autocomplete="street-address"
                  />
                </label>
                <FieldError id="campo-address-erro" message={errors.address} />
              </p>
              <p>
                <label>
                  <span>Horário de atendimento (até 3 linhas)</span>
                  <br />
                  <textarea
                    name="hours"
                    {...invalidAttrs("campo-hours-erro", errors.hours)}
                    rows="3"
                    cols="40"
                    maxlength={String(HOURS_MAX)}
                    safe
                  >
                    {values.hours ?? ""}
                  </textarea>
                </label>
                <FieldError id="campo-hours-erro" message={errors.hours} />
              </p>
            </fieldset>
            <p>
              <label>
                {`Prazo de retorno aos pedidos do anúncio (opcional, até ${REPLY_DEADLINE_MAX} caracteres)`}{" "}
                <input
                  name="replyDeadline"
                  {...invalidAttrs("campo-replyDeadline-erro", errors.replyDeadline)}
                  value={values.replyDeadline ?? ""}
                  maxlength={String(REPLY_DEADLINE_MAX)}
                  placeholder={DEFAULT_REPLY_DEADLINE}
                />
              </label>
              <br />
              <span>
                {`Aparece no e-mail de confirmação enviado a quem pede visita e informa o e-mail. Por exemplo: "até amanhã às 12h". Sem ele, o e-mail diz "${DEFAULT_REPLY_DEADLINE}".`}
              </span>
              <FieldError id="campo-replyDeadline-erro" message={errors.replyDeadline} />
            </p>
            <button type="submit" class="btn btn-primary">
              Salvar dados do site
            </button>
          </form>
        </Section>
      ) : (
        <AboutSection identity={identity} csrf={csrf} state={state} />
      )}
      {SITE_IMAGE_KINDS.filter((kind) => IMAGE_TAB[kind] === tab).map((kind) => (
        <ImageSection kind={kind} identity={identity} csrf={csrf} />
      ))}
    </PanelPage>
  );
}

/** Formulário da página Sobre: história, ano de início e CRECI. */
function AboutSection({
  identity,
  csrf,
  state,
}: {
  identity: SiteIdentity;
  csrf: string;
  state: PageState;
}): JSX.Element {
  const values = state.aboutValues ?? {
    aboutText: identity.aboutText ?? "",
    activeSince: identity.activeSince ? String(identity.activeSince) : "",
    creci: identity.creci ?? "",
  };
  const errors = state.aboutErrors ?? {};
  return (
    <Section title="Página Sobre">
      <p>
        {identity.aboutText ? (
          <>
            A página está no site: <a href="/sobre">ver a página Sobre</a>.
          </>
        ) : (
          "Escreva a história para a página Sobre aparecer no site e no menu."
        )}
      </p>
      <form method="post" action="/painel/site/sobre" class="pn-form">
        <CsrfField token={csrf} />
        <p>
          <label>
            <span>{`Nossa história (até ${ABOUT_TEXT_MAX} caracteres)`}</span>
            <br />
            <textarea
              name="aboutText"
              {...invalidAttrs("campo-aboutText-erro", errors.aboutText)}
              rows="8"
              cols="60"
              maxlength={String(ABOUT_TEXT_MAX)}
              safe
            >
              {values.aboutText}
            </textarea>
          </label>
          <FieldError id="campo-aboutText-erro" message={errors.aboutText} />
        </p>
        <p>
          <label>
            Atuando desde (ano){" "}
            <input
              name="activeSince"
              {...invalidAttrs("campo-activeSince-erro", errors.activeSince)}
              value={values.activeSince}
              inputmode="numeric"
              maxlength="4"
              placeholder="2009"
            />
          </label>
          <FieldError id="campo-activeSince-erro" message={errors.activeSince} />
        </p>
        <p>
          <label>
            CRECI{" "}
            <input
              name="creci"
              {...invalidAttrs("campo-creci-erro", errors.creci)}
              value={values.creci}
              maxlength={String(CRECI_MAX)}
              placeholder={CRECI_PLACEHOLDER}
            />
          </label>
          <FieldError id="campo-creci-erro" message={errors.creci} />
        </p>
        <p>O CRECI também aparece no rodapé de todas as páginas.</p>
        <button type="submit" class="btn btn-primary">
          Salvar página Sobre
        </button>
      </form>
    </Section>
  );
}

export interface SiteRoutesOptions {
  db: Database;
  site: SiteSettings;
  storage: MediaStorage;
}

/** Códigos de erro do @fastify/multipart que viram mensagem na página. */
export const UPLOAD_ERRORS: Record<string, keyof typeof REJECTIONS> = {
  FST_REQ_FILE_TOO_LARGE: "too-big",
  FST_FILES_LIMIT: "invalid-upload",
  FST_PARTS_LIMIT: "invalid-upload",
  FST_FIELDS_LIMIT: "invalid-upload",
  FST_PROTO_VIOLATION: "invalid-upload",
};

/**
 * Identidade e contatos do site no painel (/painel/site, issue #13): nome
 * comercial, cor, cidades, WhatsApp, redes sociais, logotipo e foto
 * profissional. Só o dono acessa (ADR-003).
 */
export const siteRoutes: FastifyPluginAsyncTypebox<SiteRoutesOptions> = async (
  app,
  { db, site, storage },
) => {
  app.addHook("onRequest", requireOwner);

  const render = async (
    reply: FastifyReply,
    state: PageState,
    status = 200,
    tab: SiteTab = "dados",
  ) => {
    const identity = await site.identity();
    const shell = panelShell(reply.request, reply, identity.name);
    const states = await listStates(db);
    const html = await (
      <SitePage identity={identity} shell={shell} tab={tab} state={state} states={states} />
    );
    return reply.code(status).type("text/html; charset=utf-8").send(html);
  };
  const back = (reply: FastifyReply, notice: NoticeCode, tab: SiteTab = "dados") =>
    reply.redirect(`/painel/site${tab === "sobre" ? "/sobre" : ""}?aviso=${notice}`, 303);

  // Limites do multipart estourados antes do handler: a página volta com a mensagem.
  app.setErrorHandler(async (error, request, reply) => {
    const code = (error as { code?: string }).code ?? "";
    const reason = UPLOAD_ERRORS[code];
    const kind = SITE_IMAGE_KINDS.find((item) =>
      request.url.split("?")[0]?.endsWith(`/${IMAGES[item].path}`),
    );
    if (!reason || !kind) throw error;
    request.log.info({ code }, "identidade: envio recusado pelos limites");
    return render(reply, { imageErrors: { [kind]: REJECTIONS[reason] } }, 413, IMAGE_TAB[kind]);
  });

  app.get("/", { schema: { querystring: SiteQuery } }, async (request, reply) => {
    const notice = noticeFor(NOTICES, request.query.aviso);
    return render(reply, { notice });
  });

  app.get("/sobre", { schema: { querystring: SiteQuery } }, async (request, reply) => {
    const notice = noticeFor(NOTICES, request.query.aviso);
    return render(reply, { notice }, 200, "sobre");
  });

  app.post(
    "/",
    { schema: { body: ProfileBody }, attachValidation: true },
    async (request, reply) => {
      if (request.validationError) {
        // Envio fora do formulário: volta com os dados gravados, sem refletir o corpo.
        return render(reply, { invalidForm: true }, 400);
      }
      const { body } = request;
      const values: SiteProfileInput = {
        name: body.name ?? "",
        cities: body.cities ?? "",
        color: body.color ?? "",
        whatsapp: body.whatsapp ?? "",
        instagram: body.instagram ?? "",
        facebook: body.facebook ?? "",
        youtube: body.youtube ?? "",
        tagline: body.tagline ?? "",
        email: body.email ?? "",
        phone: body.phone ?? "",
        address: body.address ?? "",
        hours: body.hours ?? "",
        replyDeadline: body.replyDeadline ?? "",
        appearance: body.appearance ?? "",
        state: body.state ?? "",
      };
      const states = await listStates(db);
      const parsed = parseSiteProfile(
        values,
        states.map((option) => option.code),
      );
      if (!parsed.ok) return render(reply, { values, errors: parsed.errors }, 400);
      await saveSiteProfile(db, parsed.profile);
      // Com a UF padrão, os municípios antigos de nome repetido em várias UFs se resolvem (#163).
      if (parsed.profile.defaultState) {
        const linked = await linkLegacyCities(db, parsed.profile.defaultState);
        if (linked > 0) {
          request.log.info({ linked }, "catálogo: municípios antigos ligados");
          // Com o município confirmado, o bairro antigo vai para a lista (#176).
          await linkLegacyNeighborhoods(db);
        }
      }
      request.log.info("identidade: dados do site salvos");
      return back(reply, "dados-salvos");
    },
  );

  app.post(
    "/sobre",
    { schema: { body: AboutBody }, attachValidation: true },
    async (request, reply) => {
      if (request.validationError) return render(reply, { invalidForm: true }, 400, "sobre");
      const { body } = request;
      const aboutValues: SiteAboutInput = {
        aboutText: body.aboutText ?? "",
        activeSince: body.activeSince ?? "",
        creci: body.creci ?? "",
      };
      const parsed = parseSiteAbout(aboutValues);
      if (!parsed.ok) {
        return render(reply, { aboutValues, aboutErrors: parsed.errors }, 400, "sobre");
      }
      await saveSiteAbout(db, parsed.about);
      request.log.info("identidade: página Sobre salva");
      return back(reply, "sobre-salvo", "sobre");
    },
  );

  for (const kind of SITE_IMAGE_KINDS) {
    const info = IMAGES[kind];

    app.post(
      `/${info.path}`,
      { schema: { body: ImageBody }, attachValidation: true },
      async (request, reply) => {
        const fail = (reason: keyof typeof REJECTIONS) =>
          render(reply, { imageErrors: { [kind]: REJECTIONS[reason] } }, 400, IMAGE_TAB[kind]);
        if (request.validationError) return fail("invalid-upload");
        const file = uploadedFile(request.body.imagem);
        if (typeof file === "string") return fail(file);
        if (file.length === 0) return fail("empty");
        const result = sanitizeImage(file);
        if (!result.ok) {
          request.log.info({ reason: result.reason }, "identidade: imagem recusada");
          return fail(result.reason);
        }
        await replaceSiteImage(db, storage, kind, result);
        request.log.info({ kind }, "identidade: imagem salva");
        return back(reply, info.saved, IMAGE_TAB[kind]);
      },
    );

    // Confirmação antes de remover, para quem navega sem JavaScript (com ele, um <dialog>).
    app.get(`/${info.path}/excluir`, async (request, reply) => {
      const identity = await site.identity();
      if (!identity[kind]) return back(reply, "sem-imagem", IMAGE_TAB[kind]);
      const shell = panelShell(request, reply, identity.name);
      const html = await (
        <PanelPage shell={shell} title={info.remove} current="configuracoes">
          <ConfirmContent
            title={`${info.remove}?`}
            text="A imagem sai do site e do armazenamento, com as versões reduzidas. Não dá para desfazer."
            action={`/painel/site/${info.path}/remover`}
            csrf={shell.csrf}
            cancelHref={IMAGE_TAB[kind] === "sobre" ? "/painel/site/sobre" : "/painel/site"}
            confirmLabel="Remover"
          />
        </PanelPage>
      );
      return reply.type("text/html; charset=utf-8").send(html);
    });

    app.post(`/${info.path}/remover`, { schema: { body: CsrfBody } }, async (request, reply) => {
      const removed = await removeSiteImage(db, storage, kind);
      if (removed) request.log.info({ kind }, "identidade: imagem removida");
      return back(reply, removed ? info.removed : "sem-imagem", IMAGE_TAB[kind]);
    });
  }
};
