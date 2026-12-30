import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { oversizedPng, sparseJpeg } from "./fixtures/images.js";

const SCRIPT = fileURLToPath(new URL("./fixtures/image-memory.ts", import.meta.url));

/** Dados de cada imagem do teste, em MB, e o máximo que a leitura pode somar ao processo. */
const DATA_MB = 300;
const CEILING_MB = 100;

/** Num processo separado: se o limite deixar de valer, só ele sofre. */
function measure(mode: "upload" | "variant", image: Buffer) {
  const child = spawnSync(process.execPath, ["--import", "tsx", SCRIPT, mode], {
    input: image,
    encoding: "utf8",
    timeout: 30_000,
  });
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: "" });
  return JSON.parse(child.stdout) as { outcomes: string[]; growthMB: number };
}

describe("memória usada na leitura de PNG", () => {
  let interlaced: Buffer;
  let plain: Buffer;
  beforeAll(async () => {
    [interlaced, plain] = await Promise.all([
      oversizedPng(DATA_MB, true),
      oversizedPng(DATA_MB, false),
    ]);
  });

  it("o envio recusa a imagem sem passar do teto", () => {
    for (const png of [interlaced, plain]) {
      const { outcomes, growthMB } = measure("upload", png);
      expect(outcomes).toEqual(["invalid"]);
      expect(growthMB).toBeLessThan(CEILING_MB);
    }
  });

  it("a versão reduzida de uma imagem já gravada não passa do teto, mesmo em pedidos seguidos", () => {
    const { outcomes, growthMB } = measure("variant", interlaced);
    expect(outcomes).toEqual(["recusada", "recusada", "recusada"]);
    expect(growthMB).toBeLessThan(CEILING_MB);
  });
});

describe("memória usada na leitura de JPEG", () => {
  /** Uma foto de 25 megapixels ocupa 100 MB em pixels, fora as cópias da leitura e da redução. */
  const CEILING_MB = 850;
  const size = { width: 5000, height: 5000 };

  it.each([
    ["comum", sparseJpeg(size), "gerada"],
    ["progressivo", sparseJpeg({ ...size, progressive: true }), "gerada"],
    ["em CMYK", sparseJpeg({ ...size, components: 4 }), "recusada"],
  ])("as versões reduzidas da maior foto aceita não passam do teto: %s", (_, image, outcome) => {
    const { outcomes, growthMB } = measure("variant", image);
    expect(outcomes).toEqual([outcome, outcome, outcome]);
    expect(growthMB).toBeLessThan(CEILING_MB);
  });
});
