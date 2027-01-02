import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { PropsWithChildren } from "@kitajs/html";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import { linkLegacyNeighborhoods } from "../../catalog/neighborhoods.js";
import { MAX_PHOTO_BYTES } from "../../catalog/photos.js";
import { linkLegacyCities, listStates, type State } from "../../catalog/places.js";
import type { Database } from "../../db/client.js";
import { type ImageRejection, MAX_IMAGE_SIDE, sanitizeImage } from "../../media/images.js";
import type { MediaStorage } from "../../media/storage.js";
import { CRECI_FIELD_ID, readCreciDismissed, writeCreciDismissed } from "../../pending/creci.js";
import { CRECI_PLACEHOLDER } from "../../site/creci.js";
import {
  ABOUT_TEXT_MAX,
  ADDRESS_MAX,
  APPEARANCE_LABELS,
  APPEARANCES,
  CRECI_MAX,
  DEFAULT_REPLY_DEADLINE,
  EMAIL_MAX,
  formatWhatsapp,
  HOURS_MAX,
  MAX_CITIES,
  NAME_MAX,
  parseSiteAbout,
  parseSiteBlock,
  REPLY_DEADLINE_MAX,
  removeSiteImage,
  replaceSiteImage,
  SITE_IMAGE_KINDS,
  type SiteAboutErrors,
  type SiteAboutInput,
  type SiteField,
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
import { chosenThemeProblem } from "../../themes/choice.js";
import type { ThemeInstaller, ThemeInstallStatus } from "../../themes/install.js";
import { BASE_THEME_ID } from "../../themes/model.js";
import type { ThemeCatalog, ThemeLibrary } from "../../themes/reader.js";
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
  okKeep,
  Section,
  warn,
} from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import {
  type Confirmation,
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
import { ThemeField, ThemesSection } from "../../views/themes.js";
import { requireOwner } from "./context.js";

const removeImage = (action: string): Confirmation => ({
  title: `${action}?`,
  text: "A imagem sai do site e é apagada. Não dá para desfazer.",
  confirmLabel: "Remover",
});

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
  "aviso-creci-ligado": ok("O aviso de CRECI voltou."),
  "foto-sobre-salva": ok("Foto da página Sobre salva."),
  "foto-sobre-removida": ok("Foto da página Sobre removida."),
  "sem-imagem": warn("Não havia imagem para remover."),
  // Instalação de temas (src/routes/panel/themes.tsx).
  "tema-instalado": okKeep(
    "Tema instalado. Para usá-lo, escolha-o em Tema do site e clique em Salvar.",
  ),
  "tema-atualizado": okKeep(
    "Tema atualizado. Se ele é o tema do site, a versão nova já está no ar: abra o site e confira.",
  ),
  "tema-removido": ok("Tema removido."),
  "tema-cancelado": warn("Envio cancelado. Nada mudou no site."),
  "tema-expirado": warn(
    "Este envio não está mais disponível. Se o tema não aparece na lista, envie o ZIP de novo.",
  ),
  "tema-em-uso": err(
    "O tema escolhido para o site não pode ser removido. Escolha outro, salve e tente de novo.",
  ),
  "tema-ausente": warn("Esse tema não está mais na pasta."),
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

/** Limite de cada campo no envio; a conferência fina fica em parseSiteProfile. */
const FIELD_MAX: Record<SiteField, number> = {
  name: 500,
  cities: 3000,
  color: 20,
  whatsapp: 100,
  instagram: 1000,
  facebook: 1000,
  youtube: 1000,
  tagline: 1000,
  email: 1000,
  phone: 100,
  address: 1000,
  hours: 1000,
  replyDeadline: 1000,
  appearance: 20,
  theme: 100,
  state: 10,
};

/**
 * Blocos da identidade (#274), cada um com endereço, formulário e imagens
 * próprios. Salvar um bloco grava só os campos dele. A página Sobre tem
 * formulário à parte.
 */
const BLOCKS = {
  marca: {
    label: "Marca",
    href: "/painel/site",
    fields: ["name", "color", "appearance", "theme"],
    images: ["logo"],
  },
  canais: {
    label: "Contatos",
    href: "/painel/site/canais",
    fields: ["whatsapp", "phone", "email", "address", "instagram", "facebook", "youtube"],
    images: ["portrait"],
  },
  inicio: {
    label: "Início",
    href: "/painel/site/inicio",
    fields: ["cities", "state", "tagline"],
    images: ["cover"],
  },
  atendimento: {
    label: "Horários",
    href: "/painel/site/atendimento",
    fields: ["hours", "replyDeadline"],
    images: [],
  },
  sobre: { label: "Sobre", href: "/painel/site/sobre", fields: [], images: ["about"] },
} as const satisfies Record<
  string,
  {
    label: string;
    href: string;
    fields: readonly SiteField[];
    images: readonly SiteImageKind[];
  }
>;
type SiteTab = keyof typeof BLOCKS;
const IDENTITY_TABS = Object.values(BLOCKS);
const PROFILE_TABS = ["marca", "canais", "inicio", "atendimento"] as const;

/** Bloco de cada imagem. */
const IMAGE_TAB: Record<SiteImageKind, SiteTab> = {
  logo: "marca",
  portrait: "canais",
  cover: "inicio",
  about: "sobre",
};

const blockBody = (fields: readonly SiteField[]) =>
  Type.Object(
    {
      _csrf: Type.Optional(Type.String({ maxLength: 200 })),
      ...Object.fromEntries(
        fields.map((field) => [field, Type.Optional(Type.String({ maxLength: FIELD_MAX[field] }))]),
      ),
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
    theme: identity.themeId ?? BASE_THEME_ID,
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
        <p class="hint">{`JPEG, PNG ou WebP, até ${MAX_MEGABYTES} MB. O site apaga a localização e os dados da câmera.`}</p>
        <button type="submit" class="btn btn-primary btn-sm">
          {image ? "Substituir" : "Enviar"}
        </button>
      </form>
      {image ? (
        <ConfirmLink
          {...removeImage(info.remove)}
          href={`${action}/excluir`}
          action={`${action}/remover`}
          csrf={csrf}
          label={info.remove}
        />
      ) : (
        ""
      )}
    </Section>
  );
}

/** Um campo do bloco, com o erro e a dica ligados a ele. */
function Field({
  name,
  label,
  errors,
  hint,
  children,
}: PropsWithChildren<{
  name: SiteField;
  label: string;
  errors: SiteProfileErrors;
  hint?: string;
}>): JSX.Element {
  return (
    <div class="field">
      <label class="label" for={`campo-${name}`} safe>
        {label}
      </label>
      {children}
      <FieldError id={`campo-${name}-erro`} message={errors[name]} />
      {hint ? (
        <span class="hint" safe>
          {hint}
        </span>
      ) : (
        ""
      )}
    </div>
  );
}

interface BlockProps {
  values: SiteProfileInput;
  errors: SiteProfileErrors;
  /** UFs da lista do IBGE, para a UF padrão (#163). */
  states: readonly State[];
  /** Temas lidos ao abrir a tela (ADR-030). */
  catalog: ThemeCatalog;
  /** Tema gravado; o do formulário pode ser outro. */
  themeId: string | undefined;
}

/** Liga o campo ao rótulo e, se recusado, à mensagem. */
const fieldAttrs = (name: SiteField, errors: SiteProfileErrors) => ({
  id: `campo-${name}`,
  ...invalidAttrs(`campo-${name}-erro`, errors[name]),
});

function BrandFields({ values, errors, catalog, themeId }: BlockProps): JSX.Element {
  return (
    <>
      <Field name="name" label="Nome comercial" errors={errors}>
        <input
          class="input"
          name="name"
          {...fieldAttrs("name", errors)}
          value={values.name}
          maxlength={String(NAME_MAX)}
          required
          autocomplete="organization"
        />
      </Field>
      <div class="form-grid two">
        <Field
          name="color"
          label="Cor principal"
          errors={errors}
          hint="O site ajusta os tons para o texto ficar legível."
        >
          <input
            class="input"
            name="color"
            {...fieldAttrs("color", errors)}
            type="color"
            value={values.color}
            required
          />
        </Field>
        <Field name="appearance" label="Aparência do site" errors={errors}>
          <select class="select" name="appearance" {...fieldAttrs("appearance", errors)}>
            {APPEARANCES.map((option) => (
              <option value={option} selected={(values.appearance || "auto") === option} safe>
                {APPEARANCE_LABELS[option]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <ThemeField
        catalog={catalog}
        selected={values.theme || BASE_THEME_ID}
        problem={chosenThemeProblem(themeId, catalog)}
        error={errors.theme}
      />
    </>
  );
}

function ChannelFields({ values, errors }: BlockProps): JSX.Element {
  return (
    <>
      <p class="small t2">Só aparece no site o que você preencher.</p>
      <div class="form-grid two">
        <Field name="whatsapp" label="WhatsApp com DDD" errors={errors}>
          <input
            class="input"
            name="whatsapp"
            {...fieldAttrs("whatsapp", errors)}
            type="tel"
            value={values.whatsapp}
            maxlength="25"
            placeholder="(DD) 99999-0000"
            autocomplete="tel"
          />
        </Field>
        <Field name="phone" label="Telefone com DDD" errors={errors}>
          <input
            class="input"
            name="phone"
            {...fieldAttrs("phone", errors)}
            type="tel"
            value={values.phone ?? ""}
            maxlength="25"
            placeholder="(DD) 3333-0000"
          />
        </Field>
        <Field name="email" label="E-mail" errors={errors}>
          <input
            class="input"
            name="email"
            {...fieldAttrs("email", errors)}
            type="email"
            value={values.email ?? ""}
            maxlength={String(EMAIL_MAX)}
            autocomplete="email"
          />
        </Field>
        <Field name="address" label="Endereço do escritório" errors={errors}>
          <input
            class="input"
            name="address"
            {...fieldAttrs("address", errors)}
            value={values.address ?? ""}
            maxlength={String(ADDRESS_MAX)}
            placeholder="Rua Exemplo, 100 · Centro · Cidade Exemplo"
            autocomplete="street-address"
          />
        </Field>
        {SOCIAL_KEYS.map((network) => (
          <Field name={network} label={SOCIAL_NETWORKS[network].label} errors={errors}>
            <input
              class="input"
              name={network}
              {...fieldAttrs(network, errors)}
              type="url"
              value={values[network]}
              maxlength={String(SOCIAL_URL_MAX)}
              placeholder={`https://${SOCIAL_NETWORKS[network].domains[0]}/...`}
            />
          </Field>
        ))}
      </div>
    </>
  );
}

function HomeFields({ values, errors, states }: BlockProps): JSX.Element {
  return (
    <>
      <Field
        name="tagline"
        label="Chamada (opcional)"
        errors={errors}
        hint={`Até ${TAGLINE_MAX} caracteres. Sem ela, o site usa as cidades de atuação.`}
      >
        <input
          class="input"
          name="tagline"
          {...fieldAttrs("tagline", errors)}
          value={values.tagline ?? ""}
          maxlength={String(TAGLINE_MAX)}
          placeholder="Imóveis à venda e para alugar em Cidade Exemplo e região"
        />
      </Field>
      <Field
        name="cities"
        label="Cidades de atuação"
        errors={errors}
        hint={`Uma por linha, até ${MAX_CITIES}.`}
      >
        <textarea
          class="textarea"
          name="cities"
          {...fieldAttrs("cities", errors)}
          rows="4"
          required
          safe
        >
          {values.cities}
        </textarea>
      </Field>
      <Field
        name="state"
        label="Estado padrão"
        errors={errors}
        hint="O cadastro de imóveis já começa nele."
      >
        <select class="select" name="state" {...fieldAttrs("state", errors)}>
          <option value="" selected={!values.state}>
            Nenhum
          </option>
          {states.map((option) => (
            <option value={option.code} selected={values.state === option.code} safe>
              {`${option.name} (${option.code})`}
            </option>
          ))}
        </select>
      </Field>
    </>
  );
}

function ServiceFields({ values, errors }: BlockProps): JSX.Element {
  return (
    <>
      <Field
        name="hours"
        label="Horário de atendimento"
        errors={errors}
        hint="Até 3 linhas. Aparece na página Contato."
      >
        <textarea
          class="textarea"
          name="hours"
          {...fieldAttrs("hours", errors)}
          rows="3"
          maxlength={String(HOURS_MAX)}
          safe
        >
          {values.hours ?? ""}
        </textarea>
      </Field>
      <Field
        name="replyDeadline"
        label="Prazo de resposta aos pedidos"
        errors={errors}
        hint={`Vai no e-mail de confirmação ao cliente. Em branco: "${DEFAULT_REPLY_DEADLINE}".`}
      >
        <input
          class="input"
          name="replyDeadline"
          {...fieldAttrs("replyDeadline", errors)}
          value={values.replyDeadline ?? ""}
          maxlength={String(REPLY_DEADLINE_MAX)}
          placeholder="até amanhã às 12h"
        />
      </Field>
    </>
  );
}

const BLOCK_FIELDS: Record<
  (typeof PROFILE_TABS)[number],
  { title: string; Fields: (props: BlockProps) => JSX.Element }
> = {
  marca: { title: "Nome, cor e tema", Fields: BrandFields },
  canais: { title: "Contatos e redes", Fields: ChannelFields },
  inicio: { title: "Página inicial", Fields: HomeFields },
  atendimento: { title: "Horário e resposta", Fields: ServiceFields },
};

/** Formulário de um bloco da identidade. */
function ProfileSection({
  tab,
  csrf,
  ...fields
}: BlockProps & { tab: (typeof PROFILE_TABS)[number]; csrf: string }): JSX.Element {
  const { title, Fields } = BLOCK_FIELDS[tab];
  return (
    <Section title={title}>
      <form method="post" action={BLOCKS[tab].href} class="pn-form">
        <CsrfField token={csrf} />
        <Fields {...fields} />
        <div class="row form-submit">
          <button type="submit" class="btn btn-primary">
            Salvar
          </button>
        </div>
      </form>
    </Section>
  );
}

function SitePage({
  identity,
  shell,
  tab,
  state,
  states,
  catalog,
  install,
  creciDismissed,
}: {
  identity: SiteIdentity;
  shell: PanelShell;
  tab: SiteTab;
  state: PageState;
  /** UFs da lista do IBGE, para a UF padrão (#163). */
  states: readonly State[];
  catalog: ThemeCatalog;
  install: ThemeInstallStatus;
  creciDismissed: boolean;
}): JSX.Element {
  const csrf = shell.csrf;
  const errors = state.errors ?? {};
  const images = BLOCKS[tab].images.map((kind) => (
    <ImageSection kind={kind} identity={identity} csrf={csrf} />
  ));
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
      <PanelTabs label="Identidade do site" tabs={IDENTITY_TABS} current={BLOCKS[tab].href} />
      <Notice notice={failure ?? state.notice} />
      {tab === "marca" ? images : ""}
      {tab === "sobre" ? (
        <AboutSection
          identity={identity}
          csrf={csrf}
          state={state}
          creciDismissed={creciDismissed}
        />
      ) : (
        <ProfileSection
          tab={tab}
          csrf={csrf}
          values={state.values ?? profileValues(identity)}
          errors={errors}
          states={states}
          catalog={catalog}
          themeId={identity.themeId}
        />
      )}
      {tab === "marca" ? (
        <ThemesSection catalog={catalog} install={install} chosen={identity.themeId} csrf={csrf} />
      ) : (
        ""
      )}
      {tab === "marca" ? "" : images}
    </PanelPage>
  );
}

/** Formulário da página Sobre: história, ano de início e CRECI. */
function AboutSection({
  identity,
  csrf,
  state,
  creciDismissed,
}: {
  identity: SiteIdentity;
  csrf: string;
  state: PageState;
  /** O dono marcou "Não se aplica" na pendência do CRECI (#576). */
  creciDismissed: boolean;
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
              id={CRECI_FIELD_ID}
              name="creci"
              {...invalidAttrs("campo-creci-erro", errors.creci)}
              value={values.creci}
              maxlength={String(CRECI_MAX)}
              placeholder={CRECI_PLACEHOLDER}
            />
          </label>
          <FieldError id="campo-creci-erro" message={errors.creci} />
        </p>
        <p class="hint">O CRECI também aparece no rodapé de todas as páginas.</p>
        <div class="row form-submit">
          <button type="submit" class="btn btn-primary">
            Salvar
          </button>
        </div>
      </form>
      {creciDismissed && !identity.creci ? (
        <form method="post" action="/painel/site/sobre/aviso-creci" class="pn-form">
          <CsrfField token={csrf} />
          <p class="small t2">
            Você marcou que o CRECI não se aplica, e o painel não avisa que ele falta.
          </p>
          <button type="submit" class="btn btn-secondary btn-sm">
            Voltar a avisar
          </button>
        </form>
      ) : (
        ""
      )}
    </Section>
  );
}

export interface SiteRoutesOptions {
  db: Database;
  site: SiteSettings;
  storage: MediaStorage;
  themes: ThemeLibrary;
  installer: ThemeInstaller;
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
 * Identidade e contatos do site no painel (/painel/site, issue #13), em blocos
 * com página própria (#274). Só o dono acessa (ADR-003).
 */
export const siteRoutes: FastifyPluginAsyncTypebox<SiteRoutesOptions> = async (
  app,
  { db, site, storage, themes, installer },
) => {
  app.addHook("onRequest", requireOwner);

  const render = async (
    reply: FastifyReply,
    state: PageState,
    status = 200,
    tab: SiteTab = "marca",
  ) => {
    // A pasta dos temas pode ter mudado: a tela da escolha sempre lê e confere de novo.
    const catalog = tab === "marca" ? await themes.reload() : await themes.catalog();
    const install = await installer.status();
    const identity = await site.identity();
    const shell = panelShell(reply.request, reply, identity.name);
    const states = await listStates(db);
    const html = await (
      <SitePage
        identity={identity}
        shell={shell}
        tab={tab}
        state={state}
        states={states}
        catalog={catalog}
        install={install}
        creciDismissed={tab === "sobre" && (await readCreciDismissed(db))}
      />
    );
    return reply.code(status).type("text/html; charset=utf-8").send(html);
  };
  /** Temas aceitos e o já gravado: salvar o nome não troca um tema que está com problema. */
  const selectableThemes = async () => {
    const { themes: accepted } = await themes.reload();
    const { themeId } = await site.identity();
    return [...accepted.map(({ sheet }) => sheet.id), ...(themeId ? [themeId] : [])];
  };
  const back = (reply: FastifyReply, notice: NoticeCode, tab: SiteTab = "marca") =>
    reply.redirect(`${BLOCKS[tab].href}?aviso=${notice}`, 303);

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

  for (const tab of Object.keys(BLOCKS) as SiteTab[]) {
    const path = BLOCKS[tab].href.slice("/painel/site".length) || "/";
    app.get(path, { schema: { querystring: SiteQuery } }, async (request, reply) =>
      render(reply, { notice: noticeFor(NOTICES, request.query.aviso) }, 200, tab),
    );
  }

  for (const tab of PROFILE_TABS) {
    const { href, fields } = BLOCKS[tab];
    app.post(
      href.slice("/painel/site".length) || "/",
      { schema: { body: blockBody(fields) }, attachValidation: true },
      async (request, reply) => {
        // Envio fora do formulário: volta com os dados gravados, sem refletir o corpo.
        if (request.validationError) return render(reply, { invalidForm: true }, 400, tab);
        const body = request.body as Partial<Record<SiteField, string>>;
        // Sem nenhum tema marcado, o navegador não manda o campo: fica o gravado, não o Reto.
        const sent = fields.filter((field) => field !== "theme" || body.theme !== undefined);
        const states = await listStates(db);
        const parsed = parseSiteBlock(
          body,
          sent,
          states.map((option) => option.code),
          tab === "marca" ? await selectableThemes() : [],
        );
        if (!parsed.ok) {
          // Um tema recusado não está mais na lista: volta marcado o gravado.
          const kept = sent.filter((field) => field !== "theme" || !parsed.errors.theme);
          const typed = Object.fromEntries(kept.map((field) => [field, body[field] ?? ""]));
          const values = { ...profileValues(await site.identity()), ...typed };
          return render(reply, { values, errors: parsed.errors }, 400, tab);
        }
        await saveSiteProfile(db, parsed.profile, sent);
        // Com a UF padrão, os municípios antigos de nome repetido em várias UFs se resolvem (#163).
        if (parsed.profile.defaultState) {
          const linked = await linkLegacyCities(db, parsed.profile.defaultState);
          if (linked > 0) {
            request.log.info({ linked }, "catálogo: municípios antigos ligados");
            // Com o município confirmado, o bairro antigo vai para a lista (#176).
            await linkLegacyNeighborhoods(db);
          }
        }
        request.log.info({ block: tab }, "identidade: dados do site salvos");
        return back(reply, "dados-salvos", tab);
      },
    );
  }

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

  app.post("/sobre/aviso-creci", async (request, reply) => {
    await writeCreciDismissed(db, false);
    request.log.info("pendências: aviso de CRECI religado");
    return back(reply, "aviso-creci-ligado", "sobre");
  });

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
        const result = await sanitizeImage(file);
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
            {...removeImage(info.remove)}
            action={`/painel/site/${info.path}/remover`}
            csrf={shell.csrf}
            cancelHref={BLOCKS[IMAGE_TAB[kind]].href}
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
