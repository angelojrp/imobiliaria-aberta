import { describe, expect, it } from "vitest";
import { exifOrientation, type SanitizeResult, sanitizeImage } from "../src/media/images.js";
import {
  exifTiff,
  GIF,
  HEIC,
  JPEG,
  jpegWithMetadata,
  PNG,
  type PngOptions,
  PROGRESSIVE_JPEG,
  patternPng,
  pngChunk,
  pngWith,
  pngWithMetadata,
  pngWithSize,
  riff,
  SECRET_MARKERS,
  SVG,
  VP8_CHUNK,
  vp8x,
  WEBP_ALPHA,
  WEBP_LOSSLESS,
  WEBP_LOSSY,
  webpChunk,
  webpWithMetadata,
} from "./fixtures/images.js";

function accepted(result: SanitizeResult) {
  if (!result.ok) throw new Error(`recusada: ${result.reason}`);
  return result;
}

function expectClean(data: Buffer) {
  const text = data.toString("latin1");
  for (const marker of SECRET_MARKERS) expect(text).not.toContain(marker);
}

/** Marcadores JPEG na ordem em que aparecem, até o início da primeira varredura. */
function jpegMarkers(data: Buffer): number[] {
  const markers: number[] = [];
  let pos = 2;
  while (pos < data.length) {
    const marker = data.readUInt8(pos + 1);
    markers.push(marker);
    if (marker === 0xda) break;
    pos += 2 + data.readUInt16BE(pos + 2);
  }
  return markers;
}

describe("conferência e limpeza das fotos", () => {
  it("aceita JPEG, PNG e WebP e lê as dimensões", async () => {
    expect(accepted(await sanitizeImage(JPEG))).toMatchObject({
      format: "jpeg",
      width: 8,
      height: 6,
    });
    expect(accepted(await sanitizeImage(PROGRESSIVE_JPEG))).toMatchObject({ width: 8, height: 6 });
    expect(accepted(await sanitizeImage(PNG))).toMatchObject({
      format: "png",
      width: 4,
      height: 3,
    });
    for (const webp of [WEBP_LOSSY, WEBP_LOSSLESS, WEBP_ALPHA]) {
      expect(accepted(await sanitizeImage(webp))).toMatchObject({
        format: "webp",
        width: 4,
        height: 3,
      });
    }
  });

  it("devolve o mesmo arquivo quando não há metadados a remover", async () => {
    expect(accepted(await sanitizeImage(PNG)).data.equals(PNG)).toBe(true);
    expect(accepted(await sanitizeImage(WEBP_LOSSY)).data.equals(WEBP_LOSSY)).toBe(true);
    expect(accepted(await sanitizeImage(WEBP_ALPHA)).data.equals(WEBP_ALPHA)).toBe(true);
    // O JPEG perde só o cabeçalho JFIF (APP0), dispensável para exibir.
    const jpeg = accepted(await sanitizeImage(PROGRESSIVE_JPEG)).data;
    expect(jpeg.subarray(2).equals(PROGRESSIVE_JPEG.subarray(20))).toBe(true);
  });

  it("remove do JPEG EXIF com GPS, XMP, IPTC, ICC, comentário e dados depois do fim", async () => {
    const original = jpegWithMetadata(JPEG, 1);
    expect(original.toString("latin1")).toContain("GPS-FICTICIO");
    const result = accepted(await sanitizeImage(original));
    expectClean(result.data);
    // Só tabelas, quadro e varredura: nenhum APPn.
    expect(jpegMarkers(result.data).filter((marker) => marker >= 0xe0 && marker <= 0xef)).toEqual(
      [],
    );
    expect(result.data.subarray(-2).equals(Buffer.from([0xff, 0xd9]))).toBe(true);
    // Limpar de novo não muda nada.
    expect(accepted(await sanitizeImage(result.data)).data.equals(result.data)).toBe(true);
  });

  it("mantém só a orientação da câmera, num EXIF mínimo, e troca largura e altura", async () => {
    const result = accepted(await sanitizeImage(jpegWithMetadata(PROGRESSIVE_JPEG, 6)));
    expectClean(result.data);
    expect(result).toMatchObject({ width: 6, height: 8 });
    const markers = jpegMarkers(result.data);
    expect(markers[0]).toBe(0xe1);
    expect(markers.filter((marker) => marker === 0xe1)).toHaveLength(1);
    const app1Length = result.data.readUInt16BE(4);
    expect(app1Length).toBe(34);
    const tiff = result.data.subarray(12, 4 + app1Length);
    expect(exifOrientation(tiff)).toBe(6);
  });

  it("lê a orientação em EXIF little-endian e ignora valores inválidos", async () => {
    expect(exifOrientation(exifTiff(8))).toBe(8);
    expect(exifOrientation(exifTiff(42))).toBe(1);
    expect(exifOrientation(Buffer.from("lixo"))).toBe(1);
  });

  it("remove do PNG texto, EXIF, XMP, ICC e dados depois do fim", async () => {
    const result = accepted(await sanitizeImage(pngWithMetadata()));
    expectClean(result.data);
    expect(result.data.equals(PNG)).toBe(true);
  });

  it("remove do WebP ICC, EXIF e XMP e limpa as flags do VP8X", async () => {
    const result = accepted(await sanitizeImage(webpWithMetadata()));
    expectClean(result.data);
    expect(result).toMatchObject({ width: 4, height: 3 });
    expect(result.data.toString("latin1", 12, 16)).toBe("VP8X");
    expect(result.data[20]).toBe(0);
    expect(result.data.readUInt32LE(4)).toBe(result.data.length - 8);
    expect(result.data.subarray(30).equals(VP8_CHUNK)).toBe(true);
  });

  it("recusa SVG, GIF, HEIC e texto qualquer, seja qual for o nome", async () => {
    for (const data of [SVG, GIF, HEIC, Buffer.from("não é imagem"), Buffer.alloc(0)]) {
      expect(await sanitizeImage(data)).toEqual({ ok: false, reason: "unsupported" });
    }
    // SVG disfarçado com assinatura de outro formato no meio também não passa.
    expect(await sanitizeImage(Buffer.concat([SVG, JPEG]))).toEqual({
      ok: false,
      reason: "unsupported",
    });
  });

  it("recusa arquivos truncados ou corrompidos", async () => {
    expect(await sanitizeImage(JPEG.subarray(0, 100))).toEqual({ ok: false, reason: "invalid" });
    expect(await sanitizeImage(JPEG.subarray(0, JPEG.length - 2))).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(await sanitizeImage(PNG.subarray(0, 40))).toEqual({ ok: false, reason: "invalid" });
    const badCrc = Buffer.from(PNG);
    badCrc[30] = (badCrc[30] ?? 0) ^ 0xff;
    expect(await sanitizeImage(badCrc)).toEqual({ ok: false, reason: "invalid" });
    expect(await sanitizeImage(WEBP_LOSSY.subarray(0, 40))).toEqual({
      ok: false,
      reason: "invalid",
    });
    // JPEG só com cabeçalho, sem quadro nem varredura.
    expect(await sanitizeImage(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toEqual({
      ok: false,
      reason: "invalid",
    });
    // WebP sem imagem.
    expect(await sanitizeImage(riff([vp8x(0)]))).toEqual({ ok: false, reason: "invalid" });
  });

  it("recusa PNG e WebP animados", async () => {
    const apng = pngWith([pngChunk("acTL", Buffer.alloc(8))]);
    expect(await sanitizeImage(apng)).toEqual({ ok: false, reason: "animated" });
    expect(await sanitizeImage(riff([vp8x(0x02), VP8_CHUNK]))).toEqual({
      ok: false,
      reason: "animated",
    });
    expect(
      await sanitizeImage(riff([vp8x(0), webpChunk("ANIM", Buffer.alloc(6)), VP8_CHUNK])),
    ).toEqual({
      ok: false,
      reason: "animated",
    });
  });

  it("recusa imagens grandes demais", async () => {
    expect(await sanitizeImage(pngWithSize(10_001, 10))).toEqual({
      ok: false,
      reason: "dimensions",
    });
    expect(await sanitizeImage(pngWithSize(8_000, 7_000))).toEqual({
      ok: false,
      reason: "dimensions",
    });
    expect(await sanitizeImage(pngWithSize(0, 10))).toEqual({ ok: false, reason: "invalid" });
  });

  const FORMATS: Pick<PngOptions, "colorType" | "depth">[] = [
    { colorType: 0, depth: 1 },
    { colorType: 0, depth: 16 },
    { colorType: 2, depth: 8 },
    { colorType: 3, depth: 4 },
    { colorType: 4, depth: 8 },
    { colorType: 6, depth: 8 },
    { colorType: 6, depth: 16 },
  ];
  // Larguras e alturas pequenas deixam passagens do entrelaçado vazias.
  const SIZES = [
    [1, 1],
    [3, 5],
    [5, 2],
    [33, 21],
  ] as const;

  it("aceita PNG comum e entrelaçado em todos os tipos de cor, sem mudar o arquivo", async () => {
    for (const format of FORMATS) {
      for (const [width, height] of SIZES) {
        for (const interlaced of [false, true]) {
          const png = patternPng({ width, height, interlaced, ...format });
          const result = accepted(await sanitizeImage(png));
          expect(result).toMatchObject({ format: "png", width, height });
          expect(result.data.equals(png)).toBe(true);
        }
      }
    }
  });

  it("recusa PNG com mais dados do que o cabeçalho declara", async () => {
    for (const format of FORMATS) {
      for (const [width, height] of SIZES) {
        for (const interlaced of [false, true]) {
          const png = patternPng({ width, height, interlaced, ...format }, 1);
          expect(await sanitizeImage(png)).toEqual({ ok: false, reason: "invalid" });
        }
      }
    }
  });

  it("recusa PNG com tipo de cor, profundidade ou entrelaçamento desconhecido", async () => {
    for (const [at, value] of [
      [8, 3],
      [9, 5],
      [12, 2],
    ] as const) {
      const ihdr = Buffer.from(PNG.subarray(16, 29));
      ihdr[at] = value;
      const png = Buffer.concat([PNG.subarray(0, 8), pngChunk("IHDR", ihdr), PNG.subarray(33)]);
      expect(await sanitizeImage(png)).toEqual({ ok: false, reason: "invalid" });
    }
  });
});
