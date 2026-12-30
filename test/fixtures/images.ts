import { crc32, createDeflate, deflateSync } from "node:zlib";

/**
 * Imagens mínimas para os testes, geradas sem metadados, e funções que enxertam
 * metadados fictícios (localização, comentários, perfis) para conferir a limpeza.
 */

const b64 = (value: string) => Buffer.from(value, "base64");

/** JPEG baseline 8 × 6. */
export const JPEG = b64(
  "/9j/4AAQSkZJRgABAQAAAAAAAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAGAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAXEAEAAwAAAAAAAAAAAAAAAAAAAxVh/8QAFQEBAQAAAAAAAAAAAAAAAAAABQf/xAAZEQACAwEAAAAAAAAAAAAAAAAABQEWUwL/2gAMAwEAAhEDEQA/AIndy6AsNZVYcidhZ7Sf/9k=",
);

/** JPEG progressivo 8 × 6 (várias varreduras, tabelas entre elas). */
export const PROGRESSIVE_JPEG = b64(
  "/9j/4AAQSkZJRgABAQAAAAAAAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wgARCAAGAAgDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABUBAQEAAAAAAAAAAAAAAAAAAAYH/9oADAMBAAIQAxAAAAESqi7/xAAWEAADAAAAAAAAAAAAAAAAAAAAAhX/2gAIAQEAAQUCoOf/xAAXEQADAQAAAAAAAAAAAAAAAAAABBdh/9oACAEDAQE/AaM3p//EABcRAAMBAAAAAAAAAAAAAAAAAAAEF2H/2gAIAQIBAT8BlyWH/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFRABAQAAAAAAAAAAAAAAAAAAAHH/2gAIAQEAAT8hu//aAAwDAQACAAMAAAAQ/wD/xAAXEQADAQAAAAAAAAAAAAAAAAAAYZHh/9oACAEDAQE/EF1p/8QAFxEAAwEAAAAAAAAAAAAAAAAAAGGR4f/aAAgBAgEBPxBsYf/EABYQAAMAAAAAAAAAAAAAAAAAAABhkf/aAAgBAQABPxBVn//Z",
);

/** PNG 4 × 3, RGB. */
export const PNG = b64(
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAF0lEQVQI12NkaGCAA5Z6ewSH8f9/BAcAPHsDQ+46tEQAAAAASUVORK5CYII=",
);

export interface JpegOptions {
  width: number;
  height: number;
  /** 1 (cinza), 3 (cor) ou 4 (CMYK). */
  components?: 1 | 3 | 4;
  progressive?: boolean;
  /** Varreduras de refinamento depois da primeira (só no progressivo). */
  extraScans?: number;
}

/** JPEG de estrutura válida, com as dimensões pedidas e quase nenhum dado de pixel. */
export function sparseJpeg(options: JpegOptions): Buffer {
  const { width, height, components = 3, progressive = false, extraScans = 0 } = options;
  const segment = (marker: number, payload: number[]) => {
    const length = payload.length + 2;
    return Buffer.from([0xff, marker, length >> 8, length & 0xff, ...payload]);
  };
  const ids = Array.from({ length: components }, (_, index) => index + 1);
  const size = [height >> 8, height & 0xff, width >> 8, width & 0xff];
  // Uma tabela de Huffman com um código só, para DC (0x00) e AC (0x10).
  const huffman = (id: number) => segment(0xc4, [id, 1, ...new Array(15).fill(0), 0]);
  const scan = (parts: number[], from: number, to: number) =>
    Buffer.concat([
      segment(0xda, [parts.length, ...parts.flatMap((id) => [id, 0]), from, to, 0]),
      Buffer.from([0]),
    ]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    // O CMYK leva o marcador da Adobe, como nos arquivos dos editores.
    ...(components === 4 ? [segment(0xee, [...Buffer.from("Adobe"), 0, 100, 0, 0, 0, 0, 0])] : []),
    segment(0xdb, [0, ...new Array(64).fill(1)]),
    segment(progressive ? 0xc2 : 0xc0, [
      8,
      ...size,
      components,
      ...ids.flatMap((id) => [id, 0x11, 0]),
    ]),
    huffman(0x00),
    huffman(0x10),
    scan(ids, 0, progressive ? 0 : 63),
    ...Array.from({ length: extraScans }, () => scan([1], 1, 63)),
    Buffer.from([0xff, 0xd9]),
  ]);
}

/** WebP 4 × 3 com perdas (VP8). */
export const WEBP_LOSSY = b64(
  "UklGRlQAAABXRUJQVlA4IEgAAADwAgCdASoEAAMAAgA0JagCdGuAwQD9APf/uwAGBot0QAD+56/+KN/tDb/9/w7IR7//v8OyEe//8jj/5R+vucr92S9PfkeAAAA=",
);

/** WebP 4 × 3 sem perdas (VP8L). */
export const WEBP_LOSSLESS = b64(
  "UklGRjAAAABXRUJQVlA4TCMAAAAvA4AAABcgEEjUUpt8DQFJgs97Xsx//BAIBJIkl5w4ov/RAAA=",
);

/** WebP 4 × 3 estendido, com transparência (VP8X + ALPH + VP8). */
export const WEBP_ALPHA = b64(
  "UklGRmAAAABXRUJQVlA4WAoAAAAQAAAAAwAAAgAAQUxQSAoAAAABB9C/iAhERP8DVlA4IDAAAADQAQCdASoEAAMAAgA0JaACdLoB+AADsAD+8MQL/yC5YXXI1/8gP+QH/ID/+PIAAAA=",
);

export const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="4" height="3"/></svg>',
);

/** Início de um GIF 1 × 1. */
export const GIF = Buffer.from(
  "R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==",
  "base64",
);

/** Cabeçalho de um HEIC (formato padrão das fotos do iPhone). */
export const HEIC = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from("ftypheic\0\0\0\0mif1heic", "latin1"),
]);

/** Texto que aparece nos metadados fictícios e não pode sobrar depois da limpeza. */
export const SECRET_MARKERS = [
  "GPS-FICTICIO",
  "GPSLatitude",
  "cidade-ficticia",
  "comentario-secreto",
  "PERFIL-ICC",
  "DEPOIS-DO-FIM",
] as const;

// ── JPEG ────────────────────────────────────────────────────────────────────

function jpegSegment(marker: number, payload: Buffer): Buffer {
  const header = Buffer.from([0xff, marker, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

/** Bloco TIFF do EXIF, little-endian: orientação e um IFD de GPS com texto fictício. */
export function exifTiff(orientation: number): Buffer {
  const tiff = Buffer.alloc(80);
  tiff.write("II", 0, "latin1");
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  // IFD0: duas entradas.
  tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(0x0112, 10); // Orientation
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  tiff.writeUInt16LE(0x8825, 22); // GPSInfo
  tiff.writeUInt16LE(4, 24);
  tiff.writeUInt32LE(1, 26);
  tiff.writeUInt32LE(38, 30);
  tiff.writeUInt32LE(0, 34);
  // IFD de GPS: latitude em texto (fictícia), só para ser reconhecida.
  tiff.writeUInt16LE(1, 38);
  tiff.writeUInt16LE(0x0002, 40);
  tiff.writeUInt16LE(2, 42);
  tiff.writeUInt32LE(20, 44);
  tiff.writeUInt32LE(56, 48);
  tiff.writeUInt32LE(0, 52);
  tiff.write("GPS-FICTICIO-16.28S", 56, "latin1");
  return tiff;
}

/** JPEG com EXIF (orientação e GPS), XMP, IPTC, perfil ICC, comentário e dados depois do fim. */
export function jpegWithMetadata(base: Buffer = JPEG, orientation = 6): Buffer {
  const exif = jpegSegment(
    0xe1,
    Buffer.concat([Buffer.from("Exif\0\0", "latin1"), exifTiff(orientation)]),
  );
  const xmp = jpegSegment(
    0xe1,
    Buffer.from(
      'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><rdf:Description exif:GPSLatitude="16,17.16S"/></x:xmpmeta>',
      "latin1",
    ),
  );
  const iptc = jpegSegment(0xed, Buffer.from("Photoshop 3.0\0cidade-ficticia", "latin1"));
  const icc = jpegSegment(0xe2, Buffer.from("ICC_PROFILE\0\x01\x01PERFIL-ICC", "latin1"));
  const comment = jpegSegment(0xfe, Buffer.from("comentario-secreto", "latin1"));
  return Buffer.concat([
    base.subarray(0, 2),
    exif,
    xmp,
    iptc,
    icc,
    base.subarray(2, 20),
    comment,
    base.subarray(20),
    Buffer.from("DEPOIS-DO-FIM", "latin1"),
  ]);
}

// ── PNG ─────────────────────────────────────────────────────────────────────

export function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** Insere chunks logo depois do IHDR (assinatura de 8 bytes + IHDR de 25). */
export function pngWith(chunks: Buffer[], base: Buffer = PNG): Buffer {
  return Buffer.concat([base.subarray(0, 33), ...chunks, base.subarray(33)]);
}

export function pngWithMetadata(): Buffer {
  return Buffer.concat([
    pngWith([
      pngChunk("tEXt", Buffer.from("Comment\0comentario-secreto", "latin1")),
      pngChunk("eXIf", exifTiff(1)),
      pngChunk("iTXt", Buffer.from("XML:com.adobe.xmp\0\0\0\0\0GPSLatitude", "latin1")),
      pngChunk("iCCP", Buffer.from("PERFIL-ICC\0\0", "latin1")),
    ]),
    Buffer.from("DEPOIS-DO-FIM", "latin1"),
  ]);
}

/** PNG com as dimensões trocadas no IHDR (CRC refeito). */
export function pngWithSize(width: number, height: number): Buffer {
  const ihdr = Buffer.from(PNG.subarray(16, 29));
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  return Buffer.concat([PNG.subarray(0, 8), pngChunk("IHDR", ihdr), PNG.subarray(33)]);
}

const PNG_CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** As sete passagens do Adam7: coluna e linha iniciais, passo das colunas e das linhas. */
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

export interface PngOptions {
  width: number;
  height: number;
  /** 0 cinza, 2 RGB, 3 paleta, 4 cinza com alfa, 6 RGBA. */
  colorType: 0 | 2 | 3 | 4 | 6;
  depth: 1 | 2 | 4 | 8 | 16;
  interlaced: boolean;
}

function pngFile(options: PngOptions, compressed: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(options.width, 0);
  ihdr.writeUInt32BE(options.height, 4);
  ihdr[8] = options.depth;
  ihdr[9] = options.colorType;
  ihdr[12] = options.interlaced ? 1 : 0;
  const chunks = [PNG.subarray(0, 8), pngChunk("IHDR", ihdr)];
  if (options.colorType === 3) {
    const colors = Buffer.from(Array.from({ length: 2 ** options.depth * 3 }, (_, i) => i % 256));
    chunks.push(pngChunk("PLTE", colors), pngChunk("tRNS", Buffer.from([0, 128])));
  }
  // Dois blocos IDAT: os dados comprimidos podem vir divididos.
  const half = Math.floor(compressed.length / 2);
  chunks.push(
    pngChunk("IDAT", compressed.subarray(0, half)),
    pngChunk("IDAT", compressed.subarray(half)),
    pngChunk("IEND", Buffer.alloc(0)),
  );
  return Buffer.concat(chunks);
}

/** PNG completo, com um desenho que varia por pixel; `surplus` acrescenta bytes aos dados. */
export function patternPng(options: PngOptions, surplus = 0): Buffer {
  const { width, height, colorType, depth, interlaced } = options;
  const channels = PNG_CHANNELS[colorType] as number;
  const rows: Buffer[] = [];
  for (const [x0, y0, dx, dy] of interlaced ? ADAM7 : ([[0, 0, 1, 1]] as const)) {
    const columns = Math.ceil((width - x0) / dx);
    if (columns <= 0) continue;
    for (let y = y0; y < height; y += dy) {
      const row = Buffer.alloc(1 + Math.ceil((columns * channels * depth) / 8));
      for (let i = 0; i < columns * channels; i++) {
        const x = x0 + Math.floor(i / channels) * dx;
        const value = (x * 7 + y * 13 + (i % channels) * 50) % 2 ** Math.min(depth, 8);
        if (depth === 16) row.writeUInt16BE(value * 257, 1 + i * 2);
        else {
          const at = 1 + Math.floor((i * depth) / 8);
          row[at] = (row[at] as number) | (value << (8 - depth - ((i * depth) % 8)));
        }
      }
      rows.push(row);
    }
  }
  return pngFile(options, deflateSync(Buffer.concat([...rows, Buffer.alloc(surplus)])));
}

/** PNG de 64 × 64 com `megabytes` de dados, muito mais do que as dimensões declaram. */
export async function oversizedPng(megabytes: number, interlaced: boolean): Promise<Buffer> {
  const deflate = createDeflate();
  const zeros = Buffer.alloc(1024 * 1024);
  const parts: Buffer[] = [];
  const done = (async () => {
    for await (const part of deflate) parts.push(part as Buffer);
  })();
  for (let i = 0; i < megabytes; i++) {
    if (!deflate.write(zeros)) await new Promise((resolve) => deflate.once("drain", resolve));
  }
  deflate.end();
  await done;
  return pngFile(
    { width: 64, height: 64, colorType: 6, depth: 8, interlaced },
    Buffer.concat(parts),
  );
}

// ── WebP ────────────────────────────────────────────────────────────────────

export function webpChunk(type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(type, 0, "latin1");
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data, Buffer.alloc(data.length % 2)]);
}

export function riff(chunks: Buffer[]): Buffer {
  const content = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(content.length + 4, 4);
  header.write("WEBP", 8, "latin1");
  return Buffer.concat([header, content]);
}

/** VP8X de 4 × 3 com as flags dadas. */
export function vp8x(flags: number): Buffer {
  const data = Buffer.alloc(10);
  data[0] = flags;
  data.writeUIntLE(3, 4, 3);
  data.writeUIntLE(2, 7, 3);
  return webpChunk("VP8X", data);
}

/** O chunk VP8 do WebP com perdas, inteiro. */
export const VP8_CHUNK = WEBP_LOSSY.subarray(12);

export function webpWithMetadata(): Buffer {
  return riff([
    vp8x(0x20 | 0x08 | 0x04),
    webpChunk("ICCP", Buffer.from("PERFIL-ICC", "latin1")),
    VP8_CHUNK,
    webpChunk("EXIF", exifTiff(1)),
    webpChunk("XMP ", Buffer.from("<x:xmpmeta>GPSLatitude cidade-ficticia</x:xmpmeta>", "latin1")),
  ]);
}
