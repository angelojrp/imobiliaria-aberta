import pngjs from "pngjs";
import { describe, expect, it } from "vitest";
import {
  encodeQr,
  formatBits,
  functionModules,
  QUIET_ZONE,
  qrPng,
  qrSvg,
  reedSolomon,
  versionBits,
} from "../src/print/qr.js";

/**
 * Leitor mínimo, independente da montagem: lê o formato, desfaz a máscara,
 * percorre as palavras de código, confere a correção de erros de cada bloco e
 * decodifica o modo de bytes. Se o símbolo gerado volta ao texto original, o
 * posicionamento, a máscara e a correção estão coerentes com a norma.
 */
const BLOCKS: Record<number, { ec: number; groups: [number, number][] }> = {
  1: { ec: 10, groups: [[1, 16]] },
  2: { ec: 16, groups: [[1, 28]] },
  3: { ec: 26, groups: [[1, 44]] },
  4: { ec: 18, groups: [[2, 32]] },
  5: { ec: 24, groups: [[2, 43]] },
  6: { ec: 16, groups: [[4, 27]] },
  7: { ec: 18, groups: [[4, 31]] },
  8: {
    ec: 22,
    groups: [
      [2, 38],
      [2, 39],
    ],
  },
  9: {
    ec: 22,
    groups: [
      [3, 36],
      [2, 37],
    ],
  },
  10: {
    ec: 26,
    groups: [
      [4, 43],
      [1, 44],
    ],
  },
};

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

function gfMulSlow(a: number, b: number): number {
  let result = 0;
  let x = a;
  let y = b;
  while (y) {
    if (y & 1) result ^= x;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
    y >>= 1;
  }
  return result;
}

function decode(modules: boolean[][], version: number): string {
  const size = modules.length;
  const at = (x: number, y: number) => modules[y]?.[x] === true;
  // Formato (cópia ao redor do localizador superior esquerdo).
  let format = 0;
  const order: [number, number][] = [
    ...[0, 1, 2, 3, 4, 5].map((i): [number, number] => [8, i]),
    [8, 7],
    [8, 8],
    [7, 8],
    ...[9, 10, 11, 12, 13, 14].map((i): [number, number] => [14 - i, 8]),
  ];
  order.forEach(([x, y], i) => {
    if (at(x, y)) format |= 1 << i;
  });
  const mask = [0, 1, 2, 3, 4, 5, 6, 7].find((m) => formatBits(m) === format);
  if (mask === undefined) throw new Error("formato inválido");
  // Palavras de código.
  const reserved = functionModules(version);
  const bits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (reserved[y]?.[x]) continue;
        const dark = at(x, y) !== (MASKS[mask] as (x: number, y: number) => boolean)(x, y);
        bits.push(dark ? 1 : 0);
      }
    }
  }
  const spec = BLOCKS[version] as (typeof BLOCKS)[number];
  const lengths = spec.groups.flatMap(([count, data]) => Array<number>(count).fill(data));
  const total = lengths.reduce((a, b) => a + b, 0) + spec.ec * lengths.length;
  const words: number[] = [];
  for (let i = 0; i < total; i++) {
    words.push(bits.slice(i * 8, i * 8 + 8).reduce((acc, bit) => (acc << 1) | bit, 0));
  }
  // Desintercala.
  const blocks = lengths.map(() => ({ data: [] as number[], ec: [] as number[] }));
  let cursor = 0;
  const longest = Math.max(...lengths);
  for (let i = 0; i < longest; i++) {
    blocks.forEach((block, b) => {
      if (i < (lengths[b] as number)) block.data.push(words[cursor++] as number);
    });
  }
  for (let i = 0; i < spec.ec; i++) {
    for (const block of blocks) block.ec.push(words[cursor++] as number);
  }
  // A correção de cada bloco confere.
  for (const block of blocks) {
    expect(reedSolomon(block.data, spec.ec)).toEqual(block.ec);
  }
  const data = blocks.flatMap((block) => block.data);
  const stream = data.flatMap((byte) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (byte >> i) & 1));
  const read = (from: number, length: number) =>
    stream.slice(from, from + length).reduce((acc, bit) => (acc << 1) | bit, 0);
  expect(read(0, 4)).toBe(0b0100); // modo de bytes
  const countBits = version < 10 ? 8 : 16;
  const count = read(4, countBits);
  const bytes = Array.from({ length: count }, (_, i) => read(4 + countBits + i * 8, 8));
  return new TextDecoder().decode(Uint8Array.from(bytes));
}

describe("QR Code da placa", () => {
  it("calcula a correção de erros como o exemplo da norma (HELLO WORLD, 1-Q)", () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236];
    expect(reedSolomon(data, 13)).toEqual([168, 72, 22, 82, 217, 54, 156, 0, 46, 15, 180, 122, 16]);
  });

  it("usa o polinômio gerador (x - 1)(x - 2) = x² + 3x + 2 na divisão", () => {
    expect(reedSolomon([1], 2)).toEqual([3, 2]);
    expect(gfMulSlow(2, 0x8e)).toBe(1); // 2 · 142 = 1 em GF(256)
  });

  it("gera bits de formato e de versão conforme as tabelas da norma", () => {
    expect(formatBits(0)).toBe(0b101010000010010); // nível M, máscara 0
    expect(formatBits(5)).toBe(0b100000011001110); // nível M, máscara 5
    expect(formatBits(7)).toBe(0b100101010100000); // nível M, máscara 7
    expect(versionBits(7)).toBe(0b000111110010010100);
    expect(versionBits(10)).toBe(0b001010010011010011);
  });

  it("devolve o endereço lido de volta, do menor ao maior símbolo", () => {
    const base = "https://exemplo.com.br/imoveis/0b1c2d3e-aaaa-bbbb-cccc-1234567890ab?o=qr";
    for (const text of [
      "a",
      base,
      `${base}&finalidade=rent`,
      `${base}${"x".repeat(60)}`,
      `${base}${"y".repeat(110)}`, // versão 10
      "Imóvel à venda – São João",
    ]) {
      const code = encodeQr(text);
      expect(decode(code.modules, code.version)).toBe(text);
    }
  });

  it("usa um símbolo maior quando o endereço cresce e recusa o que não cabe", () => {
    expect(encodeQr("a").version).toBe(1);
    expect(encodeQr("x".repeat(100)).version).toBeGreaterThan(encodeQr("x".repeat(10)).version);
    expect(encodeQr("x".repeat(213)).version).toBe(10);
    expect(() => encodeQr("x".repeat(214))).toThrow(RangeError);
  });

  it("monta o SVG sem estilo nem script, com a margem obrigatória", () => {
    const code = encodeQr("https://exemplo.com.br/imoveis/1?o=qr");
    const svg = qrSvg(code);
    const total = code.size + QUIET_ZONE * 2;
    expect(svg).toContain(`viewBox="0 0 ${total} ${total}"`);
    expect(svg).not.toMatch(/<script|style=|href=/i);
    expect(svg).toContain('fill="#fff"');
  });

  it("monta o PNG em tons de cinza, com os módulos pretos e a margem branca", () => {
    const code = encodeQr("https://exemplo.com.br/imoveis/1?o=qr");
    const png = pngjs.PNG.sync.read(qrPng(code, 4));
    const side = (code.size + QUIET_ZONE * 2) * 4;
    expect([png.width, png.height]).toEqual([side, side]);
    const pixel = (x: number, y: number) => png.data[(y * side + x) * 4];
    expect(pixel(0, 0)).toBe(255); // margem
    expect(pixel(QUIET_ZONE * 4 + 1, QUIET_ZONE * 4 + 1)).toBe(0); // canto do localizador
  });
});
