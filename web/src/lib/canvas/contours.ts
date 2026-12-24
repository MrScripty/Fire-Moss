/**
 * Height lines of an imaginary landscape, as one tile that repeats without a
 * seam: the heights are waves that fit a whole number of times into the tile.
 */
export const CELLS = 72;
const SIDE = CELLS + 1;
const LEVELS = [-1.5, -1.1, -0.7, -0.3, 0.1, 0.5, 0.9, 1.3, 1.7];
/** How often each wave fits across and down, its height, where it starts, and
 *  how fast it travels in radians per second. */
const WAVES = [
  [1, 0, 0.55, 0.4, 0.05],
  [0, 1, 0.5, 2.1, -0.04],
  [1, 1, 0.45, 4.4, 0.07],
  [2, -1, 0.38, 1.3, -0.09],
  [-1, 2, 0.34, 5.2, 0.08],
  [3, 1, 0.16, 0.9, -0.12],
  [1, -3, 0.15, 3.3, 0.11],
] as const;

export type Spot = readonly [x: number, y: number];

/** The height at every corner of the cells, row by row. */
export function landscape(seconds = 0): Float64Array {
  const heights = new Float64Array(SIDE * SIDE);
  for (const [across, down, size, start, speed] of WAVES) {
    for (let y = 0; y < SIDE; y += 1) {
      for (let x = 0; x < SIDE; x += 1) {
        const angle = (2 * Math.PI * (across * x + down * y)) / CELLS + start + speed * seconds;
        heights[y * SIDE + x]! += size * Math.sin(angle);
      }
    }
  }
  return heights;
}

/** The lines at one height. A closed line ends on the spot where it starts. */
export function contourLines(heights: Float64Array, level: number): Spot[][] {
  // Sides of cells are numbered: first those going across, then those going down.
  const DOWN = SIDE * SIDE;
  const above = (corner: number) => heights[corner]! >= level;
  const spotOn = (side: number): Spot => {
    const from = side % DOWN;
    const [a, b] = [heights[from]!, heights[from + (side < DOWN ? 1 : SIDE)]!];
    const part = (level - a) / (b - a);
    const [x, y] = [from % SIDE, Math.floor(from / SIDE)];
    return side < DOWN ? [x + part, y] : [x, y + part];
  };

  /** The one or two sides that the line goes to from each side, or -1. */
  const next = new Int32Array(DOWN * 4).fill(-1);
  const link = (from: number, to: number) => {
    next[next[from * 2] === -1 ? from * 2 : from * 2 + 1] = to;
  };
  const crossed: number[] = [];
  for (let y = 0; y < CELLS; y += 1) {
    for (let x = 0; x < CELLS; x += 1) {
      const corner = y * SIDE + x;
      const [a, b] = [above(corner), above(corner + 1)];
      const [d, c] = [above(corner + SIDE), above(corner + SIDE + 1)];
      const sides: number[] = [];
      if (a !== b) sides.push(corner);
      if (b !== c) sides.push(DOWN + corner + 1);
      if (c !== d) sides.push(corner + SIDE);
      if (d !== a) sides.push(DOWN + corner);
      for (let i = 0; i < sides.length; i += 2) {
        link(sides[i]!, sides[i + 1]!);
        link(sides[i + 1]!, sides[i]!);
      }
      crossed.push(...sides);
    }
  }

  const seen = new Uint8Array(DOWN * 2);
  const follow = (start: number): Spot[] => {
    const line: Spot[] = [];
    let side = start;
    for (;;) {
      seen[side] = 1;
      line.push(spotOn(side));
      const ways = [next[side * 2]!, next[side * 2 + 1]!];
      const onward = ways.find((way) => way !== -1 && !seen[way]);
      if (onward === undefined) {
        if (line.length > 2 && ways.includes(start)) line.push(line[0]!);
        return line;
      }
      side = onward;
    }
  };
  const lines: Spot[][] = [];
  // Open lines first, from an end: what is left after them are closed lines.
  for (const side of crossed)
    if (!seen[side] && next[side * 2 + 1] === -1) lines.push(follow(side));
  for (const side of crossed) if (!seen[side]) lines.push(follow(side));
  return lines;
}

/** Rounds the corners by curving from the middle of one piece to the next. */
function trace(path: Path2D, line: Spot[]): void {
  const middle = (a: Spot, b: Spot): Spot => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const [first, last] = [line[0]!, line.at(-1)!];
  const closed = first === last;
  path.moveTo(...(closed ? middle(first, line[1]!) : first));
  for (let i = 1; i < line.length - 1; i += 1) {
    path.quadraticCurveTo(...line[i]!, ...middle(line[i]!, line[i + 1]!));
  }
  if (closed) path.quadraticCurveTo(...first, ...middle(first, line[1]!));
  else path.lineTo(...last);
}

interface Paths {
  strong: Path2D;
  faint: Path2D;
}

/** The lines of one tile. As on a map, some are stronger to show the way. */
export function contourPaths(seconds = 0): Paths {
  const paths = { strong: new Path2D(), faint: new Path2D() };
  const heights = landscape(seconds);
  LEVELS.forEach((level, index) => {
    const path = index % 4 === 2 ? paths.strong : paths.faint;
    for (const line of contourLines(heights, level)) trace(path, line);
  });
  return paths;
}

let still: Paths | undefined;

export function stillContourPaths(): Paths {
  still ??= contourPaths();
  return still;
}
