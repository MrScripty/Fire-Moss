import { describe, expect, it } from 'vitest';
import { Board } from '../src/lib/board/board';
import type { FileLike } from '../src/lib/board/items';
import {
  adjusted,
  ADJUSTMENTS,
  applyCube,
  cubeOf,
  LOOKS,
  NEUTRAL,
  sharpen,
  type Adjust,
} from '../src/lib/editors/image/adjust';
import {
  isUntouched,
  placeOnBoard,
  resultName,
  resultSize,
  resultType,
  UNTOUCHED,
} from '../src/lib/editors/image/edit';
import {
  angleOnPicture,
  angleSeen,
  cropOf,
  fromTurned,
  HANDLES,
  mirror,
  moveCrop,
  resizeCrop,
  shapeCrop,
  toTurned,
  turn,
  WHOLE,
  type Frame,
} from '../src/lib/editors/image/frame';
import {
  isAt,
  markAt,
  moved,
  resized,
  restacked,
  scaled,
  type CoverMark,
  type ShapeMark,
} from '../src/lib/editors/image/marks';
import { drawingSize, moves } from '../src/lib/editors/image/source';
import {
  changed,
  redone,
  settled,
  startWith,
  undone,
  type Steps,
} from '../src/lib/editors/image/steps';

const size = { w: 400, h: 300 };
const frame = (patch: Partial<Frame>): Frame => ({ ...WHOLE, ...patch });

/** How far the corners of the crop lie outside of the picture. */
function outside(of: Frame): number {
  const { x, y, w, h } = cropOf(size, of);
  const corners = [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
  ].map(([cx, cy]) => fromTurned(size, of, { x: cx!, y: cy! }));
  return Math.max(...corners.flatMap((at) => [-at.x, -at.y, at.x - size.w, at.y - size.h]));
}

const FRAMES = [0, 1, 2, 3].flatMap((turns) =>
  [-45, -12.5, 0, 3, 30].flatMap((tilt) =>
    [false, true].map((mirrored) => frame({ turns: turns as Frame['turns'], tilt, mirrored })),
  ),
);

describe('the frame of a picture', () => {
  it('goes from the picture to what is seen and back', () => {
    for (const one of FRAMES) {
      const back = fromTurned(size, one, toTurned(size, one, { x: 30, y: 250 }));
      expect(back.x).toBeCloseTo(30);
      expect(back.y).toBeCloseTo(250);
      expect(angleSeen(one, angleOnPicture(one, 20))).toBeCloseTo(20);
    }
    // Turned to the right, the top left corner is at the top right.
    expect(toTurned(size, frame({ turns: 1 }), { x: 0, y: 0 })).toEqual({ x: 150, y: -200 });
  });

  it('keeps every crop in the picture, however it is turned', () => {
    for (const one of FRAMES) {
      expect(outside(one)).toBeLessThanOrEqual(1e-6);
      const start = cropOf(size, one);
      for (const handle of HANDLES) {
        for (const ratio of [null, 1, 16 / 9]) {
          for (const [dx, dy] of [
            [500, 90],
            [-500, -60],
            [-40, 700],
            [30, -900],
          ]) {
            const crop = resizeCrop(size, one, start, handle, dx!, dy!, ratio);
            expect(outside({ ...one, crop })).toBeLessThanOrEqual(1e-6);
            if (ratio) expect(crop.w / crop.h).toBeCloseTo(ratio);
          }
        }
      }
      const small = { ...start, w: start.w / 3, h: start.h / 3 };
      const crop = moveCrop(size, one, small, 900, -900);
      expect(outside({ ...one, crop })).toBeLessThanOrEqual(1e-6);
      expect(crop.w).toBeCloseTo(small.w);
    }
  });

  it('crops along whole pixels and leaves the opposite side where it is', () => {
    const start = cropOf(size, WHOLE);
    const crop = resizeCrop(size, WHOLE, start, 'se', -100.4, -50.4, null);
    expect(cropOf(size, frame({ crop }))).toEqual({ x: -200, y: -150, w: 300, h: 250 });
  });

  it('grows the crop back when the tilt is undone', () => {
    const crop = { x: -200, y: -150, w: 300, h: 200 };
    expect(cropOf(size, frame({ crop, tilt: 45 })).w).toBeLessThan(300);
    expect(cropOf(size, frame({ crop, tilt: 0 }))).toEqual(crop);
  });

  it('gives the crop a shape around the same middle', () => {
    const square = shapeCrop(size, WHOLE, 1);
    expect(square).toEqual({ x: -150, y: -150, w: 300, h: 300 });
    const wide = shapeCrop(size, frame({ crop: square }), 2);
    expect(wide.w / wide.h).toBeCloseTo(2);
    expect(wide.x + wide.w / 2).toBeCloseTo(0);
  });

  it('keeps the same part when it is turned and mirrored', () => {
    const crop = { x: -180, y: -100, w: 90, h: 60 };
    const seen = (one: Frame) => {
      const { x, y, w, h } = cropOf(size, one);
      return fromTurned(size, one, { x: x + w / 2, y: y + h / 2 });
    };
    const before = seen(frame({ crop, tilt: 5 }));
    const steps = [
      turn(frame({ crop, tilt: 5 }), 1),
      turn(frame({ crop, tilt: 5 }), -1),
      mirror(frame({ crop, tilt: 5 }), 'across'),
      mirror(turn(frame({ crop, tilt: 5 }), 1), 'down'),
    ];
    for (const one of steps) {
      expect(seen(one).x).toBeCloseTo(before.x);
      expect(seen(one).y).toBeCloseTo(before.y);
    }
    let round = frame({ crop });
    for (let i = 0; i < 4; i += 1) round = turn(round, 1);
    expect(cropOf(size, round)).toEqual(crop);
    expect(mirror(mirror(WHOLE, 'down'), 'down')).toEqual(WHOLE);
  });
});

describe('steps', () => {
  it('are undone and done again, and what is dragged is one of them', () => {
    let steps: Steps<number> = startWith(0);
    steps = changed(steps, 1);
    for (const value of [2, 3, 4]) steps = changed(steps, value, 'slider');
    steps = changed(settled(steps), 5, 'slider');
    steps = undone(steps);
    expect(steps.now).toBe(4);
    steps = undone(steps);
    expect(steps.now).toBe(1);
    expect(redone(steps).now).toBe(4);
    steps = undone(undone(undone(steps)));
    expect(steps.now).toBe(0);
    // Something new takes the place of what was undone.
    expect(changed(steps, 9).future).toEqual([]);
  });
});

describe('the result', () => {
  const crop = { x: -200, y: -150, w: 200, h: 150 };

  it('has the size of the crop, times what was asked for', () => {
    expect(isUntouched(UNTOUCHED)).toBe(true);
    expect(resultSize(size, UNTOUCHED)).toEqual(size);
    expect(resultSize(size, { ...UNTOUCHED, frame: frame({ turns: 1 }) })).toEqual({
      w: 300,
      h: 400,
    });
    expect(resultSize(size, { ...UNTOUCHED, frame: frame({ crop }), scale: 0.5 })).toEqual({
      w: 100,
      h: 75,
    });
  });

  it('leaves what is kept where it was on the board', () => {
    const on = { x: 1000, y: 500, w: 800, h: 600 };
    expect(placeOnBoard(on, size, WHOLE)).toBeNull();
    expect(placeOnBoard(on, size, frame({ crop }))).toEqual({ x: 1000, y: 500, w: 400, h: 300 });
    expect(placeOnBoard(on, size, frame({ turns: 1 }))).toEqual({
      x: 1100,
      y: 400,
      w: 600,
      h: 800,
    });
    // A tiny part can still be taken hold of.
    const tiny = placeOnBoard(on, size, frame({ crop: { x: 0, y: 0, w: 4, h: 2 } }))!;
    expect(tiny).toMatchObject({ w: 96, h: 48 });
  });

  it('is a file that suits the picture', () => {
    expect(resultType('image/jpeg', false)).toBe('image/jpeg');
    expect(resultType('image/webp', false)).toBe('image/webp');
    expect(resultType('image/webp', true)).toBe('image/png');
    expect(resultType('image/png', false)).toBe('image/png');
    expect(resultType('image/svg+xml', false)).toBe('image/png');
    expect(resultName('a.b.JPEG', 'image/jpeg', 'image/jpeg', false)).toBe('a.b.JPEG');
    expect(resultName('logo.svg', 'image/svg+xml', 'image/png', false)).toBe('logo.png');
    expect(resultName('logo', 'image/png', 'image/png', true)).toBe('logo (edited).png');
  });

  it('changes the version and the box on the board in one step', () => {
    const board = new Board();
    const file = (letter: string) => ({
      asset: letter.repeat(64),
      name: `${letter}.png`,
      bytes: 10,
      mime: 'image/png' as const,
    });
    const box = { x: 0, y: 0, w: 400, h: 300 };
    const id = board.add({ ...file('a'), type: 'image', ...box });
    const place = { x: 10, y: 20, w: 100, h: 200 };
    board.addVersion(id, file('b'), null, place);
    expect(board.get(id)).toMatchObject({ name: 'b.png', ...place });
    board.undo.undo();
    expect(board.get(id)).toMatchObject({ name: 'a.png', ...box });
    expect((board.get(id) as FileLike).versions).toHaveLength(1);
    board.undo.redo();
    expect(board.get(id)).toMatchObject({ name: 'b.png', ...place });
  });
});

describe('light and colour', () => {
  const extreme = ADJUSTMENTS.filter((name) => name !== 'sharpness').flatMap((name) =>
    [-100, 100].map((value): Adjust => ({ ...NEUTRAL, [name]: value })),
  );

  it('leave the picture as it is at zero', () => {
    const pixels = new Uint8ClampedArray([0, 0, 0, 255, 13, 77, 201, 255, 255, 255, 255, 128]);
    const image = { data: pixels.slice(), width: 3, height: 1 } as unknown as ImageData;
    applyCube(image, cubeOf(NEUTRAL), sharpen(NEUTRAL), 1);
    expect([...image.data]).toEqual([...pixels]);
  });

  it('keep the order of light and dark at every setting', () => {
    for (const adjust of [...extreme, ...LOOKS.map((look) => look.adjust)]) {
      let before = -1;
      for (let step = 0; step <= 50; step += 1) {
        const [, green] = adjusted([step / 50, step / 50, step / 50], adjust);
        expect(green).toBeGreaterThanOrEqual(before - 1e-9);
        before = green;
      }
    }
  });

  it('do what their names say', () => {
    const grey: [number, number, number] = [0.5, 0.5, 0.5];
    expect(adjusted(grey, { ...NEUTRAL, brightness: 50 })[1]).toBeGreaterThan(0.55);
    const [red, , blue] = adjusted(grey, { ...NEUTRAL, warmth: 80 });
    expect(red).toBeGreaterThan(blue + 0.1);
    const [r, g, b] = adjusted([0.8, 0.2, 0.4], { ...NEUTRAL, saturation: -100 });
    expect(r).toBeCloseTo(g);
    expect(g).toBeCloseTo(b);
  });
});

describe('marks', () => {
  const box: ShapeMark = {
    id: 'box',
    kind: 'box',
    color: '#ff0000',
    size: 4,
    x: 100,
    y: 100,
    w: 80,
    h: 40,
    angle: 90,
  };
  const cover: CoverMark = { ...box, id: 'cover', kind: 'cover', angle: 0 };

  it('are found where they are, with the one on top first', () => {
    expect(isAt(box, { x: 100, y: 60 }, 1)).toBe(true);
    // An empty box is only its lines.
    expect(isAt(box, { x: 100, y: 100 }, 1)).toBe(false);
    expect(isAt({ ...box, kind: 'ellipse' }, { x: 80, y: 100 }, 1)).toBe(true);
    expect(markAt([cover, { ...cover, id: 'top' }], { x: 90, y: 95 }, 0)?.id).toBe('top');
    expect(markAt([cover], { x: 10, y: 10 }, 5)).toBeNull();
  });

  it('are resized from a corner while the opposite one stays, also when they are turned', () => {
    const next = resized(cover, { x: 1, y: 1 }, { x: 160, y: 180 }, 5, false);
    expect(next).toMatchObject({ x: 110, y: 130, w: 100, h: 100 });
    const turned = resized(box, { x: 1, y: 1 }, { x: 60, y: 200 }, 5, false);
    expect(turned.w).toBeCloseTo(140);
    expect(turned.h).toBeCloseTo(60);
  });

  it('move, grow around their middle, and change places in the order', () => {
    const line = {
      id: 'line',
      kind: 'arrow',
      color: '#000000',
      size: 2,
      from: { x: 0, y: 0 },
      to: { x: 10, y: 0 },
    } as const;
    expect(moved(line, 5, 5)).toMatchObject({ from: { x: 5, y: 5 }, to: { x: 15, y: 5 } });
    expect(scaled(line, 2)).toMatchObject({ from: { x: -5, y: 0 }, to: { x: 15, y: 0 } });
    expect(restacked([box, cover, line], 'box', 1).map(({ id }) => id)).toEqual([
      'cover',
      'box',
      'line',
    ]);
    expect(restacked([box, cover], 'cover', 1).map(({ id }) => id)).toEqual(['box', 'cover']);
  });
});

describe('kinds of pictures', () => {
  const gif = (frames: number) =>
    new Uint8Array([
      ...new TextEncoder().encode('GIF89a'),
      ...[1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255],
      ...Array.from({ length: frames }, () => [
        ...[0x21, 0xf9, 4, 0, 10, 0, 0, 0],
        ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0],
      ]).flat(),
      0x3b,
    ]);
  const text = (value: string) => [...new TextEncoder().encode(value)];

  it('are known to move before they are edited', () => {
    expect(moves(gif(1), 'image/gif')).toBe(false);
    expect(moves(gif(3), 'image/gif')).toBe(true);
    // Cut off in the middle.
    expect(moves(gif(3).slice(0, 30), 'image/gif')).toBe(false);

    const webp = (flags: number) =>
      new Uint8Array([...text('RIFF----WEBPVP8X'), 10, 0, 0, 0, flags, 0, 0, 0]);
    expect(moves(webp(2), 'image/webp')).toBe(true);
    expect(moves(webp(16), 'image/webp')).toBe(false);

    const png = (kind: string) =>
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, ...text(kind), 0, 0, 0, 0]);
    expect(moves(png('acTL'), 'image/png')).toBe(true);
    expect(moves(png('IDAT'), 'image/png')).toBe(false);
    expect(moves(new Uint8Array(3), 'image/png')).toBe(false);
  });

  it('get a size when they are made of lines', () => {
    expect(drawingSize('200', '100px', null)).toEqual({ w: 200, h: 100 });
    expect(drawingSize('100%', null, '0 0 40 20')).toEqual({ w: 40, h: 20 });
    expect(drawingSize('1in', null, '0,0,40,20')).toEqual({ w: 96, h: 48 });
    expect(drawingSize(null, null, null)).toEqual({ w: 300, h: 150 });
  });
});
