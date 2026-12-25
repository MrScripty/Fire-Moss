/** Halloween: a low moon, fog between bare trees, and whoever lives there. */
import { chance } from '../chance';
import { glow, sprite, stamp, sway, TURN, type Color, type Paint } from './kit';
import { branch, drawHaze, drawRidge, hill, shift, type Ridge, type Tints } from './land';

const CANDLE: Color = [255, 158, 62];
const FOG = { light: [250, 244, 246], dark: [128, 116, 142] } as const;

const FAR: Ridge = {
  at: 0.85,
  roll: 0.03,
  near: 8,
  seed: 14,
  ground: ['#c9bcc8', '#231d2c'],
  foot: ['#dccfd2', '#1c1723'],
};
const NEAR: Ridge = {
  at: 0.94,
  roll: 0.028,
  near: 20,
  seed: 2,
  ground: ['#a596a8', '#15111b'],
  foot: ['#bbaebb', '#110e16'],
};

function moon(dark: boolean): HTMLCanvasElement {
  const face = dark ? '#f2d8a4' : '#fff6e2';
  return sprite(
    `moon ${dark}`,
    (context) => {
      context.beginPath();
      context.arc(0, 0, 0.97, 0, TURN);
      context.fillStyle = face;
      context.fill();
      context.clip();
      const sea = glow(dark ? [168, 122, 74] : [214, 186, 160]);
      for (const [x, y, radius] of [
        [-0.4, -0.36, 0.8],
        [-0.12, -0.12, 0.75],
        [0.3, -0.42, 0.7],
        [0.42, 0.02, 0.62],
        [-0.6, 0.14, 0.6],
        [0.04, 0.62, 0.44],
      ] as const) {
        stamp(context, sea, x, y, radius, 0.5);
      }
      // The edge turns away from the light.
      const edge = context.createRadialGradient(-0.1, -0.1, 0.55, 0, 0, 1);
      edge.addColorStop(0, 'rgb(120 80 60 / 0)');
      edge.addColorStop(1, dark ? 'rgb(96 58 34 / 0.45)' : 'rgb(214 180 150 / 0.4)');
      context.globalAlpha = 1;
      context.fillStyle = edge;
      context.fillRect(-1, -1, 2, 2);
    },
    384,
  );
}

function drawMoon(scene: Paint): { x: number; y: number; radius: number } {
  const { context, width, height, x, y, dark } = scene;
  const radius = height * 0.105;
  const center = { x: width * 0.72 - sway(x, 5), y: height * 0.27 - sway(y, 4) };
  const light: Color = dark ? [240, 176, 98] : [255, 250, 236];
  stamp(context, glow(light), center.x, center.y, radius * 4.6, dark ? 0.3 : 0.85);
  stamp(context, moon(dark), center.x, center.y, radius, dark ? 0.9 : 0.95);
  return { ...center, radius };
}

/** Trees that lost their leaves, mostly at the edges, where they leave room. */
const TREES = [
  { at: 0.055, tall: 0.16, lean: -1.42, seed: 5 },
  { at: 0.2, tall: 0.085, lean: -1.66, seed: 9 },
  { at: 0.925, tall: 0.15, lean: -1.72, seed: 4 },
] as const;
const FAR_TREES = [
  { at: 0.31, tall: 0.05, lean: -1.5, seed: 12 },
  { at: 0.375, tall: 0.036, lean: -1.7, seed: 13 },
  { at: 0.6, tall: 0.045, lean: -1.62, seed: 15 },
  { at: 0.7, tall: 0.06, lean: -1.45, seed: 17 },
  { at: 0.755, tall: 0.04, lean: -1.6, seed: 19 },
] as const;

function trees(
  { width, height, dark }: Paint,
  ridge: Ridge,
  places: typeof TREES | typeof FAR_TREES,
  tint: Tints,
) {
  return {
    tall: Math.max(...places.map(({ tall }) => tall)) * 3,
    paint: (context: CanvasRenderingContext2D) => {
      context.lineCap = 'round';
      context.strokeStyle = tint[dark ? 1 : 0];
      for (const { at, tall, lean, seed } of places) {
        const x = width * at;
        const foot = { x, y: hill(ridge, x, height) + 6, angle: lean, length: height * tall };
        branch(context, { ...foot, width: height * tall * 0.13 }, seed, 6);
      }
    },
  };
}

const PUMPKINS = [
  { at: 0.845, size: 0.031, seed: 1 },
  { at: 0.882, size: 0.021, seed: 2 },
  { at: 0.115, size: 0.024, seed: 3 },
] as const;

function pumpkin(dark: boolean): HTMLCanvasElement {
  return sprite(
    `pumpkin ${dark}`,
    (context) => {
      context.fillStyle = dark ? '#4c5a35' : '#7f8c5e';
      context.beginPath();
      context.moveTo(-0.08, -0.5);
      context.quadraticCurveTo(-0.04, -0.72, 0.1, -0.84);
      context.lineTo(0.2, -0.78);
      context.quadraticCurveTo(0.08, -0.68, 0.09, -0.5);
      context.fill();
      for (const [x, wide] of [
        [-0.5, 0.36],
        [0.5, 0.36],
        [-0.26, 0.38],
        [0.26, 0.38],
        [0, 0.34],
      ] as const) {
        const skin = context.createRadialGradient(x, -0.1, 0, x, 0.1, 0.75);
        skin.addColorStop(0, dark ? '#c26326' : '#e59a5c');
        skin.addColorStop(1, dark ? '#6b2f17' : '#c4703a');
        context.fillStyle = skin;
        context.beginPath();
        context.ellipse(x, 0.08, wide, 0.62, 0, 0, TURN);
        context.fill();
      }
    },
    192,
  );
}

/** The light that comes out of it, drawn apart because it flickers. */
function carving(): HTMLCanvasElement {
  return sprite(
    'carving',
    (context) => {
      context.fillStyle = '#ffd27a';
      const cut = (...points: (readonly [number, number])[]) => {
        context.beginPath();
        for (const [x, y] of points) context.lineTo(x, y);
        context.fill();
      };
      cut([-0.44, -0.04], [-0.27, -0.27], [-0.13, -0.02]);
      cut([0.44, -0.04], [0.27, -0.27], [0.13, -0.02]);
      cut([-0.07, 0.14], [0, 0.03], [0.07, 0.14]);
      context.beginPath();
      context.moveTo(-0.54, 0.2);
      context.quadraticCurveTo(0, 0.44, 0.54, 0.2);
      context.quadraticCurveTo(0.3, 0.56, 0.16, 0.54);
      for (const [x, y] of [
        [0.14, 0.44],
        [0, 0.45],
        [-0.02, 0.57],
        [-0.2, 0.55],
      ] as const) {
        context.lineTo(x, y);
      }
      context.quadraticCurveTo(-0.38, 0.5, -0.54, 0.2);
      context.fill();
    },
    192,
  );
}

function drawPumpkins(scene: Paint): void {
  const { context, width, height, time, dark } = scene;
  const { dx, dy } = shift(scene, NEAR.near);
  for (const { at, size, seed } of PUMPKINS) {
    const radius = height * size;
    const x = width * at;
    const spot = [x + dx, hill(NEAR, x, height) - radius * 0.35 + dy] as const;
    // A candle: never quite still, and never a flash.
    const flicker =
      0.84 + 0.1 * Math.sin(time * 5.1 + seed * 2) + 0.06 * Math.sin(time * 8.3 + seed * 5);
    stamp(context, glow(CANDLE), ...spot, radius * 4, (dark ? 0.42 : 0.4) * flicker);
    stamp(context, pumpkin(dark), ...spot, radius, 1);
    stamp(context, glow(CANDLE), spot[0], spot[1] + radius * 0.15, radius * 0.95, 0.6 * flicker);
    stamp(context, carving(), ...spot, radius, flicker);
  }
}

/** Somebody looks out of the dark for a while, blinks, and is gone. */
const WATCH_S = 14;
const WATCHERS = [
  { at: 0.155, up: 0.022, start: 3 },
  { at: 0.42, up: 0.012, start: 8 },
  { at: 0.965, up: 0.05, start: 11.5 },
] as const;

function drawEyes(scene: Paint): void {
  const { context, width, height, time, dark } = scene;
  const { dx, dy } = shift(scene, NEAR.near);
  for (const { at, up, start } of WATCHERS) {
    const now = (time + start) % (WATCH_S * 2);
    if (now > WATCH_S / 2) continue;
    const here = Math.min(1, now * 1.5, (WATCH_S / 2 - now) * 1.5);
    const blink = Math.min(1, Math.abs(((now + 1.1) % 3.1) - 0.14) / 0.12);
    const x = width * at + dx;
    const y = hill(NEAR, width * at, height) - height * up + dy;
    const size = height * 0.0052;
    context.fillStyle = dark ? '#ffcf5e' : '#8a4a12';
    for (const side of [-1, 1]) {
      if (dark)
        stamp(context, glow(CANDLE), x + side * size * 1.7, y, size * 4, 0.35 * here * blink);
      context.globalAlpha = here;
      context.beginPath();
      context.ellipse(x + side * size * 1.7, y, size, size * Math.max(0.06, blink), 0, 0, TURN);
      context.fill();
    }
  }
}

function bat(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  flap: number,
): void {
  const lift = size * 0.55 * flap;
  context.beginPath();
  for (const side of [-1, 1] as const) {
    context.moveTo(x, y - size * 0.1);
    context.quadraticCurveTo(
      x + side * size * 0.45,
      y - lift - size * 0.35,
      x + side * size,
      y - lift,
    );
    context.quadraticCurveTo(
      x + side * size * 0.78,
      y - lift * 0.5,
      x + side * size * 0.66,
      y + size * 0.16 - lift * 0.3,
    );
    context.quadraticCurveTo(
      x + side * size * 0.44,
      y - lift * 0.1,
      x + side * size * 0.3,
      y + size * 0.24,
    );
    context.quadraticCurveTo(x + side * size * 0.14, y + size * 0.06, x, y + size * 0.3);
  }
  context.ellipse(x, y, size * 0.1, size * 0.2, 0, 0, TURN);
  context.moveTo(x - size * 0.09, y - size * 0.12);
  context.lineTo(x - size * 0.07, y - size * 0.32);
  context.lineTo(x, y - size * 0.18);
  context.lineTo(x + size * 0.07, y - size * 0.32);
  context.lineTo(x + size * 0.09, y - size * 0.12);
  context.fill();
}

const FLIGHT_EVERY_S = 26;
const FLIGHT_S = 9;

/** Now and then a few bats cross in front of the moon. */
function drawBats(scene: Paint, moonAt: { x: number; y: number; radius: number }): void {
  const { context, width, height, time, dark } = scene;
  const since = time + 16;
  const turn = Math.floor(since / FLIGHT_EVERY_S);
  const along = (since - turn * FLIGHT_EVERY_S) / FLIGHT_S;
  if (along > 1) return;
  const way = turn % 2 ? 1 : -1;
  context.fillStyle = dark ? '#0f0c14' : '#75667a';
  for (let index = 0; index < 3; index += 1) {
    const pick = (what: number) => chance(turn, index, what, 70);
    const lead = (along - 0.46 + (index - 1) * 0.035) * way;
    const x = moonAt.x + lead * width * 1.5;
    const y =
      moonAt.y +
      height * (0.05 * Math.sin(lead * 9 + index) + (index - 1) * 0.035 + 0.25 * lead * lead);
    context.globalAlpha = 0.9 * Math.min(1, along * 8, (1 - along) * 8);
    bat(
      context,
      x,
      y,
      height * (0.014 + 0.009 * pick(1)),
      Math.sin(time * (8 + 2 * pick(2)) + index),
    );
  }
}

export function drawHalloween(scene: Paint): void {
  const fog = scene.dark ? FOG.dark : FOG.light;
  const strength = scene.dark ? 0.4 : 0.62;
  const moonAt = drawMoon(scene);
  drawHaze(scene, {
    color: fog,
    alpha: strength * 0.3,
    at: 0.33,
    thick: 0.1,
    drift: 7,
    banks: 4,
    seed: 9,
  });
  drawBats(scene, moonAt);
  drawRidge(scene, FAR, trees(scene, FAR, FAR_TREES, ['#bdb0bf', '#1f1a28']));
  drawHaze(scene, {
    color: fog,
    alpha: strength,
    at: 0.86,
    thick: 0.06,
    drift: 10,
    banks: 6,
    seed: 4,
  });
  drawRidge(scene, NEAR, trees(scene, NEAR, TREES, ['#9c8d9f', '#15111b']));
  drawEyes(scene);
  drawPumpkins(scene);
  drawHaze(scene, {
    color: fog,
    alpha: strength * 0.7,
    at: 0.985,
    thick: 0.05,
    drift: -15,
    banks: 7,
    seed: 6,
  });
}
