/** Paints the holidays and the weather behind a board. */
import type { Scene } from '../../board/backdrop';
import type { View } from '../pattern';
import type { Paint } from './kit';
import { drawHalloween } from './halloween';
import { drawLunarNewYear } from './lunar';
import { drawClear, drawFog, drawRain, drawStorm } from './weather';
import { drawChristmas, drawSnowfall } from './winter';

const SCENES: Record<Scene, (paint: Paint) => void> = {
  clear: drawClear,
  rain: drawRain,
  storm: drawStorm,
  snow: drawSnowfall,
  fog: drawFog,
  christmas: drawChristmas,
  'lunar-new-year': drawLunarNewYear,
  halloween: drawHalloween,
};

/** The most that is painted: a large picture is made of soft things, and stretched instead. */
const PIXELS = 1920 * 1080;
/** What a preview shows in its little height. */
const SMALL_HEIGHT = 330;

export function drawScene(context: CanvasRenderingContext2D, kind: Scene, view: View): void {
  const { width, height } = view;
  if (width < 1 || height < 1) return;
  const { canvas } = context;
  const sharpness = Math.min(view.density, Math.sqrt(PIXELS / (width * height)));
  const [across, down] = [Math.round(width * sharpness), Math.round(height * sharpness)];
  if (canvas.width !== across) canvas.width = across;
  if (canvas.height !== down) canvas.height = down;

  // On a very large screen things are larger, instead of more.
  const scale = view.small
    ? height / SMALL_HEIGHT
    : Math.max(1, Math.sqrt((width * height) / PIXELS));
  const density = sharpness * scale;
  context.setTransform(density, 0, 0, density, 0, 0);
  context.clearRect(0, 0, width / scale, height / scale);
  SCENES[kind]({
    context,
    width: width / scale,
    height: height / scale,
    x: (view.x * view.zoom) / scale,
    y: (view.y * view.zoom) / scale,
    time: view.time,
    dark: view.dark,
    flashes: view.flashes,
    density,
  });
  context.globalAlpha = 1;
}
