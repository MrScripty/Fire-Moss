/** Lunar New Year: lanterns, plum blossom, and fireworks a long way off. */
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
import { branch, drawHaze, drawRidge, hill, shift, type Ridge } from './land';

const GOLD: Color = [255, 205, 120];
const ROSE: Color = [244, 150, 150];
const WHITE: Color = [255, 255, 255];

const FAR: Ridge = {
  at: 0.84,
  roll: 0.05,
  near: 8,
  seed: 5,
  ground: ['#ecd0c6', '#33212a'],
  foot: ['#f3e2d3', '#2a1b22'],
};
const NEAR: Ridge = {
  at: 0.93,
  roll: 0.035,
  near: 16,
  seed: 11,
  ground: ['#e3bcb0', '#251820'],
  foot: ['#f0dacb', '#1f141a'],
};

/** From far to near. Places are parts of the width, sizes and cords of the height. */
const LANTERNS = [
  { at: 0.39, cord: 0.1, size: 0.026, alpha: 0.5 },
  { at: 0.52, cord: 0.17, size: 0.034, alpha: 0.6 },
  { at: 0.94, cord: 0.36, size: 0.04, alpha: 0.7 },
  { at: 0.67, cord: 0.27, size: 0.058, alpha: 0.88 },
  { at: 0.83, cord: 0.17, size: 0.08, alpha: 1 },
] as const;
/** The width of a lantern in its picture, which has room for the tassel. */
const BODY = 0.42;

/** Silk over bamboo ribs, lit from inside. */
function lantern(): HTMLCanvasElement {
  return sprite(
    'lantern',
    (context) => {
      const tall = BODY * 0.82;
      context.beginPath();
      context.ellipse(0, 0, BODY, tall, 0, 0, TURN);
      const silk = context.createRadialGradient(0, tall * 0.15, 0, 0, 0, BODY);
      silk.addColorStop(0, '#ffc27a');
      silk.addColorStop(0.35, '#f5733f');
      silk.addColorStop(0.75, '#d63a2c');
      silk.addColorStop(1, '#a3241f');
      context.fillStyle = silk;
      context.fill();
      context.strokeStyle = 'rgb(122 22 20 / 0.35)';
      context.lineWidth = 0.008;
      for (const share of [0.28, 0.56, 0.8]) {
        context.beginPath();
        context.ellipse(0, 0, BODY * share, tall, 0, 0, TURN);
        context.stroke();
      }
      const brass = context.createLinearGradient(-BODY * 0.5, 0, BODY * 0.5, 0);
      brass.addColorStop(0, '#a8752c');
      brass.addColorStop(0.4, '#f3cf82');
      brass.addColorStop(1, '#a8752c');
      context.fillStyle = brass;
      for (const y of [-tall - 0.015, tall - 0.035]) {
        context.beginPath();
        context.roundRect(-BODY * 0.42, y, BODY * 0.84, 0.05, 0.02);
        context.fill();
      }
      context.beginPath();
      context.arc(0, tall + 0.055, 0.026, 0, TURN);
      context.fill();
      context.strokeStyle = '#d8402f';
      context.lineWidth = 0.009;
      for (let thread = -4; thread <= 4; thread += 1) {
        context.beginPath();
        context.moveTo(thread * 0.004, tall + 0.075);
        context.quadraticCurveTo(thread * 0.011, tall + 0.2, thread * 0.012, tall + 0.4);
        context.stroke();
      }
    },
    384,
  );
}

function drawLanterns({ context, width, height, x, y, time, dark }: Paint): void {
  for (const [index, { at, cord, size, alpha }] of LANTERNS.entries()) {
    const near = size * 420;
    const top = { x: width * at - sway(x, near), y: -20 - sway(y, near * 0.5) };
    const reach = height * cord + 20;
    const radius = height * size;
    const breath = 0.9 + 0.1 * Math.sin(time * 0.9 + index * 2);
    context.save();
    context.translate(top.x, top.y);
    context.rotate(0.035 * Math.sin(time * (0.42 + index * 0.05) + index * 1.7));
    context.globalAlpha = alpha * 0.5;
    context.strokeStyle = dark ? '#8d6a4c' : '#b98f78';
    context.lineWidth = Math.max(0.7, radius * 0.03);
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(0, reach - radius * 0.8);
    context.stroke();
    stamp(
      context,
      glow([255, 132, 70]),
      0,
      reach,
      radius * 3.4,
      (dark ? 0.34 : 0.3) * alpha * breath,
    );
    stamp(context, lantern(), 0, reach, radius / BODY, (dark ? 0.94 : 0.9) * alpha);
    context.restore();
  }
}

/** Five round petals around a gold heart. */
function blossom(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  seed: number,
) {
  const turn = chance(seed, 1) * TURN;
  context.fillStyle = rgb(chance(seed, 2) > 0.45 ? [247, 190, 190] : [236, 132, 140]);
  for (let petal = 0; petal < 5; petal += 1) {
    const angle = turn + (petal / 5) * TURN;
    context.beginPath();
    context.arc(
      x + Math.cos(angle) * radius * 0.55,
      y + Math.sin(angle) * radius * 0.55,
      radius * 0.5,
      0,
      TURN,
    );
    context.fill();
  }
  context.fillStyle = '#e8b04f';
  context.beginPath();
  context.arc(x, y, radius * 0.24, 0, TURN);
  context.fill();
}

function drawBlossom(scene: Paint): void {
  const { height, dark } = scene;
  const region = { left: -40, right: height * 0.56, top: height * 0.4, bottom: height * 1.03 };
  still(scene, 'blossom', region, shift(scene, 24), (context) => {
    context.lineCap = 'round';
    context.strokeStyle = dark ? '#4a3034' : '#9a7168';
    const from = {
      x: -30,
      y: height * 0.93,
      angle: -0.55,
      length: height * 0.145,
      width: height * 0.014,
    };
    const ends = branch(context, from, 7, 6);
    ends.forEach((end, index) => {
      if (chance(index, 40) < 0.35) return;
      blossom(context, end.x, end.y, height * (0.007 + 0.008 * chance(index, 41)), index);
    });
  });
}

const EVERY_S = 11;
const LASTS_S = 4;
const SPARKS = 64;

/** One at a time, small and low, as from the next town. */
function drawFirework(scene: Paint): void {
  const { context, width, height, time, dark } = scene;
  // Shifted so that the picture has one in it when nothing moves.
  const since = time + 5.4;
  const turn = Math.floor(since / EVERY_S);
  const age = since - turn * EVERY_S;
  if (age > LASTS_S) return;
  const pick = (what: number) => chance(turn, 90, what);
  const { dx, dy } = shift(scene, 8);
  const center = {
    x: width * (0.2 + 0.55 * pick(1)) + dx,
    y: height * (0.5 + 0.13 * pick(2)) + dy,
  };
  const reach = height * (0.075 + 0.04 * pick(3)) * (1 - Math.exp(-age * 1.9));
  const fade = Math.min(1, age * 5) * (1 - (age / LASTS_S) ** 2);
  const color = pick(4) > 0.4 ? GOLD : ROSE;
  stamp(context, glow(color), center.x, center.y, height * 0.2, 0.22 * fade);
  const image = glow(dark ? color : ([214, 120, 52] as const));
  for (let spark = 0; spark < SPARKS; spark += 1) {
    // Evenly over a ball, which looks round from anywhere.
    const level = 1 - (2 * (spark + 0.5)) / SPARKS;
    const angle = spark * 2.399963;
    const out = Math.sqrt(1 - level * level);
    const [across, down] = [Math.cos(angle) * out, level];
    const flicker = 0.75 + 0.25 * Math.sin(time * 9 + spark * 2.1);
    for (const [trail, strength] of [
      [1, 1],
      [0.88, 0.6],
      [0.75, 0.32],
      [0.6, 0.14],
    ] as const) {
      const sink = height * 0.006 * age * age * trail;
      stamp(
        context,
        image,
        center.x + across * reach * trail,
        center.y + down * reach * trail + sink,
        height * (trail === 1 ? 0.0085 : 0.0055),
        fade * strength * flicker,
      );
    }
  }
}

/** Windows in the valley. */
function drawVillage(scene: Paint): void {
  const { context, width, height, time, dark } = scene;
  const { dx, dy } = shift(scene, 8);
  for (let light = 0; light < 26; light += 1) {
    const pick = (what: number) => chance(light, 60, what);
    const across = width * (0.42 + 0.4 * pick(1));
    const down = hill(FAR, across, height) + height * (0.012 + 0.045 * pick(2));
    const breath = 0.75 + 0.25 * Math.sin(time * (0.3 + pick(3)) + pick(4) * TURN);
    stamp(
      context,
      glow(GOLD),
      across + dx,
      down + dy,
      height * 0.008,
      (dark ? 0.75 : 0.9) * breath,
    );
  }
}

const PETALS = [
  { square: 420, perSquare: 2, follow: 0.3, fall: 13, size: 2.4, alpha: 0.6 },
  { square: 640, perSquare: 2, follow: 0.6, fall: 22, size: 4.2, alpha: 0.75 },
] as const;

function drawPetals(scene: Paint): void {
  const { context, time, dark } = scene;
  PETALS.forEach(({ square, perSquare, follow, fall, size, alpha }, seed) => {
    const field = {
      square,
      perSquare,
      follow,
      drift: [9, fall],
      reach: 30,
      seed: seed + 20,
    } as const;
    scatter(scene, field, (x, y, pick) => {
      const swing = Math.sin(time * (0.5 + pick(2) * 0.4) + pick(3) * TURN);
      context.globalAlpha = alpha * (0.5 + 0.5 * pick(4));
      context.fillStyle = dark ? '#d98f93' : '#e58f95';
      context.beginPath();
      const [turn, tilt] = [pick(5) * TURN + swing, 0.35 + 0.3 * Math.abs(swing)];
      context.ellipse(x + swing * 16, y, size, size * tilt, turn, 0, TURN);
      context.fill();
    });
  });
  const dust = {
    square: 300,
    perSquare: 4,
    follow: 0.45,
    drift: [3, -6],
    reach: 12,
    seed: 30,
  } as const;
  const image = glow(dark ? GOLD : [222, 160, 70]);
  scatter(scene, dust, (x, y, pick) => {
    const shine = 0.5 + 0.5 * Math.sin(time * (0.5 + pick(2)) + pick(3) * TURN);
    stamp(context, image, x, y, 1.6 + 1.8 * pick(4), shine * 0.8);
  });
}

export function drawLunarNewYear(scene: Paint): void {
  drawFirework(scene);
  drawRidge(scene, FAR);
  drawVillage(scene);
  drawHaze(scene, {
    color: scene.dark ? [120, 72, 78] : WHITE,
    alpha: scene.dark ? 0.24 : 0.55,
    at: 0.89,
    thick: 0.06,
    drift: 5,
    banks: 5,
    seed: 3,
  });
  drawRidge(scene, NEAR);
  drawBlossom(scene);
  drawLanterns(scene);
  drawPetals(scene);
}
