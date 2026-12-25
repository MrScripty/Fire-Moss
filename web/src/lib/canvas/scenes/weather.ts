/** Weather: a clear day or night, rain, a storm, and fog in the woods. */
import { chance } from '../chance';
import { glow, scatter, sprite, stamp, still, sway, TURN, type Color, type Paint } from './kit';
import { drawHaze, drawRidge, shift, type Ridge, type Tints } from './land';

const WHITE: Color = [255, 255, 255];

/** The same hills in every weather, in colours that go with it. */
const hills = (
  far: { ground: Tints; foot: Tints; wood?: Tints },
  near: { ground: Tints; foot: Tints; wood?: Tints },
): readonly [Ridge, Ridge] => [
  {
    at: 0.86,
    roll: 0.032,
    near: 8,
    seed: 6,
    ground: far.ground,
    foot: far.foot,
    ...(far.wood && { woods: { tall: 0.06, dense: 7, cover: 0.12, tint: far.wood } }),
  },
  {
    at: 0.935,
    roll: 0.03,
    near: 18,
    seed: 10,
    ground: near.ground,
    foot: near.foot,
    ...(near.wood && { woods: { tall: 0.12, dense: 2.2, cover: 0, tint: near.wood } }),
  },
];

const CLEAR = hills(
  { ground: ['#c4dccb', '#1d2c2c'], foot: ['#dcebdc', '#1a2627'], wood: ['#aecbb8', '#18262a'] },
  { ground: ['#aacfb2', '#1a2a26'], foot: ['#cfe5cf', '#16211f'], wood: ['#86b295', '#12201e'] },
);

/** A heap of soft round parts on a flat foot. */
function cloud(seed: number): HTMLCanvasElement {
  return sprite(
    `cloud ${seed}`,
    (context) => {
      const puff = glow(WHITE);
      for (let part = 0; part < 26; part += 1) {
        const pick = (what: number) => chance(seed, part, what);
        const across = (pick(1) - 0.5) * 1.35;
        const size = (0.16 + 0.2 * pick(2)) * (1 - Math.abs(across) * 0.75);
        const up = pick(3) * (0.34 - Math.abs(across) * 0.36);
        stamp(context, puff, across, 0.12 - up, size * 1.5, 0.62);
      }
    },
    384,
  );
}

function drawSun(scene: Paint): void {
  const { context, width, height, x, y, time } = scene;
  const [middle, down] = [width * 0.79, height * 0.2];
  const region = {
    left: middle - height * 0.62,
    right: middle + height * 0.62,
    top: 0,
    bottom: down + height * 0.62,
  };
  still(scene, 'sun', region, { dx: -sway(x, 6), dy: 0 }, (brush) => {
    stamp(brush, glow([255, 226, 158]), middle, down, height * 0.62, 0.75);
    stamp(brush, glow([255, 246, 214]), middle, down, height * 0.17, 1);
  });
  for (let index = 0; index < 5; index += 1) {
    const pick = (what: number) => chance(index, 80, what);
    const wide = height * (0.17 + 0.17 * pick(1));
    const span = width + wide * 2;
    const moved = width * (index / 5 + 0.15 * pick(2)) + time * (3 + 4 * pick(3)) - x * 0.05;
    const across = (((moved % span) + span) % span) - wide;
    stamp(
      context,
      cloud(index % 3),
      across,
      height * (0.14 + 0.4 * pick(4)) - sway(y, 16),
      wide,
      0.85,
    );
  }
}

function drawNightSky(scene: Paint): void {
  const { context, width, height, x, y, time } = scene;
  const [dx, dy] = [-sway(x, 6), -sway(y, 5)];
  const [star, warm] = [glow([222, 234, 255]), glow([255, 224, 190])];
  const stars = Math.round((width * height) / 5200);
  for (let index = 0; index < stars; index += 1) {
    const pick = (what: number) => chance(index, 81, what);
    const shine = 0.7 + 0.3 * Math.sin(time * (0.4 + pick(1)) + pick(2) * TURN);
    const size = 0.9 + 2.4 * pick(3) ** 5;
    const down = pick(5) * height * 0.86;
    // They pale towards the horizon.
    const alpha = shine * (0.25 + 0.65 * pick(6)) * (1 - 0.65 * (down / height));
    stamp(
      context,
      pick(7) > 0.85 ? warm : star,
      pick(4) * width + dx,
      down + dy,
      size * 1.5,
      alpha,
    );
  }
  const moonAt = [width * 0.79 + dx, height * 0.2 + dy] as const;
  stamp(context, glow([196, 214, 236]), ...moonAt, height * 0.34, 0.26);
  stamp(context, crescent(), ...moonAt, height * 0.042, 0.95);
}

function crescent(): HTMLCanvasElement {
  return sprite('crescent', (context) => {
    context.fillStyle = '#eef0e2';
    context.beginPath();
    context.arc(0, 0, 0.95, 0, TURN);
    context.fill();
    context.globalCompositeOperation = 'destination-out';
    context.beginPath();
    context.arc(-0.42, -0.2, 0.86, 0, TURN);
    context.fill();
  });
}

/** Seeds that drift through the light by day, and fireflies by night. */
function drawMotes(scene: Paint): void {
  const { context, time, dark, height } = scene;
  const image = glow(dark ? [214, 236, 120] : WHITE);
  const field = {
    square: 380,
    perSquare: 3,
    follow: 0.5,
    drift: [6, -3],
    reach: 60,
    seed: 40,
  } as const;
  scatter(scene, field, (x, y, pick) => {
    const turn = time * (0.25 + 0.3 * pick(2)) + pick(3) * TURN;
    const spot = [x + Math.sin(turn) * 34, y + Math.sin(turn * 1.7) * 16] as const;
    if (!dark) {
      stamp(context, image, ...spot, 2.2 + 2.6 * pick(4), 0.9);
      return;
    }
    // Fireflies stay near the ground.
    const low = Math.min(1, Math.max(0, (y / height - 0.55) * 3));
    const shine = Math.max(0, Math.sin(time * (0.7 + 0.5 * pick(5)) + pick(6) * TURN)) ** 2;
    stamp(context, image, ...spot, 8, 0.4 * shine * low);
    stamp(context, image, ...spot, 2.2, shine * low);
  });
}

export function drawClear(scene: Paint): void {
  if (scene.dark) drawNightSky(scene);
  else drawSun(scene);
  drawRidge(scene, CLEAR[0]);
  drawRidge(scene, CLEAR[1]);
  drawMotes(scene);
}

const SHOWERS = [
  { square: 170, perSquare: 7, follow: 0.12, fall: 420, length: 11, width: 0.6, alpha: 0.4 },
  { square: 240, perSquare: 4, follow: 0.25, fall: 620, length: 19, width: 0.9, alpha: 0.5 },
  { square: 420, perSquare: 3, follow: 0.5, fall: 880, length: 34, width: 1.3, alpha: 0.42 },
] as const;

/** `slant` is how far the wind carries a drop for each unit that it falls. */
function drawShowers(scene: Paint, slant: number, amount: number): void {
  const { context, dark } = scene;
  context.strokeStyle = dark ? '#a9c0c9' : '#7f9aa6';
  context.lineCap = 'round';
  SHOWERS.forEach(({ square, perSquare, follow, fall, length, width, alpha }, seed) => {
    const field = {
      square,
      perSquare: Math.round(perSquare * amount),
      follow,
      drift: [fall * slant, fall],
      reach: length * 2,
      seed: seed + 50,
    } as const;
    context.beginPath();
    scatter(scene, field, (x, y, pick) => {
      const long = length * (0.7 + 0.6 * pick(2));
      context.moveTo(x, y);
      context.lineTo(x - long * slant, y - long);
    });
    context.lineWidth = width;
    context.globalAlpha = alpha;
    context.stroke();
  });
}

const RAIN = hills(
  { ground: ['#bccacd', '#1f2a2f'], foot: ['#cbd6d8', '#1d272b'], wood: ['#b2c2c6', '#1b262b'] },
  { ground: ['#bccacd', '#1f2a2f'], foot: ['#cbd6d8', '#1d272b'] },
);
/** Where the lake begins, as a part of the height. */
const SHORE = 0.875;

/** Still water, with a ring for each drop that is seen to land. */
function drawLake(scene: Paint): void {
  const { context, width, height, time, dark } = scene;
  const region = { left: -20, right: width + 20, top: height * SHORE, bottom: height * 1.03 };
  const { dx, dy } = shift(scene, 14);
  still(scene, 'lake', region, { dx, dy }, (brush) => {
    const water = brush.createLinearGradient(0, region.top, 0, region.bottom);
    water.addColorStop(0, dark ? '#25333a' : '#d5dfe1');
    water.addColorStop(1, dark ? '#1a2429' : '#bfced3');
    brush.fillStyle = water;
    brush.fillRect(region.left, region.top, width + 40, height);
  });
  context.strokeStyle = dark ? '#9db8c2' : '#ffffff';
  const depth = height * (1 - SHORE);
  for (let ring = 0; ring < width / 17; ring += 1) {
    const life = 1.5 + chance(ring, 51) * 1.2;
    const lived = time / life + chance(ring, 52);
    const turn = Math.floor(lived);
    const age = lived - turn;
    const pick = (what: number) => chance(ring, turn, what);
    const near = pick(1) ** 1.2;
    const radius = (4 + 20 * near) * age;
    const [x, y] = [pick(2) * width, height * SHORE + 5 + near * depth + dy];
    context.globalAlpha = (1 - age) ** 1.5 * (dark ? 0.4 : 0.85);
    context.lineWidth = 0.6 + 0.7 * near;
    context.beginPath();
    context.ellipse(x, y, radius, radius * 0.26, 0, 0, TURN);
    if (age > 0.3) context.ellipse(x, y, radius * 0.5, radius * 0.13, 0, 0, TURN);
    context.stroke();
  }
}

export function drawRain(scene: Paint): void {
  const { dark } = scene;
  const mist: Color = dark ? [92, 112, 122] : WHITE;
  drawHaze(scene, {
    color: dark ? mist : [168, 186, 194],
    alpha: dark ? 0.24 : 0.3,
    at: 0.04,
    thick: 0.17,
    drift: 9,
    banks: 6,
    seed: 2,
  });
  drawRidge(scene, RAIN[0]);
  drawHaze(scene, {
    color: mist,
    alpha: dark ? 0.2 : 0.5,
    at: 0.87,
    thick: 0.05,
    drift: 7,
    banks: 5,
    seed: 7,
  });
  drawLake(scene);
  drawShowers(scene, 0.1, 1);
}

const STORM = hills(
  { ground: ['#97a6ad', '#1a2227'], foot: ['#a9b6bb', '#171e23'], wood: ['#8c9ca3', '#161e23'] },
  { ground: ['#82939a', '#141b1f'], foot: ['#9aa8ae', '#12181b'], wood: ['#75868d', '#10171a'] },
);

const LIGHTNING_EVERY_S = 19;

/**
 * How bright the clouds are lit, from 0 to 1. At most every 19 seconds there is
 * one glow with a weaker second one, far below the three flashes a second that
 * can harm people, and it fills only a part of the sky.
 */
export function lightningAt(time: number): { light: number; where: number } {
  const turn = Math.floor(time / LIGHTNING_EVERY_S);
  const where = chance(turn, 61);
  if (chance(turn, 62) < 0.25) return { light: 0, where };
  const since = time - turn * LIGHTNING_EVERY_S - 2 - 12 * chance(turn, 63);
  const swell = (now: number) => (now < 0 ? 0 : Math.min(1, now / 0.18) * Math.exp(-now / 0.55));
  return { light: Math.min(1, swell(since) + 0.55 * swell(since - 0.8)), where };
}

function drawLightning({ context, width, height, time, dark }: Paint): void {
  const { light, where } = lightningAt(time);
  if (light < 0.01) return;
  const x = width * (0.15 + 0.7 * where);
  const color: Color = dark ? [188, 206, 240] : [255, 253, 240];
  context.globalAlpha = light * (dark ? 0.4 : 0.7);
  const [wide, tall] = [width * 0.34, height * 0.34];
  context.drawImage(glow(color), x - wide, height * 0.1 - tall, wide * 2, tall * 2);
}

export function drawStorm(scene: Paint): void {
  const { dark, flashes } = scene;
  const heavy: Color = dark ? [58, 72, 84] : [112, 128, 138];
  const pale: Color = dark ? [96, 114, 128] : [196, 208, 214];
  drawHaze(scene, {
    color: heavy,
    alpha: 0.5,
    at: 0.07,
    thick: 0.18,
    drift: 22,
    banks: 7,
    seed: 21,
  });
  if (flashes) drawLightning(scene);
  drawHaze(scene, { color: pale, alpha: 0.24, at: 0.2, thick: 0.1, drift: 30, banks: 7, seed: 22 });
  drawHaze(scene, {
    color: heavy,
    alpha: 0.4,
    at: 0.1,
    thick: 0.12,
    drift: 38,
    banks: 7,
    seed: 23,
  });
  drawRidge(scene, STORM[0]);
  drawHaze(scene, {
    color: pale,
    alpha: 0.2,
    at: 0.88,
    thick: 0.05,
    drift: 34,
    banks: 6,
    seed: 24,
  });
  drawRidge(scene, STORM[1]);
  drawShowers(scene, 0.34, 1.5);
}

/** Woods behind woods, each paler than the one before it. */
const FOG_WOODS: readonly Ridge[] = [
  { at: 0.66, near: 5, seed: 31, tall: 0.12, tint: ['#d3dcdc', '#2b3738'] },
  { at: 0.76, near: 10, seed: 32, tall: 0.17, tint: ['#bccac9', '#222d2e'] },
  { at: 0.9, near: 20, seed: 33, tall: 0.26, tint: ['#9db0ae', '#141c1c'] },
].map(({ at, near, seed, tall, tint }) => ({
  at,
  roll: 0.035,
  near,
  seed,
  ground: tint as unknown as Tints,
  foot: tint as unknown as Tints,
  woods: { tall, dense: 1100 / (tall * 1000), cover: 0.3, tint: tint as unknown as Tints },
}));

export function drawFog(scene: Paint): void {
  const color: Color = scene.dark ? [122, 142, 144] : [246, 249, 248];
  const alpha = scene.dark ? 0.34 : 0.75;
  drawHaze(scene, {
    color,
    alpha: alpha * 0.6,
    at: 0.4,
    thick: 0.12,
    drift: 6,
    banks: 5,
    seed: 34,
  });
  FOG_WOODS.forEach((woods, index) => {
    drawRidge(scene, woods);
    drawHaze(scene, {
      color,
      alpha: alpha * (1 - index * 0.12),
      at: woods.at + 0.03,
      thick: 0.075 + index * 0.015,
      drift: (index % 2 ? -1 : 1) * (8 + index * 5),
      banks: 7,
      seed: 35 + index,
    });
  });
}
