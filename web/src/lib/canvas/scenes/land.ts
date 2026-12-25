/** Hills, trees and haze: what the scenes have far away at the bottom. */
import { chance } from '../chance';
import { glow, soft, still, sway, TURN, type Color, type Paint } from './kit';

/** For the light and the dark theme. */
export type Tints = readonly [light: string, dark: string];

export interface Ridge {
  /** Parts of the height of the view. */
  at: number;
  roll: number;
  /** How far it moves with the board, in units. */
  near: number;
  seed: number;
  ground: Tints;
  /** What the ground turns into at the bottom of the view. */
  foot: Tints;
  woods?: {
    /** Of the tallest tree, as a part of the height of the view. */
    tall: number;
    /** Trees for each 100 units, if they stood everywhere. */
    dense: number;
    /** From 0 for a few groups to 1 for a forest. */
    cover: number;
    tint: Tints;
  };
}

export const hill = ({ at, roll, seed }: Ridge, x: number, height: number): number =>
  height * (at + roll * (Math.sin(x / 310 + seed) + 0.5 * Math.sin(x / 127 + seed * 2)));

/** Where something that stands on a ridge is, as far as the board has moved it. */
export const shift = ({ x, y }: Paint, near: number) => ({
  dx: -sway(x, near),
  dy: -sway(y, near * 0.4),
});

/** Branches hang a little, and no two trees are the same. */
export function fir(
  context: CanvasRenderingContext2D,
  x: number,
  foot: number,
  height: number,
  seed: number,
): void {
  const tiers = Math.round(7 + chance(seed, 1) * 3 + height / 40);
  const half = height * (0.17 + 0.05 * chance(seed, 2));
  const crown = foot - height * 0.07;
  const branch = (direction: 1 | -1, tier: number) => {
    const share = (tier / tiers) ** 0.92;
    const y = crown - height * 0.93 * (1 - share);
    const out = half * share * (0.8 + 0.4 * chance(seed, tier, direction));
    return { y, tip: x + direction * out, bend: x + direction * out * 0.42 };
  };
  const drop = (height / tiers) * 0.5;
  context.moveTo(x, foot - height);
  for (let tier = 1; tier <= tiers; tier += 1) {
    const { y, tip, bend } = branch(1, tier);
    context.quadraticCurveTo(bend, y - drop * 0.6, tip, y);
    context.quadraticCurveTo(bend, y + drop * 0.1, x + (bend - x) * 0.9, y - drop * 0.35);
  }
  context.lineTo(x + height * 0.016, crown);
  context.lineTo(x + height * 0.02, foot);
  context.lineTo(x - height * 0.02, foot);
  context.lineTo(x - height * 0.016, crown);
  for (let tier = tiers; tier >= 1; tier -= 1) {
    const { y, tip, bend } = branch(-1, tier);
    context.lineTo(x + (bend - x) * 0.9, y - drop * 0.35);
    context.quadraticCurveTo(bend, y + drop * 0.1, tip, y);
    context.quadraticCurveTo(bend, y - drop * 0.6, x + (bend - x) * 0.3, y - drop * 1.7);
  }
  context.closePath();
}

/** What else grows on a ridge, up to a part of the height of the view. */
interface Growth {
  tall: number;
  paint: (context: CanvasRenderingContext2D) => void;
}

export function drawRidge(scene: Paint, ridge: Ridge, growth?: Growth): void {
  const { width, height, dark } = scene;
  const { near, woods, seed } = ridge;
  const [left, right] = [-near - 10, width + near + 10];
  const tallest = Math.max(woods?.tall ?? 0, growth?.tall ?? 0);
  const top = height * (ridge.at - tallest - ridge.roll * 1.5 - 0.02);
  const region = { left, right, top, bottom: height * 1.03 };
  still(scene, `ridge ${seed}`, region, shift(scene, near), (context) => {
    const tint = (tints: Tints) => tints[dark ? 1 : 0];
    growth?.paint(context);
    if (woods) {
      context.fillStyle = tint(woods.tint);
      context.beginPath();
      const step = 100 / woods.dense;
      for (let at = left - 30; at < right + 30; at += step) {
        const tree = Math.round(at / step) + seed * 1000;
        const spot = at + chance(tree, 5) * step;
        // They stand in groups, with clearings between them.
        const grove = 0.62 + 0.5 * Math.sin(spot / 190 + seed);
        if (chance(tree, 6) > grove + woods.cover) continue;
        const tall = height * woods.tall * (0.45 + 0.55 * chance(tree, 7));
        fir(context, spot, hill(ridge, spot, height) + 3, tall, tree);
      }
      context.fill();
    }
    const ground = context.createLinearGradient(0, height * (ridge.at - 0.03), 0, height * 1.03);
    ground.addColorStop(0, tint(ridge.ground));
    ground.addColorStop(1, tint(ridge.foot));
    context.fillStyle = ground;
    context.beginPath();
    context.moveTo(left, height * 1.1);
    for (let at = left; at < right + 12; at += 12) context.lineTo(at, hill(ridge, at, height));
    context.lineTo(right + 12, height * 1.1);
    context.fill();
  });
}

interface Haze {
  color: Color;
  alpha: number;
  /** Parts of the height of the view. */
  at: number;
  thick: number;
  /** Units per second. */
  drift: number;
  banks: number;
  seed: number;
}

/** Long banks of mist or cloud that pass slowly. */
export function drawHaze(scene: Paint, haze: Haze): void {
  const { at, thick } = haze;
  soft(scene, at - thick * 1.9, at + thick * 1.9, (tiny) => paintBanks(tiny, haze));
}

function paintBanks(scene: Paint, { color, alpha, at, thick, drift, banks, seed }: Haze): void {
  const { context, width, height, x, y, time } = scene;
  const image = glow(color);
  // Each leaves the view completely before it comes back on the other side.
  const span = width * 2.4;
  for (let bank = 0; bank < banks; bank += 1) {
    const pick = (what: number) => chance(seed, bank, what);
    const moved = time * drift * (0.6 + 0.8 * pick(1)) - x * 0.06;
    const spot = ((bank + pick(2) * 0.7) / banks) * span + moved;
    const across = (((spot % span) + span) % span) - width * 0.7;
    const down = height * (at + (pick(3) - 0.5) * thick) - sway(y, 14);
    const [wide, tall] = [width * (0.38 + 0.3 * pick(4)), height * thick * (0.7 + 0.6 * pick(5))];
    const breath = 0.8 + 0.2 * Math.sin(time * 0.12 + pick(6) * TURN);
    context.globalAlpha = alpha * breath;
    context.drawImage(image, across - wide, down - tall, wide * 2, tall * 2);
  }
}

/** A bare branch, and where its twigs end. */
export function branch(
  context: CanvasRenderingContext2D,
  from: { x: number; y: number; angle: number; length: number; width: number },
  seed: number,
  depth = 5,
): { x: number; y: number }[] {
  const { x, y, angle, length, width } = from;
  const pick = (what: number) => chance(seed, depth, what);
  const bend = angle + (pick(1) - 0.5) * 0.9;
  const middle = { x: x + Math.cos(angle) * length * 0.5, y: y + Math.sin(angle) * length * 0.5 };
  const end = {
    x: middle.x + Math.cos(bend) * length * 0.55,
    y: middle.y + Math.sin(bend) * length * 0.55,
  };
  context.lineWidth = width;
  context.beginPath();
  context.moveTo(x, y);
  context.quadraticCurveTo(middle.x, middle.y, end.x, end.y);
  context.stroke();
  if (depth === 0) return [end];
  const next = (turn: number, share: number, more: number) =>
    branch(
      context,
      { ...end, angle: bend + turn, length: length * share, width: width * 0.66 },
      seed * 3 + more,
      depth - 1,
    );
  return [
    end,
    ...next(-0.3 - 0.35 * pick(2), 0.62 + 0.2 * pick(3), 1),
    ...next(0.3 + 0.4 * pick(4), 0.6 + 0.2 * pick(5), 2),
  ];
}
