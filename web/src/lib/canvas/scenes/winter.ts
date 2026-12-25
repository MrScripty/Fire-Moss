/** Snow, and an evening just before Christmas. */
import { chance } from '../chance';
import {
  glow,
  rgb,
  scatter,
  sprite,
  stamp,
  still,
  sway,
  TURN,
  type Color,
  type Paint,
} from './kit';

const WHITE: Color = [255, 255, 255];
const AMBER: Color = [255, 186, 104];
const GOLD: Color = [255, 220, 164];
const RED: Color = [226, 84, 66];
const GREEN: Color = [92, 168, 120];

/** From far to near: small, many and slow, to large, few and out of focus. */
const DEPTHS = [
  { square: 210, perSquare: 9, follow: 0.12, fall: 11, size: 1, alpha: 0.55 },
  { square: 260, perSquare: 6, follow: 0.24, fall: 19, size: 1.7, alpha: 0.75 },
  { square: 340, perSquare: 4, follow: 0.42, fall: 30, size: 2.8, alpha: 0.85 },
  { square: 620, perSquare: 2, follow: 0.7, fall: 48, size: 7, alpha: 0.4 },
] as const;

/** White on a light board needs an edge of shade to be seen. */
function flake(dark: boolean): HTMLCanvasElement {
  if (dark) return glow(WHITE);
  return sprite('flake', (context) => {
    const fade = context.createRadialGradient(0, 0, 0, 0, 0, 1);
    fade.addColorStop(0, 'rgb(255 255 255)');
    fade.addColorStop(0.35, 'rgb(255 255 255 / 0.95)');
    fade.addColorStop(0.55, 'rgb(190 208 220 / 0.5)');
    fade.addColorStop(1, 'rgb(150 178 196 / 0)');
    context.fillStyle = fade;
    context.fillRect(-1, -1, 2, 2);
  });
}

/** Snow that falls slowly, with wind from the side in units per second. */
function drawSnow(scene: Paint, wind: number, amount = 1): void {
  const { context, time, dark } = scene;
  const image = flake(dark);
  DEPTHS.forEach(({ square, perSquare, follow, fall, size, alpha }, seed) => {
    const field = {
      square,
      perSquare: Math.round(perSquare * amount),
      follow,
      drift: [wind * (0.4 + follow), fall],
      reach: 30,
      seed,
    } as const;
    scatter(scene, field, (x, y, pick) => {
      const swing = Math.sin(time * (0.35 + pick(2) * 0.5) + pick(3) * TURN) * (6 + size * 3);
      stamp(context, image, x + swing, y, size * (1.5 + pick(4)), alpha * (0.55 + 0.45 * pick(5)));
    });
  });
}

/** A hill of snow with firs on it, seen from far away. */
interface Ridge {
  /** Parts of the height of the view. */
  at: number;
  roll: number;
  tree: number;
  /** Trees for each 100 units. */
  density: number;
  seed: number;
  ground: readonly [light: string, dark: string];
  wood: readonly [light: string, dark: string];
}

const RIDGES: readonly Ridge[] = [
  {
    at: 0.86,
    roll: 0.03,
    tree: 0.075,
    density: 6,
    seed: 3,
    ground: ['#e3ecef', '#2a3c45'],
    wood: ['#bfd0d5', '#192830'],
  },
  {
    at: 0.925,
    roll: 0.028,
    tree: 0.13,
    density: 1.7,
    seed: 8,
    ground: ['#eff4f5', '#374c55'],
    wood: ['#a3bcc0', '#14211f'],
  },
];

const hill = ({ at, roll, seed }: Ridge, x: number, height: number): number =>
  height * (at + roll * (Math.sin(x / 310 + seed) + 0.5 * Math.sin(x / 127 + seed * 2)));

/** Branches hang a little, and no two trees are the same. */
function fir(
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

function drawRidge(scene: Paint, ridge: Ridge, near: number): void {
  const { height, dark, x, y } = scene;
  const top = height * (ridge.at - ridge.tree - ridge.roll * 2 - 0.03);
  const place = {
    top,
    bottom: height * 1.03,
    margin: near + 10,
    dx: -sway(x, near),
    dy: -sway(y, near * 0.4),
  };
  still(scene, `ridge ${ridge.seed}`, place, (context, width) => {
    const tint = (pair: readonly [string, string]) => pair[dark ? 1 : 0];
    context.translate(0, -top);
    context.fillStyle = tint(ridge.wood);
    context.beginPath();
    const step = 100 / ridge.density;
    for (let at = -near - 40; at < width + near + 40; at += step) {
      const seed = Math.round(at / step) + ridge.seed * 1000;
      const spot = at + chance(seed, 5) * step;
      // They stand in groups, with clearings between them.
      if (chance(seed, 6) > 0.62 + 0.5 * Math.sin(spot / 190 + ridge.seed)) continue;
      const tall = height * ridge.tree * (0.45 + 0.55 * chance(seed, 7));
      fir(context, spot, hill(ridge, spot, height) + 3, tall, seed);
    }
    context.fill();
    const ground = context.createLinearGradient(0, height * (ridge.at - 0.03), 0, height * 1.03);
    ground.addColorStop(0, tint(ridge.ground));
    ground.addColorStop(1, dark ? '#22323a' : '#f6f9f9');
    context.fillStyle = ground;
    context.beginPath();
    context.moveTo(-near - 20, height * 1.1);
    for (let at = -near - 20; at <= width + near + 20; at += 12) {
      context.lineTo(at, hill(ridge, at, height));
    }
    context.lineTo(width + near + 20, height * 1.1);
    context.fill();
  });
}

/** Lights on a cord across the sky, so close that they are out of focus. */
const CORDS = [
  { from: [-0.04, 0.02], to: [0.6, -0.05], sag: 0.2, lamps: 11, seed: 1 },
  { from: [0.5, -0.06], to: [1.05, 0.07], sag: 0.19, lamps: 9, seed: 2 },
] as const;
const LAMPS = [AMBER, GOLD, RED, AMBER, GOLD, GREEN] as const;

/** A light out of focus: an even disc with a slightly brighter edge. */
function bokeh(color: Color): HTMLCanvasElement {
  return sprite(`bokeh ${color}`, (context) => {
    const disc = context.createRadialGradient(0, 0, 0, 0, 0, 1);
    disc.addColorStop(0, rgb(color, 0.6));
    disc.addColorStop(0.62, rgb(color, 0.68));
    disc.addColorStop(0.78, rgb(color, 0.86));
    disc.addColorStop(0.88, rgb(color, 0.42));
    disc.addColorStop(1, rgb(color, 0));
    context.fillStyle = disc;
    context.fillRect(-1, -1, 2, 2);
  });
}

function drawCords({ context, width, height, x, y, time, dark }: Paint): void {
  const unit = Math.min(width, height * 1.6);
  for (const { from, to, sag, lamps, seed } of CORDS) {
    for (let lamp = 0; lamp < lamps; lamp += 1) {
      const pick = (what: number) => chance(seed, lamp, what);
      const along = (lamp + 0.5 + (pick(1) - 0.5) * 0.35) / lamps;
      const [across, down] = [
        from[0] + (to[0] - from[0]) * along,
        from[1] + (to[1] - from[1]) * along + sag * 4 * along * (1 - along),
      ];
      const breath = 0.72 + 0.28 * Math.sin(time * (0.35 + pick(2) * 0.4) + pick(3) * TURN);
      const color = LAMPS[(lamp + seed) % LAMPS.length]!;
      const at = [
        across * width - sway(x, 34) + (pick(5) - 0.5) * 14,
        down * height - sway(y, 22) + (pick(6) - 0.5) * 18,
      ] as const;
      const radius = unit * (0.009 + 0.016 * pick(4));
      stamp(context, glow(color), ...at, radius * 4, (dark ? 0.16 : 0.2) * breath);
      stamp(context, bokeh(color), ...at, radius, (dark ? 0.34 : 0.42) * breath);
    }
  }
}

/** One fir nearby, with lights in it. */
function drawTree(scene: Paint): void {
  const { context, width, height, x, y, time, dark } = scene;
  const near = 26;
  const tall = height * 0.27;
  const foot = height * 0.965;
  const middle = width * 0.84;
  const place = {
    top: foot - tall * 1.05,
    bottom: height * 1.03,
    margin: near + 10,
    dx: -sway(x, near),
    dy: -sway(y, near * 0.4),
  };
  still(scene, 'tree', place, (brush) => {
    brush.translate(0, -place.top);
    brush.fillStyle = dark ? '#101c1a' : '#7f9f9c';
    brush.beginPath();
    fir(brush, middle, foot, tall, 21);
    brush.fill();
  });
  const [dx, dy] = [place.dx, place.dy];
  stamp(context, glow(AMBER), middle + dx, foot - tall * 0.42 + dy, tall * 0.72, dark ? 0.2 : 0.34);
  for (let light = 0; light < 30; light += 1) {
    const pick = (what: number) => chance(77, light, what);
    const down = 0.1 + 0.8 * ((light + pick(1)) / 30);
    const out = (pick(2) - 0.5) * 2 * 0.17 * down * tall;
    const breath = 0.6 + 0.4 * Math.sin(time * (0.5 + pick(3) * 0.8) + pick(4) * TURN);
    const color = LAMPS[light % LAMPS.length]!;
    const at = [middle + out + dx, foot - tall * (0.97 - down * 0.9) + dy] as const;
    stamp(context, glow(color), ...at, tall * 0.045, 0.75 * breath);
    stamp(context, glow(dark ? GOLD : WHITE), ...at, tall * 0.013, breath);
  }
  const star = [middle + dx, foot - tall * 1.0 + dy] as const;
  stamp(context, glow(GOLD), ...star, tall * 0.16, 0.6 + 0.15 * Math.sin(time * 0.7));
  stamp(context, glow(dark ? WHITE : AMBER), ...star, tall * 0.035, 1);
}

export function drawChristmas(scene: Paint): void {
  drawCords(scene);
  drawRidge(scene, RIDGES[0]!, 8);
  drawRidge(scene, RIDGES[1]!, 18);
  drawTree(scene);
  drawSnow(scene, 5);
}
