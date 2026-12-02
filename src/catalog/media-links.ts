/**
 * Links de vídeo e de tour 360° do anúncio (#173). O corretor só cola o link; o
 * vídeo fica no serviço de origem. Links de uma lista fechada de serviços podem
 * ser incorporados na página do imóvel, só depois do toque do visitante; os
 * demais viram um botão que abre o link fora do site.
 *
 * O endereço incorporado é sempre montado aqui, a partir do identificador que
 * passou por uma expressão estrita: nunca se reaproveita o texto digitado. A
 * mesma lista decide a CSP da página (`frameSources`).
 */

/** Tipo de mídia por link. */
export const MEDIA_KINDS = ["video", "tour"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** Rótulos para a tela: o botão que abre o link fora do site e o nome da aba. */
export const MEDIA_LABELS: Record<MediaKind, { tab: string; open: string; noun: string }> = {
  video: { tab: "Vídeo", open: "Abrir vídeo", noun: "vídeo" },
  tour: { tab: "Tour 360°", open: "Abrir tour 360°", noun: "tour 360°" },
};

/** Tamanho máximo do link guardado (coluna varchar(500)). */
export const MEDIA_URL_MAX = 500;

/** Link já conferido (https, sem credenciais) e, se for de um serviço da lista, como incorporá-lo. */
export interface MediaLink {
  kind: MediaKind;
  /** Endereço normalizado, para o botão que abre fora do site. */
  url: string;
  /** Presente só para serviço da lista fechada. */
  embed?: {
    /** Nome do serviço, para o aviso ao visitante. */
    provider: string;
    /** Endereço do iframe, montado pelo servidor. */
    src: string;
    /** Origem liberada em `frame-src` da página do imóvel. */
    origin: string;
    /** Permissões do iframe (atributo allow). */
    allow: string;
  };
}

interface Provider {
  name: string;
  kind: MediaKind;
  /** Devolve o endereço do iframe, ou null se o link não é de um recurso incorporável. */
  resolve: (url: URL) => { src: string } | null;
  origin: string;
  allow: string;
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^\d{5,12}$/;
const VIMEO_HASH = /^[A-Za-z0-9]{6,20}$/;
const MATTERPORT_ID = /^[A-Za-z0-9]{11}$/;
const KUULA_ID = /^[A-Za-z0-9]{4,12}$/;

const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const VIMEO_HOSTS = new Set(["vimeo.com", "www.vimeo.com", "player.vimeo.com"]);

function segments(url: URL): string[] {
  return url.pathname.split("/").filter(Boolean);
}

function resolveYouTube(url: URL): { src: string } | null {
  let id: string | undefined;
  if (url.hostname === "youtu.be") {
    id = segments(url)[0];
  } else if (YOUTUBE_HOSTS.has(url.hostname)) {
    const [first, second] = segments(url);
    if (first === "watch") id = url.searchParams.get("v") ?? undefined;
    else if (first === "shorts" || first === "embed" || first === "live") id = second;
  }
  if (id === undefined || !YOUTUBE_ID.test(id)) return null;
  // youtube-nocookie: sem cookie de rastreamento antes de o visitante interagir.
  return { src: `https://www.youtube-nocookie.com/embed/${id}` };
}

function resolveVimeo(url: URL): { src: string } | null {
  if (!VIMEO_HOSTS.has(url.hostname)) return null;
  const parts = segments(url);
  if (url.hostname === "player.vimeo.com") {
    const [first, id] = parts;
    if (first !== "video" || id === undefined || !VIMEO_ID.test(id)) return null;
    const hash = url.searchParams.get("h");
    return { src: vimeoSrc(id, hash) };
  }
  const [id, hash] = parts;
  if (id === undefined || !VIMEO_ID.test(id)) return null;
  return { src: vimeoSrc(id, hash ?? url.searchParams.get("h")) };
}

/** Vídeo não listado do Vimeo leva um código h; sem um código válido, vai sem ele. */
function vimeoSrc(id: string, hash: string | null | undefined): string {
  const base = `https://player.vimeo.com/video/${id}`;
  return hash && VIMEO_HASH.test(hash) ? `${base}?h=${hash}` : base;
}

function resolveMatterport(url: URL): { src: string } | null {
  if (url.hostname !== "my.matterport.com") return null;
  const [first] = segments(url);
  const id = url.searchParams.get("m");
  if (first !== "show" || id === null || !MATTERPORT_ID.test(id)) return null;
  return { src: `https://my.matterport.com/show/?m=${id}` };
}

function resolveKuula(url: URL): { src: string } | null {
  if (url.hostname !== "kuula.co" && url.hostname !== "www.kuula.co") return null;
  const parts = segments(url);
  const collection = parts[0] === "share" && parts[1] === "collection";
  const id = collection ? parts[2] : parts[1];
  if (parts[0] !== "share" || id === undefined || !KUULA_ID.test(id)) return null;
  return { src: `https://kuula.co/share/${collection ? "collection/" : ""}${id}` };
}

const FRAME_PERMISSIONS = "autoplay; fullscreen; picture-in-picture";

/** Lista fechada de serviços que podem ser incorporados. Mudar a lista muda a CSP da página. */
const PROVIDERS: Provider[] = [
  {
    name: "YouTube",
    kind: "video",
    resolve: resolveYouTube,
    origin: "https://www.youtube-nocookie.com",
    allow: FRAME_PERMISSIONS,
  },
  {
    name: "Vimeo",
    kind: "video",
    resolve: resolveVimeo,
    origin: "https://player.vimeo.com",
    allow: FRAME_PERMISSIONS,
  },
  {
    name: "Matterport",
    kind: "tour",
    resolve: resolveMatterport,
    origin: "https://my.matterport.com",
    allow: "fullscreen; xr-spatial-tracking",
  },
  {
    name: "Kuula",
    kind: "tour",
    resolve: resolveKuula,
    origin: "https://kuula.co",
    allow: "fullscreen; accelerometer; gyroscope",
  },
];

/** Origens que a CSP da página do imóvel pode liberar em `frame-src` (a lista fechada inteira). */
export const EMBED_ORIGINS: readonly string[] = PROVIDERS.map((provider) => provider.origin);

const MEDIA_ERRORS: Record<MediaKind, string> = {
  video: "Cole o link completo do vídeo, começando com https://.",
  tour: "Cole o link completo do tour 360°, começando com https://.",
};

/**
 * Confere um link digitado e devolve o endereço normalizado. Só https, sem
 * usuário e senha, com um nome de domínio (não um IP). Vazio vale como "sem
 * link" (null). undefined = inválido.
 */
export function normalizeMediaUrl(raw: string | undefined): string | null | undefined {
  const value = (raw ?? "").trim();
  if (value === "") return null;
  if (value.length > MEDIA_URL_MAX || /\s/.test(value)) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return undefined;
  const host = url.hostname;
  // Um nome com ponto; recusa "localhost", endereços IPv4 e IPv6.
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":")) return undefined;
  const href = url.href;
  return href.length > MEDIA_URL_MAX ? undefined : href;
}

export function mediaUrlError(kind: MediaKind): string {
  return MEDIA_ERRORS[kind];
}

/**
 * Classifica o link guardado. Link inválido (por exemplo, gravado fora do
 * formulário) devolve null e a mídia some do anúncio. Serviço da lista ganha
 * `embed`; qualquer outro link válido só leva ao botão que abre fora do site.
 */
export function resolveMediaLink(kind: MediaKind, stored: string | null): MediaLink | null {
  if (!stored) return null;
  const normalized = normalizeMediaUrl(stored);
  if (!normalized) return null;
  const url = new URL(normalized);
  for (const provider of PROVIDERS) {
    if (provider.kind !== kind) continue;
    const resolved = provider.resolve(url);
    if (resolved) {
      return {
        kind,
        url: normalized,
        embed: {
          provider: provider.name,
          src: resolved.src,
          origin: provider.origin,
          allow: provider.allow,
        },
      };
    }
  }
  return { kind, url: normalized };
}
