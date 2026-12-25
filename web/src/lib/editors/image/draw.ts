/** Draws marks, the same way for the screen and for the file. */
import { strokePath, type Point } from '../../canvas/geometry';
import type { Size } from './frame';
import { isBoxMark, isLineMark, type LineMark, type Mark, type TextMark } from './marks';
import { canvasOf, contextOf } from './surface';

export type Pictures = ReadonlyMap<string, HTMLCanvasElement>;

const FONT = "'Instrument Sans Variable', system-ui, sans-serif";
const WEIGHT = 600;
export const LINE_HEIGHT = 1.25;
/** Room beside the letters, as some reach past their own width. */
const SIDE = 0.1;

export const fontOf = (size: number) => `${WEIGHT} ${size}px ${FONT}`;

/** Texts would otherwise be measured and drawn with another font the first time. */
export async function loadFont(): Promise<void> {
  await document.fonts.load(fontOf(16));
}

let ruler: CanvasRenderingContext2D | undefined;

export function textSize(text: string, size: number): Size {
  ruler ??= contextOf(canvasOf(1, 1));
  // Measured large, because browsers round the widths of small letters.
  ruler.font = fontOf(100);
  const lines = text.split('\n');
  const widest = Math.max(...lines.map((line) => ruler!.measureText(line).width));
  return {
    w: (Math.max(widest, 20) / 100 + SIDE * 2) * size,
    h: lines.length * LINE_HEIGHT * size,
  };
}

/** `context` has to be set up for places on the picture. */
export function drawMark(
  context: CanvasRenderingContext2D,
  mark: Mark,
  mirrored: boolean,
  pictures: Pictures,
): void {
  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';
  if (mark.kind !== 'picture') context.fillStyle = context.strokeStyle = mark.color;
  if (isLineMark(mark)) {
    context.lineWidth = mark.size;
    context.stroke(linePath(mark));
  } else if (!isBoxMark(mark)) {
    context.translate(mark.x, mark.y);
    if (mark.kind === 'highlighter') context.globalAlpha = 0.42;
    context.fill(new Path2D(strokePath(mark.points, mark.size, mark.kind === 'highlighter')));
  } else {
    const { x, y, w, h, angle } = mark;
    context.translate(x, y);
    context.rotate((angle * Math.PI) / 180);
    switch (mark.kind) {
      case 'cover':
        context.fillRect(-w / 2, -h / 2, w, h);
        break;
      case 'box':
        context.lineWidth = mark.size;
        context.strokeRect(-w / 2, -h / 2, w, h);
        break;
      case 'ellipse':
        context.lineWidth = mark.size;
        context.beginPath();
        context.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
        context.stroke();
        break;
      case 'picture': {
        const picture = pictures.get(mark.source);
        context.globalAlpha = mark.opacity;
        if (mark.mirrored) context.scale(-1, 1);
        if (picture) context.drawImage(picture, -w / 2, -h / 2, w, h);
        break;
      }
      case 'text':
        // Letters stay readable in a picture that was mirrored.
        if (mirrored) context.scale(-1, 1);
        drawText(context, mark);
    }
  }
  context.restore();
}

function drawText(context: CanvasRenderingContext2D, { text, size, w, h }: TextMark): void {
  context.font = fontOf(size);
  context.textBaseline = 'alphabetic';
  // Where browsers put the first line of a text field with this line height.
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = context.measureText('x');
  const first = -h / 2 + (LINE_HEIGHT * size - up - down) / 2 + up;
  text.split('\n').forEach((line, index) => {
    context.fillText(line, -w / 2 + SIDE * size, first + index * LINE_HEIGHT * size);
  });
}

function linePath({ kind, from, to, size }: LineMark): Path2D {
  const path = new Path2D();
  path.moveTo(from.x, from.y);
  path.lineTo(to.x, to.y);
  if (kind === 'line') return path;
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const head = Math.min(size * 4.5, length * 0.6);
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const barb = (turn: number): Point => ({
    x: to.x - head * Math.cos(angle + turn),
    y: to.y - head * Math.sin(angle + turn),
  });
  path.moveTo(barb(0.52).x, barb(0.52).y);
  path.lineTo(to.x, to.y);
  path.lineTo(barb(-0.52).x, barb(-0.52).y);
  return path;
}
