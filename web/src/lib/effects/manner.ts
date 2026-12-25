/** What items leave in the air, and what they burn with, on each occasion. */
import type { Occasion } from './occasion';
import type { Kind } from './particles';

/** For the light and the dark theme. */
type Pair = readonly [light: string, dark: string];

interface Scatter {
  kind: Kind;
  colors: readonly Pair[];
  /** How often, compared with the others. */
  share: number;
}

export interface Look {
  added: readonly Scatter[];
  deleted: readonly Scatter[];
  /** The line where it burns: how it glows, its hottest part, and what is singed behind it. */
  glow: Pair;
  core: Pair;
  singed: Pair;
}

/** The moss and the ember of app.css, brighter, because these are only a few pixels large. */
const MOSS: readonly Pair[] = [
  ['#2f8a5b', '#86cda4'],
  ['#5d9c4b', '#b4d98c'],
  ['#8aa53c', '#d6df9a'],
];
const EMBERS: readonly Pair[] = [
  ['#d65434', '#ff8a54'],
  ['#e8862a', '#ffc27a'],
  ['#b8491c', '#f5665a'],
];
const ASH: readonly Pair[] = [['#7d7672', '#8f8a86']];
const SNOW: readonly Pair[] = [
  ['#7fa6bd', '#ffffff'],
  ['#9ab8ca', '#dcecf6'],
];
const LIGHTS: readonly Pair[] = [
  ['#c8324a', '#ff7a86'],
  ['#2f8a5b', '#7fdca4'],
  ['#d99a1c', '#ffd98a'],
];
const GOLD: readonly Pair[] = [
  ['#d08a12', '#ffd36e'],
  ['#e3a72c', '#ffeab0'],
];
const RED: readonly Pair[] = [
  ['#c8232f', '#e8434b'],
  ['#a81626', '#c9303c'],
];
const SMOKE: readonly Pair[] = [['#5c5468', '#a79cba']];

const USUAL: Look = {
  added: [{ kind: 'spore', colors: MOSS, share: 1 }],
  deleted: [
    { kind: 'ember', colors: EMBERS, share: 5 },
    { kind: 'ash', colors: ASH, share: 1 },
  ],
  glow: ['#e0602c', '#ff8a45'],
  core: ['#ffc55e', '#ffe6a8'],
  singed: ['#7a4420', '#140a06'],
};

const FESTIVE: Record<Occasion, Look> = {
  christmas: {
    added: [
      { kind: 'flake', colors: SNOW, share: 3 },
      { kind: 'light', colors: LIGHTS, share: 2 },
    ],
    deleted: [
      { kind: 'flake', colors: SNOW, share: 4 },
      { kind: 'light', colors: LIGHTS, share: 1 },
    ],
    glow: ['#7db4d2', '#a9d8f2'],
    core: ['#ffffff', '#ffffff'],
    singed: ['#a9cadb', '#cfe6f2'],
  },
  'lunar-new-year': {
    added: [
      { kind: 'spark', colors: GOLD, share: 5 },
      { kind: 'paper', colors: RED, share: 2 },
    ],
    deleted: [
      { kind: 'spark', colors: GOLD, share: 5 },
      { kind: 'paper', colors: RED, share: 2 },
    ],
    glow: ['#dc9418', '#ffc24a'],
    core: ['#ffe79a', '#fff3cc'],
    singed: ['#a8501c', '#5a1116'],
  },
  halloween: {
    added: [
      { kind: 'smoke', colors: SMOKE, share: 3 },
      { kind: 'ember', colors: EMBERS, share: 3 },
    ],
    deleted: [
      { kind: 'ember', colors: EMBERS, share: 4 },
      { kind: 'smoke', colors: SMOKE, share: 3 },
    ],
    glow: ['#e8761a', '#ff9838'],
    core: ['#ffd06a', '#ffe9ae'],
    singed: ['#33293f', '#120d1a'],
  },
};

export const BAT: Pair = ['#33293f', '#9384ab'];

export const lookOf = (occasion: Occasion | null): Look => (occasion ? FESTIVE[occasion] : USUAL);

export const shade = ([light, dark]: Pair, isDark: boolean): string => (isDark ? dark : light);

/** Picks one by its share. `chance` is from 0 up to 1. */
export function pick(from: readonly Scatter[], chance: number): Scatter {
  let left = chance * from.reduce((sum, { share }) => sum + share, 0);
  return from.find(({ share }) => (left -= share) < 0) ?? from[0]!;
}
