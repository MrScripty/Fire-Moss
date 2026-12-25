/**
 * Light and colour. All of it except the sharpness depends on nothing but the
 * colour of a pixel, so it is worked out once for a cube of colours. The
 * graphics card and the way without one both look colours up in that cube,
 * which makes them agree.
 */
export const ADJUSTMENTS = [
  'brightness',
  'contrast',
  'highlights',
  'shadows',
  'saturation',
  'warmth',
  'sharpness',
] as const;
export type Adjustment = (typeof ADJUSTMENTS)[number];

/** Each from -100 to 100, and sharpness from 0. Zero leaves the picture as it is. */
export type Adjust = Readonly<Record<Adjustment, number>>;

export const NEUTRAL: Adjust = {
  brightness: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  saturation: 0,
  warmth: 0,
  sharpness: 0,
};

const look = (adjust: Partial<Adjust>): Adjust => ({ ...NEUTRAL, ...adjust });

/** Starting points, which the sliders then show and can change. */
export const LOOKS: readonly { name: string; adjust: Adjust }[] = [
  { name: 'Clear', adjust: look({ contrast: 14, shadows: 12, saturation: 10, sharpness: 20 }) },
  { name: 'Warm', adjust: look({ brightness: 4, warmth: 28, saturation: 6, contrast: 6 }) },
  { name: 'Cool', adjust: look({ warmth: -26, saturation: -6, contrast: 8 }) },
  {
    name: 'Soft',
    adjust: look({ contrast: -26, shadows: 24, highlights: -14, saturation: -18, brightness: 5 }),
  },
  { name: 'Grey', adjust: look({ saturation: -100, contrast: 12 }) },
  {
    name: 'Ink',
    adjust: look({ saturation: -100, contrast: 58, shadows: -20, sharpness: 15 }),
  },
];

export function sameAdjust(a: Adjust, b: Adjust): boolean {
  return ADJUSTMENTS.every((name) => a[name] === b[name]);
}

/** Red, green and blue from 0 to 1, as they are stored in files. */
type Colour = [number, number, number];

/** How bright each of them looks. */
export const LUMA = [0.2126, 0.7152, 0.0722] as const;
const luma = ([r, g, b]: Colour) => r * LUMA[0] + g * LUMA[1] + b * LUMA[2];

/** Bends 0 to 1 upwards for `a` above a half and downwards below it; the ends stay. */
const bias = (value: number, a: number) => value / ((1 / a - 2) * (1 - value) + 1);

/** An S that stays at both ends and in the middle. */
const gain = (value: number, a: number) =>
  value < 0.5 ? bias(value * 2, 1 - a) / 2 : 1 - bias(2 - value * 2, 1 - a) / 2;

/** The colour that a colour becomes. It can lie outside of 0 to 1 a little. */
export function adjusted(colour: Colour, adjust: Adjust): Colour {
  const { brightness, contrast, highlights, shadows, saturation, warmth } = adjust;
  let [r, g, b] = colour;

  if (warmth !== 0) {
    const w = warmth / 100;
    const before = luma([r, g, b]);
    [r, g, b] = [r * (1 + 0.16 * w), g * (1 + 0.015 * w), b * (1 - 0.2 * w)];
    // Warmer, but not brighter.
    const kept = before / Math.max(1e-6, luma([r, g, b]));
    [r, g, b] = [r * kept, g * kept, b * kept];
  }

  if (shadows !== 0 || highlights !== 0) {
    const light = luma([r, g, b]);
    // The limits keep darker colours darker than lighter ones, and black black.
    const dark = (shadows / 100) * (shadows > 0 ? 2 : 0.8) * light * (1 - light) ** 3;
    const bright = (highlights / 100) * (highlights > 0 ? 0.8 : 2) * (1 - light) * light ** 3;
    const kept = (light + dark + bright) / Math.max(1e-6, light);
    [r, g, b] = [r * kept, g * kept, b * kept];
  }

  if (brightness !== 0) {
    const a = 0.5 + 0.28 * (brightness / 100);
    [r, g, b] = [bias(unit(r), a), bias(unit(g), a), bias(unit(b), a)];
  }

  if (contrast > 0) {
    const a = 0.5 + 0.28 * (contrast / 100);
    [r, g, b] = [gain(unit(r), a), gain(unit(g), a), gain(unit(b), a)];
  } else if (contrast < 0) {
    const kept = 1 + 0.6 * (contrast / 100);
    [r, g, b] = [0.5 + (r - 0.5) * kept, 0.5 + (g - 0.5) * kept, 0.5 + (b - 0.5) * kept];
  }

  if (saturation !== 0) {
    const light = luma([r, g, b]);
    const kept = 1 + saturation / 100;
    [r, g, b] = [
      light + (r - light) * kept,
      light + (g - light) * kept,
      light + (b - light) * kept,
    ];
  }
  return [r, g, b];
}

const unit = (value: number) => Math.min(1, Math.max(0, value));

/** Colours along each edge of the cube. */
export const CELLS = 33;

/** What each colour of the cube becomes: red changes fastest, and four numbers each. */
export function cubeOf(adjust: Adjust): Float32Array<ArrayBuffer> {
  const cube = new Float32Array(CELLS ** 3 * 4);
  const last = CELLS - 1;
  let at = 0;
  for (let b = 0; b < CELLS; b += 1) {
    for (let g = 0; g < CELLS; g += 1) {
      for (let r = 0; r < CELLS; r += 1) {
        cube.set(adjusted([r / last, g / last, b / last], adjust), at);
        cube[at + 3] = 1;
        at += 4;
      }
    }
  }
  return cube;
}

/** What is added of the difference between a pixel and what is around it. */
export const sharpen = ({ sharpness }: Adjust) => (sharpness / 100) * 1.6;

/** Applies the cube to pixels, for when there is no graphics card to do it. */
export function applyCube(
  pixels: ImageData,
  cube: Float32Array,
  amount: number,
  radius: number,
): void {
  const { data, width, height } = pixels;
  const light = amount > 0 ? lightOf(data) : null;
  const last = CELLS - 1;
  const step = Math.max(1, Math.round(radius));
  for (let y = 0; y < height; y += 1) {
    const up = Math.max(0, y - step) * width;
    const down = Math.min(height - 1, y + step) * width;
    for (let x = 0; x < width; x += 1) {
      const place = y * width + x;
      const at = place * 4;
      const alpha = data[at + 3]!;
      if (alpha === 0) continue;
      let edge = 0;
      if (light) {
        const left = Math.max(0, x - step);
        const right = Math.min(width - 1, x + step);
        const own = light[place]!;
        const row = y * width;
        // What is transparent has no colour, so it counts as no difference.
        const other = (where: number) => {
          const part = data[where * 4 + 3]! / 255;
          return own + (light[where]! - own) * part;
        };
        const around =
          own * 4 +
          2 * (other(up + x) + other(down + x) + other(row + left) + other(row + right)) +
          other(up + left) +
          other(up + right) +
          other(down + left) +
          other(down + right);
        edge = amount * (own - around / 16);
      }
      const r = unit(data[at]! / 255 + edge) * last;
      const g = unit(data[at + 1]! / 255 + edge) * last;
      const b = unit(data[at + 2]! / 255 + edge) * last;
      const r0 = Math.min(last - 1, Math.floor(r));
      const g0 = Math.min(last - 1, Math.floor(g));
      const b0 = Math.min(last - 1, Math.floor(b));
      const base = (r0 + CELLS * (g0 + CELLS * b0)) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const i = base + channel;
        const near = plane(cube, i, r - r0, g - g0);
        const far = plane(cube, i + CELLS * CELLS * 4, r - r0, g - g0);
        data[at + channel] = (near + (far - near) * (b - b0)) * 255;
      }
    }
  }
}

/** Between the four colours of one square of the cube. */
function plane(cube: Float32Array, i: number, fr: number, fg: number): number {
  const row = CELLS * 4;
  const top = cube[i]! + (cube[i + 4]! - cube[i]!) * fr;
  const bottom = cube[i + row]! + (cube[i + row + 4]! - cube[i + row]!) * fr;
  return top + (bottom - top) * fg;
}

function lightOf(data: Uint8ClampedArray): Float32Array {
  const light = new Float32Array(data.length / 4);
  for (let i = 0; i < light.length; i += 1) {
    light[i] =
      (data[i * 4]! * LUMA[0] + data[i * 4 + 1]! * LUMA[1] + data[i * 4 + 2]! * LUMA[2]) / 255;
  }
  return light;
}
