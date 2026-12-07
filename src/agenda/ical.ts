/**
 * Arquivo iCalendar (RFC 5545) da agenda (#169): a assinatura do celular e o
 * convite por e-mail. Os horários vão em UTC (sufixo Z), que todo calendário
 * converte para o fuso do aparelho, sem precisar de VTIMEZONE.
 */

/** Evento de uma visita. */
export interface CalendarEvent {
  /** Identificador estável: o mesmo evento em todas as versões. */
  uid: string;
  /** Versão do evento; sobe quando a visita muda de horário ou de imóvel. */
  sequence: number;
  start: Date;
  end: Date;
  /** Quando o arquivo foi gerado. */
  stamp: Date;
  summary: string;
  description: string;
  location?: string | undefined;
  url?: string | undefined;
  status: "CONFIRMED" | "TENTATIVE";
}

export interface CalendarInput {
  /** Nome da agenda no aplicativo (X-WR-CALNAME). */
  name: string;
  events: CalendarEvent[];
  /** Pede ao aplicativo que atualize a assinatura a cada hora. */
  refreshHourly?: boolean;
}

/** Texto de propriedade: escapa barra invertida, ponto e vírgula, vírgula e quebras de linha. */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** 2026-12-03T13:00:00.000Z → 20261203T130000Z. */
export function formatUtc(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

/** Dobra a linha em pedaços de até 75 octetos, sem partir um caractere UTF-8. */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char, "utf8");
    // A primeira linha tem 75 octetos; as seguintes começam com um espaço.
    const limit = parts.length === 0 ? 75 : 74;
    if (size + bytes > limit) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

function eventLines(event: CalendarEvent): string[] {
  const lines = [
    "BEGIN:VEVENT",
    `UID:${escapeText(event.uid)}`,
    `SEQUENCE:${event.sequence}`,
    `DTSTAMP:${formatUtc(event.stamp)}`,
    `DTSTART:${formatUtc(event.start)}`,
    `DTEND:${formatUtc(event.end)}`,
    `SUMMARY:${escapeText(event.summary)}`,
    `DESCRIPTION:${escapeText(event.description)}`,
  ];
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
  if (event.url) lines.push(`URL:${event.url}`);
  lines.push(`STATUS:${event.status}`, "TRANSP:OPAQUE", "END:VEVENT");
  return lines;
}

/** Monta o arquivo .ics (METHOD:PUBLISH), com CRLF e linhas dobradas. */
export function buildCalendar({ name, events, refreshHourly = false }: CalendarInput): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Imobiliária Aberta//Agenda de visitas//PT-BR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(name)}`,
  ];
  if (refreshHourly) {
    lines.push("REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H");
  }
  for (const event of events) lines.push(...eventLines(event));
  lines.push("END:VCALENDAR");
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}
