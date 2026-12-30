import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import jpeg from "jpeg-js";
import pngjs from "pngjs";
import {
  type ImageFormat,
  isInterlacedPng,
  jpegStructure,
  pngDataFits,
  readJpegOrientation,
} from "./images.js";
import type { MediaStorage } from "./storage.js";

/**
 * Versões reduzidas das imagens (ADR-008 §8).
 *
 * Cada variante sai da imagem original, já limpa por sanitizeImage, e é gravada
 * no armazenamento ao lado dela, com o nome `<uuid>-<variante>.<ext>`. As das
 * fotos de imóvel são geradas em segundo plano logo depois de salvas (#388);
 * qualquer variante que ainda falte é gerada na primeira vez que alguém a pede
 * (assim as fotos antigas também ganham variantes). Apagada junto com a original. Os codecs são JavaScript puro
 * (PNG e gravação de JPEG) e WebAssembly (leitura de JPEG e WebP), sem binário nativo: a geração
 * roda um arquivo por vez e recusa imagens acima de VARIANT_MAX_PIXELS.
 */

/** Como recortar ou reduzir a original. Nunca amplia. */
export type VariantSpec =
  /** Largura fixa, altura proporcional. */
  | { kind: "width"; width: number }
  /** Quadrado recortado ao centro. */
  | { kind: "square"; size: number }
  /** Altura fixa, largura proporcional (logotipo). */
  | { kind: "height"; height: number }
  /** Retângulo recortado ao centro (imagem de compartilhamento). */
  | { kind: "cover"; width: number; height: number }
  /**
   * Ícone do painel instalável (#233, ADR-021): quadrado com fundo branco e a
   * imagem inteira, sem recorte, centralizada numa caixa de `inner` × o lado.
   * Única variante que pode ampliar a original, para o logotipo pequeno.
   */
  | { kind: "icon"; size: number; inner: number };

/** Fotos do imóvel: miniaturas, cartões, carrossel, lightbox e compartilhamento. */
export const PHOTO_VARIANTS = {
  "160": { kind: "width", width: 160 },
  "480": { kind: "width", width: 480 },
  "800": { kind: "width", width: 800 },
  "1200": { kind: "width", width: 1200 },
  "1600": { kind: "width", width: 1600 },
  og: { kind: "cover", width: 1200, height: 630 },
} as const satisfies Record<string, VariantSpec>;

/**
 * Recortes para a postagem na rede social (ADR-028, #465), com 1080 px de
 * largura. Uma lista fechada de proporções, dentro do que a rede aceita, para
 * os arquivos serem apagados junto com a foto. Nenhuma fica nos limites exatos
 * (0,8 e 1,91): o arredondamento de uma foto pequena os passaria. Por isso a
 * ig45 é um pouco mais baixa que 4:5.
 */
export const SOCIAL_VARIANTS = {
  ig45: { kind: "cover", width: 1080, height: 1340 },
  ig11: { kind: "cover", width: 1080, height: 1080 },
  ig43: { kind: "cover", width: 1080, height: 810 },
  ig32: { kind: "cover", width: 1080, height: 720 },
  ig169: { kind: "cover", width: 1080, height: 608 },
  ig19: { kind: "cover", width: 1080, height: 568 },
} as const satisfies Record<string, VariantSpec>;

/** Tudo o que pode ter sido gerado de uma foto de imóvel, para apagar junto com ela. */
export const STORED_PHOTO_VARIANTS = { ...PHOTO_VARIANTS, ...SOCIAL_VARIANTS } as const;

/** Retratos (foto profissional): quadrados de 400 e 800 px. */
export const PORTRAIT_VARIANTS = {
  "400": { kind: "square", size: 400 },
  "800": { kind: "square", size: 800 },
} as const satisfies Record<string, VariantSpec>;

/**
 * Logotipo: 128 px de altura (2x os 64 px do cabeçalho) e os ícones do painel
 * instalável (#233): 180 px para o iPhone, 192 e 512 px para o manifesto e o de
 * 512 px "maskable", com o logotipo dentro da área segura (círculo de 80 %).
 */
export const LOGO_VARIANTS = {
  h128: { kind: "height", height: 128 },
  i180: { kind: "icon", size: 180, inner: 0.72 },
  i192: { kind: "icon", size: 192, inner: 0.72 },
  i512: { kind: "icon", size: 512, inner: 0.72 },
  m512: { kind: "icon", size: 512, inner: 0.56 },
} as const satisfies Record<string, VariantSpec>;

export type VariantSet = Record<string, VariantSpec>;

/** Larguras das fotos usadas em srcset, em ordem crescente. */
export const PHOTO_WIDTHS = [480, 800, 1200, 1600] as const;

/** Maior imagem que o servidor decodifica para gerar variantes (25 megapixels, ~100 MB). */
export const VARIANT_MAX_PIXELS = 25_000_000;

/** Qualidade do JPEG das variantes. */
const JPEG_QUALITY = 80;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * Formato da variante: JPEG, exceto o logotipo PNG ou WebP, que continua PNG
 * para manter a transparência, e os ícones, sempre PNG. Decidido só pelo formato da original, para a
 * página montar o endereço sem abrir o arquivo.
 */
export function variantFormat(spec: VariantSpec, source: ImageFormat): "jpeg" | "png" {
  // Ícone sempre em PNG: é o formato que o iPhone e o manifesto aceitam em toda parte.
  if (spec.kind === "icon") return "png";
  return spec.kind === "height" && source !== "jpeg" ? "png" : "jpeg";
}

const EXTENSION = { jpeg: "jpg", png: "png" } as const;

/** Chave da variante no armazenamento (e no endereço público). */
export function variantKey(
  originalKey: string,
  name: string,
  spec: VariantSpec,
  source: ImageFormat,
): string {
  const uuid = originalKey.slice(0, originalKey.indexOf("."));
  return `${uuid}-${name}.${EXTENSION[variantFormat(spec, source)]}`;
}

/** Padrão de chave de variante de um conjunto, para o schema das rotas. */
export function variantKeyPattern(set: VariantSet): string {
  const names = Object.keys(set).join("|");
  return `^${UUID}-(${names})\\.(jpg|png)$`;
}

/** UUID e nome da variante de uma chave, ou null se não for variante do conjunto. */
export function parseVariantKey(
  key: string,
  set: VariantSet,
): { uuid: string; name: string } | null {
  const match = new RegExp(variantKeyPattern(set)).exec(key);
  if (!match?.[1]) return null;
  return { uuid: key.slice(0, 36), name: match[1] };
}

/** Chaves possíveis da original de uma variante (o formato da original não está no nome). */
export function originalKeyCandidates(uuid: string): string[] {
  return ["jpg", "png", "webp"].map((extension) => `${uuid}.${extension}`);
}

/**
 * Todas as chaves de variante possíveis de uma original, nos dois formatos de
 * saída: apagar não depende de saber o formato da original.
 */
export function variantKeys(originalKey: string, set: VariantSet): string[] {
  const uuid = originalKey.slice(0, originalKey.indexOf("."));
  return Object.keys(set).flatMap((name) => [`${uuid}-${name}.jpg`, `${uuid}-${name}.png`]);
}

/** Apaga a original e todas as variantes possíveis (chave inexistente não é erro). */
export async function deleteWithVariants(
  storage: MediaStorage,
  originalKey: string,
  set: VariantSet,
): Promise<void> {
  await storage.delete(originalKey);
  for (const key of variantKeys(originalKey, set)) await storage.delete(key);
}

/** Dimensões de saída de uma variante para uma original de largura × altura (já orientada). */
export function variantSize(
  spec: VariantSpec,
  width: number,
  height: number,
): { width: number; height: number } {
  switch (spec.kind) {
    case "width": {
      const w = Math.min(spec.width, width);
      return { width: w, height: Math.max(1, Math.round((height * w) / width)) };
    }
    case "height": {
      const h = Math.min(spec.height, height);
      return { width: Math.max(1, Math.round((width * h) / height)), height: h };
    }
    case "square": {
      const side = Math.min(spec.size, width, height);
      return { width: side, height: side };
    }
    case "icon":
      return { width: spec.size, height: spec.size };
    case "cover": {
      // Mantém a proporção pedida; reduz se a original for menor.
      const scale = Math.min(1, width / spec.width, height / spec.height);
      return {
        width: Math.max(1, Math.round(spec.width * scale)),
        height: Math.max(1, Math.round(spec.height * scale)),
      };
    }
  }
}

/** Versão reduzida de uma foto, como o feed do marketplace a declara (#387). */
export interface ReducedPhotoVariant {
  /** Chave da variante no armazenamento, igual ao nome do arquivo em /fotos. */
  key: string;
  width: number;
  height: number;
}

/**
 * Versões de foto redimensionadas pela largura que a original realmente gera,
 * em ordem crescente de largura (#387). Ficam de fora:
 * - os recortes (`og`), que não são a foto inteira;
 * - as larguras iguais ou maiores que a da original, porque a geração não
 *   amplia e a variante seria a original reduzida a nada (ou repetida);
 * - todas, quando a original passa de VARIANT_MAX_PIXELS: a geração recusa e a
 *   rota entrega a original no endereço da variante.
 *
 * As dimensões saem de variantSize, a mesma conta de transform, para o
 * declarado ser igual ao gerado. A variante pela largura é sempre JPEG,
 * qualquer que seja o formato da original (variantFormat), por isso a chave
 * não depende dele.
 */
export function reducedPhotoVariants(photo: {
  storageKey: string;
  width: number;
  height: number;
}): ReducedPhotoVariant[] {
  if (photo.width * photo.height > VARIANT_MAX_PIXELS) return [];
  const variants: ReducedPhotoVariant[] = [];
  for (const [name, spec] of Object.entries(PHOTO_VARIANTS)) {
    if (spec.kind !== "width" || spec.width >= photo.width) continue;
    const size = variantSize(spec, photo.width, photo.height);
    variants.push({ key: variantKey(photo.storageKey, name, spec, "jpeg"), ...size });
  }
  return variants.sort((a, b) => a.width - b.width);
}

// ─────────────────────────────────────────────────────────────────────────────
// Pixels
// ─────────────────────────────────────────────────────────────────────────────

/** Imagem RGBA, 4 bytes por pixel. */
export interface Bitmap {
  width: number;
  height: number;
  data: Uint8Array;
}

export class VariantError extends Error {}

/** Pixels decodificados por um módulo WebAssembly (o ImageData dele). */
interface DecodedImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
type WasmDecoder = (data: ArrayBuffer) => Promise<DecodedImage>;

/** API dos módulos @jsquash/<formato>/decode.js usada aqui (as tipagens deles dependem do DOM). */
interface DecoderModule {
  init(module: unknown, options?: { printErr(text: string): void }): Promise<void>;
  default: WasmDecoder;
}

/** WebAssembly do Node (a tipagem do projeto não inclui o DOM). */
const wasm = (
  globalThis as unknown as { WebAssembly: { compile(bytes: Uint8Array): Promise<unknown> } }
).WebAssembly;

/** Inicia um decodificador; os avisos dele sobre o arquivo não vão para o log. */
async function startDecoder(module: DecoderModule, file: string): Promise<WasmDecoder> {
  const path = createRequire(import.meta.url).resolve(file);
  await module.init(await wasm.compile(readFileSync(path)), { printErr: () => undefined });
  return module.default;
}

/**
 * Decodificadores em WebAssembly, carregados só quando o primeiro arquivo do
 * formato aparece. A mesma instância serve a todas as leituras: criar uma por
 * leitura acumularia memória até a próxima coleta.
 */
const DECODERS = {
  jpeg: async () =>
    startDecoder(
      (await import("@jsquash/jpeg/decode.js")) as unknown as DecoderModule,
      "@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm",
    ),
  webp: async () =>
    startDecoder(
      (await import("@jsquash/webp/decode.js")) as unknown as DecoderModule,
      "@jsquash/webp/codec/dec/webp_dec.wasm",
    ),
};
const decoders: Partial<Record<keyof typeof DECODERS, Promise<WasmDecoder>>> = {};

async function decodeWasm(data: Buffer, format: keyof typeof DECODERS): Promise<Bitmap> {
  decoders[format] ??= DECODERS[format]();
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  try {
    const image = await (await decoders[format])(copy.buffer);
    return {
      width: image.width,
      height: image.height,
      data: new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength),
    };
  } catch (error) {
    // Um erro pode encerrar o módulo: a próxima leitura começa com outro.
    delete decoders[format];
    throw error;
  }
}

/** Varreduras de um JPEG: cada uma percorre a imagem inteira. Um progressivo comum tem cerca de dez. */
const MAX_JPEG_SCANS = 100;

/** Memória do jpeg-js, que só lê CMYK: pela conta dele, menos da metade do que o processo usa. */
const CMYK_MEMORY_MB = 160;

async function decodeJpeg(data: Buffer): Promise<Bitmap> {
  const structure = jpegStructure(data);
  if (!structure) throw new VariantError("JPEG de estrutura inválida");
  if (structure.scans > MAX_JPEG_SCANS) throw new VariantError("JPEG com varreduras demais");
  if (structure.components !== 4) return decodeWasm(data, "jpeg");
  const image = jpeg.decode(data, {
    useTArray: true,
    formatAsRGBA: true,
    maxResolutionInMP: VARIANT_MAX_PIXELS / 1_000_000,
    maxMemoryUsageInMB: CMYK_MEMORY_MB,
  });
  return { width: image.width, height: image.height, data: image.data };
}

async function decode(data: Buffer, format: ImageFormat): Promise<Bitmap> {
  if (format === "jpeg") {
    return applyOrientation(await decodeJpeg(data), readJpegOrientation(data));
  }
  if (format === "png") {
    // Conferido de novo aqui: a original pode ter sido gravada antes da regra do envio.
    if (isInterlacedPng(data) && !(await pngDataFits(data))) {
      throw new VariantError("os dados do PNG passam do tamanho declarado");
    }
    const image = pngjs.PNG.sync.read(data);
    return { width: image.width, height: image.height, data: image.data };
  }
  return decodeWasm(data, "webp");
}

/** Gira ou espelha os pixels conforme a orientação EXIF (1 a 8). */
export function applyOrientation(image: Bitmap, orientation: number): Bitmap {
  if (orientation <= 1 || orientation > 8) return image;
  const { width: w, height: h, data } = image;
  const swap = orientation >= 5;
  const outW = swap ? h : w;
  const outH = swap ? w : h;
  const out = new Uint8Array(outW * outH * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let nx: number;
      let ny: number;
      switch (orientation) {
        case 2:
          nx = w - 1 - x;
          ny = y;
          break;
        case 3:
          nx = w - 1 - x;
          ny = h - 1 - y;
          break;
        case 4:
          nx = x;
          ny = h - 1 - y;
          break;
        case 5:
          nx = y;
          ny = x;
          break;
        case 6:
          nx = h - 1 - y;
          ny = x;
          break;
        case 7:
          nx = h - 1 - y;
          ny = w - 1 - x;
          break;
        default:
          nx = y;
          ny = w - 1 - x;
          break;
      }
      const from = (y * w + x) * 4;
      const to = (ny * outW + nx) * 4;
      out[to] = data[from] as number;
      out[to + 1] = data[from + 1] as number;
      out[to + 2] = data[from + 2] as number;
      out[to + 3] = data[from + 3] as number;
    }
  }
  return { width: outW, height: outH, data: out };
}

/** Recorta um retângulo. */
function crop(image: Bitmap, left: number, top: number, width: number, height: number): Bitmap {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const start = ((top + y) * image.width + left) * 4;
    out.set(image.data.subarray(start, start + width * 4), y * width * 4);
  }
  return { width, height, data: out };
}

/**
 * Reduz pela média das áreas (cada pixel de saída é a média ponderada dos
 * pixels de origem que ele cobre), com as cores pré-multiplicadas pelo alfa.
 * Boa qualidade para redução, sem serrilhado.
 */
export function resize(image: Bitmap, width: number, height: number): Bitmap {
  if (width === image.width && height === image.height) return image;
  const horizontal = resampleAxis(image.data, image.width, image.height, width, true);
  const data = resampleAxis(horizontal, width, image.height, height, false);
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < out.length; i += 4) {
    const alpha = data[i + 3] as number;
    const factor = alpha > 0 ? 255 / alpha : 0;
    out[i] = Math.round((data[i] as number) * factor);
    out[i + 1] = Math.round((data[i + 1] as number) * factor);
    out[i + 2] = Math.round((data[i + 2] as number) * factor);
    out[i + 3] = Math.round(alpha);
  }
  return { width, height, data: out };
}

/**
 * Reamostra um eixo. Na primeira passada (horizontal) a entrada são bytes RGBA
 * e as cores são pré-multiplicadas; a saída é Float32 pré-multiplicada.
 */
function resampleAxis(
  source: Uint8Array | Float32Array,
  width: number,
  height: number,
  size: number,
  horizontal: boolean,
): Float32Array {
  const inLength = horizontal ? width : height;
  const lines = horizontal ? height : width;
  const outW = horizontal ? size : width;
  const out = new Float32Array(outW * (horizontal ? height : size) * 4);
  const scale = inLength / size;
  const premultiply = source instanceof Uint8Array;
  // Pesos de cada pixel de saída, calculados uma vez por eixo.
  const starts = new Int32Array(size);
  const weights: Float32Array[] = [];
  for (let o = 0; o < size; o++) {
    const from = o * scale;
    const to = Math.min(inLength, from + scale);
    const first = Math.floor(from);
    const last = Math.min(inLength - 1, Math.ceil(to) - 1);
    const w = new Float32Array(last - first + 1);
    for (let i = first; i <= last; i++) {
      w[i - first] = (Math.min(i + 1, to) - Math.max(i, from)) / scale;
    }
    starts[o] = first;
    weights.push(w);
  }
  for (let line = 0; line < lines; line++) {
    for (let o = 0; o < size; o++) {
      const w = weights[o] as Float32Array;
      const first = starts[o] as number;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < w.length; k++) {
        const i = first + k;
        const index = (horizontal ? line * width + i : i * width + line) * 4;
        const weight = w[k] as number;
        const alpha = source[index + 3] as number;
        const m = premultiply ? alpha / 255 : 1;
        r += (source[index] as number) * m * weight;
        g += (source[index + 1] as number) * m * weight;
        b += (source[index + 2] as number) * m * weight;
        a += alpha * weight;
      }
      const target = (horizontal ? line * outW + o : o * outW + line) * 4;
      out[target] = r;
      out[target + 1] = g;
      out[target + 2] = b;
      out[target + 3] = a;
    }
  }
  return out;
}

/** Aplica o fundo branco onde houver transparência (o JPEG não tem alfa). */
function flatten(image: Bitmap): Bitmap {
  const data = new Uint8Array(image.data);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = (data[i + 3] as number) / 255;
    if (alpha === 1) continue;
    data[i] = Math.round((data[i] as number) * alpha + 255 * (1 - alpha));
    data[i + 1] = Math.round((data[i + 1] as number) * alpha + 255 * (1 - alpha));
    data[i + 2] = Math.round((data[i + 2] as number) * alpha + 255 * (1 - alpha));
    data[i + 3] = 255;
  }
  return { ...image, data };
}

/** Desenha `over` sobre `base` na posição (left, top), com a transparência de `over`. */
export function composite(base: Bitmap, over: Bitmap, left: number, top: number): Bitmap {
  const data = new Uint8Array(base.data);
  for (let y = 0; y < over.height; y++) {
    const by = top + y;
    if (by < 0 || by >= base.height) continue;
    for (let x = 0; x < over.width; x++) {
      const bx = left + x;
      if (bx < 0 || bx >= base.width) continue;
      const from = (y * over.width + x) * 4;
      const to = (by * base.width + bx) * 4;
      const alpha = (over.data[from + 3] as number) / 255;
      if (alpha === 0) continue;
      const below = (data[to + 3] as number) / 255;
      const out = alpha + below * (1 - alpha);
      for (let c = 0; c < 3; c++) {
        const mixed =
          ((over.data[from + c] as number) * alpha +
            (data[to + c] as number) * below * (1 - alpha)) /
          out;
        data[to + c] = Math.round(mixed);
      }
      data[to + 3] = Math.round(out * 255);
    }
  }
  return { ...base, data };
}

/** Quadrado de uma cor só, opaco. */
export function solid(size: number, [r, g, b]: readonly [number, number, number]): Bitmap {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { width: size, height: size, data };
}

/** Ícone: a imagem inteira, centralizada sobre o branco (o iPhone pinta de preto o transparente). */
function iconOf(image: Bitmap, spec: { size: number; inner: number }): Bitmap {
  const box = Math.max(1, Math.round(spec.size * spec.inner));
  const scale = Math.min(box / image.width, box / image.height);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const logo = resize(image, width, height);
  return composite(
    solid(spec.size, [255, 255, 255]),
    logo,
    Math.floor((spec.size - width) / 2),
    Math.floor((spec.size - height) / 2),
  );
}

/** Bitmap em PNG, sem metadados. */
export function encodePng(image: Bitmap): Buffer {
  const png = new pngjs.PNG({ width: image.width, height: image.height });
  png.data = Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  return pngjs.PNG.sync.write(png);
}

/** Recorte (quando houver) e redução de uma imagem já orientada. */
export function transform(image: Bitmap, spec: VariantSpec): Bitmap {
  if (spec.kind === "icon") return iconOf(image, spec);
  const size = variantSize(spec, image.width, image.height);
  if (spec.kind === "square" || spec.kind === "cover") {
    // Maior retângulo central com a proporção da saída.
    const ratio = size.width / size.height;
    const cropW = Math.min(image.width, Math.round(image.height * ratio));
    const cropH = Math.min(image.height, Math.round(image.width / ratio));
    const left = Math.floor((image.width - cropW) / 2);
    const top = Math.floor((image.height - cropH) / 2);
    return resize(crop(image, left, top, cropW, cropH), size.width, size.height);
  }
  return resize(image, size.width, size.height);
}

export interface RenderedVariant {
  format: "jpeg" | "png";
  width: number;
  height: number;
  /** Arquivo novo, sem nenhum metadado (só os pixels). */
  data: Buffer;
}

/** Gera a variante de uma original já limpa por sanitizeImage. */
export async function renderVariant(
  original: Buffer,
  source: ImageFormat,
  spec: VariantSpec,
): Promise<RenderedVariant> {
  let image: Bitmap;
  try {
    image = await decode(original, source);
  } catch (error) {
    if (error instanceof VariantError) throw error;
    throw new VariantError(`não foi possível ler a imagem: ${(error as Error).message}`);
  }
  if (image.width * image.height > VARIANT_MAX_PIXELS) {
    throw new VariantError("imagem grande demais para gerar variantes");
  }
  const result = transform(image, spec);
  const format = variantFormat(spec, source);
  if (format === "png") {
    return { format, width: result.width, height: result.height, data: encodePng(result) };
  }
  const flat = flatten(result);
  const encoded = jpeg.encode(
    { width: flat.width, height: flat.height, data: Buffer.from(flat.data) },
    JPEG_QUALITY,
  );
  return { format, width: flat.width, height: flat.height, data: encoded.data };
}

// Uma geração por vez: decodificar consome memória, e a hospedagem é compartilhada.
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/** Gerações em andamento por chave da variante: quem chega no meio espera a mesma. */
const inFlight = new Map<string, Promise<{ format: "jpeg" | "png"; data: Buffer } | null>>();

/**
 * Originais que não puderam ser lidas (VariantError), por armazenamento: não são
 * lidas de novo a cada pedido. A chave é única e o arquivo dela não muda, então a
 * recusa vale enquanto o processo estiver no ar.
 */
const refused = new WeakMap<MediaStorage, Set<string>>();

/**
 * Conteúdo da variante: do armazenamento, ou gerada agora a partir da original
 * e gravada para as próximas vezes. Devolve null se a original não existir.
 * Chamada pela rota no primeiro pedido e pela geração em segundo plano depois
 * do upload (pregenerate.ts, #388): um pedido que chega enquanto a mesma
 * variante é gerada espera essa geração, e o arquivo nunca é gerado duas vezes.
 */
export async function ensureVariant(
  storage: MediaStorage,
  original: { key: string; format: ImageFormat; width: number; height: number },
  name: string,
  spec: VariantSpec,
): Promise<{ format: "jpeg" | "png"; data: Buffer } | null> {
  const key = variantKey(original.key, name, spec, original.format);
  const format = variantFormat(spec, original.format);
  const pending = inFlight.get(key);
  if (pending) return pending;
  const stored = await storage.get(key);
  if (stored) return { format, data: stored };
  // Confere o tamanho pelo banco antes de ler o arquivo: nada é decodificado à toa.
  if (original.width * original.height > VARIANT_MAX_PIXELS) {
    throw new VariantError("imagem grande demais para gerar variantes");
  }
  const refuseKnown = () => {
    if (refused.get(storage)?.has(original.key)) {
      throw new VariantError("imagem já recusada numa leitura anterior");
    }
  };
  refuseKnown();
  // Outra chamada pode ter começado enquanto esta lia o armazenamento.
  const started = inFlight.get(key);
  if (started) return started;
  const originalKey = original.key;
  const source = original.format;
  const run = serialized(async () => {
    // Outra versão da mesma imagem pode ter sido recusada enquanto esta esperava.
    refuseKnown();
    // Outra geração pode ter gravado a mesma variante enquanto esta esperava.
    const again = await storage.get(key);
    if (again) return { format, data: again };
    const original = await storage.get(originalKey);
    if (!original) return null;
    let variant: RenderedVariant;
    try {
      variant = await renderVariant(original, source, spec);
    } catch (error) {
      if (error instanceof VariantError) {
        refused.set(storage, (refused.get(storage) ?? new Set()).add(originalKey));
      }
      throw error;
    }
    await storage.put(key, variant.data);
    // A foto pode ter sido excluída ou trocada durante a geração: sem a
    // original, a variante sairia órfã no armazenamento.
    if (!(await storage.has(originalKey))) {
      await storage.delete(key);
      return null;
    }
    return { format, data: variant.data };
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}
