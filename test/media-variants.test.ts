import jpeg from "jpeg-js";
import pngjs from "pngjs";
import { describe, expect, it, vi } from "vitest";
import { createBackgroundTasks } from "../src/contacts/background.js";
import { sanitizeImage } from "../src/media/images.js";
import { createVariantPregenerator } from "../src/media/pregenerate.js";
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
import {
  JPEG,
  jpegWithMetadata,
  PROGRESSIVE_JPEG,
  patternPng,
  SECRET_MARKERS,
  sparseJpeg,
  WEBP_ALPHA,
  WEBP_LOSSY,
} from "./fixtures/images.js";

/** JPEG em CMYK, 8 × 8, com todos os dados de pixel (cada componente: DC 0 e fim do bloco). */
const CMYK_JPEG = sparseJpeg({ width: 8, height: 8, components: 4 });

const KEY = "0b7c6f4e-1a2b-4c3d-8e9f-0123456789ab.jpg";

class MemoryStorage implements MediaStorage {
  readonly files = new Map<string, Buffer>();
  async put(key: string, data: Buffer) {
    this.files.set(key, data);
  }
  async get(key: string) {
    return this.files.get(key) ?? null;
  }
  async has(key: string) {
    return this.files.has(key);
  }
  async delete(key: string) {
    this.files.delete(key);
  }
  async keys() {
    return [...this.files.keys()];
  }
}

async function sanitized(data: Buffer) {
  const result = await sanitizeImage(data);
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
    const original = await sanitized(jpegWithMetadata(gradientJpeg(400, 300), 6));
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

  it("lê JPEG comum, progressivo, em tons de cinza e em CMYK", async () => {
    for (const data of [
      JPEG,
      PROGRESSIVE_JPEG,
      sparseJpeg({ width: 64, height: 48, components: 1 }),
      CMYK_JPEG,
    ]) {
      const original = await sanitized(data);
      const variant = await renderVariant(original.data, "jpeg", PHOTO_VARIANTS["160"]);
      expect([variant.width, variant.height]).toEqual([original.width, original.height]);
    }
  });

  it("preserva as cores da foto em JPEG", async () => {
    const variant = await renderVariant(gradientJpeg(800, 600), "jpeg", PHOTO_VARIANTS["160"]);
    const { data, width } = jpeg.decode(variant.data);
    const at = (x: number, y: number) => [
      ...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3),
    ];
    for (const [x, y] of [
      [20, 15],
      [80, 60],
      [140, 105],
    ] as const) {
      const expected = [(255 * x) / 160, (255 * y) / 120, 128];
      at(x, y).forEach((value, channel) => {
        expect(Math.abs(value - (expected[channel] as number))).toBeLessThan(8);
      });
    }
  });

  it("recusa JPEG com varreduras demais e continua lendo os seguintes", async () => {
    const many = sparseJpeg({ width: 64, height: 48, progressive: true, extraScans: 200 });
    await expect(renderVariant(many, "jpeg", PHOTO_VARIANTS["160"])).rejects.toBeInstanceOf(
      VariantError,
    );
    const broken = Buffer.from(sparseJpeg({ width: 64, height: 48 }));
    broken[broken.indexOf(Buffer.from([0xff, 0xc0])) + 4] = 12; // profundidade não aceita
    await expect(renderVariant(broken, "jpeg", PHOTO_VARIANTS["160"])).rejects.toBeInstanceOf(
      VariantError,
    );
    expect((await renderVariant(JPEG, "jpeg", PHOTO_VARIANTS["160"])).width).toBe(8);
  });

  it("não lê de novo, a cada pedido, a imagem que não pôde ser lida", async () => {
    const storage = new MemoryStorage();
    await storage.put(KEY, Buffer.from("não é um JPEG"));
    const get = vi.spyOn(storage, "get");
    const image = { key: KEY, format: "jpeg" as const, width: 10, height: 10 };
    for (const name of ["480", "800", "480"] as const) {
      await expect(
        ensureVariant(storage, image, name, PHOTO_VARIANTS[name]),
      ).rejects.toBeInstanceOf(VariantError);
    }
    expect(get.mock.calls.filter(([key]) => key === KEY)).toHaveLength(1);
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

  it("lê o PNG entrelaçado com os mesmos pixels do comum, em 8 e em 16 bits", async () => {
    for (const depth of [8, 16] as const) {
      for (const colorType of [2, 6] as const) {
        const base = { width: 200, height: 150, colorType, depth };
        const plain = await sanitized(patternPng({ ...base, interlaced: false }));
        const interlaced = await sanitized(patternPng({ ...base, interlaced: true }));
        for (const spec of [PHOTO_VARIANTS["160"], LOGO_VARIANTS.h128]) {
          const expected = await renderVariant(plain.data, "png", spec);
          const variant = await renderVariant(interlaced.data, "png", spec);
          expect(variant.data.equals(expected.data)).toBe(true);
        }
      }
    }
  });

  it("não gera versão de um PNG entrelaçado gravado com mais dados do que declara, nem tenta de novo", async () => {
    const storage = new MemoryStorage();
    const key = KEY.replace(".jpg", ".png");
    const base = { width: 200, height: 150, colorType: 6, depth: 8, interlaced: true } as const;
    await storage.put(key, patternPng(base, 1));
    const image = { key, format: "png" as const, width: 200, height: 150 };
    const reads = vi.spyOn(storage, "get");
    const ask = (name: "160" | "480") => ensureVariant(storage, image, name, PHOTO_VARIANTS[name]);

    await expect(ask("160")).rejects.toBeInstanceOf(VariantError);
    expect(reads.mock.calls.filter(([name]) => name === key)).toHaveLength(1);
    // A recusa vale para as outras versões da mesma imagem, sem reler a original.
    await expect(ask("160")).rejects.toBeInstanceOf(VariantError);
    await expect(ask("480")).rejects.toBeInstanceOf(VariantError);
    expect(reads.mock.calls.filter(([name]) => name === key)).toHaveLength(1);
    expect([...storage.files.keys()]).toEqual([key]);
  });

  it("lê WebP com e sem transparência", async () => {
    const lossy = await renderVariant(WEBP_LOSSY, "webp", PHOTO_VARIANTS["480"]);
    expect(lossy.format).toBe("jpeg");
    const alpha = await renderVariant(WEBP_ALPHA, "webp", LOGO_VARIANTS.h128);
    expect(alpha.format).toBe("png");
  });

  it("gera uma vez, grava e depois lê do armazenamento", async () => {
    const storage = new MemoryStorage();
    const original = await sanitized(gradientJpeg(900, 600));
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

describe("geração das variantes em segundo plano (#388)", () => {
  const log = () => ({ warn: vi.fn(), error: vi.fn() });

  /** Armazenamento que conta as gravações de cada chave. */
  class CountingStorage extends MemoryStorage {
    readonly puts = new Map<string, number>();
    override async put(key: string, data: Buffer) {
      this.puts.set(key, (this.puts.get(key) ?? 0) + 1);
      await super.put(key, data);
    }
  }

  async function storedJpeg(storage: MediaStorage) {
    const original = await sanitized(gradientJpeg(900, 600));
    await storage.put(KEY, original.data);
    return { key: KEY, format: "jpeg" as const, width: 900, height: 600 };
  }

  it("gera todas as variantes da foto sem atrasar quem agendou", async () => {
    const storage = new MemoryStorage();
    const background = createBackgroundTasks();
    const image = await storedJpeg(storage);
    const variants = createVariantPregenerator({ background, storage, log: log() });

    variants.schedule([image]);
    // Agendar devolve na hora: nenhuma variante foi gravada ainda.
    expect([...storage.files.keys()]).toEqual([KEY]);

    await background.settled();
    const expected = Object.entries(PHOTO_VARIANTS).map(([name, spec]) =>
      variantKey(KEY, name, spec, "jpeg"),
    );
    expect([...storage.files.keys()].sort()).toEqual([KEY, ...expected].sort());
  });

  it("um pedido durante a geração em segundo plano não gera o arquivo duas vezes", async () => {
    const storage = new CountingStorage();
    const background = createBackgroundTasks();
    const image = await storedJpeg(storage);
    const variants = createVariantPregenerator({ background, storage, log: log() });

    variants.schedule([image]);
    const [a, b] = await Promise.all([
      ensureVariant(storage, image, "160", PHOTO_VARIANTS["160"]),
      ensureVariant(storage, image, "160", PHOTO_VARIANTS["160"]),
    ]);
    await background.settled();
    expect(a?.data.equals(b?.data as Buffer)).toBe(true);
    for (const [key, count] of storage.puts) expect({ key, count }).toEqual({ key, count: 1 });
  });

  it("falha na geração só vai para o log e a fila segue com as próximas fotos", async () => {
    const storage = new MemoryStorage();
    const background = createBackgroundTasks();
    const logger = log();
    const variants = createVariantPregenerator({ background, storage, log: logger });
    const broken = "1c7c6f4e-1a2b-4c3d-8e9f-0123456789ab.jpg";
    await storage.put(broken, Buffer.from("não é um JPEG"));
    const huge = {
      key: "2c7c6f4e-1a2b-4c3d-8e9f-0123456789ab.jpg",
      format: "jpeg" as const,
      width: 10_000,
      height: VARIANT_MAX_PIXELS / 5_000,
    };
    const image = await storedJpeg(storage);

    variants.schedule([{ key: broken, format: "jpeg", width: 10, height: 10 }, huge]);
    variants.schedule([image]);
    await background.settled();

    expect(logger.warn).toHaveBeenCalledTimes(2);
    expect(logger.error).not.toHaveBeenCalled();
    // As originais continuam lá, e a foto válida ganhou as variantes.
    expect(storage.files.get(broken)?.toString()).toBe("não é um JPEG");
    expect(storage.files.has(variantKey(KEY, "480", PHOTO_VARIANTS["480"], "jpeg"))).toBe(true);
    expect([...storage.files.keys()].filter((key) => key.startsWith(broken.slice(0, 36)))).toEqual([
      broken,
    ]);
  });

  it("não deixa variante órfã de uma foto excluída durante a geração", async () => {
    const storage = new MemoryStorage();
    const background = createBackgroundTasks();
    const image = await storedJpeg(storage);
    const variants = createVariantPregenerator({ background, storage, log: log() });

    variants.schedule([image]);
    await deleteWithVariants(storage, KEY, PHOTO_VARIANTS);
    await background.settled();
    expect(storage.files.size).toBe(0);
  });
});
