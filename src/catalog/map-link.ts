/**
 * "Cole o link do mapa" (#527): lê o ponto do texto colado pelo corretor, nos
 * formatos de link dos aplicativos de mapa mais comuns, no formato `geo:` e no
 * par "latitude, longitude". Só lê o texto: o painel nunca acessa o endereço,
 * e por isso o link encurtado, que não traz o ponto, é recusado.
 */
import { parseCoordinate } from "./model.js";

export type MapLinkResult =
  | { ok: true; latitude: string; longitude: string }
  | { ok: false; reason: "short" | "unknown" };

/** Par de coordenadas como texto, ainda sem arredondar nem conferir o limite. */
type Pair = [latitude: string, longitude: string];

const NUMBER = String.raw`[+-]?\d{1,3}(?:\.\d+)?`;
/** "lat,lon" no começo do valor; o resto (altitude, rótulo) não importa. */
const PAIR = new RegExp(String.raw`^(?:loc:|ll\.)?\s*(${NUMBER})\s*,\s*(${NUMBER})`);
/** Coordenadas coladas sem link, como o menu do mapa no computador as copia. */
const BARE = /^\(?\s*([+-]?\d{1,2}\.\d+)\s*,\s*([+-]?\d{1,3}\.\d+)\s*\)?$/;

const GOOGLE_HOST = /^(?:www\.|maps\.)?google\.(?:com(?:\.[a-z]{2})?|co\.[a-z]{2}|[a-z]{2})$/;

function pairOf(value: string | null | undefined, pattern = PAIR): Pair | null {
  const match = value?.trim().match(pattern);
  return match?.[1] && match[2] ? [match[1], match[2]] : null;
}

/** O primeiro parâmetro, na ordem dada, que traz um par de coordenadas. */
function fromParams(params: URLSearchParams, ...names: string[]): Pair | null {
  for (const name of names) {
    const pair = pairOf(params.get(name));
    if (pair) return pair;
  }
  return null;
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path).replaceAll("+", " ");
  } catch {
    return path;
  }
}

/**
 * Numa rota, o imóvel é o destino, nunca a origem nem o centro da tela: sem o
 * ponto do destino no texto, o link não é reconhecido.
 */
function fromGoogleRoute(url: URL, path: string): Pair | null {
  const params = url.searchParams;
  if (params.has("destination") || params.has("daddr")) {
    return fromParams(params, "destination", "daddr");
  }
  // /maps/dir/origem/destino, seguido do centro da tela (@) e dos dados (data=).
  const stops = path
    .slice(path.indexOf("/dir/") + "/dir/".length)
    .split("/")
    .filter((stop) => stop !== "" && !stop.startsWith("@") && !stop.startsWith("data="));
  return stops.length > 1 ? pairOf(stops.at(-1)) : null;
}

function fromGoogle(url: URL): Pair | null {
  const path = decodePath(url.pathname);
  const params = url.searchParams;
  if (path.includes("/dir/") || params.has("destination") || params.has("daddr")) {
    return fromGoogleRoute(url, path);
  }
  // !3d!4d é o marcador do lugar; o @ é só o centro da tela, e vale por último.
  const marker = [...path.matchAll(new RegExp(`!3d(${NUMBER})!4d(${NUMBER})`, "g"))].at(-1);
  if (marker?.[1] && marker[2]) return [marker[1], marker[2]];
  const fromQuery = fromParams(params, "q", "query", "ll", "center");
  if (fromQuery) return fromQuery;
  for (const segment of path.split("/")) {
    const pair = pairOf(segment);
    if (pair) return pair;
  }
  // Numa busca por texto, o centro da tela não é o que se procurou.
  if (path.includes("/search/")) return null;
  const center = path.match(new RegExp(`@(${NUMBER}),(${NUMBER})`));
  return center?.[1] && center[2] ? [center[1], center[2]] : null;
}

function fromOpenStreetMap(url: URL): Pair | null {
  const params = url.searchParams;
  // Numa rota ou numa busca, o centro da tela (#map=) não é o imóvel.
  if (url.pathname.startsWith("/directions")) {
    // to=lat,lon ou, nos links antigos, route=origem;destino.
    return pairOf(params.has("to") ? params.get("to") : params.get("route")?.split(";")[1]);
  }
  if (url.pathname.startsWith("/search")) return fromParams(params, "query");
  const latitude = params.get("mlat");
  const longitude = params.get("mlon");
  if (latitude && longitude) return pairOf(`${latitude},${longitude}`);
  const view = url.hash.match(new RegExp(String.raw`map=\d+(?:\.\d+)?/(${NUMBER})/(${NUMBER})`));
  return view?.[1] && view[2] ? [view[1], view[2]] : null;
}

function fromBing(url: URL): Pair | null {
  const params = url.searchParams;
  const pointOf = (value: string | null | undefined, kind: "point" | "pos"): Pair | null => {
    const point = value?.match(new RegExp(`^${kind}\\.(${NUMBER})_(${NUMBER})`));
    return point?.[1] && point[2] ? [point[1], point[2]] : null;
  };
  // Numa rota ou numa busca, o centro da tela (cp) não é o imóvel.
  const route = params.get("rtp");
  if (route !== null) return pointOf(route.split("~")[1], "pos");
  const point = pointOf(params.get("sp"), "point");
  if (point) return point;
  if (params.has("q") || params.has("where1")) return fromParams(params, "q", "where1");
  return pairOf(params.get("cp")?.replace("~", ","));
}

function isShortLink(host: string, path: string): boolean {
  return (
    ["maps.app.goo.gl", "goo.gl", "g.co", "bit.ly", "tinyurl.com"].includes(host) ||
    (host === "maps.apple" && path.startsWith("/p/")) ||
    (host === "waze.com" && path.startsWith("/ul/h")) ||
    ((host === "osm.org" || host === "openstreetmap.org") && path.startsWith("/go/"))
  );
}

function fromWebUrl(url: URL): Pair | null | "short" {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (isShortLink(host, url.pathname)) return "short";
  if (GOOGLE_HOST.test(host)) return fromGoogle(url);
  if (host === "maps.apple.com" || host === "maps.apple") {
    // Numa rota, ll é o centro da tela: vale só o destino. O sll é sempre o centro
    // da busca, nunca o lugar.
    return url.searchParams.has("daddr")
      ? fromParams(url.searchParams, "daddr")
      : fromParams(url.searchParams, "coordinate", "ll", "q");
  }
  if (host === "openstreetmap.org" || host === "osm.org") return fromOpenStreetMap(url);
  if (host === "waze.com" || host === "ul.waze.com") {
    return fromParams(url.searchParams, "ll", "to", "latlng");
  }
  if (host === "bing.com") return fromBing(url);
  return null;
}

/** `geo:lat,lon`; o Android usa `geo:0,0?q=lat,lon(rótulo)` para um marcador. */
function fromGeo(link: string): Pair | null {
  const [path = "", query = ""] = link.slice("geo:".length).split("?");
  const marker = pairOf(new URLSearchParams(query).get("q"));
  if (marker) return marker;
  const pair = pairOf(path);
  return pair && (Number(pair[0]) !== 0 || Number(pair[1]) !== 0) ? pair : null;
}

/** Até 6 casas, como a coluna guarda; null fora do limite. */
function coordinate(value: string, limit: 90 | 180): string | null {
  const rounded = Number(value)
    .toFixed(6)
    .replace(/\.?0+$/, "");
  return parseCoordinate(rounded, limit);
}

export function parseMapLink(input: string): MapLinkResult {
  const text = input.trim();
  // O "compartilhar" dos aplicativos costuma mandar o nome do lugar antes do link.
  const link =
    text.match(/(?:https?:\/\/|geo:)\S+/i)?.[0] ??
    (/^(?:www\.|maps\.)\S+$/i.test(text) ? `https://${text}` : "");
  let found: Pair | null | "short" = null;
  if (/^geo:/i.test(link)) {
    found = fromGeo(link);
  } else if (link) {
    const url = URL.parse(link);
    found = url ? fromWebUrl(url) : null;
  } else {
    found = pairOf(text, BARE);
  }
  if (found === "short") return { ok: false, reason: "short" };
  const latitude = found ? coordinate(found[0], 90) : null;
  const longitude = found ? coordinate(found[1], 180) : null;
  if (latitude === null || longitude === null) return { ok: false, reason: "unknown" };
  return { ok: true, latitude, longitude };
}
