import { buffer } from "node:stream/consumers";
import { sanitizeImage } from "../../src/media/images.js";
import type { MediaStorage } from "../../src/media/storage.js";
import { ensureVariant, PHOTO_VARIANTS, VariantError } from "../../src/media/variants.js";

/**
 * Processo filho de test/media-memory.test.ts: lê um PNG da entrada padrão,
 * confere-o como no envio (`upload`) ou pede três vezes a versão reduzida dele
 * (`variant`) e escreve o resultado com o aumento do pico de memória.
 */
const data = await buffer(process.stdin);
const before = process.resourceUsage().maxRSS;
const outcomes: string[] = [];

if (process.argv[2] === "upload") {
  const result = await sanitizeImage(data);
  outcomes.push(result.ok ? "aceita" : result.reason);
} else {
  const key = "0b7c6f4e-1a2b-4c3d-8e9f-0123456789ab.png";
  const files = new Map<string, Buffer>([[key, data]]);
  const storage: MediaStorage = {
    put: async (name, content) => void files.set(name, content),
    get: async (name) => files.get(name) ?? null,
    has: async (name) => files.has(name),
    delete: async (name) => void files.delete(name),
    keys: async () => [...files.keys()],
  };
  const image = { key, format: "png" as const, width: 64, height: 64 };
  for (let i = 0; i < 3; i++) {
    try {
      await ensureVariant(storage, image, "480", PHOTO_VARIANTS["480"]);
      outcomes.push("gerada");
    } catch (error) {
      outcomes.push(error instanceof VariantError ? "recusada" : String(error));
    }
  }
}

const growthMB = (process.resourceUsage().maxRSS - before) / 1024;
process.stdout.write(JSON.stringify({ outcomes, growthMB }));
