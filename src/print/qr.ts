import pngjs from "pngjs";

/**
 * QR Code da placa (#155), gerado aqui, sem biblioteca nem serviço externo: o
 * endereço do anúncio não sai do servidor para virar imagem.
 *
 * Cobre o que a placa precisa: modo de bytes (UTF-8), correção de erros nível M
 * (cerca de 15% do símbolo pode estar sujo ou rasgado), versões 1 a 10 (até 213
 * bytes) e escolha da máscara pela pontuação de penalidade da ISO/IEC 18004.
 * Um endereço maior que isso é um erro de programação, não de dados.
 */

/** Nível de correção usado: M. Seus bits de formato são 00. */
const EC_LEVEL_M_BITS = 0;

/** Por versão (1 a 10) em nível M: palavras de correção por bloco e blocos de dados. */
const VERSIONS: Record<number, { ecPerBlock: number; blocks: { count: number; data: number }[] }> =
  {
    1: { ecPerBlock: 10, blocks: [{ count: 1, data: 16 }] },
    2: { ecPerBlock: 16, blocks: [{ count: 1, data: 28 }] },
    3: { ecPerBlock: 26, blocks: [{ count: 1, data: 44 }] },
    4: { ecPerBlock: 18, blocks: [{ count: 2, data: 32 }] },
    5: { ecPerBlock: 24, blocks: [{ count: 2, data: 43 }] },
    6: { ecPerBlock: 16, blocks: [{ count: 4, data: 27 }] },
    7: { ecPerBlock: 18, blocks: [{ count: 4, data: 31 }] },
    8: {
      ecPerBlock: 22,
      blocks: [
        { count: 2, data: 38 },
        { count: 2, data: 39 },
      ],
    },
    9: {
      ecPerBlock: 22,
      blocks: [
        { count: 3, data: 36 },
        { count: 2, data: 37 },
      ],
    },
    10: {
      ecPerBlock: 26,
      blocks: [
        { count: 4, data: 43 },
        { count: 1, data: 44 },
      ],
    },
  };

/** Centros dos padrões de alinhamento por versão. */
const ALIGNMENT: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

export const MAX_VERSION = 10;

const dataCodewords = (version: number) =>
  (VERSIONS[version]?.blocks ?? []).reduce((sum, block) => sum + block.count * block.data, 0);

/** Maior texto, em bytes, que cabe na versão: bits do modo (4) e da contagem (8 ou 16). */
function byteCapacity(version: number): number {
  const countBits = version < 10 ? 8 : 16;
  return Math.floor((dataCodewords(version) * 8 - 4 - countBits) / 8);
}

// ── Aritmética de Reed-Solomon em GF(256), polinômio 0x11D ───────────────────

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255] ?? 0;
}

const gfMul = (a: number, b: number) =>
  a === 0 || b === 0 ? 0 : (EXP[(LOG[a] ?? 0) + (LOG[b] ?? 0)] ?? 0);

/** Polinômio gerador de grau `degree`: ∏ (x − α^i). */
function generator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    poly.forEach((coef, j) => {
      next[j] = (next[j] ?? 0) ^ coef;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(coef, EXP[i] ?? 0);
    });
    poly = next;
  }
  return poly;
}

/** Palavras de correção do bloco (resto da divisão por generator). */
export function reedSolomon(data: readonly number[], ecCount: number): number[] {
  const gen = generator(ecCount);
  const result = new Array<number>(ecCount).fill(0);
  for (const byte of data) {
    const factor = byte ^ (result.shift() ?? 0);
    result.push(0);
    for (let i = 0; i < ecCount; i++) {
      result[i] = (result[i] ?? 0) ^ gfMul(gen[i + 1] ?? 0, factor);
    }
  }
  return result;
}

// ── Montagem das palavras de código ──────────────────────────────────────────

/** Dados em modo de bytes, com terminador e enchimento, já em palavras de 8 bits. */
function dataBytes(text: Uint8Array, version: number): number[] {
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(text.length, version < 10 ? 8 : 16);
  for (const byte of text) push(byte, 8);
  const capacityBits = dataCodewords(version) * 8;
  push(0, Math.min(4, capacityBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const bytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    bytes.push(bits.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | bit, 0));
  }
  for (let pad = 0xec; bytes.length < dataCodewords(version); pad ^= 0xec ^ 0x11) bytes.push(pad);
  return bytes;
}

/** Divide em blocos, acrescenta a correção de cada um e intercala as palavras. */
function interleave(data: number[], version: number): number[] {
  const spec = VERSIONS[version];
  if (!spec) throw new RangeError("Versão do QR Code não suportada.");
  const blocks: { data: number[]; ec: number[] }[] = [];
  let offset = 0;
  for (const group of spec.blocks) {
    for (let i = 0; i < group.count; i++) {
      const slice = data.slice(offset, offset + group.data);
      offset += group.data;
      blocks.push({ data: slice, ec: reedSolomon(slice, spec.ecPerBlock) });
    }
  }
  const longest = Math.max(...blocks.map((block) => block.data.length));
  const out: number[] = [];
  for (let i = 0; i < longest; i++) {
    for (const block of blocks) if (i < block.data.length) out.push(block.data[i] ?? 0);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const block of blocks) out.push(block.ec[i] ?? 0);
  }
  return out;
}

// ── Matriz ───────────────────────────────────────────────────────────────────

export const sizeOf = (version: number) => 17 + 4 * version;

/** Marca os módulos de função (localizadores, tempo, alinhamento, formato, versão). */
export function functionModules(version: number): boolean[][] {
  const size = sizeOf(version);
  const map = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (x: number, y: number, w: number, h: number) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) (map[j] as boolean[])[i] = true;
  };
  mark(0, 0, 9, 9); // localizador, separador e formato (canto superior esquerdo)
  mark(size - 8, 0, 8, 9); // canto superior direito
  mark(0, size - 8, 9, 8); // canto inferior esquerdo
  mark(6, 0, 1, size); // linha de tempo vertical
  mark(0, 6, size, 1); // linha de tempo horizontal
  const centers = ALIGNMENT[version] ?? [];
  for (const cy of centers) {
    for (const cx of centers) {
      const onFinder =
        (cx === 6 && cy === 6) ||
        (cx === 6 && cy === (centers.at(-1) ?? 0)) ||
        (cy === 6 && cx === (centers.at(-1) ?? 0));
      if (!onFinder) mark(cx - 2, cy - 2, 5, 5);
    }
  }
  if (version >= 7) {
    mark(size - 11, 0, 3, 6);
    mark(0, size - 11, 6, 3);
  }
  return map;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Os 15 bits de formato (nível M e máscara), com correção BCH e máscara 0x5412. */
export function formatBits(mask: number): number {
  const data = (EC_LEVEL_M_BITS << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

/** Os 18 bits de versão (só a partir da 7), com correção BCH. */
export function versionBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

export interface QrCode {
  version: number;
  size: number;
  mask: number;
  /** modules[y][x]: true é módulo escuro. */
  modules: boolean[][];
}

function drawFunctionPatterns(modules: boolean[][], version: number): void {
  const size = sizeOf(version);
  const set = (x: number, y: number, dark: boolean) => {
    if (x >= 0 && x < size && y >= 0 && y < size) (modules[y] as boolean[])[x] = dark;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  const finder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  const centers = ALIGNMENT[version] ?? [];
  for (const cy of centers) {
    for (const cx of centers) {
      const onFinder =
        (cx === 6 && cy === 6) ||
        (cx === 6 && cy === (centers.at(-1) ?? 0)) ||
        (cy === 6 && cx === (centers.at(-1) ?? 0));
      if (onFinder) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }
}

function drawFormat(modules: boolean[][], version: number, mask: number): void {
  const size = sizeOf(version);
  const bits = formatBits(mask);
  const bit = (i: number) => ((bits >>> i) & 1) === 1;
  const set = (x: number, y: number, dark: boolean) => {
    (modules[y] as boolean[])[x] = dark;
  };
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true); // módulo escuro fixo
}

/** Coloca as palavras de código em zigue-zague, de baixo para cima, em faixas de duas colunas. */
function placeCodewords(modules: boolean[][], reserved: boolean[][], codewords: number[]): void {
  const size = modules.length;
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if ((reserved[y] as boolean[])[x]) continue;
        const bit =
          index < codewords.length * 8 && ((codewords[index >> 3] ?? 0) >>> (7 - (index & 7))) & 1;
        (modules[y] as boolean[])[x] = bit === 1;
        index++;
      }
    }
  }
}

/** Pontuação de penalidade da ISO/IEC 18004 (regras 1 a 4): quanto menor, melhor. */
function penalty(modules: boolean[][]): number {
  const size = modules.length;
  let score = 0;
  const at = (x: number, y: number) => (modules[y] as boolean[])[x] === true;
  const line = (get: (i: number) => boolean) => {
    let run = 1;
    let text = "";
    for (let i = 0; i < size; i++) {
      text += get(i) ? "1" : "0";
      if (i > 0 && get(i) === get(i - 1)) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else {
        run = 1;
      }
    }
    for (const pattern of ["10111010000", "00001011101"]) {
      for (let at0 = text.indexOf(pattern); at0 !== -1; at0 = text.indexOf(pattern, at0 + 1)) {
        score += 40;
      }
    }
  };
  for (let y = 0; y < size; y++) line((i) => at(i, y));
  for (let x = 0; x < size; x++) line((i) => at(x, i));
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const color = at(x, y);
      if (color === at(x + 1, y) && color === at(x, y + 1) && color === at(x + 1, y + 1))
        score += 3;
    }
  }
  let dark = 0;
  for (const row of modules) for (const cell of row) if (cell) dark++;
  const total = size * size;
  score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

/** Gera o QR Code do texto (UTF-8). Lança RangeError se passar de 213 bytes. */
export function encodeQr(text: string): QrCode {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= MAX_VERSION && byteCapacity(version) < bytes.length) version++;
  if (version > MAX_VERSION) throw new RangeError("Texto grande demais para o QR Code da placa.");

  const size = sizeOf(version);
  const codewords = interleave(dataBytes(bytes, version), version);
  const reserved = functionModules(version);
  const base = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  drawFunctionPatterns(base, version);
  placeCodewords(base, reserved, codewords);

  let best: { modules: boolean[][]; mask: number; score: number } | undefined;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.map((row) => row.slice());
    const fn = MASKS[mask] as (x: number, y: number) => boolean;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!(reserved[y] as boolean[])[x] && fn(x, y)) {
          (candidate[y] as boolean[])[x] = !(candidate[y] as boolean[])[x];
        }
      }
    }
    drawFormat(candidate, version, mask);
    const score = penalty(candidate);
    if (!best || score < best.score) best = { modules: candidate, mask, score };
  }
  if (!best) throw new Error("Nenhuma máscara escolhida.");
  return { version, size, mask: best.mask, modules: best.modules };
}

/** Margem clara em volta do símbolo, em módulos (o mínimo da norma). */
export const QUIET_ZONE = 4;

/** Traçado (atributo `d` do SVG) dos módulos escuros, em unidades de módulo, já com a margem. */
export function qrPath(code: QrCode): string {
  let path = "";
  code.modules.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      let end = x;
      while (end < row.length && row[end]) end++;
      path += `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h${end - x}v1h-${end - x}z`;
      x = end;
    }
  });
  return path;
}

/** Lado do símbolo com a margem, em módulos. */
export const qrSide = (code: QrCode) => code.size + QUIET_ZONE * 2;

/**
 * SVG do QR Code: fundo branco, módulos pretos e a margem obrigatória, sem
 * `style` nem script. `crispEdges` evita a borda borrada na impressão.
 */
export function qrSvg(code: QrCode): string {
  const total = qrSide(code);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" ` +
    `width="${total * 10}" height="${total * 10}" shape-rendering="crispEdges">` +
    `<rect width="${total}" height="${total}" fill="#fff"/>` +
    `<path d="${qrPath(code)}" fill="#000"/></svg>`
  );
}

/** PNG em tons de cinza, `scale` pixels por módulo (padrão: 12, boa nitidez em A4 e na placa). */
export function qrPng(code: QrCode, scale = 12): Buffer {
  const total = code.size + QUIET_ZONE * 2;
  const side = total * scale;
  const png = new pngjs.PNG({ width: side, height: side });
  png.data.fill(255);
  for (let y = 0; y < code.size; y++) {
    for (let x = 0; x < code.size; x++) {
      if (!code.modules[y]?.[x]) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const px = (x + QUIET_ZONE) * scale + dx;
          const py = (y + QUIET_ZONE) * scale + dy;
          const offset = (py * side + px) * 4;
          png.data[offset] = 0;
          png.data[offset + 1] = 0;
          png.data[offset + 2] = 0;
        }
      }
    }
  }
  return pngjs.PNG.sync.write(png, { colorType: 0 });
}
