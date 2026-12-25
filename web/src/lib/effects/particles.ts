/** What drifts off items that come and go: small, short-lived, and never very much of it. */
import type { Point } from '../canvas/geometry';

/** The most that is in the air at once, however much happens. */
export const MOST = 240;

/** What one kind does. Sizes are pixels on the screen, and times are seconds. */
interface Manner {
  life: readonly [number, number];
  size: readonly [number, number];
  /** How fast it sets off, and how quickly that is lost. */
  speed: readonly [number, number];
  drag: number;
  /** Down is positive. */
  pull: number;
  sway: number;
  turn: number;
}

const MANNERS = {
  spore: {
    life: [0.7, 1.3],
    size: [0.8, 2.6],
    speed: [40, 130],
    drag: 2.8,
    pull: -22,
    sway: 12,
    turn: 0,
  },
  ember: {
    life: [0.45, 1],
    size: [0.8, 2.3],
    speed: [14, 60],
    drag: 1.6,
    pull: -230,
    sway: 16,
    turn: 0,
  },
  ash: {
    life: [0.5, 0.9],
    size: [1.6, 3.2],
    speed: [10, 40],
    drag: 2,
    pull: -60,
    sway: 16,
    turn: 4,
  },
  flake: {
    life: [0.8, 1.4],
    size: [2.4, 5],
    speed: [30, 90],
    drag: 2.4,
    pull: 44,
    sway: 13,
    turn: 1.4,
  },
  light: {
    life: [0.6, 1.1],
    size: [1.7, 2.5],
    speed: [20, 70],
    drag: 3,
    pull: 8,
    sway: 4,
    turn: 0,
  },
  spark: {
    life: [0.45, 0.95],
    size: [1.1, 1.9],
    speed: [80, 220],
    drag: 2.8,
    pull: 150,
    sway: 0,
    turn: 0,
  },
  paper: {
    life: [0.7, 1.2],
    size: [2.4, 4],
    speed: [30, 90],
    drag: 2.4,
    pull: 90,
    sway: 18,
    turn: 5,
  },
  smoke: {
    life: [0.7, 1.2],
    size: [9, 17],
    speed: [6, 20],
    drag: 1.8,
    pull: -46,
    sway: 8,
    turn: 0,
  },
  bat: { life: [1, 1.4], size: [9, 13], speed: [70, 120], drag: 0.5, pull: -60, sway: 26, turn: 0 },
} as const satisfies Record<string, Manner>;

export type Kind = keyof typeof MANNERS;

interface Particle {
  kind: Kind;
  x: number;
  y: number;
  /** Pixels per second. */
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
  /** Differs for each, so that they do not move in step. */
  own: number;
}

export interface View extends Point {
  zoom: number;
}

const between = ([least, most]: readonly [number, number]) =>
  least + Math.random() * (most - least);

export class Particles {
  #all: Particle[] = [];

  get count(): number {
    return this.#all.length;
  }

  clear(): void {
    this.#all = [];
  }

  /** `towards` is an angle, and `after` how many seconds until it can be seen. */
  add(kind: Kind, { x, y }: Point, color: string, towards: number, after = 0): void {
    if (this.#all.length >= MOST) return;
    const { life, size, speed } = MANNERS[kind];
    const angle = towards + (Math.random() - 0.5) * 1.5;
    const pace = between(speed);
    this.#all.push({
      kind,
      x,
      y,
      vx: Math.cos(angle) * pace,
      vy: Math.sin(angle) * pace,
      age: -after,
      life: between(life),
      size: between(size),
      color,
      own: Math.random() * Math.PI * 2,
    });
  }

  /** They live on the board, so they stay where they are when it moves. */
  step(seconds: number, zoom: number): void {
    for (const one of this.#all) {
      one.age += seconds;
      if (one.age < 0) continue;
      const { drag, pull, sway } = MANNERS[one.kind];
      const kept = Math.exp(-drag * seconds);
      one.vx *= kept;
      one.vy = one.vy * kept + pull * seconds;
      const aside = Math.cos(one.age * 5 + one.own) * sway;
      one.x += ((one.vx + aside) * seconds) / zoom;
      one.y += (one.vy * seconds) / zoom;
    }
    this.#all = this.#all.filter(({ age, life }) => age < life);
  }

  draw(context: CanvasRenderingContext2D, view: View): void {
    // Seen from far away, the same amount would bury the items.
    const scale = Math.min(1.25, Math.max(0.5, Math.sqrt(view.zoom)));
    for (const one of this.#all) {
      if (one.age < 0) continue;
      const through = one.age / one.life;
      const [x, y] = [(one.x - view.x) * view.zoom, (one.y - view.y) * view.zoom];
      context.save();
      context.translate(x, y);
      context.scale(scale, scale);
      context.globalAlpha = Math.min(1, through * 9) * (1 - through) ** 0.8;
      context.fillStyle = one.color;
      context.strokeStyle = one.color;
      DRAW[one.kind](context, one, through);
      context.restore();
    }
  }
}

type Draw = (context: CanvasRenderingContext2D, one: Particle, through: number) => void;

const DOT_PX = 64;
const dots = new Map<string, HTMLCanvasElement>();

/** A soft round picture of one colour (`#rrggbb`), from the middle outwards: where, and how strong. */
function dot(color: string, fading: readonly (readonly [at: number, strength: number])[]) {
  const key = `${color} ${fading.join()}`;
  let picture = dots.get(key);
  if (!picture) {
    picture = document.createElement('canvas');
    picture.width = DOT_PX;
    picture.height = DOT_PX;
    const context = picture.getContext('2d');
    const half = DOT_PX / 2;
    const gradient = context?.createRadialGradient(half, half, 0, half, half, half);
    if (context && gradient) {
      for (const [at, strength] of fading) {
        const alpha = Math.round(strength * 255)
          .toString(16)
          .padStart(2, '0');
        gradient.addColorStop(at, color + alpha);
      }
      context.fillStyle = gradient;
      context.fillRect(0, 0, DOT_PX, DOT_PX);
    }
    dots.set(key, picture);
  }
  return picture;
}

/** A bright dot with a halo, which reaches this many times as far. */
const HALO = 5;
const FAINT = [
  [0, 1],
  [0.17, 1],
  [0.24, 0.3],
  [0.5, 0.09],
  [1, 0],
] as const;
const STRONG = [
  [0, 1],
  [0.17, 1],
  [0.24, 0.5],
  [0.5, 0.17],
  [1, 0],
] as const;
const CLOUD = [
  [0, 0.2],
  [0.4, 0.13],
  [0.75, 0.04],
  [1, 0],
] as const;

function glow(
  context: CanvasRenderingContext2D,
  color: string,
  radius: number,
  fading: Parameters<typeof dot>[1],
): void {
  const reach = radius * HALO;
  context.drawImage(dot(color, fading), -reach, -reach, reach * 2, reach * 2);
}

const DRAW: Record<Kind, Draw> = {
  spore: (context, { size, color }) => glow(context, color, size, FAINT),
  ember: (context, { size, color }, through) =>
    glow(context, color, size * (1 - through * 0.55), STRONG),
  light: (context, { size, age, own, color }) => {
    context.globalAlpha *= 0.65 + 0.35 * Math.sin(age * 16 + own);
    glow(context, color, size, STRONG);
  },
  ash: (context, { size, age, own }) => {
    context.rotate(own + age * MANNERS.ash.turn);
    context.beginPath();
    context.moveTo(-size, -size * 0.3);
    context.lineTo(size * 0.2, -size * 0.7);
    context.lineTo(size, size * 0.2);
    context.lineTo(-size * 0.4, size * 0.6);
    context.fill();
  },
  flake: (context, { size, age, own, color }) => {
    if (size < 3.4) {
      glow(context, color, size * 0.55, FAINT);
      return;
    }
    context.rotate(own + age * MANNERS.flake.turn);
    context.lineWidth = 0.9;
    context.lineCap = 'round';
    context.beginPath();
    for (let arm = 0; arm < 6; arm += 1) {
      context.rotate(Math.PI / 3);
      context.moveTo(0, 0);
      context.lineTo(0, size);
      context.moveTo(-size * 0.3, size * 0.85);
      context.lineTo(0, size * 0.55);
      context.lineTo(size * 0.3, size * 0.85);
    }
    context.stroke();
  },
  spark: (context, { size, vx, vy }) => {
    context.lineWidth = size;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(-vx * 0.06, -vy * 0.06);
    context.stroke();
  },
  paper: (context, { size, age, own }) => {
    context.rotate(own + age * MANNERS.paper.turn);
    // Turning over while it falls.
    context.scale(1, Math.max(0.15, Math.abs(Math.cos(age * 9 + own))));
    context.fillRect(-size, -size * 0.6, size * 2, size * 1.2);
  },
  smoke: (context, { size, color }, through) => {
    const radius = size * (1 + through * 1.4);
    context.drawImage(dot(color, CLOUD), -radius, -radius, radius * 2, radius * 2);
  },
  bat: (context, { size, age, own, vx }) => {
    context.rotate(Math.max(-0.4, Math.min(0.4, vx / 200)));
    const lift = Math.sin(age * 26 + own) * 0.55;
    context.scale(size, size);
    context.beginPath();
    for (const side of [-1, 1]) {
      context.moveTo(0, -0.28);
      context.quadraticCurveTo(side * 0.5, -0.35 - lift, side * 1.5, -0.3 - lift);
      context.quadraticCurveTo(side * 1.25, 0.05 - lift * 0.6, side * 1.05, 0.18 - lift * 0.5);
      context.quadraticCurveTo(side * 0.85, -0.02 - lift * 0.3, side * 0.6, 0.22 - lift * 0.2);
      context.quadraticCurveTo(side * 0.35, 0.05, 0, 0.42);
    }
    context.fill();
    // The head, with its ears.
    context.beginPath();
    context.moveTo(-0.2, -0.5);
    context.lineTo(-0.07, -0.38);
    context.lineTo(0.07, -0.38);
    context.lineTo(0.2, -0.5);
    context.lineTo(0.17, -0.12);
    context.lineTo(-0.17, -0.12);
    context.fill();
  },
};
