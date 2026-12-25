/** Small copies of a picture that show what each look makes of it. */
import { applyCube, cubeOf, LOOKS } from './adjust';
import type { Source } from './source';
import { canvasOf, contextOf } from './surface';

const SIDE = 112;

/** Addresses of pictures: first the picture as it is, then one for each look. */
export function lookPictures({ canvas, w, h }: Source): string[] {
  const small = canvasOf(SIDE, SIDE);
  const context = contextOf(small);
  // The middle of it, as a square.
  const side = Math.min(w, h);
  context.drawImage(canvas, (w - side) / 2, (h - side) / 2, side, side, 0, 0, SIDE, SIDE);
  const pixels = context.getImageData(0, 0, SIDE, SIDE);
  const plain = small.toDataURL();
  return [
    plain,
    ...LOOKS.map(({ adjust }) => {
      const copy = new ImageData(new Uint8ClampedArray(pixels.data), SIDE, SIDE);
      // Too small for the sharpness to be seen.
      applyCube(copy, cubeOf(adjust), 0, 1);
      context.putImageData(copy, 0, 0);
      return small.toDataURL();
    }),
  ];
}
