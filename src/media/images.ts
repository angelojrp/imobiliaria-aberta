import { crc32, createInflate } from "node:zlib";

/**
 * Conferência e limpeza das fotos enviadas, sem decodificar os pixels.
 *
 * O tipo vem do conteúdo (assinatura e estrutura), nunca do nome nem do tipo
 * informado pelo navegador. O arquivo é reescrito só com os blocos necessários
 * para exibir a imagem (lista de permissão): EXIF, XMP, IPTC, comentários,
 * miniaturas, perfis de cor e dados depois do fim da imagem ficam de fora.
 * A orientação da câmera volta num EXIF mínimo, só com essa tag, para a foto
 * não aparecer girada.
 */

export const IMAGE_FORMATS = ["jpeg", "png", "webp"] as const;
export type ImageFormat = (typeof IMAGE_FORMATS)[number];

/** Content-Type fixo de cada formato aceito. */
export const IMAGE_MEDIA_TYPES: Record<ImageFormat, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export const IMAGE_EXTENSIONS: Record<ImageFormat, string> = {
  jpeg: "jpg",
  png: "png",
  webp: "webp",
};

/** Maior lado aceito, em pixels. */
export const MAX_IMAGE_SIDE = 10_000;
/** Maior área aceita, em pixels (50 megapixels). */
export const MAX_IMAGE_PIXELS = 50_000_000;

export type ImageRejection =
  /** Não é JPEG, PNG nem WebP (SVG, GIF, HEIC, PDF, texto...). */
  | "unsupported"
  /** Parece um formato aceito, mas a estrutura está quebrada ou incompleta. */
  | "invalid"
  /** PNG ou WebP animado. */
  | "animated"
  /** Maior que MAX_IMAGE_SIDE ou MAX_IMAGE_PIXELS. */
  | "dimensions";

export type SanitizedImage = {
  format: ImageFormat;
  /** Largura e altura como a foto aparece, já com a orientação da câmera aplicada. */
  width: number;
  height: number;
  /** Arquivo reescrito, sem metadados. */
  data: Buffer;
};

export type SanitizeResult =
  | ({ ok: true } & SanitizedImage)
  | { ok: false; reason: ImageRejection };

class InvalidImage extends Error {
  constructor(readonly reason: ImageRejection = "invalid") {
    super(reason);
  }
}

function fail(reason: ImageRejection = "invalid"): never {
  throw new InvalidImage(reason);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Formato pela assinatura do conteúdo, ou null se não for um dos aceitos. */
export function detectImageFormat(data: Buffer): ImageFormat | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "jpeg";
  if (data.length >= 8 && data.subarray(0, 8).equals(PNG_SIGNATURE)) return "png";
  if (
    data.length >= 12 &&
    data.toString("latin1", 0, 4) === "RIFF" &&
    data.toString("latin1", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

/** Confere o tipo real e devolve a imagem sem metadados, ou o motivo da recusa. */
export async function sanitizeImage(data: Buffer): Promise<SanitizeResult> {
  const format = detectImageFormat(data);
  if (!format) return { ok: false, reason: "unsupported" };
  try {
    const image =
      format === "jpeg"
        ? sanitizeJpeg(data)
        : format === "png"
          ? sanitizePng(data)
          : sanitizeWebp(data);
    const { width, height } = image;
    if (width < 1 || height < 1) fail();
    if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
      fail("dimensions");
    }
    // Depois das dimensões: são elas que limitam quanto a conferência lê.
    if (format === "png" && !(await pngDataFits(image.data))) fail();
    return { ok: true, ...image };
  } catch (error) {
    if (error instanceof InvalidImage) return { ok: false, reason: error.reason };
    // Leitura fora dos limites do buffer: arquivo truncado.
    if (error instanceof RangeError) return { ok: false, reason: "invalid" };
    throw error;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// JPEG
// ─────────────────────────────────────────────────────────────────────────────

/** Segmentos que o decodificador precisa: tabelas, quadro, varredura. */
const JPEG_FRAME_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);
const JPEG_TABLE_MARKERS = new Set([
  0xc4, // DHT: tabelas de Huffman
  0xcc, // DAC: tabelas aritméticas
  0xdb, // DQT: tabelas de quantização
  0xdd, // DRI: intervalo de reinício
]);
const APP1 = 0xe1;
const APP14 = 0xee;
const SOS = 0xda;
const EOI = 0xd9;

function sanitizeJpeg(data: Buffer): SanitizedImage {
  const out: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let orientation = 1;
  let width = 0;
  let height = 0;
  let sawScan = false;
  let pos = 2;

  for (;;) {
    if (pos >= data.length) fail();
    if (data[pos] !== 0xff) fail();
    // Bytes 0xFF repetidos antes do marcador são preenchimento.
    while (data[pos] === 0xff) pos++;
    const marker = data.readUInt8(pos);
    pos++;

    if (marker === EOI) {
      if (!sawScan || width === 0) fail();
      out.push(Buffer.from([0xff, EOI]));
      // Tudo depois do fim da imagem (vídeo de "foto em movimento", outras imagens) fica de fora.
      break;
    }
    if (marker === 0x00 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) fail();

    const length = data.readUInt16BE(pos);
    if (length < 2 || pos + length > data.length) fail();
    const payload = data.subarray(pos + 2, pos + length);
    const segment = Buffer.concat([Buffer.from([0xff, marker]), data.subarray(pos, pos + length)]);
    pos += length;

    if (marker === APP1) {
      if (payload.toString("latin1", 0, 6) === "Exif\0\0") {
        orientation = exifOrientation(payload.subarray(6));
      }
      continue;
    }
    if (marker === APP14) {
      // Marcador da Adobe: só sinaliza a conversão de cores, sem dados pessoais.
      if (payload.toString("latin1", 0, 5) === "Adobe") out.push(segment);
      continue;
    }
    if (JPEG_FRAME_MARKERS.has(marker)) {
      if (width !== 0 || payload.length < 6) fail();
      height = payload.readUInt16BE(1);
      width = payload.readUInt16BE(3);
      if (width === 0 || height === 0) fail();
      out.push(segment);
      continue;
    }
    if (JPEG_TABLE_MARKERS.has(marker)) {
      out.push(segment);
      continue;
    }
    if (marker === SOS) {
      if (width === 0) fail();
      sawScan = true;
      out.push(segment);
      // Dados comprimidos até o próximo marcador que não seja byte escapado (FF 00) ou reinício.
      const start = pos;
      while (pos < data.length) {
        if (data[pos] === 0xff) {
          const next = data.readUInt8(pos + 1);
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            pos += 2;
            continue;
          }
          break;
        }
        pos++;
      }
      out.push(data.subarray(start, pos));
    }
    // APP0 a APP15 (JFIF, EXIF, XMP, ICC, IPTC...), COM e marcadores desconhecidos: fora.
  }

  if (orientation !== 1) out.splice(1, 0, orientationSegment(orientation));
  // Orientações 5 a 8 giram a foto em 90°: largura e altura trocam na exibição.
  const rotated = orientation >= 5;
  return {
    format: "jpeg",
    width: rotated ? height : width,
    height: rotated ? width : height,
    data: Buffer.concat(out),
  };
}

/**
 * Orientação EXIF de um JPEG já limpo por sanitizeImage (o EXIF mínimo, quando
 * existe, é o primeiro segmento depois do início). 1 se não houver.
 */
export function readJpegOrientation(data: Buffer): number {
  if (data.length < 12 || data[2] !== 0xff || data[3] !== APP1) return 1;
  const length = data.readUInt16BE(4);
  const payload = data.subarray(6, 4 + length);
  if (payload.toString("latin1", 0, 6) !== "Exif\0\0") return 1;
  return exifOrientation(payload.subarray(6));
}

/** Componentes de cor e número de varreduras de um JPEG já limpo; null se a estrutura não for válida. */
export function jpegStructure(data: Buffer): { components: number; scans: number } | null {
  let components = 0;
  let scans = 0;
  let pos = 2;
  while (pos + 4 <= data.length) {
    if (data[pos] !== 0xff) return null;
    const marker = data.readUInt8(pos + 1);
    if (marker === EOI) break;
    const length = data.readUInt16BE(pos + 2);
    if (length < 2 || pos + 2 + length > data.length) return null;
    if (JPEG_FRAME_MARKERS.has(marker)) {
      if (length < 8) return null;
      components = data.readUInt8(pos + 9);
    }
    pos += 2 + length;
    if (marker !== SOS) continue;
    scans++;
    // Dados da varredura: até um marcador que não seja byte escapado nem reinício.
    for (;;) {
      pos = data.indexOf(0xff, pos);
      if (pos === -1 || pos + 1 >= data.length) return null;
      const next = data.readUInt8(pos + 1);
      if (next !== 0x00 && !(next >= 0xd0 && next <= 0xd7)) break;
      pos += 2;
    }
  }
  return components > 0 && scans > 0 ? { components, scans } : null;
}

/** Orientação (tag 0x0112 do IFD0) de um bloco TIFF do EXIF; 1 se ausente ou inválida. */
export function exifOrientation(tiff: Buffer): number {
  try {
    const order = tiff.toString("latin1", 0, 2);
    if (order !== "II" && order !== "MM") return 1;
    const little = order === "II";
    const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
    const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
    if (u16(2) !== 42) return 1;
    const ifd = u32(4);
    const count = u16(ifd);
    for (let i = 0; i < count; i++) {
      const entry = ifd + 2 + i * 12;
      if (u16(entry) === 0x0112 && u16(entry + 2) === 3) {
        const value = u16(entry + 8);
        return value >= 1 && value <= 8 ? value : 1;
      }
    }
    return 1;
  } catch {
    return 1;
  }
}

/** Segmento APP1 com um EXIF mínimo: só a orientação, nada mais. */
function orientationSegment(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write("MM", 0, "latin1");
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4); // IFD0 logo depois do cabeçalho
  tiff.writeUInt16BE(1, 8); // uma entrada
  tiff.writeUInt16BE(0x0112, 10); // Orientation
  tiff.writeUInt16BE(3, 12); // SHORT
  tiff.writeUInt32BE(1, 14); // um valor
  tiff.writeUInt16BE(orientation, 18);
  tiff.writeUInt32BE(0, 22); // sem próximo IFD
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const header = Buffer.from([0xff, APP1, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

// ─────────────────────────────────────────────────────────────────────────────
// PNG
// ─────────────────────────────────────────────────────────────────────────────

/** Chunks necessários para exibir a imagem com as cores certas. */
const PNG_KEPT_CHUNKS = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND", "gAMA", "cHRM", "sRGB"]);

function sanitizePng(data: Buffer): SanitizedImage {
  const out: Buffer[] = [PNG_SIGNATURE];
  let pos = 8;
  let width = 0;
  let height = 0;
  let sawData = false;
  let first = true;

  for (;;) {
    if (pos + 12 > data.length) fail();
    const length = data.readUInt32BE(pos);
    const type = data.toString("latin1", pos + 4, pos + 8);
    const end = pos + 12 + length;
    if (end > data.length) fail();
    const chunk = data.subarray(pos, end);
    if (crc32(data.subarray(pos + 4, pos + 8 + length)) !== data.readUInt32BE(pos + 8 + length)) {
      fail();
    }
    pos = end;

    if (first) {
      if (type !== "IHDR" || length !== 13) fail();
      width = chunk.readUInt32BE(8);
      height = chunk.readUInt32BE(12);
      first = false;
    } else if (type === "IHDR") {
      fail();
    }
    if (type === "acTL") fail("animated");
    if (type === "IDAT") sawData = true;
    if (PNG_KEPT_CHUNKS.has(type)) out.push(chunk);
    if (type === "IEND") break;
  }

  if (!sawData) fail();
  return { format: "png", width, height, data: Buffer.concat(out) };
}

/** Amostras por pixel de cada tipo de cor do PNG. */
const PNG_CHANNELS = new Map([
  [0, 1], // cinza
  [2, 3], // RGB
  [3, 1], // paleta
  [4, 2], // cinza com alfa
  [6, 4], // RGBA
]);
const PNG_DEPTHS = new Set([1, 2, 4, 8, 16]);

/** Passagens do entrelaçamento Adam7: coluna e linha iniciais, passo das colunas e das linhas. */
const ADAM7_PASSES = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;
const SINGLE_PASS = [[0, 0, 1, 1]] as const;

/** O PNG já limpo por sanitizeImage é entrelaçado? (IHDR é sempre o primeiro bloco.) */
export function isInterlacedPng(data: Buffer): boolean {
  return data[28] !== 0;
}

/**
 * Bytes dos dados descomprimidos que o cabeçalho declara: em cada passagem,
 * cada linha leva o byte do filtro e os pixels. Null se o cabeçalho não for válido.
 */
function pngDataSize(data: Buffer): number | null {
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  const depth = data.readUInt8(24);
  const channels = PNG_CHANNELS.get(data.readUInt8(25));
  const interlace = data.readUInt8(28);
  if (!channels || !PNG_DEPTHS.has(depth) || interlace > 1) return null;
  let size = 0;
  for (const [x, y, stepX, stepY] of interlace === 1 ? ADAM7_PASSES : SINGLE_PASS) {
    const columns = Math.ceil((width - x) / stepX);
    const rows = Math.ceil((height - y) / stepY);
    // Imagem pequena: a passagem pode não ter nenhum pixel.
    if (columns > 0 && rows > 0) size += rows * (1 + Math.ceil((columns * channels * depth) / 8));
  }
  return size;
}

/**
 * Os dados de um PNG já limpo por sanitizeImage cabem no que o cabeçalho
 * declara? Descomprime aos pedaços, sem guardar a saída, e para assim que o
 * limite passa. Dados ilegíveis não são julgados aqui: o decodificador os recusa.
 */
export async function pngDataFits(data: Buffer): Promise<boolean> {
  const limit = pngDataSize(data);
  if (limit === null) return false;
  const parts: Buffer[] = [];
  for (let pos = 8; pos + 12 <= data.length; ) {
    const end = pos + 8 + data.readUInt32BE(pos);
    if (data.toString("latin1", pos + 4, pos + 8) === "IDAT") {
      parts.push(data.subarray(pos + 8, end));
    }
    pos = end + 4;
  }
  const inflate = createInflate({ chunkSize: 64 * 1024 });
  inflate.end(Buffer.concat(parts));
  let size = 0;
  try {
    // Sair do laço encerra a descompressão.
    for await (const chunk of inflate) {
      size += (chunk as Buffer).length;
      if (size > limit) return false;
    }
  } catch {
    // Dados truncados ou corrompidos, mas dentro do limite.
  }
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// WebP
// ─────────────────────────────────────────────────────────────────────────────

const VP8X_ANIMATION = 0x02;
const VP8X_XMP = 0x04;
const VP8X_EXIF = 0x08;
const VP8X_ICC = 0x20;

function sanitizeWebp(data: Buffer): SanitizedImage {
  const riffEnd = 8 + data.readUInt32LE(4);
  if (riffEnd > data.length || riffEnd < 20) fail();
  const out: Buffer[] = [];
  let pos = 12;
  let width = 0;
  let height = 0;
  let images = 0;
  let extended = false;

  while (pos < riffEnd) {
    if (pos + 8 > riffEnd) fail();
    const type = data.toString("latin1", pos, pos + 4);
    const size = data.readUInt32LE(pos + 4);
    const end = pos + 8 + size + (size % 2);
    if (pos + 8 + size > riffEnd) fail();
    const body = data.subarray(pos + 8, pos + 8 + size);
    // Chunk com tamanho ímpar leva um byte de preenchimento, recriado aqui.
    const chunk = Buffer.concat([data.subarray(pos, pos + 8 + size), Buffer.alloc(size % 2)]);
    const isFirst = pos === 12;
    pos = end;

    switch (type) {
      case "VP8X": {
        if (!isFirst || size < 10) fail();
        const flags = body.readUInt8(0);
        if (flags & VP8X_ANIMATION) fail("animated");
        extended = true;
        width = body.readUIntLE(4, 3) + 1;
        height = body.readUIntLE(7, 3) + 1;
        const copy = Buffer.from(chunk);
        copy[8] = flags & ~(VP8X_ICC | VP8X_EXIF | VP8X_XMP);
        out.push(copy);
        break;
      }
      case "ANIM":
      case "ANMF":
        fail("animated");
        break;
      case "ALPH":
        if (!extended) fail();
        out.push(chunk);
        break;
      case "VP8 ": {
        if (body.length < 10 || body[3] !== 0x9d || body[4] !== 0x01 || body[5] !== 0x2a) fail();
        if (!extended) {
          width = body.readUInt16LE(6) & 0x3fff;
          height = body.readUInt16LE(8) & 0x3fff;
        }
        images++;
        out.push(chunk);
        break;
      }
      case "VP8L": {
        if (body.length < 5 || body[0] !== 0x2f) fail();
        if (!extended) {
          const bits = body.readUInt32LE(1);
          width = (bits & 0x3fff) + 1;
          height = ((bits >>> 14) & 0x3fff) + 1;
        }
        images++;
        out.push(chunk);
        break;
      }
      default:
        // ICCP, EXIF, XMP e chunks desconhecidos: fora.
        if (isFirst) fail();
    }
  }

  if (images !== 1) fail();
  const content = Buffer.concat(out);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(content.length + 4, 4);
  header.write("WEBP", 8, "latin1");
  return { format: "webp", width, height, data: Buffer.concat([header, content]) };
}
