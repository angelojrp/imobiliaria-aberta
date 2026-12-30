import { buffer } from "node:stream/consumers";
import { detectImageFormat, IMAGE_EXTENSIONS, sanitizeImage } from "../../src/media/images.js";
import type { MediaStorage } from "../../src/media/storage.js";
import { ensureVariant, PHOTO_VARIANTS, VariantError } from "../../src/media/variants.js";

/**
 * Processo filho de test/media-memory.test.ts: lê uma imagem da entrada
 * padrão, confere-a como no envio (`upload`) ou pede três versões reduzidas dela
 * (`variant`) e escreve o resultado com o aumento do pico de memória.
 */
const data = await buffer(process.stdin);
const before = process.resourceUsage().maxRSS;
const outcomes: string[] = [];

if (process.argv[2] === "upload") {
  const result = await sanitizeImage(data);
  outcomes.push(result.ok ? "aceita" : result.reason);
} else {
  const format = detectImageFormat(data) ?? "png";
  const key = `0b7c6f4e-1a2b-4c3d-8e9f-0123456789ab.${IMAGE_EXTENSIONS[format]}`;
  const files = new Map<string, Buffer>([[key, data]]);
  const storage: MediaStorage = {
    put: async (name, content) => void files.set(name, content),
    get: async (name) => files.get(name) ?? null,
    has: async (name) => files.has(name),
    delete: async (name) => void files.delete(name),
    keys: async () => [...files.keys()],
  };
  const image = { key, format, width: 64, height: 64 };
  for (const name of ["480", "1200", "og"] as const) {
    try {
      await ensureVariant(storage, image, name, PHOTO_VARIANTS[name]);
      outcomes.push("gerada");
    } catch (error) {
      outcomes.push(error instanceof VariantError ? "recusada" : String(error));
    }
  }
}

const growthMB = (process.resourceUsage().maxRSS - before) / 1024;
process.stdout.write(JSON.stringify({ outcomes, growthMB }));
