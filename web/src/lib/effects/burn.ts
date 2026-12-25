/** How the picture of something deleted is eaten away. All in the units of the item. */
import type { Point } from '../canvas/geometry';

type Chance = () => number;

/** Rises and falls around a closed line without a seam: from 0 to 1, or a little beyond. */
function unevenness(chance: Chance): (at: number) => number {
  const waves = [2, 3, 7, 13].map((times, index) => ({
    times,
    start: chance() * Math.PI * 2,
    strength: [0.24, 0.2, 0.1, 0.05][index]!,
  }));
  return (at) =>
    waves.reduce(
      (sum, { times, start, strength }) =>
        sum + strength * Math.sin(at * times * Math.PI * 2 + start),
      0.5,
    );
}

/** How long it takes to go all the way around, as a share of the whole. */
const SPREAD = 0.45;

/**
 * Catches at one place of the edge, goes around it both ways and eats inwards,
 * unevenly, until nothing is left. Returns what remains at each moment from 0
 * to 1, and how far each of its points has burned. `teeth` is how ragged it is.
 */
export function burnInwards(edge: readonly Point[], teeth = 0, chance: Chance = Math.random) {
  const count = edge.length;
  const caught = Math.floor(chance() * count);
  const opposite = edge[(caught + Math.floor(count / 2)) % count]!;
  const middle = {
    x: edge.reduce((sum, { x }) => sum + x, 0) / count,
    y: edge.reduce((sum, { y }) => sum + y, 0) / count,
  };
  // What burns last is away from where it began.
  const last = {
    x: middle.x + (opposite.x - middle.x) * 0.45,
    y: middle.y + (opposite.y - middle.y) * 0.45,
  };
  const uneven = unevenness(chance);
  const points = edge.map((from, index) => {
    const apart = Math.abs(index - caught);
    const around = Math.min(apart, count - apart) / (count / 2);
    const noise = Math.min(1, Math.max(0, uneven(index / count)));
    return {
      from,
      late: SPREAD * (around * 0.6 + noise * 0.36 + chance() * 0.04),
      tooth: (chance() - 0.5) * 2 * teeth,
    };
  });
  return (moment: number): { points: Point[]; burned: number[] } => {
    const burned = points.map(({ late }) => Math.min(1, Math.max(0, (moment - late) / (1 - late))));
    return {
      points: points.map(({ from, tooth }, index) => {
        const through = burned[index]!;
        const left = 1 - through ** 1.5;
        const [x, y] = [from.x - last.x, from.y - last.y];
        const jut = (Math.min(1, through * 8) * tooth * left) / Math.max(1, Math.hypot(x, y));
        return { x: last.x + x * (left + jut), y: last.y + y * (left + jut) };
      }),
      burned,
    };
  };
}

const HOLE_POINTS = 40;

/**
 * Burns outwards from one point, as a drawing does where it is touched. Returns
 * the hole at a distance, and how far it reaches in a direction.
 */
export function burnOutwards(from: Point, chance: Chance = Math.random) {
  const uneven = unevenness(chance);
  const reach = (angle: number) => 0.86 + 0.28 * uneven(angle / (Math.PI * 2));
  return {
    hole: (distance: number): Point[] =>
      Array.from({ length: HOLE_POINTS }, (_, index) => {
        const angle = (index / HOLE_POINTS) * Math.PI * 2;
        const far = distance * reach(angle);
        return { x: from.x + Math.cos(angle) * far, y: from.y + Math.sin(angle) * far };
      }),
    /** The distance at which the hole reaches a point. */
    when: ({ x, y }: Point): number => {
      const angle = Math.atan2(y - from.y, x - from.x);
      return Math.hypot(x - from.x, y - from.y) / reach(angle);
    },
  };
}
