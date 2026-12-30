import { count, eq, inArray } from "drizzle-orm";
import { hasPublicNeighborhoods } from "../catalog/neighborhoods.js";
import type { Database } from "../db/client.js";
import { appSettings, teamMembers } from "../db/schema.js";
import { markAdvertiserChanged } from "../marketplace/notice-marks.js";
import {
  IMAGE_EXTENSIONS,
  IMAGE_FORMATS,
  type ImageFormat,
  type SanitizedImage,
} from "../media/images.js";
import { type MediaStorage, newStorageKey, STORAGE_KEY_PATTERN } from "../media/storage.js";
import {
  deleteWithVariants,
  LOGO_VARIANTS,
  PHOTO_VARIANTS,
  PORTRAIT_VARIANTS,
} from "../media/variants.js";
import { BASE_THEME_ID, isThemeId } from "../themes/model.js";
import type { ThemeLibrary } from "../themes/reader.js";
import { type PageTheme, pageTheme } from "../themes/stylesheet.js";

/** Versões reduzidas de cada imagem da identidade (ADR-008 §8). A capa usa as das fotos. */
export const SITE_IMAGE_VARIANTS = {
  logo: LOGO_VARIANTS,
  portrait: PORTRAIT_VARIANTS,
  cover: PHOTO_VARIANTS,
  about: PHOTO_VARIANTS,
} as const;

/** Cor inicial sugerida no instalador e usada antes da instalação. */
export const DEFAULT_COLOR = "#1f5f8b";

/** Cor em hexadecimal com seis dígitos (#rrggbb): o único formato aceito. */
export const COLOR_PATTERN = "^#[0-9a-fA-F]{6}$";
const COLOR_REGEX = new RegExp(COLOR_PATTERN);

/** Tamanho máximo do nome comercial e de cada cidade. */
export const NAME_MAX = 120;
export const CITY_MAX = 120;
/** Máximo de cidades de atuação. */
export const MAX_CITIES = 10;
/** Tamanho máximo do endereço de uma rede social. */
export const SOCIAL_URL_MAX = 300;
/** Tamanho máximo da chamada da home. */
export const TAGLINE_MAX = 160;
/** Tamanho máximo do texto "Nossa história" da página Sobre. */
export const ABOUT_TEXT_MAX = 2000;
/** Tamanho máximo do CRECI. */
export const CRECI_MAX = 30;
/** CRECI: letras, números, espaço, ponto, barra e hífen (ex.: "12345-F", "J-00000/BA"). */
const CRECI_REGEX = /^[\p{L}\p{N} ./-]+$/u;
/**
 * Aparência do site (#70): automática (segue o aparelho), sempre clara ou
 * sempre escura. O código é o valor do atributo data-aparencia do <html>.
 */
export const APPEARANCES = ["auto", "clara", "escura"] as const;
export type Appearance = (typeof APPEARANCES)[number];
export const APPEARANCE_LABELS: Record<Appearance, string> = {
  auto: "Automática (segue o aparelho do visitante)",
  clara: "Sempre clara",
  escura: "Sempre escura",
};
const isAppearance = (value: string): value is Appearance =>
  (APPEARANCES as readonly string[]).includes(value);

/** Tamanho máximo do e-mail de contato. */
export const EMAIL_MAX = 254;
/** Tamanho máximo do endereço do escritório. */
export const ADDRESS_MAX = 200;
/** Tamanho máximo do horário de atendimento. */
export const HOURS_MAX = 200;

/** Prazo de retorno aos pedidos do anúncio (#167), dito na confirmação por e-mail. */
export const REPLY_DEADLINE_MAX = 80;
/** Prazo dito quando o dono não configurou nenhum. */
export const DEFAULT_REPLY_DEADLINE = "em até um dia útil";
/** E-mail simples: algo@domínio.tld, sem espaços nem sinais de HTML. */
const EMAIL_REGEX = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/;
/** Primeiro ano aceito em "Atuando desde". */
export const ACTIVE_SINCE_MIN = 1900;

/** Redes sociais aceitas e os domínios de cada uma (o endereço precisa ser https). */
export const SOCIAL_NETWORKS = {
  instagram: { label: "Instagram", domains: ["instagram.com"] },
  facebook: { label: "Facebook", domains: ["facebook.com", "fb.com"] },
  youtube: { label: "YouTube", domains: ["youtube.com", "youtu.be"] },
} as const;
export type SocialNetwork = keyof typeof SOCIAL_NETWORKS;
export const SOCIAL_KEYS = Object.keys(SOCIAL_NETWORKS) as SocialNetwork[];

/** Imagens da identidade: logotipo, foto profissional, capa da home e foto da página Sobre. */
export const SITE_IMAGE_KINDS = ["logo", "portrait", "cover", "about"] as const;
export type SiteImageKind = (typeof SITE_IMAGE_KINDS)[number];

/**
 * Chaves da identidade do site na tabela app_settings. site.city guarda as
 * cidades de atuação, uma por linha (o instalador grava uma só). site.logo e
 * site.portrait guardam, em JSON, a chave do arquivo no MediaStorage, o formato
 * e as dimensões.
 */
export const SITE_KEYS = {
  name: "site.name",
  city: "site.city",
  color: "site.color",
  whatsapp: "site.whatsapp",
  instagram: "site.instagram",
  facebook: "site.facebook",
  youtube: "site.youtube",
  logo: "site.logo",
  portrait: "site.portrait",
  cover: "site.cover",
  tagline: "site.tagline",
  about: "site.about_photo",
  aboutText: "site.about",
  activeSince: "site.active_since",
  creci: "site.creci",
  email: "site.email",
  phone: "site.phone",
  address: "site.address",
  hours: "site.hours",
  appearance: "site.appearance",
  /** Id do tema escolhido (ADR-030); sem valor, vale o Reto. */
  theme: "site.theme",
  replyDeadline: "site.reply_deadline",
  /** UF padrão do site (#163): o formulário do imóvel já começa nela. */
  state: "site.state",
  /** Código de verificação do Search Console (#152), emitido como meta na página inicial. */
  searchConsole: "site.search_console",
} as const;

/** Imagem da identidade guardada no armazenamento de mídia. */
export interface SiteImage {
  /** Chave no MediaStorage (UUID + extensão), também usada no endereço público. */
  key: string;
  format: ImageFormat;
  width: number;
  height: number;
}

/** Identidade do site exibida nas páginas. */
export interface SiteIdentity {
  /** Nome comercial; antes da instalação, o SITE_NAME da configuração. */
  name: string;
  /** Cidades de atuação, na ordem informada (pode ser vazia). */
  cities: string[];
  /** Cor principal, sempre no formato #rrggbb. */
  color: string;
  /** WhatsApp só com dígitos, com o DDI 55 (ex.: 5573999990000). */
  whatsapp: string | undefined;
  /** Endereços https das redes sociais informadas. */
  social: Partial<Record<SocialNetwork, string>>;
  logo: SiteImage | undefined;
  portrait: SiteImage | undefined;
  /** Foto de capa da home; sem ela, a home usa a foto principal do anúncio mais recente. */
  cover: SiteImage | undefined;
  /** Chamada da home; sem ela, um texto padrão com as cidades. */
  tagline: string | undefined;
  /** Foto da página Sobre; sem ela, a página usa a foto profissional. */
  about: SiteImage | undefined;
  /** "Nossa história": sem ele, a página Sobre não existe. Quebras de linha preservadas. */
  aboutText: string | undefined;
  /** Ano de início das atividades. */
  activeSince: number | undefined;
  /** Registro no CRECI, também no rodapé. */
  creci: string | undefined;
  /** Pessoas da equipe visíveis no site (a página /equipe entra no menu com 2 ou mais). */
  teamSize: number;
  /** Algum bairro tem oferta no ar (#176): a página /bairros entra no menu e no mapa. */
  hasNeighborhoods: boolean;
  /** E-mail de contato. */
  email: string | undefined;
  /** Telefone fixo (ou celular) só com dígitos e o DDI 55. */
  phone: string | undefined;
  /** Endereço do escritório, numa linha. */
  address: string | undefined;
  /** Horário de atendimento; até 3 linhas. */
  hours: string | undefined;
  /** Aparência do site público; padrão: automática. */
  appearance: Appearance;
  /**
   * Tema escolhido pelo dono (ADR-030); undefined = o Reto. Fica guardado mesmo quando o
   * tema não pode ser usado: quem diz o que o site mostra é `theme`.
   */
  themeId: string | undefined;
  /** O tema escolhido, pronto para as páginas públicas; sem ele, o site usa o Reto. */
  theme?: PageTheme | undefined;
  /**
   * Prazo de retorno aos pedidos do anúncio, em texto livre do dono ("até amanhã
   * às 12h"), dito na confirmação por e-mail. Sem ele, DEFAULT_REPLY_DEADLINE.
   */
  replyDeadline: string | undefined;
  /** Sigla da UF padrão (#163), escolhida pelo dono; sem ela, o formulário começa sem UF. */
  defaultState: string | undefined;
  /** Código de verificação do Search Console (#152); sem ele, a página inicial não emite a meta. */
  searchConsoleCode: string | undefined;
  /** true depois que o instalador gravou a identidade. */
  configured: boolean;
  /** Site de demonstração (DEMO_MODE, ADR-017): as páginas mostram o aviso de dados fictícios. */
  demo?: boolean;
}

export function isValidColor(value: string): boolean {
  return COLOR_REGEX.test(value);
}

const collapse = (value: string) => value.replace(/\s+/g, " ").trim();

/**
 * Cidades digitadas uma por linha: espaços extras saem, linhas vazias e
 * repetidas (sem diferença de maiúsculas) também.
 */
export function parseCities(value: string): string[] {
  const seen = new Set<string>();
  const cities: string[] = [];
  for (const line of value.split(/\r?\n/)) {
    const city = collapse(line);
    const folded = city.toLocaleLowerCase("pt-BR");
    if (!city || seen.has(folded)) continue;
    seen.add(folded);
    cities.push(city);
  }
  return cities;
}

/**
 * Número de WhatsApp brasileiro: aceita pontuação, espaços e o +55 opcional.
 * Devolve só os dígitos com o DDI 55, ou null se não for um celular ou fixo
 * válido (DDD de 11 a 99 e 8 ou 9 dígitos; com 9, o primeiro é 9).
 */
export function normalizeWhatsapp(value: string): string | null {
  if (!/^[\d\s()+.-]*$/.test(value)) return null;
  let digits = value.replace(/\D/g, "");
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
    digits = digits.slice(2);
  }
  if (!/^[1-9][1-9]\d{8,9}$/.test(digits)) return null;
  if (digits.length === 11 && digits[2] !== "9") return null;
  return `55${digits}`;
}

/** WhatsApp para exibição: +55 (DD) 99999-0000. */
export function formatWhatsapp(digits: string): string {
  const national = digits.slice(2);
  const area = national.slice(0, 2);
  const number = national.slice(2);
  const split = number.length - 4;
  return `+55 (${area}) ${number.slice(0, split)}-${number.slice(split)}`;
}

/** Endereço que abre a conversa no WhatsApp. */
export function whatsappUrl(digits: string): string {
  return `https://wa.me/${digits}`;
}

/**
 * Endereço de uma rede social: só https, no domínio da rede (ou subdomínio),
 * sem usuário, senha nem porta. Sem esquema, recebe https://; http vira https.
 * Devolve o endereço normalizado, ou null se não servir.
 */
export function normalizeSocialUrl(network: SocialNetwork, value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > SOCIAL_URL_MAX || /\s/.test(trimmed)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol === "http:") url.protocol = "https:";
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  const domains: readonly string[] = SOCIAL_NETWORKS[network].domains;
  if (!domains.some((domain) => host === domain || host.endsWith(`.${domain}`))) return null;
  return url.href.length > SOCIAL_URL_MAX ? null : url.href;
}

const STORAGE_KEY_REGEX = new RegExp(STORAGE_KEY_PATTERN);

function parseSiteImage(value: string | undefined): SiteImage | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value) as Partial<SiteImage>;
    const { key, format, width, height } = parsed;
    if (
      typeof key === "string" &&
      STORAGE_KEY_REGEX.test(key) &&
      IMAGE_FORMATS.includes(format as ImageFormat) &&
      Number.isInteger(width) &&
      Number.isInteger(height) &&
      (width as number) > 0 &&
      (height as number) > 0
    ) {
      return {
        key,
        format: format as ImageFormat,
        width: width as number,
        height: height as number,
      };
    }
  } catch {
    // Valor corrompido: o site segue sem a imagem.
  }
  return undefined;
}

/** Chamada da home sem quebras nem espaços extras, ou undefined se vazia ou longa demais. */
function parseTagline(value: string | undefined): string | undefined {
  const text = collapse(value ?? "");
  return text && text.length <= TAGLINE_MAX ? text : undefined;
}

/** Texto com as quebras de linha normalizadas, sem espaços nas pontas e sem 3+ linhas vazias. */
function cleanMultiline(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[^\S\n]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Prazo gravado, conferido de novo na leitura (vai para o texto do e-mail). */
function parseReplyDeadline(value: string | undefined): string | undefined {
  const deadline = collapse(value ?? "");
  return deadline && [...deadline].length <= REPLY_DEADLINE_MAX ? deadline : undefined;
}

/** Id gravado do tema; o do Reto e um valor fora do formato valem como sem escolha. */
function storedTheme(value: string | undefined): string | undefined {
  return value && value !== BASE_THEME_ID && isThemeId(value) ? value : undefined;
}

function storedAppearance(value: string | undefined): Appearance {
  return value && isAppearance(value) ? value : "auto";
}

/** Contatos da página Contato (#68), todos opcionais. */
interface SiteContacts {
  email: string | undefined;
  phone: string | undefined;
  address: string | undefined;
  hours: string | undefined;
}

/** E-mail conferido, com o domínio em minúsculas; null se não servir. */
export function normalizeEmail(value: string): string | null {
  const email = value.trim();
  if (!email || email.length > EMAIL_MAX || !EMAIL_REGEX.test(email)) return null;
  const at = email.lastIndexOf("@");
  return `${email.slice(0, at)}@${email.slice(at + 1).toLowerCase()}`;
}

function cleanHours(value: string): string {
  return cleanMultiline(value).split("\n").filter(Boolean).slice(0, 3).join("\n");
}

/** Confere os contatos do formulário, acrescentando as mensagens em `errors`. */
function parseContacts(input: SiteProfileInput, errors: SiteProfileErrors): SiteContacts {
  const contacts: SiteContacts = {
    email: undefined,
    phone: undefined,
    address: undefined,
    hours: undefined,
  };
  if (input.email?.trim()) {
    contacts.email = normalizeEmail(input.email) ?? undefined;
    if (!contacts.email) errors.email = "Informe um e-mail válido, como contato@exemplo.com.br.";
  }
  if (input.phone?.trim()) {
    contacts.phone = normalizeWhatsapp(input.phone) ?? undefined;
    if (!contacts.phone) errors.phone = "Informe o telefone com DDD, por exemplo (DD) 3333-0000.";
  }
  const address = collapse(input.address ?? "");
  if (address.length > ADDRESS_MAX) {
    errors.address = `O endereço pode ter até ${ADDRESS_MAX} caracteres.`;
  } else if (address) contacts.address = address;
  const hours = cleanHours(input.hours ?? "");
  if (hours.length > HOURS_MAX) {
    errors.hours = `O horário pode ter até ${HOURS_MAX} caracteres.`;
  } else if (hours) contacts.hours = hours;
  return contacts;
}

/** Contatos gravados, conferidos de novo na leitura. */
function parseStoredContacts(value: (key: string) => string | undefined): SiteContacts {
  const phone = value(SITE_KEYS.phone);
  const address = collapse(value(SITE_KEYS.address) ?? "");
  const hours = cleanHours(value(SITE_KEYS.hours) ?? "");
  const email = value(SITE_KEYS.email);
  return {
    email: (email && normalizeEmail(email)) || undefined,
    phone: (phone && normalizeWhatsapp(phone)) || undefined,
    address: address && address.length <= ADDRESS_MAX ? address : undefined,
    hours: hours && hours.length <= HOURS_MAX ? hours : undefined,
  };
}

/** Telefone para o link tel:, com o DDI. */
export function phoneUrl(digits: string): string {
  return `tel:+${digits}`;
}

/** Link geo: com o endereço como busca (abre o aplicativo de mapas do aparelho). */
export function addressGeoUrl(address: string): string {
  return `geo:0,0?q=${encodeURIComponent(address)}`;
}

/** Link web de busca do endereço (mapa aberto, sem chave): funciona no computador. */
export function addressMapUrl(address: string): string {
  return `https://www.openstreetmap.org/search?query=${encodeURIComponent(address)}`;
}

/** Há algum meio de contato configurado? (a página /contato só existe com um) */
export function hasContact(identity: SiteIdentity): boolean {
  return Boolean(
    identity.whatsapp ||
      identity.email ||
      identity.phone ||
      identity.address ||
      Object.keys(identity.social).length > 0,
  );
}

/** Dados da página Sobre. */
export interface SiteAbout {
  aboutText: string | undefined;
  activeSince: number | undefined;
  creci: string | undefined;
}

/** Campos do formulário Sobre, como digitados. */
export type SiteAboutInput = Record<"aboutText" | "activeSince" | "creci", string>;
export type SiteAboutErrors = Partial<Record<keyof SiteAboutInput, string>>;

export function validCreci(value: string): boolean {
  return value.length <= CRECI_MAX && CRECI_REGEX.test(value);
}

function validYear(value: number): boolean {
  return Number.isInteger(value) && value >= ACTIVE_SINCE_MIN && value <= new Date().getFullYear();
}

/** Confere o formulário Sobre; tudo é opcional, mas sem texto a página não existe. */
export function parseSiteAbout(
  input: SiteAboutInput,
): { ok: true; about: SiteAbout } | { ok: false; errors: SiteAboutErrors } {
  const errors: SiteAboutErrors = {};
  const aboutText = cleanMultiline(input.aboutText);
  if (aboutText.length > ABOUT_TEXT_MAX) {
    errors.aboutText = `A história pode ter até ${ABOUT_TEXT_MAX} caracteres.`;
  }
  const yearText = input.activeSince.trim();
  const activeSince = yearText ? Number(yearText) : undefined;
  if (activeSince !== undefined && (!/^\d{4}$/.test(yearText) || !validYear(activeSince))) {
    errors.activeSince = `Informe o ano com quatro dígitos, de ${ACTIVE_SINCE_MIN} até hoje.`;
  }
  const creci = collapse(input.creci);
  if (creci && !validCreci(creci)) {
    errors.creci = `Informe o CRECI com até ${CRECI_MAX} caracteres: letras, números, ponto, barra e hífen.`;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    about: { aboutText: aboutText || undefined, activeSince, creci: creci || undefined },
  };
}

/** Dados da página Sobre gravados, conferidos de novo na leitura. */
function parseStoredAbout(value: (key: string) => string | undefined): SiteAbout {
  const text = cleanMultiline(value(SITE_KEYS.aboutText) ?? "");
  const year = Number(value(SITE_KEYS.activeSince));
  const creci = collapse(value(SITE_KEYS.creci) ?? "");
  return {
    aboutText: text && text.length <= ABOUT_TEXT_MAX ? text : undefined,
    activeSince: validYear(year) ? year : undefined,
    creci: creci && validCreci(creci) ? creci : undefined,
  };
}

/** Grava os dados da página Sobre; campo vazio apaga a chave. */
export async function saveSiteAbout(db: Database, about: SiteAbout): Promise<void> {
  await saveSettings(db, [
    [SITE_KEYS.aboutText, about.aboutText],
    [
      SITE_KEYS.activeSince,
      about.activeSince === undefined ? undefined : String(about.activeSince),
    ],
    [SITE_KEYS.creci, about.creci],
  ]);
}

/** Código do Search Console: letras, números, hífen e sublinhado (o Google gera 43). */
const SEARCH_CONSOLE_CODE = /^[A-Za-z0-9_-]{20,100}$/;

/**
 * Lê o código de verificação do Search Console. Aceita só o código, o texto
 * `google-site-verification=CÓDIGO` (verificação por DNS) ou a tag `<meta>` inteira,
 * como o Google a mostra: o corretor cola o que tiver. Retorna o código, ou
 * undefined se o texto não tiver um código válido.
 */
export function parseSearchConsoleCode(value: string | undefined): string | undefined {
  let text = (value ?? "").trim();
  const meta = text.match(/content\s*=\s*["']([^"']*)["']/i);
  if (/^<\s*meta\b/i.test(text) && meta?.[1]) text = meta[1].trim();
  text = text.replace(/^google-site-verification=/i, "");
  return SEARCH_CONSOLE_CODE.test(text) ? text : undefined;
}

/** Grava o código do Search Console; sem código, apaga a chave. */
export async function saveSearchConsoleCode(db: Database, code: string | undefined) {
  await saveSettings(db, [[SITE_KEYS.searchConsole, code]]);
}

/** Linhas de app_settings para a identidade informada no instalador. */
export function identityRows(identity: { name: string; city: string; color: string }) {
  return [
    { key: SITE_KEYS.name, value: identity.name.trim() },
    { key: SITE_KEYS.city, value: parseCities(identity.city).join("\n") },
    { key: SITE_KEYS.color, value: identity.color.toLowerCase() },
  ];
}

/** Sigla gravada da UF padrão; um valor fora do formato é ignorado. */
function storedState(value: string | undefined): string | undefined {
  return value && /^[A-Z]{2}$/.test(value) ? value : undefined;
}

/** UF padrão do site (#163), sem ler o resto da identidade (usada depois das migrações). */
export async function loadDefaultState(db: Database): Promise<string | undefined> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, SITE_KEYS.state))
    .limit(1);
  return storedState(row?.value);
}

/** Lê a identidade do site no banco, com o nome padrão para o que faltar. */
export async function loadSiteIdentity(db: Database, defaultName: string): Promise<SiteIdentity> {
  // Em sequência: com o banco fora do ar, a primeira falha e nenhuma conexão fica pendente.
  const rows = await db
    .select({ key: appSettings.key, value: appSettings.value })
    .from(appSettings)
    .where(inArray(appSettings.key, Object.values(SITE_KEYS)));
  const [team] = await db
    .select({ total: count() })
    .from(teamMembers)
    .where(eq(teamMembers.isPublic, true));
  // Só decide um item do menu: sem a tabela de bairros (migração que falhou, no
  // modo de manutenção), o tema e o instalador continuam respondendo.
  const hasNeighborhoods = await hasPublicNeighborhoods(db).catch(() => false);
  const value = (key: string) => rows.find((row) => row.key === key)?.value || undefined;
  const name = value(SITE_KEYS.name);
  const color = value(SITE_KEYS.color);
  const whatsapp = value(SITE_KEYS.whatsapp);
  // Tudo é validado de novo na leitura: vai para folha de estilo, links e imagens.
  const social: Partial<Record<SocialNetwork, string>> = {};
  for (const network of SOCIAL_KEYS) {
    const stored = value(SITE_KEYS[network]);
    const url = stored ? normalizeSocialUrl(network, stored) : null;
    if (url) social[network] = url;
  }
  return {
    name: name ?? defaultName,
    cities: parseCities(value(SITE_KEYS.city) ?? ""),
    color: color && isValidColor(color) ? color.toLowerCase() : DEFAULT_COLOR,
    whatsapp: (whatsapp && normalizeWhatsapp(whatsapp)) || undefined,
    social,
    logo: parseSiteImage(value(SITE_KEYS.logo)),
    portrait: parseSiteImage(value(SITE_KEYS.portrait)),
    cover: parseSiteImage(value(SITE_KEYS.cover)),
    tagline: parseTagline(value(SITE_KEYS.tagline)),
    about: parseSiteImage(value(SITE_KEYS.about)),
    ...parseStoredAbout(value),
    teamSize: team?.total ?? 0,
    hasNeighborhoods,
    ...parseStoredContacts(value),
    appearance: storedAppearance(value(SITE_KEYS.appearance)),
    themeId: storedTheme(value(SITE_KEYS.theme)),
    replyDeadline: parseReplyDeadline(value(SITE_KEYS.replyDeadline)),
    defaultState: storedState(value(SITE_KEYS.state)),
    searchConsoleCode: parseSearchConsoleCode(value(SITE_KEYS.searchConsole)),
    configured: name !== undefined,
  };
}

/** Dados de texto da identidade, já conferidos e normalizados. */
export interface SiteProfile {
  name: string;
  cities: string[];
  color: string;
  whatsapp: string | undefined;
  social: Partial<Record<SocialNetwork, string>>;
  tagline: string | undefined;
  email: string | undefined;
  phone: string | undefined;
  address: string | undefined;
  hours: string | undefined;
  appearance: Appearance;
  /** Tema (ADR-030); undefined = o Reto. */
  theme: string | undefined;
  replyDeadline: string | undefined;
  /** UF padrão (#163); undefined = nenhuma. */
  defaultState: string | undefined;
}

/** Campos do formulário de identidade, como digitados. A chamada é opcional no envio. */
export type SiteProfileInput = Record<
  "name" | "cities" | "color" | "whatsapp" | SocialNetwork,
  string
> & {
  tagline?: string;
  email?: string;
  phone?: string;
  address?: string;
  hours?: string;
  appearance?: string;
  /** Id do tema; vazio = o Reto. */
  theme?: string;
  replyDeadline?: string;
  /** Sigla da UF padrão; vazio = nenhuma. */
  state?: string;
};

export type SiteProfileErrors = Partial<Record<keyof SiteProfileInput, string>>;

/**
 * Confere o formulário de identidade; devolve os dados limpos ou uma mensagem
 * por campo. `stateCodes` são as siglas das UFs carregadas (#163), e `themeIds`,
 * os temas que podem ser escolhidos, além do Reto (ADR-030).
 */
export function parseSiteProfile(
  input: SiteProfileInput,
  stateCodes: readonly string[] = [],
  themeIds: readonly string[] = [],
): { ok: true; profile: SiteProfile } | { ok: false; errors: SiteProfileErrors } {
  const errors: SiteProfileErrors = {};
  const name = collapse(input.name);
  if (!name || name.length > NAME_MAX) {
    errors.name = `Informe o nome comercial (até ${NAME_MAX} caracteres).`;
  }
  const cities = parseCities(input.cities);
  if (cities.length === 0) {
    errors.cities = "Informe ao menos uma cidade de atuação.";
  } else if (cities.length > MAX_CITIES) {
    errors.cities = `Informe no máximo ${MAX_CITIES} cidades.`;
  } else if (cities.some((city) => city.length > CITY_MAX)) {
    errors.cities = `Cada cidade pode ter até ${CITY_MAX} caracteres.`;
  }
  if (!isValidColor(input.color)) errors.color = "Escolha uma cor no formato #rrggbb.";
  let whatsapp: string | undefined;
  if (input.whatsapp.trim()) {
    whatsapp = normalizeWhatsapp(input.whatsapp) ?? undefined;
    if (!whatsapp) {
      errors.whatsapp = "Informe o WhatsApp com DDD, por exemplo (DD) 99999-0000.";
    }
  }
  const social: Partial<Record<SocialNetwork, string>> = {};
  for (const network of SOCIAL_KEYS) {
    if (!input[network].trim()) continue;
    const url = normalizeSocialUrl(network, input[network]);
    if (url) social[network] = url;
    else {
      const { label, domains } = SOCIAL_NETWORKS[network];
      errors[network] = `Informe o endereço do ${label} (https://${domains[0]}/...).`;
    }
  }
  const tagline = collapse(input.tagline ?? "");
  if (tagline.length > TAGLINE_MAX) {
    errors.tagline = `A chamada pode ter até ${TAGLINE_MAX} caracteres.`;
  }
  const contacts = parseContacts(input, errors);
  const replyDeadline = collapse(input.replyDeadline ?? "");
  if ([...replyDeadline].length > REPLY_DEADLINE_MAX) {
    errors.replyDeadline = `O prazo pode ter até ${REPLY_DEADLINE_MAX} caracteres.`;
  }
  const appearance = input.appearance || "auto";
  if (!isAppearance(appearance)) errors.appearance = "Escolha uma das aparências da lista.";
  const theme = input.theme || BASE_THEME_ID;
  if (theme !== BASE_THEME_ID && !themeIds.includes(theme)) {
    errors.theme = "Este tema não pode ser usado. Escolha outro da lista.";
  }
  const state = (input.state ?? "").trim();
  if (state && !stateCodes.includes(state)) errors.state = "Escolha uma UF da lista.";
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    profile: {
      name,
      cities,
      color: input.color.toLowerCase(),
      whatsapp,
      social,
      tagline: tagline || undefined,
      ...contacts,
      appearance: appearance as Appearance,
      theme: theme === BASE_THEME_ID ? undefined : theme,
      replyDeadline: replyDeadline || undefined,
      defaultState: state || undefined,
    },
  };
}

export type SiteField = keyof SiteProfileInput;

/** Valores que sempre passam na conferência, para os campos de fora do bloco. */
const NEUTRAL_PROFILE: SiteProfileInput = {
  name: "-",
  cities: "-",
  color: DEFAULT_COLOR,
  whatsapp: "",
  instagram: "",
  facebook: "",
  youtube: "",
};

/**
 * Confere só os campos de um bloco da identidade (#274). O perfil devolvido
 * traz valores neutros nos outros: grave-o com os mesmos `fields`.
 */
export function parseSiteBlock(
  input: Partial<Record<SiteField, string>>,
  fields: readonly SiteField[],
  stateCodes: readonly string[] = [],
  themeIds: readonly string[] = [],
): ReturnType<typeof parseSiteProfile> {
  const values = Object.fromEntries(fields.map((field) => [field, input[field] ?? ""]));
  return parseSiteProfile({ ...NEUTRAL_PROFILE, ...values }, stateCodes, themeIds);
}

/**
 * Grava os dados de texto da identidade; campo opcional vazio apaga a chave.
 * Com `fields`, só as chaves desses campos mudam.
 */
export async function saveSiteProfile(
  db: Database,
  profile: SiteProfile,
  fields?: readonly SiteField[],
): Promise<void> {
  const values: Record<SiteField, [string, string | undefined]> = {
    name: [SITE_KEYS.name, profile.name],
    cities: [SITE_KEYS.city, profile.cities.join("\n")],
    color: [SITE_KEYS.color, profile.color],
    whatsapp: [SITE_KEYS.whatsapp, profile.whatsapp],
    tagline: [SITE_KEYS.tagline, profile.tagline],
    email: [SITE_KEYS.email, profile.email],
    phone: [SITE_KEYS.phone, profile.phone],
    address: [SITE_KEYS.address, profile.address],
    hours: [SITE_KEYS.hours, profile.hours],
    replyDeadline: [SITE_KEYS.replyDeadline, profile.replyDeadline],
    // Automática é o padrão: não precisa de chave.
    appearance: [
      SITE_KEYS.appearance,
      profile.appearance === "auto" ? undefined : profile.appearance,
    ],
    theme: [SITE_KEYS.theme, profile.theme],
    state: [SITE_KEYS.state, profile.defaultState],
    instagram: [SITE_KEYS.instagram, profile.social.instagram],
    facebook: [SITE_KEYS.facebook, profile.social.facebook],
    youtube: [SITE_KEYS.youtube, profile.social.youtube],
  };
  await saveSettings(db, fields ? fields.map((field) => values[field]) : Object.values(values));
}

/**
 * Chaves do bloco advertiser do feed do marketplace (src/marketplace/feed.ts):
 * mudar uma delas manda advertiser.changed às conexões com aviso (#375).
 */
const ADVERTISER_KEYS: ReadonlySet<string> = new Set([
  SITE_KEYS.name,
  SITE_KEYS.creci,
  SITE_KEYS.whatsapp,
  SITE_KEYS.email,
]);

/**
 * Grava as chaves com valor e apaga as sem valor, numa transação. Se alguma
 * chave do anunciante mudou de valor, marca o advertiser.changed na mesma
 * transação.
 */
async function saveSettings(db: Database, values: [string, string | undefined][]): Promise<void> {
  await db.transaction(async (tx) => {
    const watched = values.filter(([key]) => ADVERTISER_KEYS.has(key));
    const before = new Map<string, string>();
    if (watched.length > 0) {
      const rows = await tx
        .select({ key: appSettings.key, value: appSettings.value })
        .from(appSettings)
        .where(
          inArray(
            appSettings.key,
            watched.map(([key]) => key),
          ),
        );
      for (const row of rows) before.set(row.key, row.value);
    }
    const present = values.filter((entry): entry is [string, string] => entry[1] !== undefined);
    const absent = values.filter(([, value]) => value === undefined).map(([key]) => key);
    for (const [key, value] of present) {
      await tx.insert(appSettings).values({ key, value }).onDuplicateKeyUpdate({ set: { value } });
    }
    if (absent.length > 0) await tx.delete(appSettings).where(inArray(appSettings.key, absent));
    if (watched.some(([key, value]) => before.get(key) !== value)) {
      await markAdvertiserChanged(tx);
    }
  });
}

/**
 * Troca o logotipo ou a foto: grava o arquivo novo, troca a chave no banco e
 * apaga o arquivo antigo. Se a troca falhar, o arquivo novo é apagado.
 */
export async function replaceSiteImage(
  db: Database,
  storage: MediaStorage,
  kind: SiteImageKind,
  image: SanitizedImage,
): Promise<void> {
  const key = newStorageKey(IMAGE_EXTENSIONS[image.format]);
  await storage.put(key, image.data);
  const value = JSON.stringify({
    key,
    format: image.format,
    width: image.width,
    height: image.height,
  } satisfies SiteImage);
  let previous: SiteImage | undefined;
  try {
    previous = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ value: appSettings.value })
        .from(appSettings)
        .where(eq(appSettings.key, SITE_KEYS[kind]))
        .for("update");
      await tx
        .insert(appSettings)
        .values({ key: SITE_KEYS[kind], value })
        .onDuplicateKeyUpdate({ set: { value } });
      return parseSiteImage(row?.value);
    });
  } catch (error) {
    await storage.delete(key);
    throw error;
  }
  if (previous && previous.key !== key) {
    await deleteWithVariants(storage, previous.key, SITE_IMAGE_VARIANTS[kind]);
  }
}

/** Remove o logotipo ou a foto. Devolve false se não havia imagem. */
export async function removeSiteImage(
  db: Database,
  storage: MediaStorage,
  kind: SiteImageKind,
): Promise<boolean> {
  const previous = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, SITE_KEYS[kind]))
      .for("update");
    if (!row) return null;
    await tx.delete(appSettings).where(eq(appSettings.key, SITE_KEYS[kind]));
    return parseSiteImage(row.value) ?? null;
  });
  if (previous) await deleteWithVariants(storage, previous.key, SITE_IMAGE_VARIANTS[kind]);
  return previous !== null;
}

/** Acesso à identidade do site para as rotas. */
export interface SiteSettings {
  identity(): Promise<SiteIdentity>;
}

export function createSiteSettings(
  db: Database,
  defaultName: string,
  demo = false,
  themes?: ThemeLibrary,
): SiteSettings {
  return {
    identity: async () => {
      const identity = await loadSiteIdentity(db, defaultName);
      const theme = identity.themeId ? await themes?.find(identity.themeId) : undefined;
      return { ...identity, demo, theme: theme && pageTheme(theme, identity.color) };
    },
  };
}

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** Cor do texto (branco ou quase preto) com mais contraste sobre a cor informada. */
export function contrastColor(hex: string): string {
  const dark = "#111111";
  const light = luminance(hex);
  const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return ratio(light, 1) >= ratio(light, luminance(dark)) ? "#ffffff" : dark;
}
