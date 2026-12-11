import { type Bitmap, solid } from "../media/variants.js";

/**
 * Inicial do nome do site desenhada em pixels, para o ícone do painel
 * instalável sem logotipo (#233, ADR-021). O iPhone só aceita ícone em PNG, e o
 * servidor não tem fonte nem rasterizador: cada caractere é um conjunto de
 * traços (linhas e arcos) numa caixa de 100 unidades de altura, desenhado com
 * espessura fixa e borda suavizada pela distância de cada pixel ao traço.
 */

type Point = readonly [x: number, y: number];
type Stroke = readonly Point[];

/** Arco de elipse de `from` a `to` graus (0 = direita, 90 = embaixo; y cresce para baixo). */
function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number): Point[] {
  const steps = Math.max(4, Math.ceil(Math.abs(to - from) / 7.5));
  const points: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    points.push([cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)]);
  }
  return points;
}

const line = (...points: Point[]): Point[] => points;

/** Traços de cada caractere; altura de 0 (topo) a 100 (base). */
const GLYPHS: Record<string, readonly Stroke[]> = {
  A: [line([0, 100], [35, 0], [70, 100]), line([13, 64], [57, 64])],
  B: [
    line([0, 100], [0, 0], [33, 0]),
    arc(33, 25, 25, 25, -90, 90),
    line([33, 50], [0, 50], [38, 50]),
    arc(38, 75, 27, 25, -90, 90),
    line([38, 100], [0, 100]),
  ],
  C: [arc(45, 50, 45, 50, -40, -320)],
  D: [line([0, 100], [0, 0], [28, 0]), arc(28, 50, 42, 50, -90, 90), line([28, 100], [0, 100])],
  E: [line([60, 0], [0, 0], [0, 100], [60, 100]), line([0, 50], [50, 50])],
  F: [line([60, 0], [0, 0], [0, 100]), line([0, 50], [50, 50])],
  G: [arc(45, 50, 45, 50, -45, -360), line([90, 50], [52, 50])],
  H: [line([0, 0], [0, 100]), line([70, 0], [70, 100]), line([0, 50], [70, 50])],
  I: [line([0, 0], [0, 100])],
  J: [line([50, 0], [50, 70]), arc(25, 70, 25, 30, 0, 180)],
  K: [line([0, 0], [0, 100]), line([65, 0], [0, 62]), line([22, 42], [68, 100])],
  L: [line([0, 0], [0, 100], [60, 100])],
  M: [line([0, 100], [0, 0], [42, 70], [84, 0], [84, 100])],
  N: [line([0, 100], [0, 0], [70, 100], [70, 0])],
  O: [arc(45, 50, 45, 50, 0, 360)],
  P: [line([0, 100], [0, 0], [35, 0]), arc(35, 27, 27, 27, -90, 90), line([35, 54], [0, 54])],
  Q: [arc(45, 50, 45, 50, 0, 360), line([56, 70], [90, 104])],
  R: [
    line([0, 100], [0, 0], [35, 0]),
    arc(35, 27, 27, 27, -90, 90),
    line([35, 54], [0, 54]),
    line([30, 54], [65, 100]),
  ],
  S: [arc(33, 26, 30, 24, -25, -270), arc(35, 75, 32, 25, -90, 155)],
  T: [line([0, 0], [70, 0]), line([35, 0], [35, 100])],
  U: [line([0, 0], [0, 65]), arc(35, 65, 35, 35, 180, 0), line([70, 65], [70, 0])],
  V: [line([0, 0], [35, 100], [70, 0])],
  W: [line([0, 0], [22, 100], [45, 30], [68, 100], [90, 0])],
  X: [line([0, 0], [70, 100]), line([70, 0], [0, 100])],
  Y: [line([0, 0], [35, 50], [70, 0]), line([35, 50], [35, 100])],
  Z: [line([0, 0], [70, 0], [0, 100], [70, 100])],
  "0": [arc(30, 50, 30, 50, 0, 360)],
  "1": [line([0, 18], [25, 0], [25, 100])],
  "2": [arc(30, 28, 30, 28, -165, 20), line([58, 38], [0, 100], [62, 100])],
  "3": [arc(30, 25, 28, 25, -160, 90), arc(30, 74, 30, 26, -90, 160)],
  "4": [line([45, 100], [45, 0], [0, 70], [65, 70])],
  "5": [line([60, 0], [5, 0], [2, 46]), arc(30, 68, 32, 32, -130, 150)],
  "6": [arc(32, 68, 30, 30, 0, 360), line([3, 62], [45, 0])],
  "7": [line([0, 0], [62, 0], [20, 100])],
  "8": [arc(30, 25, 25, 25, 0, 360), arc(30, 73, 30, 27, 0, 360)],
  "9": [arc(30, 32, 30, 30, 0, 360), line([58, 40], [18, 100])],
};

/** Casa: o desenho quando o nome não tem letra nem algarismo latino. */
const HOUSE: readonly Stroke[] = [
  line([0, 45], [45, 0], [90, 45]),
  line([12, 34], [12, 100], [78, 100], [78, 34]),
];

/** Espessura do traço, nas unidades da caixa de 100. */
const STROKE = 16;

/**
 * Caractere desenhado para o nome: a primeira letra ou algarismo, sem acento
 * ("Ágata" vira A). Sem nenhum, null (o ícone mostra a casa).
 */
export function initialOf(name: string): string | null {
  const plain = name
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .toUpperCase();
  for (const char of plain) if (char in GLYPHS) return char;
  return null;
}

/** Segmentos (x1, y1, x2, y2) dos traços, em pixels. */
function segments(strokes: readonly Stroke[], scale: number, dx: number, dy: number): number[] {
  const out: number[] = [];
  for (const stroke of strokes) {
    for (let i = 0; i < stroke.length; i++) {
      const [ax, ay] = stroke[i] as Point;
      const [bx, by] = (stroke[i + 1] ?? stroke[i]) as Point;
      if (i > 0 && i === stroke.length - 1) break;
      out.push(ax * scale + dx, ay * scale + dy, bx * scale + dx, by * scale + dy);
    }
  }
  return out;
}

/** Distância do ponto (px, py) ao segmento mais próximo. */
function distance(px: number, py: number, list: number[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < list.length; i += 4) {
    const ax = list[i] as number;
    const ay = list[i + 1] as number;
    const vx = (list[i + 2] as number) - ax;
    const vy = (list[i + 3] as number) - ay;
    const length = vx * vx + vy * vy;
    const t =
      length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / length));
    const ex = px - (ax + t * vx);
    const ey = py - (ay + t * vy);
    const d = ex * ex + ey * ey;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** Cor #rrggbb em [r, g, b]. */
export function rgbOf(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

/**
 * Ícone quadrado de `size` px: a inicial (ou a casa) na cor `ink`, sobre a cor
 * `background`, centralizada e com altura de `height` × o lado.
 */
export function initialIcon(
  initial: string | null,
  {
    size,
    height,
    background,
    ink,
  }: { size: number; height: number; background: string; ink: string },
): Bitmap {
  const strokes = (initial ? GLYPHS[initial] : undefined) ?? HOUSE;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const stroke of strokes) {
    for (const [x, y] of stroke) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  // A altura da caixa inteira (100 + o traço) ocupa `height` do lado.
  const scale = (size * height) / (100 + STROKE);
  const half = (STROKE / 2) * scale;
  const dx = size / 2 - ((minX + maxX) / 2) * scale;
  const dy = size / 2 - ((minY + maxY) / 2) * scale;
  const list = segments(strokes, scale, dx, dy);

  const image = solid(size, rgbOf(background));
  const [r, g, b] = rgbOf(ink);
  const [br, bg, bb] = rgbOf(background);
  const left = Math.max(0, Math.floor(minX * scale + dx - half - 1));
  const right = Math.min(size - 1, Math.ceil(maxX * scale + dx + half + 1));
  const top = Math.max(0, Math.floor(minY * scale + dy - half - 1));
  const bottom = Math.min(size - 1, Math.ceil(maxY * scale + dy + half + 1));
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      // Cobertura do pixel: 1 dentro do traço, 0 fora, suavizada em 1 px na borda.
      const coverage = Math.max(0, Math.min(1, half - distance(x + 0.5, y + 0.5, list) + 0.5));
      if (coverage === 0) continue;
      const i = (y * size + x) * 4;
      image.data[i] = Math.round(r * coverage + br * (1 - coverage));
      image.data[i + 1] = Math.round(g * coverage + bg * (1 - coverage));
      image.data[i + 2] = Math.round(b * coverage + bb * (1 - coverage));
    }
  }
  return image;
}
