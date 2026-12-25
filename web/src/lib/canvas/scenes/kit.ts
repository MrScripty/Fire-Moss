/** What the painted scenes have in common. */
import { chance } from '../chance';

/** One picture of a scene, in units that make it look the same at any size. */
export interface Paint {
  context: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** How far the board has been moved. */
  x: number;
  y: number;
  /** Seconds that the picture has been moving. */
  time: number;
  dark: boolean;
  /** Whether the sky may light up. */
  flashes: boolean;
  /** Pixels per unit. */
  density: number;
}

export type Color = readonly [red: number, green: number, blue: number];

export const rgb = ([red, green, blue]: Color, alpha = 1): string =>
  `rgb(${red} ${green} ${blue} / ${alpha})`;

export const TURN = Math.PI * 2;

/** What is far away moves a little when the board does, and never leaves. */
export const sway = (at: number, reach: number): number => Math.sin(at / 1500) * reach;

const sprites = new Map<string, HTMLCanvasElement>();

/** A thing that is drawn many times, so it is painted once. The brush works from -1 to 1. */
export function sprite(
  name: string,
  paint: (context: CanvasRenderingContext2D) => void,
  size = 128,
): HTMLCanvasElement {
  let canvas = sprites.get(name);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d');
    if (context) {
      context.setTransform(size / 2, 0, 0, size / 2, size / 2, size / 2);
      paint(context);
    }
    sprites.set(name, canvas);
  }
  return canvas;
}

/** Light that fades towards its edge. */
export function glow(color: Color): HTMLCanvasElement {
  return sprite(`glow ${color}`, (context) => {
    const fade = context.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (let step = 0; step <= 8; step += 1) {
      fade.addColorStop(step / 8, rgb(color, (1 - step / 8) ** 2.2));
    }
    context.fillStyle = fade;
    context.fillRect(-1, -1, 2, 2);
  });
}

export function stamp(
  context: CanvasRenderingContext2D,
  image: HTMLCanvasElement,
  x: number,
  y: number,
  radius: number,
  alpha: number,
): void {
  context.globalAlpha = Math.min(1, Math.max(0, alpha));
  context.drawImage(image, x - radius, y - radius, radius * 2, radius * 2);
}

interface Field {
  /** Things are spread over squares of this size. */
  square: number;
  perSquare: number;
  /** The part of the board's movement that they follow: less for what is far away. */
  follow: number;
  /** Units per second. */
  drift: readonly [across: number, down: number];
  /** How far a thing may be from its place. */
  reach: number;
  seed: number;
}

/** Calls back for everything in view of an endless field of drifting things. */
export function scatter(
  { width, height, x, y, time }: Paint,
  { square, perSquare, follow, drift, reach, seed }: Field,
  place: (x: number, y: number, pick: (what: number) => number) => void,
): void {
  const left = x * follow - drift[0] * time;
  const top = y * follow - drift[1] * time;
  const last = [
    Math.floor((left + width + reach) / square),
    Math.floor((top + height + reach) / square),
  ] as const;
  for (let row = Math.floor((top - reach) / square); row <= last[1]; row += 1) {
    for (let column = Math.floor((left - reach) / square); column <= last[0]; column += 1) {
      for (let index = 0; index < perSquare; index += 1) {
        const pick = (what: number) => chance(column, row, index, seed, what);
        place((column + pick(0)) * square - left, (row + pick(1)) * square - top, pick);
      }
    }
  }
}

export interface Region {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const layers = new WeakMap<
  HTMLCanvasElement,
  Map<string, { key: string; image: HTMLCanvasElement }>
>();

/**
 * Draws a part of the scene that does not change by itself. It is painted once
 * for each size and theme, and then only moved.
 */
export function still(
  { context, density, dark }: Paint,
  name: string,
  { left, right, top, bottom }: Region,
  { dx, dy }: { dx: number; dy: number },
  paint: (context: CanvasRenderingContext2D) => void,
): void {
  const across = Math.ceil((right - left) * density);
  const down = Math.ceil((bottom - top) * density);
  if (across < 1 || down < 1) return;
  const key = `${across} ${down} ${dark}`;
  const own = layers.get(context.canvas) ?? new Map();
  layers.set(context.canvas, own);
  let layer = own.get(name);
  if (layer?.key !== key) {
    const image = document.createElement('canvas');
    image.width = across;
    image.height = down;
    const brush = image.getContext('2d');
    if (!brush) return;
    brush.scale(density, density);
    brush.translate(-left, -top);
    paint(brush);
    layer = { key, image };
    own.set(name, layer);
  }
  // On whole pixels, which is several times faster than between them.
  context.save();
  context.resetTransform();
  context.globalAlpha = 1;
  const [x, y] = [Math.round((left + dx) * density), Math.round((top + dy) * density)];
  context.drawImage(layer.image, x, y);
  context.restore();
}

const SOFT = { width: 256, height: 72 };
let softer: CanvasRenderingContext2D | null = null;

/**
 * For large things without edges. They are painted tiny and stretched, which
 * looks the same and costs a fraction. `top` and `bottom` are parts of the height.
 */
export function soft(
  scene: Paint,
  top: number,
  bottom: number,
  paint: (scene: Paint) => void,
): void {
  const { context, width, height } = scene;
  if (!softer) {
    const canvas = document.createElement('canvas');
    canvas.width = SOFT.width;
    canvas.height = SOFT.height;
    softer = canvas.getContext('2d');
    if (!softer) return;
  }
  const tall = (bottom - top) * height;
  softer.resetTransform();
  softer.clearRect(0, 0, SOFT.width, SOFT.height);
  softer.scale(SOFT.width / width, SOFT.height / tall);
  softer.translate(0, -top * height);
  paint({ ...scene, context: softer });
  context.globalAlpha = 1;
  context.drawImage(softer.canvas, 0, top * height, width, tall);
}
