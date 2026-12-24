/** Moving pictures behind a board: slow, faint, and the same at the same moment. */
import type { View } from './pattern';

const WIDTH = 96;
const HEIGHT = 54;
/** Where each curtain hangs, how it sways, and its colour. */
const CURTAINS = [
  { at: 0.42, reach: 0.44, waves: 1.3, speed: 0.11, start: 0.3, color: [64, 190, 130] },
  { at: 0.3, reach: 0.36, waves: 1.9, speed: -0.08, start: 2.2, color: [70, 140, 215] },
  { at: 0.58, reach: 0.34, waves: 1.6, speed: 0.06, start: 4.6, color: [160, 105, 205] },
] as const;

/** Curtains of light. Tiny, because the page stretches it, which also softens it. */
export function drawAurora(context: CanvasRenderingContext2D, view: View): void {
  const { canvas } = context;
  if (canvas.width !== WIDTH) canvas.width = WIDTH;
  if (canvas.height !== HEIGHT) canvas.height = HEIGHT;
  const image = context.createImageData(WIDTH, HEIGHT);
  const { data } = image;
  const t = view.time;
  // Far away, so it follows the board only a little.
  const [dx, dy] = [(view.x * view.zoom) / 9000, Math.sin((view.y * view.zoom) / 1800) * 0.08];
  for (let column = 0; column < WIDTH; column += 1) {
    const x = column / WIDTH + dx;
    const curtains = CURTAINS.map(({ at, reach, waves, speed, start, color }) => {
      const angle = x * waves * Math.PI * 2 + start;
      const foot =
        at + 0.13 * Math.sin(angle + t * speed) + 0.06 * Math.sin(angle * 2.3 - t * speed * 1.7);
      const glow = 0.62 + 0.38 * Math.sin(angle * 1.7 + t * speed * 2.1);
      return { foot: foot + 0.12 - dy, reach, glow, color };
    });
    for (let row = 0; row < HEIGHT; row += 1) {
      const y = row / HEIGHT;
      let [red, green, blue, sum] = [0, 0, 0, 0];
      for (const { foot, reach, glow, color } of curtains) {
        // Fades slowly upwards and quickly below the foot.
        const away = foot - y;
        const strength = glow * Math.exp(-((away / (away > 0 ? reach : 0.13)) ** 2));
        red += color[0] * strength;
        green += color[1] * strength;
        blue += color[2] * strength;
        sum += strength;
      }
      const at = (row * WIDTH + column) * 4;
      data[at] = red / sum;
      data[at + 1] = green / sum;
      data[at + 2] = blue / sum;
      data[at + 3] = 70 * (1 - Math.exp(-sum));
    }
  }
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.putImageData(image, 0, 0);
}

/** Embers live in squares of this many pixels, so that they are spread evenly. */
const SQUARE = 300;
const PER_SQUARE = 7;
/** How far an ember rises in its life. */
const RISE = 170;

/** Always the same number from 0 to 1 for the same input. */
function chance(...seeds: number[]): number {
  let hash = 2166136261;
  for (const seed of seeds) {
    hash = Math.imul(hash ^ (seed | 0), 16777619);
    hash = Math.imul(hash ^ (hash >>> 15), 2246822519);
  }
  return ((hash ^ (hash >>> 13)) >>> 0) / 2 ** 32;
}

/** Sparks that rise, waver and go out. */
export function drawEmbers(context: CanvasRenderingContext2D, view: View): void {
  const { width, height, time, small } = view;
  const scale = small ? 0.14 : 1;
  const [square, rise] = [SQUARE * scale, RISE * scale];
  // They float behind the board, so they move a little less than it does.
  const [left, top] = [view.x * view.zoom * 0.6, view.y * view.zoom * 0.6];
  context.fillStyle = view.color;
  for (let row = Math.floor(top / square); row * square < top + height + rise; row += 1) {
    for (let column = Math.floor(left / square) - 1; column * square < left + width; column += 1) {
      for (let index = 0; index < PER_SQUARE; index += 1) {
        const life = 11 + 9 * chance(column, row, index);
        const lived = time / life + chance(index, column, row, 1);
        const turn = Math.floor(lived);
        const age = lived - turn;
        const pick = (what: number) => chance(column, row, index, turn, what);
        const sway = Math.sin(age * 7 + pick(3) * 6) * 14 * scale;
        const x = (column + pick(1)) * square + sway - left;
        const y = (row + pick(2)) * square - age * rise - top;
        const flicker = 0.8 + 0.2 * Math.sin(time * (1.5 + pick(4) * 2) + pick(5) * 6);
        const strength = Math.sin(age * Math.PI) * flicker * (0.35 + 0.65 * pick(6));
        const radius = (0.9 + 1.3 * pick(7)) * (small ? 0.6 : 1);
        for (const [size, alpha] of GLOW) {
          context.globalAlpha = strength * alpha;
          context.beginPath();
          context.arc(x, y, radius * size, 0, Math.PI * 2);
          context.fill();
        }
      }
    }
  }
  context.globalAlpha = 1;
}

/** Circles inside each other: how large, and how strong. */
const GLOW = [
  [6, 0.05],
  [3.4, 0.09],
  [1.9, 0.18],
  [1, 0.8],
] as const;
