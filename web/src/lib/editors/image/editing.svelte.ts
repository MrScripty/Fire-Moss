/** One picture that is being edited: what was done to it, and what is in hand. */
import type { Point, Rect } from '../../canvas/geometry';
import type { Adjust } from './adjust';
import { textSize, type Pictures } from './draw';
import { isUntouched, resultSize, UNTOUCHED, type Edit } from './edit';
import {
  angleOnPicture,
  cropOf,
  fromTurned,
  mirror,
  shapeCrop,
  turn,
  turnedSize,
  type Frame,
  type Size,
} from './frame';
import { moved, replaced, restacked, type Mark, type MarkKind, type TextMark } from './marks';
import { openSource, type Source } from './source';
import { changed, redone, settled, startWith, undone } from './steps';
import { Toner } from './toner';
import { View } from './view.svelte';

export const MODES = ['crop', 'adjust', 'draw', 'layers'] as const;
export type Mode = (typeof MODES)[number];
export type Tool = 'select' | Exclude<MarkKind, 'picture'>;
export type Shape = 'free' | 'original' | number;

export class Editing {
  readonly size: Size;
  readonly view: View;
  readonly toner = new Toner();
  /** The pixels of pictures that were laid on this one. They stay, for undo. */
  readonly pictures: Pictures;
  #pictures = new Map<string, HTMLCanvasElement>();
  #steps = $state.raw(startWith(UNTOUCHED));

  mode = $state<Mode>('crop');
  /** The shape that the crop keeps, lying; `upright` stands it on its end. */
  shape = $state.raw<Shape>('free');
  upright = $state(false);
  tool = $state<Tool>('pen');
  #colors = $state({ highlighter: '#ffd52e', cover: '#16191a', others: '#d8283c' });
  /** How thick lines are, in thousandths of the size of the picture. */
  thickness = $state(4);
  selected = $state<string | null>(null);
  /** The text that is being written, which is not one of the marks until it is done. */
  writing = $state.raw<TextMark | null>(null);
  /** What is being drawn. */
  draft = $state.raw<Mark | null>(null);
  /** Shows the picture without what was done, except how it was cut and turned. */
  comparing = $state(false);
  /** While the picture is being straightened, for a finer grid. */
  tilting = $state(false);

  constructor(readonly source: Source) {
    this.size = { w: source.w, h: source.h };
    this.pictures = this.#pictures;
    this.view = new View(
      this.size,
      () => this.edit.frame,
      () => this.mode === 'crop',
    );
  }

  get edit(): Edit {
    return this.#steps.now;
  }

  get frame(): Frame {
    return this.edit.frame;
  }

  readonly crop: Rect = $derived.by(() => cropOf(this.size, this.edit.frame));
  readonly result: Size = $derived.by(() => resultSize(this.size, this.edit));
  readonly touched = $derived.by(
    () => !isUntouched(this.edit) || Boolean(this.writing?.text.trim()),
  );
  readonly canUndo = $derived.by(() => this.#steps.past.length > 0);
  readonly canRedo = $derived.by(() => this.#steps.future.length > 0);
  readonly chosen: Mark | null = $derived.by(
    () => this.edit.marks.find(({ id }) => id === this.selected) ?? null,
  );
  /** Pixels of the picture in a thousandth of its size. */
  readonly unit: number = $derived.by(() => Math.hypot(this.size.w, this.size.h) / 1000);

  /** The width divided by the height that the crop has to keep, or null for any. */
  readonly ratio: number | null = $derived.by(() => {
    if (this.shape === 'free') return null;
    if (this.shape === 'original') {
      const { w, h } = turnedSize(this.size, this.frame);
      return w / h;
    }
    return this.upright ? 1 / this.shape : this.shape;
  });

  // Steps

  /** Changes with the same name in `during` are one step until `settle`. */
  change(patch: Partial<Edit>, during: string | null = null): void {
    this.#steps = changed(this.#steps, { ...this.edit, ...patch }, during);
  }

  settle(): void {
    this.#steps = settled(this.#steps);
  }

  undo(): void {
    this.#steps = undone(this.#steps);
    // The crop from before may have had another one.
    this.shape = 'free';
  }

  redo(): void {
    this.#steps = redone(this.#steps);
    this.shape = 'free';
  }

  // Frame

  changeFrame(patch: Partial<Frame>, during: string | null = null): void {
    this.change({ frame: { ...this.frame, ...patch } }, during);
  }

  turn(by: 1 | -1): void {
    this.change({ frame: turn(this.frame, by) });
    this.upright = !this.upright;
  }

  mirror(way: 'across' | 'down'): void {
    this.change({ frame: mirror(this.frame, way) });
  }

  setShape(shape: Shape, upright = this.upright): void {
    this.shape = shape;
    this.upright = upright;
    if (this.ratio !== null) {
      this.changeFrame({ crop: shapeCrop(this.size, this.frame, this.ratio) });
    }
  }

  adjust(patch: Partial<Adjust>, during: string | null = null): void {
    this.change({ adjust: { ...this.edit.adjust, ...patch } }, during);
  }

  // Marks

  add(mark: Mark): void {
    this.change({ marks: [...this.edit.marks, mark] });
  }

  changeMark(mark: Mark, during: string | null = null): void {
    this.change({ marks: replaced(this.edit.marks, mark) }, during);
  }

  remove(id: string): void {
    this.change({ marks: this.edit.marks.filter((mark) => mark.id !== id) });
    if (this.selected === id) this.selected = null;
  }

  restack(id: string, by: 1 | -1): void {
    this.change({ marks: restacked(this.edit.marks, id, by) });
  }

  /** Moves the chosen mark by a part of the picture, as it is seen. */
  nudge(x: number, y: number): void {
    const mark = this.chosen;
    if (!mark) return;
    const zero = fromTurned(this.size, this.frame, { x: 0, y: 0 });
    const step = Math.max(this.size.w, this.size.h) / 100;
    const to = fromTurned(this.size, this.frame, { x: x * step, y: y * step });
    this.changeMark(moved(mark, to.x - zero.x, to.y - zero.y), `nudge ${mark.id}`);
  }

  pickTool(tool: Tool): void {
    this.finishWriting();
    this.tool = tool;
    this.selected = null;
  }

  pickMode(mode: Mode): void {
    this.finishWriting();
    this.settle();
    this.mode = mode;
    this.view.showAll();
    if (mode === 'crop' || mode === 'adjust') this.selected = null;
  }

  /** The angle of something new, so that it is level for whoever looks at it. */
  get level(): number {
    return angleOnPicture(this.frame, 0);
  }

  // What new marks look like

  /** Each tool goes on with its own colour: a cover is rarely red, and a pen rarely black. */
  get #usedFor(): 'highlighter' | 'cover' | 'others' {
    const kind = this.chosen?.kind ?? this.tool;
    return kind === 'highlighter' || kind === 'cover' ? kind : 'others';
  }

  get color(): string {
    return this.#colors[this.#usedFor];
  }

  set color(color: string) {
    this.#colors[this.#usedFor] = color;
  }

  /** In pixels of the picture. */
  get lineSize(): number {
    return this.unit * this.thickness;
  }

  get letterSize(): number {
    return this.unit * (16 + this.thickness * 4);
  }

  // Texts

  writeAt(at: Point): void {
    const size = this.letterSize;
    this.selected = null;
    this.writing = {
      id: crypto.randomUUID(),
      kind: 'text',
      color: this.color,
      size,
      text: '',
      angle: this.level,
      ...at,
      ...textSize('', size),
    };
  }

  /** Goes on with a text that is on the picture. */
  rewrite(mark: TextMark): void {
    this.selected = null;
    this.writing = mark;
  }

  /** Puts the text that is being written on the picture, or takes an empty one away. */
  finishWriting(): void {
    const text = this.writing;
    if (!text) return;
    this.writing = null;
    const known = this.edit.marks.find(({ id }) => id === text.id);
    if (!text.text.trim()) {
      if (known) this.remove(text.id);
      return;
    }
    if (!known) this.add(text);
    else if (known !== text) this.changeMark(text);
    this.selected = text.id;
  }

  // Pictures

  /** Lays another picture on this one, in the middle of what is seen. Rejects when it is damaged. */
  async addPicture(blob: Blob, mime: string, name: string): Promise<void> {
    const { canvas, w, h } = await openSource(blob, mime, name);
    const source = crypto.randomUUID();
    this.#pictures.set(source, canvas);
    const { crop } = this;
    const scale = Math.min(1, (crop.w * 0.5) / w, (crop.h * 0.5) / h);
    const id = crypto.randomUUID();
    this.add({
      id,
      kind: 'picture',
      source,
      name,
      opacity: 1,
      mirrored: this.frame.mirrored,
      angle: this.level,
      w: w * scale,
      h: h * scale,
      ...fromTurned(this.size, this.frame, { x: crop.x + crop.w / 2, y: crop.y + crop.h / 2 }),
    });
    this.selected = id;
  }

  release(): void {
    this.toner.release();
    // Browsers keep the memory of canvases for a while otherwise.
    for (const canvas of [this.source.canvas, ...this.#pictures.values()]) {
      canvas.width = canvas.height = 0;
    }
  }
}
