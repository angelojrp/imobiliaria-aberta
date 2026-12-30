import { open } from "node:fs/promises";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

/**
 * ZIP mínimo da exportação (#25): escrita em fluxo e leitura com limites. Sem
 * dependência: só "armazenado" (método 0) e "deflate" (método 8), sem ZIP64,
 * sem criptografia. A leitura nunca grava nada no disco: devolve o conteúdo de
 * uma entrada pelo nome, conferindo o tamanho e o CRC.
 */

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;
/** Bit 11: nome em UTF-8. */
const UTF8_FLAG = 0x0800;
const STORED = 0;
const DEFLATED = 8;
/** Maior valor de 32 bits: acima dele seria preciso ZIP64. */
const MAX_32 = 0xffffffff;
/** Maior número de entradas sem ZIP64. */
export const MAX_ZIP_ENTRIES = 0xffff;
/** Maior nome de entrada aceito. */
const MAX_NAME_BYTES = 255;

export class ZipError extends Error {}

/** Entrada a gravar: nome (caminho com "/") e conteúdo. */
export interface ZipInput {
  name: string;
  data: Buffer;
  /** Comprime com deflate (texto); fotos já comprimidas vão armazenadas. */
  compress?: boolean;
}

/** Data e hora no formato do MS-DOS, que o ZIP usa (hora local, resolução de 2 s). */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

interface Written {
  name: Buffer;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
}

/**
 * Escreve o ZIP em pedaços, uma entrada por vez: a memória usada é a da maior
 * entrada, não a do arquivo inteiro. O diretório central vai no fim.
 */
export async function* writeZip(
  entries: AsyncIterable<ZipInput> | Iterable<ZipInput>,
  modified = new Date(),
): AsyncGenerator<Buffer> {
  const stamp = dosDateTime(modified);
  const written: Written[] = [];
  const names = new Set<string>();
  let offset = 0;
  for await (const entry of entries) {
    if (names.has(entry.name)) throw new ZipError(`Entrada repetida: ${entry.name}`);
    names.add(entry.name);
    const name = Buffer.from(entry.name, "utf8");
    if (name.length === 0 || name.length > MAX_NAME_BYTES) throw new ZipError("Nome inválido.");
    const method = entry.compress ? DEFLATED : STORED;
    const body = method === DEFLATED ? deflateRawSync(entry.data) : entry.data;
    const record: Written = {
      name,
      method,
      crc: crc32(entry.data),
      compressedSize: body.length,
      size: entry.data.length,
      offset,
    };
    if (written.length >= MAX_ZIP_ENTRIES || offset + 30 + name.length + body.length > MAX_32) {
      throw new ZipError("Exportação grande demais para o formato ZIP sem ZIP64.");
    }
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL_HEADER, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(UTF8_FLAG, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt16LE(stamp.time, 10);
    header.writeUInt16LE(stamp.date, 12);
    header.writeUInt32LE(record.crc, 14);
    header.writeUInt32LE(record.compressedSize, 18);
    header.writeUInt32LE(record.size, 22);
    header.writeUInt16LE(name.length, 26);
    header.writeUInt16LE(0, 28);
    yield Buffer.concat([header, name]);
    yield body;
    offset += 30 + name.length + body.length;
    written.push(record);
  }
  const central: Buffer[] = [];
  for (const record of written) {
    const header = Buffer.alloc(46);
    header.writeUInt32LE(CENTRAL_HEADER, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(UTF8_FLAG, 8);
    header.writeUInt16LE(record.method, 10);
    header.writeUInt16LE(stamp.time, 12);
    header.writeUInt16LE(stamp.date, 14);
    header.writeUInt32LE(record.crc, 16);
    header.writeUInt32LE(record.compressedSize, 20);
    header.writeUInt32LE(record.size, 24);
    header.writeUInt16LE(record.name.length, 28);
    // Extra, comentário, disco, atributos internos e externos: zero.
    header.writeUInt32LE(record.offset, 42);
    central.push(header, record.name);
  }
  const directory = Buffer.concat(central);
  if (offset + directory.length > MAX_32) {
    throw new ZipError("Exportação grande demais para o formato ZIP sem ZIP64.");
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END_OF_CENTRAL, 0);
  end.writeUInt16LE(written.length, 8);
  end.writeUInt16LE(written.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  yield Buffer.concat([directory, end]);
}

/** Entrada do diretório central de um ZIP lido. */
export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
  /** Link simbólico gravado por um sistema Unix: o conteúdo é só o caminho de destino. */
  link: boolean;
}

/** Leitura de um ZIP gravado no disco, pelo diretório central. */
export class ZipReader {
  private constructor(
    private readonly handle: Awaited<ReturnType<typeof open>>,
    private readonly fileSize: number,
    readonly entries: ReadonlyMap<string, ZipEntry>,
    /** Nomes dos arquivos cifrados ou com um método não aceito: nunca são lidos. */
    readonly unreadable: readonly string[],
  ) {}

  /** Abre o arquivo e lê o diretório central. Lança ZipError se não for um ZIP aceito. */
  static async open(path: string, maxEntries = MAX_ZIP_ENTRIES): Promise<ZipReader> {
    const handle = await open(path, "r");
    try {
      const { size } = await handle.stat();
      const { entries, unreadable } = await readDirectory(handle, size, maxEntries);
      return new ZipReader(handle, size, entries, unreadable);
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  async close(): Promise<void> {
    await this.handle.close();
  }

  /**
   * Conteúdo da entrada, ou null se ela não existir. Lança ZipError se ela
   * passar de `maxBytes` (declarado ou descompactado), estiver corrompida ou
   * usar um método não aceito.
   */
  async read(name: string, maxBytes: number): Promise<Buffer | null> {
    const entry = this.entries.get(name);
    if (!entry) return null;
    if (entry.size > maxBytes || entry.compressedSize > maxBytes) {
      throw new ZipError(`Entrada grande demais: ${name}`);
    }
    const header = await readAt(this.handle, entry.offset, 30);
    if (header.length < 30 || header.readUInt32LE(0) !== LOCAL_HEADER) {
      throw new ZipError(`Entrada corrompida: ${name}`);
    }
    const start = entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
    if (start + entry.compressedSize > this.fileSize) {
      throw new ZipError(`Entrada corrompida: ${name}`);
    }
    const body = await readAt(this.handle, start, entry.compressedSize);
    let data: Buffer;
    if (entry.method === STORED) {
      data = body;
    } else {
      try {
        // O limite corta a descompactação: um arquivo pequeno não vira gigabytes na memória.
        data = inflateRawSync(body, { maxOutputLength: Math.max(1, maxBytes) });
      } catch {
        throw new ZipError(`Entrada corrompida ou grande demais: ${name}`);
      }
    }
    if (data.length !== entry.size || crc32(data) !== entry.crc) {
      throw new ZipError(`Entrada corrompida: ${name}`);
    }
    return data;
  }
}

async function readAt(
  handle: Awaited<ReturnType<typeof open>>,
  position: number,
  length: number,
): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const { bytesRead } = await handle.read(buffer, read, length - read, position + read);
    if (bytesRead === 0) break;
    read += bytesRead;
  }
  return buffer.subarray(0, read);
}

async function readDirectory(
  handle: Awaited<ReturnType<typeof open>>,
  fileSize: number,
  maxEntries: number,
): Promise<{ entries: Map<string, ZipEntry>; unreadable: string[] }> {
  // O fim do diretório fica nos últimos 22 bytes, mais até 64 KB de comentário.
  const tailSize = Math.min(fileSize, 22 + 0xffff);
  const tail = await readAt(handle, fileSize - tailSize, tailSize);
  let end = -1;
  for (let index = tail.length - 22; index >= 0; index--) {
    if (tail.readUInt32LE(index) === END_OF_CENTRAL) {
      end = index;
      break;
    }
  }
  if (end < 0) throw new ZipError("O arquivo não é um ZIP.");
  const total = tail.readUInt16LE(end + 10);
  const directorySize = tail.readUInt32LE(end + 12);
  const directoryOffset = tail.readUInt32LE(end + 16);
  if (tail.readUInt16LE(end + 4) !== 0 || tail.readUInt16LE(end + 6) !== 0) {
    throw new ZipError("ZIP dividido em partes não é aceito.");
  }
  if (total === 0xffff || directorySize === MAX_32 || directoryOffset === MAX_32) {
    throw new ZipError("ZIP64 não é aceito.");
  }
  if (total > maxEntries) throw new ZipError("O ZIP tem entradas demais.");
  if (directoryOffset + directorySize > fileSize) throw new ZipError("ZIP corrompido.");
  const directory = await readAt(handle, directoryOffset, directorySize);
  const entries = new Map<string, ZipEntry>();
  const unreadable: string[] = [];
  let cursor = 0;
  for (let index = 0; index < total; index++) {
    if (cursor + 46 > directory.length || directory.readUInt32LE(cursor) !== CENTRAL_HEADER) {
      throw new ZipError("ZIP corrompido.");
    }
    const flags = directory.readUInt16LE(cursor + 8);
    const method = directory.readUInt16LE(cursor + 10);
    const nameLength = directory.readUInt16LE(cursor + 28);
    const extraLength = directory.readUInt16LE(cursor + 30);
    const commentLength = directory.readUInt16LE(cursor + 32);
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (next > directory.length) throw new ZipError("ZIP corrompido.");
    const name = directory.toString("utf8", cursor + 46, cursor + 46 + nameLength);
    const entry: ZipEntry = {
      name,
      method,
      crc: directory.readUInt32LE(cursor + 16),
      compressedSize: directory.readUInt32LE(cursor + 20),
      size: directory.readUInt32LE(cursor + 24),
      offset: directory.readUInt32LE(cursor + 42),
      // Sistema de origem 3 (Unix): o modo do arquivo fica nos 16 bits altos dos atributos.
      link:
        directory.readUInt8(cursor + 5) === 3 &&
        (directory.readUInt16LE(cursor + 40) & 0xf000) === 0xa000,
    };
    cursor = next;
    // Pastas, entradas cifradas e métodos desconhecidos ficam de fora: nunca são lidos.
    if (name.endsWith("/")) continue;
    if ((flags & 0x1) !== 0 || (method !== STORED && method !== DEFLATED)) {
      unreadable.push(name);
      continue;
    }
    if (entry.size === MAX_32 || entry.compressedSize === MAX_32 || entry.offset === MAX_32) {
      throw new ZipError("ZIP64 não é aceito.");
    }
    if (entries.has(name)) throw new ZipError(`Entrada repetida: ${name}`);
    entries.set(name, entry);
  }
  return { entries, unreadable };
}
