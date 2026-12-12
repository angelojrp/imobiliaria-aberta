import type { FastifyBaseLogger } from "fastify";
import type { BackgroundTasks } from "../contacts/background.js";
import type { ImageFormat } from "./images.js";
import type { MediaStorage } from "./storage.js";
import { ensureVariant, PHOTO_VARIANTS, VariantError, type VariantSet } from "./variants.js";

/**
 * Geração das versões reduzidas logo depois de salvar uma foto de imóvel (#388).
 *
 * Sem isso, cada variante só nasce no primeiro pedido a /fotos, e um cliente
 * que pede o catálogo inteiro de uma vez (um marketplace na primeira cópia)
 * espera o redimensionamento de cada foto. Aqui as fotos salvas entram numa
 * fila, e uma única tarefa em segundo plano (BackgroundTasks, que o
 * desligamento espera) gera as variantes, uma por vez, sem atrasar a resposta.
 * ensureVariant continua serializando a geração com os pedidos do site e evita
 * gerar o mesmo arquivo duas vezes. Uma falha só vai para o log: a foto
 * continua salva e válida, e a rota ainda tenta gerar no primeiro pedido.
 */

/** Foto já gravada no armazenamento, com os dados que o banco guarda dela. */
export interface StoredPhoto {
  key: string;
  format: ImageFormat;
  width: number;
  height: number;
}

export interface VariantPregenerator {
  /** Enfileira as fotos e devolve na hora; a geração roda depois. */
  schedule(photos: readonly StoredPhoto[]): void;
}

export interface PregeneratorOptions {
  background: BackgroundTasks;
  storage: MediaStorage;
  log: Pick<FastifyBaseLogger, "warn" | "error">;
  /** Conjunto de variantes; por padrão, o das fotos de imóvel. */
  set?: VariantSet;
}

export function createVariantPregenerator({
  background,
  storage,
  log,
  set = PHOTO_VARIANTS,
}: PregeneratorOptions): VariantPregenerator {
  const queue: StoredPhoto[] = [];
  let running = false;

  async function generate(photo: StoredPhoto): Promise<void> {
    for (const [name, spec] of Object.entries(set)) {
      try {
        // Null: a foto foi excluída antes da vez dela; nada a gerar.
        if ((await ensureVariant(storage, photo, name, spec)) === null) return;
      } catch (error) {
        if (error instanceof VariantError) {
          // Grande demais ou ilegível: as outras variantes falhariam igual.
          log.warn({ err: error }, "imagens: variantes não geradas em segundo plano");
        } else {
          log.error({ err: error }, "imagens: falha ao gerar variantes em segundo plano");
        }
        return;
      }
    }
  }

  async function drain(): Promise<void> {
    try {
      for (let photo = queue.shift(); photo; photo = queue.shift()) await generate(photo);
    } finally {
      running = false;
    }
  }

  return {
    schedule(photos) {
      if (photos.length === 0) return;
      queue.push(...photos);
      if (running) return;
      running = true;
      background.run(drain);
    },
  };
}
