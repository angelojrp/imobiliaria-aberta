import jpeg from "jpeg-js";
import pngjs from "pngjs";
import { describe, expect, it } from "vitest";
import { sanitizeImage } from "../src/media/images.js";
import type { MediaStorage } from "../src/media/storage.js";
import {
  applyOrientation,
  type Bitmap,
  deleteWithVariants,
  ensureVariant,
  LOGO_VARIANTS,
  PHOTO_VARIANTS,
  PORTRAIT_VARIANTS,
  parseVariantKey,
  renderVariant,
  resize,
  VARIANT_MAX_PIXELS,
  VariantError,
  variantKey,
  variantSize,
} from "../src/media/variants.js";
import { gradientJpeg, solidPng } from "./fixtures/bitmaps.js";
import { jpegWithMetadata, SECRET_MARKERS, WEBP_ALPHA, WEBP_LOSSY } from "./fixtures/images.js";

const KEY = "0b7c6f4e-1a2b-4c3d-8e9f-0123456789ab.jpg";

class MemoryStorage implements MediaStorage {
  readonly files = new Map<string, Buffer>();
  async put(key: string, data: Buffer) {
    this.files.set(key, data);
  }
  async get(key: string) {
    return this.files.get(key) ?? null;
  }
  async delete(key: string) {
    this.files.delete(key);
  }
  async keys() {
    return [...this.files.keys()];
  }
}

function sanitized(data: Buffer) {
  const result = sanitizeImage(data);
  if (!result.ok) throw new Error(result.reason);
  return result;
}

describe("versões reduzidas", () => {
  it("calcula o tamanho sem ampliar", () => {
    expect(variantSize({ kind: "width", width: 480 }, 1000, 750)).toEqual({
      width: 480,
      height: 360,
    });
    expect(variantSize({ kind: "width", width: 1600 }, 1000, 750)).toEqual({
      width: 1000,
      height: 750,
    });
    expect(variantSize({ kind: "square", size: 400 }, 300, 500)).toEqual({
      width: 300,
      height: 300,
    });
    expect(variantSize({ kind: "height", height: 128 }, 1024, 512)).toEqual({
      width: 256,
      height: 128,
    });
    expect(variantSize({ kind: "cover", width: 1200, height: 630 }, 2000, 1500)).toEqual({
      width: 1200,
      height: 630,
    });
  });

  it("monta e reconhece as chaves das variantes", () => {
    expect(variantKey(KEY, "480", PHOTO_VARIANTS["480"], "jpeg")).toBe(
      "0b7c6f4e-1a2b-4c3d-8e9f-0123456789ab-480.jpg",
    );
    expect(variantKey(KEY, "h128", LOGO_VARIANTS.h128, "png")).toMatch(/-h128\.png$/);
    expect(variantKey(KEY, "h128", LOGO_VARIANTS.h128, "jpeg")).toMatch(/-h128\.jpg$/);
    expect(variantKey(KEY, "400", PORTRAIT_VARIANTS["400"], "png")).toMatch(/-400\.jpg$/);
    expect(parseVariantKey("0b7c6f4e-1a2b-4c3d-8e9f-0123456789ab-og.jpg", PHOTO_VARIANTS)).toEqual({
      uuid: "0b7c6f4e-1a2b-4c3d-8e9f-0123456789ab",
      name: "og",
    });
    expect(
      parseVariantKey("0b7c6f4e-1a2b-4c3d-8e9f-0123456789ab-h128.png", PHOTO_VARIANTS),
    ).toBeNull();
    expect(
      parseVariantKey("../0b7c6f4e-1a2b-4c3d-8e9f-0123456789ab-480.jpg", PHOTO_VARIANTS),
    ).toBeNull();
  });

  it("reduz pela média sem mudar uma cor lisa", () => {
    const source: Bitmap = { width: 10, height: 10, data: new Uint8Array(400).fill(200) };
    const out = resize(source, 3, 3);
    expect(out.width).toBe(3);
    expect([...out.data]).toEqual(new Array(36).fill(200));
  });

  it("gira os pixels conforme a orientação", () => {
    // 2 × 1: vermelho, azul.
    const source: Bitmap = {
      width: 2,
      height: 1,
      data: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]),
    };
    const rotated = applyOrientation(source, 6);
    expect([rotated.width, rotated.height]).toEqual([1, 2]);
    expect([...rotated.data.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
    expect([...rotated.data.subarray(4, 8)]).toEqual([0, 0, 255, 255]);
    expect(applyOrientation(source, 1)).toBe(source);
  });

  it("gera JPEG em pé e sem metadados a partir de uma foto com EXIF e GPS", async () => {
    const original = sanitized(jpegWithMetadata(gradientJpeg(400, 300), 6));
    expect([original.width, original.height]).toEqual([300, 400]);
    const variant = await renderVariant(original.data, "jpeg", PHOTO_VARIANTS["160"]);
    expect(variant.format).toBe("jpeg");
    expect([variant.width, variant.height]).toEqual([160, 213]);
    const text = variant.data.toString("latin1");
    for (const marker of SECRET_MARKERS) expect(text).not.toContain(marker);
    expect(text).not.toContain("Exif");
    const decoded = jpeg.decode(variant.data);
    expect([decoded.width, decoded.height]).toEqual([160, 213]);
  });

  it("mantém a transparência do logotipo em PNG e recorta o retrato em quadrado", async () => {
    const logo = await renderVariant(
      solidPng(512, 256, [10, 20, 30, 0]),
      "png",
      LOGO_VARIANTS.h128,
    );
    expect(logo.format).toBe("png");
    const decoded = pngjs.PNG.sync.read(logo.data);
    expect([decoded.width, decoded.height]).toEqual([256, 128]);
    expect(decoded.data[3]).toBe(0);

    const portrait = await renderVariant(
      solidPng(600, 900, [10, 20, 30, 255]),
      "png",
      PORTRAIT_VARIANTS["400"],
    );
    expect(portrait.format).toBe("jpeg");
    expect([portrait.width, portrait.height]).toEqual([400, 400]);
  });

  it("lê WebP com e sem transparência", async () => {
    const lossy = await renderVariant(WEBP_LOSSY, "webp", PHOTO_VARIANTS["480"]);
    expect(lossy.format).toBe("jpeg");
    const alpha = await renderVariant(WEBP_ALPHA, "webp", LOGO_VARIANTS.h128);
    expect(alpha.format).toBe("png");
  });

  it("gera uma vez, grava e depois lê do armazenamento", async () => {
    const storage = new MemoryStorage();
    const original = sanitized(gradientJpeg(900, 600));
    await storage.put(KEY, original.data);
    const image = { key: KEY, format: "jpeg" as const, width: 900, height: 600 };

    const first = await ensureVariant(storage, image, "480", PHOTO_VARIANTS["480"]);
    expect(first?.format).toBe("jpeg");
    expect(storage.files.size).toBe(2);
    const second = await ensureVariant(storage, image, "480", PHOTO_VARIANTS["480"]);
    expect(second?.data.equals(first?.data as Buffer)).toBe(true);

    await deleteWithVariants(storage, KEY, PHOTO_VARIANTS);
    expect(storage.files.size).toBe(0);
    expect(await ensureVariant(storage, image, "480", PHOTO_VARIANTS["480"])).toBeNull();
  });

  it("recusa gerar variante de imagem grande demais, sem ler o arquivo", async () => {
    const storage = new MemoryStorage();
    const huge = {
      key: KEY,
      format: "jpeg" as const,
      width: 10_000,
      height: VARIANT_MAX_PIXELS / 5_000,
    };
    await expect(ensureVariant(storage, huge, "480", PHOTO_VARIANTS["480"])).rejects.toBeInstanceOf(
      VariantError,
    );
  });
});
