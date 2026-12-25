/** Helps things that are dragged to meet others exactly. */

/** Steps that are easy to read on a clock, in seconds. */
const STEPS = [
  0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600,
  1200, 1800, 3600,
];

/** The distance between the numbers on the ruler, in seconds, given how much time a pixel is. */
export function rulerStep(secondsPerPixel: number, spacing = 84): number {
  return STEPS.find((step) => step / secondsPerPixel >= spacing) ?? STEPS.at(-1)!;
}

/** How many parts lie between two numbers. */
export function rulerParts(step: number): number {
  const digit = Number(step.toExponential()[0]);
  // Quarters of a minute and halves of an hour divide differently from decimals.
  if (step >= 15) return step === 15 || step === 30 ? 3 : step % 300 === 0 ? 5 : 4;
  return digit === 2 ? 4 : 5;
}

export interface Snapped {
  /** What to add to every edge. */
  by: number;
  /** The moment that an edge now meets, or null. */
  to: number | null;
}

/**
 * Finds the smallest shift that brings one of the edges to one of the targets.
 * What people placed wins from the grid when it is about as near.
 */
export function snap(
  edges: readonly number[],
  targets: readonly number[],
  grid: number,
  within: number,
): Snapped {
  let best: Snapped = { by: 0, to: null };
  let nearest = within;
  for (const edge of edges) {
    for (const target of targets) {
      const distance = Math.abs(target - edge);
      if (distance <= nearest) {
        nearest = distance;
        best = { by: target - edge, to: target };
      }
    }
  }
  if (best.to !== null || grid <= 0) return best;
  nearest = within / 2;
  for (const edge of edges) {
    const line = Math.round(Math.round(edge / grid) * grid);
    if (Math.abs(line - edge) <= nearest) {
      nearest = Math.abs(line - edge);
      best = { by: line - edge, to: line };
    }
  }
  return best;
}
