/** Where the picture is on the screen while it is edited. Only the person editing sees this. */
import { boundsOf, type Point, type Rect } from '../../canvas/geometry';
import { clamp, cropOf, fromTurned, toTurned, type Frame, type Size } from './frame';

/** Screen pixels for each pixel of the picture, at the most. */
const CLOSEST = 24;
/** Tiny pictures are not blown up further than this to fill the window. */
const FILL = 6;

export class View {
  /** Of the surface that the picture is drawn on. */
  width = $state(0);
  height = $state(0);
  /** The part of it that no tools are in front of. */
  room = $state.raw<Rect>({ x: 0, y: 0, w: 1, h: 1 });
  /** Screen pixels for each pixel of CSS. */
  density = $state(1);
  /** 1 shows all of it. */
  zoom = $state(1);
  pan = $state.raw<Point>({ x: 0, y: 0 });

  #size: Size;
  #frame: () => Frame;
  #whole: () => boolean;

  /** `whole` says whether to show what is cut off as well. */
  constructor(size: Size, frame: () => Frame, whole: () => boolean) {
    this.#size = size;
    this.#frame = frame;
    this.#whole = whole;
  }

  /** What fills the room at first, turned. */
  readonly subject = $derived.by((): Rect => {
    const frame = this.#frame();
    if (!this.#whole()) return cropOf(this.#size, frame);
    const { w, h } = this.#size;
    const corners = [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ].map((corner) => ({ ...toTurned(this.#size, frame, corner), w: 0, h: 0 }));
    return boundsOf(corners)!;
  });

  readonly #fitting = $derived(
    Math.max(1e-3, Math.min(FILL, this.room.w / this.subject.w, this.room.h / this.subject.h)),
  );

  /** Pixels of CSS for each pixel of the picture. */
  readonly scale = $derived(this.#fitting * this.zoom);

  /** Where the middle of the picture is. */
  readonly origin = $derived.by((): Point => {
    const { room, subject, scale, pan } = this;
    return {
      x: room.x + room.w / 2 + pan.x - scale * (subject.x + subject.w / 2),
      y: room.y + room.h / 2 + pan.y - scale * (subject.y + subject.h / 2),
    };
  });

  toScreen({ x, y }: Point): Point {
    return { x: this.origin.x + x * this.scale, y: this.origin.y + y * this.scale };
  }

  toTurned({ x, y }: Point): Point {
    return { x: (x - this.origin.x) / this.scale, y: (y - this.origin.y) / this.scale };
  }

  /** From a place on the picture to the screen, and back. */
  fromPicture(point: Point): Point {
    return this.toScreen(toTurned(this.#size, this.#frame(), point));
  }

  toPicture(point: Point): Point {
    return fromTurned(this.#size, this.#frame(), this.toTurned(point));
  }

  /** Whatever is at the point stays there. */
  zoomBy(factor: number, at: Point = this.#middle): void {
    const most = Math.max(1, CLOSEST / this.#fitting);
    const zoom = clamp(this.zoom * factor, 1, most);
    const grown = zoom / this.zoom;
    const { x, y } = this.#middle;
    this.zoom = zoom;
    this.#moveTo({
      x: at.x - x - (at.x - x - this.pan.x) * grown,
      y: at.y - y - (at.y - y - this.pan.y) * grown,
    });
  }

  panBy(dx: number, dy: number): void {
    this.#moveTo({ x: this.pan.x + dx, y: this.pan.y + dy });
  }

  showAll(): void {
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
  }

  get #middle(): Point {
    return { x: this.room.x + this.room.w / 2, y: this.room.y + this.room.h / 2 };
  }

  /** Not so far that the picture is lost, and not at all while all of it is shown. */
  #moveTo({ x, y }: Point): void {
    const most = {
      x: Math.max(0, (this.subject.w * this.scale - this.room.w * 0.6) / 2),
      y: Math.max(0, (this.subject.h * this.scale - this.room.h * 0.6) / 2),
    };
    this.pan =
      this.zoom === 1
        ? { x: 0, y: 0 }
        : { x: clamp(x, -most.x, most.x), y: clamp(y, -most.y, most.y) };
  }
}
