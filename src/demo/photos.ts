import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { DEMO_DIR } from "./restore.js";

/**
 * Foto que substitui o arquivo enviado por um visitante da demonstração (#224):
 * uma das fotos fictícias de demo/media, sorteada. Ordem, foto principal e
 * exclusão continuam funcionando com ela.
 */
let names: Promise<string[]> | undefined;

export async function sampleDemoPhoto(): Promise<Buffer> {
  names ??= readdir(join(DEMO_DIR, "media")).then((files) =>
    files.filter((file) => /\.(webp|jpg|png)$/.test(file)).sort(),
  );
  const list = await names;
  const name = list[Math.floor(Math.random() * list.length)];
  if (!name) throw new Error("A pasta demo/media não tem fotos de exemplo.");
  return readFile(join(DEMO_DIR, "media", name));
}
