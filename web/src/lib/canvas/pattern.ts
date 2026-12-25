/** Draws the patterns behind a board. */
import { isScene, type Backdrop, type Scene } from '../board/backdrop';
import { drawAurora, drawEmbers } from './ambient';
import { CELLS, contourPaths, stillContourPaths } from './contours';
import { drawScene } from './scenes/scenes';

/** Backgrounds that are drawn, rather than made of page elements. */
export type Drawn = Exclude<Backdrop, 'mist' | 'plain'>;
type Pattern = Exclude<Drawn, 'aurora' | 'embers' | Scene>;

export interface View {
  /** Board position of the top left corner. */
  x: number;
  y: number;
  zoom: number;
  /** Size in CSS pixels. */
  width: number;
  height: number;
  /** Device pixels per CSS pixel. */
  density: number;
  color: string;
  /** Seconds that the picture has been moving. */
  time: number;
  /** For a preview, which has to show the pattern in little space. */
  small: boolean;
  dark: boolean;
  /** Whether lightning may be seen. */
  flashes: boolean;
}

/** How far apart things are at 100%, in board units. */
const SPACING = { contours: 960, tides: 960, dots: 24, ripples: 24, grid: 24 };
/** How close they may get, in CSS pixels. */
const CLOSEST = { contours: 640, tides: 640, dots: 16, ripples: 16, grid: 16 };
const CLOSEST_SMALL = { contours: 110, tides: 110, dots: 9, ripples: 5.5, grid: 7 };
/** Every fifth line of the grid is stronger. */
const STRONG_EVERY = 5;
const FAINT = 0.45;

/** The distance on screen: a whole number of doublings or halvings away from
 *  the real one, so that the pattern stays readable at any zoom. */
export function spacingAt(kind: Pattern, zoom: number, small = false): number {
  const closest = (small ? CLOSEST_SMALL : CLOSEST)[kind];
  const real = SPACING[kind] * zoom;
  return real / 2 ** Math.floor(Math.log2(real / closest));
}

/** The part of a dot's full size it has while waves pass through the field. */
function swell(column: number, row: number, seconds: number): number {
  const wave =
    Math.sin(column * 0.31 + row * 0.17 - seconds * 0.55) +
    Math.sin(column * -0.13 + row * 0.29 - seconds * 0.4) +
    Math.sin(Math.hypot(column - 11, row - 7) * 0.42 - seconds * 0.7);
  return ((wave + 3) / 6) ** 2;
}

export function drawBackdrop(context: CanvasRenderingContext2D, kind: Drawn, view: View): void {
  if (kind === 'aurora') {
    drawAurora(context, view);
    return;
  }
  if (isScene(kind)) {
    drawScene(context, kind, view);
    return;
  }
  const { canvas } = context;
  const { width, height, density } = view;
  const [across, down] = [Math.round(width * density), Math.round(height * density)];
  if (canvas.width !== across) canvas.width = across;
  if (canvas.height !== down) canvas.height = down;
  context.setTransform(density, 0, 0, density, 0, 0);
  context.clearRect(0, 0, width, height);
  if (kind === 'embers') drawEmbers(context, view);
  else drawPattern(context, kind, view);
}

function drawPattern(context: CanvasRenderingContext2D, kind: Pattern, view: View): void {
  const { width, height, density } = view;
  const spacing = spacingAt(kind, view.zoom, view.small);
  const [left, top] = [view.x * view.zoom, view.y * view.zoom];
  const columns = steps(left, width, spacing);
  const rows = steps(top, height, spacing);
  context.fillStyle = context.strokeStyle = view.color;

  if (kind === 'dots' || kind === 'ripples') {
    const largest = view.small ? 2.4 : 3.4;
    // A preview has few dots, so its waves are shorter.
    const wider = view.small ? 2 : 1;
    context.beginPath();
    for (const row of rows) {
      for (const column of columns) {
        const [x, y] = [(column + 0.5) * spacing - left, (row + 0.5) * spacing - top];
        const radius =
          kind === 'dots' ? 1 : 0.5 + largest * swell(column * wider, row * wider, view.time);
        context.moveTo(x + radius, y);
        context.arc(x, y, radius, 0, Math.PI * 2);
      }
    }
    context.fill();
    return;
  }

  if (kind === 'grid') {
    // On whole device pixels, or the lines would blur.
    const sharp = (at: number) => Math.round(at * density) / density;
    const strength = (index: number) => (index % STRONG_EVERY === 0 ? 1 : FAINT);
    for (const column of columns) {
      context.globalAlpha = strength(column);
      context.fillRect(sharp(column * spacing - left), 0, 1, height);
    }
    for (const row of rows) {
      context.globalAlpha = strength(row);
      context.fillRect(0, sharp(row * spacing - top), width, 1);
    }
    context.globalAlpha = 1;
    return;
  }

  const { strong, faint } = kind === 'tides' ? contourPaths(view.time) : stillContourPaths();
  const scale = spacing / CELLS;
  for (const row of rows) {
    for (const column of columns) {
      const [x, y] = [column * spacing - left, row * spacing - top];
      context.setTransform(density * scale, 0, 0, density * scale, x * density, y * density);
      context.lineWidth = 1.3 / scale;
      context.globalAlpha = 1;
      context.stroke(strong);
      context.lineWidth = 1 / scale;
      context.globalAlpha = 0.6;
      context.stroke(faint);
    }
  }
  context.globalAlpha = 1;
}

/** The numbers of the steps that are at least partly in view. */
function steps(start: number, length: number, spacing: number): number[] {
  const first = Math.floor(start / spacing);
  const last = Math.floor((start + length) / spacing);
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}
