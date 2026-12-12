/**
 * Regras das estatísticas dos anúncios (ADR-010, #154): de onde veio a visita,
 * quem não conta (robôs, pré-carregamento, a equipe com sessão do painel), o dia
 * de cada evento, a retenção dos dias e os períodos do painel. Funções puras: a
 * requisição é lida aqui e descartada; nada dela vai para o banco além da
 * origem já classificada.
 */

/**
 * Origens das visitas, lista fechada. `google`, `qr`, `wa` e `ig` chegam pelo
 * parâmetro `o` do endereço (a placa usa `o=qr`, #155) ou, para `google` e
 * `ig`, pelo Referer; `site` é a navegação dentro do próprio site; `direct`, o
 * resto (endereço digitado, aplicativo que não manda Referer, outro site).
 */
export const TRAFFIC_SOURCES = ["google", "qr", "wa", "ig", "site", "direct"] as const;
export type TrafficSource = (typeof TRAFFIC_SOURCES)[number];

export const TRAFFIC_SOURCE_LABELS: Record<TrafficSource, string> = {
  google: "Busca no Google",
  qr: "QR Code da placa",
  wa: "WhatsApp",
  ig: "Instagram",
  site: "Navegação no site",
  direct: "Direto e outros",
};

/** Nome do parâmetro de origem no endereço do anúncio (`/imoveis/:id?o=qr`). */
export const SOURCE_PARAM = "o";

/** Rótulo para o painel; um código fora da lista aparece como "Direto e outros". */
export function trafficSourceLabel(code: string): string {
  return isTrafficSource(code) ? TRAFFIC_SOURCE_LABELS[code] : TRAFFIC_SOURCE_LABELS.direct;
}

export function isTrafficSource(value: unknown): value is TrafficSource {
  return typeof value === "string" && (TRAFFIC_SOURCES as readonly string[]).includes(value);
}

/** Host de busca do Google: google.com, www.google.com.br, google.de... */
const GOOGLE_HOST = /^(?:www\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$/;
const INSTAGRAM_HOST = /(?:^|\.)instagram\.com$/;

function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * Origem da visita: o parâmetro `o`, se for um valor da lista; senão o Referer
 * (busca do Google, Instagram, o próprio site); senão `direct`. Um valor
 * desconhecido em `o` é ignorado, sem erro. O Referer só é lido aqui.
 */
export function trafficSource({
  param,
  referer,
  siteHost,
}: {
  param: string | undefined;
  referer: string | undefined;
  /** Host do site (BASE_URL), para reconhecer a navegação interna. */
  siteHost: string;
}): TrafficSource {
  if (isTrafficSource(param)) return param;
  const host = hostOf(referer);
  if (!host) return "direct";
  if (GOOGLE_HOST.test(host)) return "google";
  if (INSTAGRAM_HOST.test(host)) return "ig";
  if (host === siteHost.toLowerCase().replace(/:\d+$/, "")) return "site";
  return "direct";
}

/**
 * Robôs conhecidos pelo User-Agent: buscadores, leitores de prévia de link (o
 * WhatsApp busca a página para montar a prévia), monitores e clientes HTTP de
 * linha de comando. Sem User-Agent também não conta. Lista curta de propósito:
 * o que passar entra na conta como visita (ADR-010, riscos).
 */
const BOT_USER_AGENT =
  /(?<!cu)bot\b|crawl|spider|slurp|scrap|preview|externalhit|facebookcatalog|whatsapp|telegram|discord|skype|slack|embedly|pinterest|curl\/|wget\/|python|java\/|go-http|okhttp|axios|node-fetch|undici|libwww|httpclient|headless|lighthouse|pagespeed|pingdom|uptime|monitor|ahrefs|semrush|mj12|petalsearch|yandex|baidu|bytespider/i;

export function isBot(userAgent: string | undefined): boolean {
  if (!userAgent?.trim()) return true;
  return BOT_USER_AGENT.test(userAgent);
}

/** Cookie de sessão do painel (prefixo "imobiliaria-aberta" do Better Auth, com __Secure- no https). */
const PANEL_SESSION_COOKIE = /(?:^|;\s*)(?:__Secure-)?imobiliaria-aberta\.session_token=/;

type HeaderValue = string | string[] | undefined;

function header(value: HeaderValue): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * A requisição conta? Só GET (HEAD não), de quem não é robô, sem pedido de
 * pré-carregamento (Sec-Purpose ou Purpose: prefetch) e sem o cookie de sessão
 * do painel: a equipe conferindo o próprio anúncio não infla os números. Só a
 * presença do cookie é olhada; a sessão não é lida.
 */
export function shouldCount(request: {
  method: string;
  headers: Record<string, HeaderValue>;
}): boolean {
  if (request.method !== "GET") return false;
  const { headers } = request;
  if (isBot(header(headers["user-agent"]))) return false;
  const purpose = `${header(headers["sec-purpose"]) ?? ""} ${header(headers.purpose) ?? ""}`;
  if (/prefetch|prerender/i.test(purpose)) return false;
  if (PANEL_SESSION_COOKIE.test(header(headers.cookie) ?? "")) return false;
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// Dias, retenção e períodos
// ─────────────────────────────────────────────────────────────────────────────

/** Fuso do dia dos contadores: o horário de Brasília, o da maior parte do país. */
export const STATS_TIME_ZONE = "America/Sao_Paulo";

/**
 * Dias guardados um a um. Cobre o maior período em dias do painel (90) e o
 * período anterior, para a comparação; os mais antigos viram totais mensais.
 */
export const STATS_DAILY_RETENTION_DAYS = 180;

const dayParts = new Intl.DateTimeFormat("en-US", {
  timeZone: STATS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Dia (AAAA-MM-DD) de um instante no fuso das estatísticas. */
export function localDay(date: Date): string {
  const parts = Object.fromEntries(
    dayParts.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function parseDay(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

function formatDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  const date = parseDay(day);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDay(date);
}

export function firstOfMonth(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

export function addMonths(month: string, months: number): string {
  const date = parseDay(firstOfMonth(month));
  date.setUTCMonth(date.getUTCMonth() + months);
  return formatDay(date);
}

/**
 * Primeiro dia que continua guardado um a um: o começo do mês de (hoje − 180
 * dias). Os dias anteriores viram totais mensais, sempre por meses inteiros.
 */
export function dailyRetentionStart(today: string): string {
  return firstOfMonth(addDays(today, -STATS_DAILY_RETENTION_DAYS));
}

/** Períodos do painel: últimos 7, 30 e 90 dias e os últimos 12 meses (meses inteiros). */
export const STATS_PERIODS = ["7", "30", "90", "12m"] as const;
export type StatsPeriod = (typeof STATS_PERIODS)[number];
export const DEFAULT_STATS_PERIOD: StatsPeriod = "30";

export const STATS_PERIOD_LABELS: Record<StatsPeriod, string> = {
  "7": "Últimos 7 dias",
  "30": "Últimos 30 dias",
  "90": "Últimos 90 dias",
  "12m": "Últimos 12 meses",
};

/** Como o período anterior aparece na comparação. */
export const PREVIOUS_PERIOD_LABELS: Record<StatsPeriod, string> = {
  "7": "os 7 dias anteriores",
  "30": "os 30 dias anteriores",
  "90": "os 90 dias anteriores",
  "12m": "os 12 meses anteriores",
};

export function isStatsPeriod(value: unknown): value is StatsPeriod {
  return typeof value === "string" && (STATS_PERIODS as readonly string[]).includes(value);
}

/** Intervalo de dias, com as duas pontas incluídas. */
export interface DayRange {
  start: string;
  end: string;
}

/**
 * Período pedido e o anterior, de mesmo tamanho. Em dias, termina hoje; em 12
 * meses, começa no primeiro dia do mês de 11 meses atrás (os totais mensais
 * cobrem meses inteiros).
 */
export function periodRanges(
  period: StatsPeriod,
  today: string,
): { current: DayRange; previous: DayRange } {
  if (period === "12m") {
    const start = addMonths(today, -11);
    const previousStart = addMonths(start, -12);
    return {
      current: { start, end: today },
      previous: { start: previousStart, end: addDays(start, -1) },
    };
  }
  const days = Number(period);
  const start = addDays(today, -(days - 1));
  return {
    current: { start, end: today },
    previous: { start: addDays(start, -days), end: addDays(start, -1) },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Alertas da tabela por anúncio
// ─────────────────────────────────────────────────────────────────────────────

/** "Muitas visitas, poucos contatos": a partir de tantas visualizações no período... */
export const FEW_CONTACTS_MIN_VIEWS = 50;
/** ...e menos de um clique no WhatsApp a cada tantas visualizações. */
export const FEW_CONTACTS_VIEWS_PER_CLICK = 50;
/** "Pouco visto": abaixo desta fração da média das ofertas no ar... */
export const LOW_VIEWS_SHARE = 0.25;
/** ...quando essa média passa deste mínimo (sem tráfego, nada se destaca). */
export const LOW_VIEWS_MIN_AVERAGE = 8;

export type StatsAlert = "few-contacts" | "low-views";

export const STATS_ALERT_LABELS: Record<StatsAlert, string> = {
  "few-contacts": "Muitas visitas, poucos contatos: revise o preço ou as fotos",
  "low-views": "Pouco visto: divulgue o anúncio",
};

export function hasFewContacts(views: number, whatsappClicks: number): boolean {
  return views >= FEW_CONTACTS_MIN_VIEWS && whatsappClicks * FEW_CONTACTS_VIEWS_PER_CLICK < views;
}
