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
import { drawHaze, drawRidge, fir, shift, type Ridge } from './land';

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

const FAR: Ridge = {
  at: 0.86,
  roll: 0.03,
  near: 8,
  seed: 3,
  ground: ['#e3ecef', '#2a3c45'],
  foot: ['#f6f9f9', '#22323a'],
  woods: { tall: 0.075, dense: 6, cover: 0, tint: ['#bfd0d5', '#192830'] },
};
const NEAR: Ridge = {
  at: 0.925,
  roll: 0.028,
  near: 18,
  seed: 8,
  ground: ['#eff4f5', '#374c55'],
  foot: ['#f6f9f9', '#22323a'],
  woods: { tall: 0.13, dense: 1.7, cover: 0, tint: ['#a3bcc0', '#14211f'] },
};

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
  const { context, width, height, time, dark } = scene;
  const near = 26;
  const tall = height * 0.27;
  const foot = height * 0.965;
  const middle = width * 0.84;
  const region = {
    left: middle - tall * 0.3,
    right: middle + tall * 0.3,
    top: foot - tall * 1.05,
    bottom: foot + 2,
  };
  const { dx, dy } = shift(scene, near);
  still(scene, 'tree', region, { dx, dy }, (brush) => {
    brush.fillStyle = dark ? '#101c1a' : '#7f9f9c';
    brush.beginPath();
    fir(brush, middle, foot, tall, 21);
    brush.fill();
  });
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
  drawRidge(scene, FAR);
  drawRidge(scene, NEAR);
  drawTree(scene);
  drawSnow(scene, 5);
}

export function drawSnowfall(scene: Paint): void {
  drawRidge(scene, FAR);
  drawHaze(scene, {
    color: scene.dark ? [150, 176, 190] : WHITE,
    alpha: scene.dark ? 0.12 : 0.6,
    at: 0.88,
    thick: 0.13,
    drift: 14,
    banks: 6,
    seed: 5,
  });
  drawRidge(scene, NEAR);
  drawSnow(scene, 26, 1.8);
}
