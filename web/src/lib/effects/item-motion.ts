/**
 * Shows how items come and go. The board itself changes at once: what lingers is
 * only the picture of something that is gone, and what moves is only what is
 * inside an item, so nothing that measures the item sees another place or size.
 */
import { tick } from 'svelte';
import { isLine, type Item } from '../board/items';
import type { Camera } from '../canvas/camera.svelte';
import { overlaps, type Point, type Rect } from '../canvas/geometry';
import type { Comings, Passage } from './comings';
import { burnCard, burnLine, type Flame } from './flames';
import { BAT, lookOf, pick, shade, type Look } from './manner';
import type { Occasion } from './occasion';
import { aroundBox, isLineWork, lineOf } from './outline';
import { MOST, Particles } from './particles';
import { Pictures, type Remnant } from './pictures';

const ARRIVE_MS = 380;
const BURN_MS = 440;
const FADE_MS = 200;
const PASS_MS = 280;
/** From here on, the first thing an arriving item gives off can be seen. */
const LANDED_S = 0.09;
/**
 * This many land or burn at once. In a crowd some more crumble without a fire,
 * and the others are simply there or gone, which looks much the same.
 */
const MOST_LANDING = 16;
const MOST_BURNING = 10;
const MOST_CRUMBLING = 24;
/** They go in groups, as the browser paints the whole board again each time. */
const CRUMBLING_MS = [90, 180, 270, 360];
const PER_ITEM = 14;
const MOST_BATS = 3;
/** Particles do not jump when the browser was busy for a while. */
const LONGEST_STEP_S = 0.05;
/** A browser that takes longer for a picture has too much to do. */
const SLOW_S = 0.034;
const MAX_DENSITY = 2;

const UP = -Math.PI / 2;

interface Fire {
  item: Item;
  element: HTMLElement;
  start: number;
  /** How many embers it gives off, and how many it has given off. */
  embers: number;
  given: number;
  flame: Flame;
}

interface Setting {
  canvas: HTMLCanvasElement;
  camera: Camera;
  readonly occasion: Occasion | null;
  readonly isDark: boolean;
  /** The item whose text is being written, which must not change size meanwhile. */
  readonly active: string | null;
  /** Where the pointer of this person is on the board. */
  readonly pointer: Point | null;
}

export class ItemMotion {
  #setting: Setting;
  #stage: HTMLElement;
  #context: CanvasRenderingContext2D | null;
  #particles = new Particles();
  #pictures: Pictures;
  #fires = new Set<Fire>();
  /** Pictures that go at some moment, without a fire of their own. */
  #crumbling = new Set<{ id: string; element: HTMLElement; at: number }>();
  #waiting: { comings: Comings; remnants: Map<string, Remnant[]>; byMe: boolean }[] = [];
  #frame = 0;
  #last = 0;
  #detail = 1;

  constructor(setting: Setting) {
    this.#setting = setting;
    this.#stage = setting.canvas.parentElement!;
    this.#context = setting.canvas.getContext('2d');
    this.#pictures = new Pictures(this.#stage);
  }

  /** Has to be called before the page follows the change, while what is gone is still there. */
  show(comings: Comings, byMe: boolean): void {
    const going = [...comings.deleted, ...comings.joining.map(({ item }) => item)];
    const remnants = this.#pictures.find(new Set(going.map(({ id }) => id)));
    this.#waiting.push({ comings, remnants, byMe });
    if (this.#waiting.length === 1) void tick().then(() => this.#begin());
  }

  /** Ends everything that moves, and leaves the board as it is. */
  clear(): void {
    this.#waiting = [];
    this.#fires.clear();
    this.#crumbling.clear();
    this.#particles.clear();
    this.#pictures.removeAll();
    for (const animation of this.#stage.getAnimations({ subtree: true })) {
      if (animation.id === ANIMATION) animation.cancel();
    }
    this.#rest();
  }

  /** The page shows the change by now, but nobody has seen it yet. */
  #begin(): void {
    const { visible } = this.#setting.camera;
    // A level line has no height, and so overlaps nothing.
    const isSeen = ({ x, y, w, h }: Item) =>
      overlaps({ x: x - 1, y: y - 1, w: w + 2, h: h + 2 }, visible);
    for (const { comings, remnants, byMe } of this.#waiting.splice(0)) {
      this.#add(comings.added.filter(isSeen));
      this.#comeOut(comings.leaving);
      this.#delete(comings.deleted.filter(isSeen), remnants, byMe);
      for (const passage of comings.joining) this.#join(passage, remnants);
    }
    // What an empty board says waits until it looks empty.
    const empty = this.#fires.size > 0 && this.#stage.querySelector('.empty');
    if (empty) play(empty, FADING_IN, FADE_MS, { delay: BURN_MS });
    if (this.#frame === 0 && this.#isBusy()) this.#frame = requestAnimationFrame(this.#start);
  }

  // Coming

  #add(items: Item[]): void {
    const { occasion } = this.#setting;
    this.#forget(items);
    const look = lookOf(occasion);
    const each = this.#share(items.length);
    const elements = this.#elementsOf(items);
    this.#land(largest(items).slice(0, MOST_LANDING), elements);
    items.forEach((item, index) => {
      const [element] = elements.get(item.id) ?? [];
      if (!element) return;
      const places = isLineWork(item) ? lineOf(item, element) : aroundBox(item.w, item.h, 40);
      for (let count = 0; count < each; count += 1) {
        // Most of it where the item lands: it is pushed aside, and then drifts.
        const [one, other] = [any(places), any(places)];
        const from = one.y > other.y ? one : other;
        const [x, y] = [from.x / Math.max(1, item.w), from.y / Math.max(1, item.h)];
        const outwards = Math.atan2(y - 0.5, x - 0.5);
        this.#give(look, 'added', item, from, outwards, LANDED_S + Math.random() * 0.12);
      }
      this.#releaseBat(item, index);
    });
  }

  /** They come down onto the board, give a little, and lie still. */
  #land(items: Item[], elements: Map<string, HTMLElement[]>): void {
    const { camera, active } = this.#setting;
    const drop = 16 / camera.zoom;
    const moves = items.flatMap((item) =>
      (elements.get(item.id) ?? []).flatMap((element): Move[] => {
        // The title of an area.
        if (!element.classList.contains('item')) return [[element, FADING_IN]];
        const parts = [...element.children];
        if (staysPut(item)) return parts.map((part) => [part, FADING_IN]);
        const size = item.id === active ? 1 : 0.94;
        // The trim hangs on the edges, which are closer to the middle at first.
        const closer = (item.h * (1 - size)) / 2;
        const trim = trimIn(element, (pseudo) => {
          const [shift, scale] = pseudo === '::after' ? [closer, 1] : [0, size];
          return [
            { opacity: 0, translate: `0 ${-drop - shift}px`, scale },
            {
              translate: `0 ${drop * 0.12 + shift * 0.2}px`,
              scale: 1 + (1 - scale) * 0.2,
              offset: 0.6,
              easing: 'ease-in-out',
            },
            { translate: '0 0', scale: 1 },
          ];
        });
        const card = parts.map((part): Move => {
          const transformOrigin = middleIn(part, item);
          return [
            part,
            [
              { translate: `0 ${-drop}px`, scale: size, opacity: 0, transformOrigin },
              { opacity: 1, offset: 0.35 },
              {
                translate: `0 ${drop * 0.12}px`,
                scale: 1 + (1 - size) * 0.2,
                offset: 0.6,
                easing: 'ease-in-out',
              },
              { translate: '0 0', scale: 1, opacity: 1, transformOrigin },
            ],
          ];
        });
        return [...card, ...trim];
      }),
    );
    // Only now, because measuring after each would make the browser start over.
    for (const [part, frames, options] of moves) play(part, frames, ARRIVE_MS, options);
  }

  /** Files come out of the gallery that they were in. */
  #comeOut(passages: Passage[]): void {
    const items = passages.map(({ item }) => item);
    this.#forget(items);
    const elements = this.#elementsOf(items);
    const moves = passages.flatMap(({ item, gallery }) => {
      const x = gallery.x + (gallery.w - item.w) / 2 - item.x;
      const y = gallery.y + (gallery.h - item.h) / 2 - item.y;
      const shown = elements.get(item.id) ?? [];
      const trim = shown.flatMap((element) => trimIn(element, () => TRIM_LATER));
      const file = shown
        .flatMap((element) => [...element.children])
        .map((part): Move => {
          const transformOrigin = middleIn(part, item);
          return [
            part,
            [
              { translate: `${x}px ${y}px`, scale: 0.5, opacity: 0, transformOrigin },
              { opacity: 1, offset: 0.5 },
              { translate: '0 0', scale: 1, opacity: 1, transformOrigin },
            ],
          ];
        });
      return [...file, ...trim];
    });
    for (const [part, frames, options] of moves) play(part, frames, PASS_MS, options);
  }

  // Going

  #delete(items: Item[], remnants: Map<string, Remnant[]>, byMe: boolean): void {
    const { camera, occasion, pointer } = this.#setting;
    const look = lookOf(occasion);
    const now = performance.now();
    const each = this.#share(items.length);
    largest(items).forEach((item, index) => {
      const { id } = item;
      const places = aroundBox(item.w, item.h, 16);
      if (this.#fires.size >= MOST_BURNING && this.#crumbling.size >= MOST_CRUMBLING) {
        for (let count = 0; count < each; count += 1) {
          this.#give(look, 'deleted', item, any(places), UP, Math.random() * 0.2);
        }
        return;
      }
      const elements = this.#pictures.keep(id, remnants.get(id));
      const element = elements.find(({ classList }) => classList.contains('item'));
      // The title of an area.
      for (const other of elements) if (other !== element) this.#fade(id, other);
      if (!element) return;
      if (this.#fires.size < MOST_BURNING) {
        const touched = byMe && pointer && { x: pointer.x - item.x, y: pointer.y - item.y };
        const flame = isLineWork(item)
          ? burnLine(item, element, look, touched || null)
          : burnCard(item, element, look, camera.zoom);
        this.#fires.add({ item, element, start: now, embers: each, given: 0, flame });
      } else {
        const wait = any(CRUMBLING_MS);
        this.#crumbling.add({ id, element, at: now + wait });
        for (let count = 0; count < each; count += 1) {
          this.#give(look, 'deleted', item, any(places), UP, wait / 1000);
        }
      }
      this.#releaseBat(item, index);
    });
  }

  /** A file goes to the gallery that now shows it. */
  #join({ item, gallery }: Passage, remnants: Map<string, Remnant[]>): void {
    const size = Math.min(1, (gallery.w / item.w) * 0.5, (gallery.h / item.h) * 0.5);
    const x = gallery.x + (gallery.w - item.w * size) / 2;
    const y = gallery.y + (gallery.h - item.h * size) / 2;
    const way = [
      { transform: `translate(${item.x}px, ${item.y}px)`, opacity: 1 },
      { opacity: 0.85, offset: 0.6 },
      { transform: `translate(${x}px, ${y}px) scale(${size})`, opacity: 0 },
    ];
    for (const element of this.#pictures.keep(item.id, remnants.get(item.id))) {
      play(element, way, PASS_MS, { easing: 'ease-in' }).onfinish = () =>
        this.#pictures.remove(item.id, element);
    }
  }

  #fade(id: string, element: HTMLElement): void {
    play(element, FADING_OUT, FADE_MS).onfinish = () => this.#pictures.remove(id, element);
  }

  /** These are back, so nothing may be left of their end. */
  #forget(items: Item[]): void {
    const ids = new Set(items.map(({ id }) => id));
    this.#pictures.removeAll(ids);
    for (const fire of this.#fires) if (ids.has(fire.item.id)) this.#fires.delete(fire);
    for (const one of this.#crumbling) if (ids.has(one.id)) this.#crumbling.delete(one);
  }

  // In the air

  /** How many each of `count` items may give off. */
  #share(count: number): number {
    return Math.min(PER_ITEM, Math.ceil((MOST - this.#particles.count) / Math.max(1, count)));
  }

  #give(look: Look, what: 'added' | 'deleted', item: Item, at: Point, towards: number, after = 0) {
    const { kind, colors } = pick(look[what], Math.random());
    const color = shade(any(colors), this.#setting.isDark);
    this.#particles.add(kind, { x: item.x + at.x, y: item.y + at.y }, color, towards, after);
  }

  #releaseBat(item: Item, index: number): void {
    const { occasion, isDark } = this.#setting;
    if (occasion !== 'halloween' || index >= MOST_BATS || item.type === 'stroke') return;
    const at = { x: item.x + item.w * (0.3 + Math.random() * 0.4), y: item.y };
    this.#particles.add('bat', at, shade(BAT, isDark), UP + (Math.random() - 0.5), LANDED_S);
  }

  // Drawing

  #isBusy(): boolean {
    return this.#fires.size + this.#crumbling.size + this.#particles.count > 0;
  }

  /** The change itself can take a while, which says nothing about what comes after. */
  #start = (now: number): void => {
    this.#last = now;
    this.#draw(now, 0);
  };

  #tick = (now: number): void => {
    const seconds = Math.max(0, now - this.#last) / 1000;
    this.#last = now;
    this.#detail = Math.min(1, Math.max(0, this.#detail + (seconds > SLOW_S ? -0.3 : 0.1)));
    this.#draw(now, Math.min(LONGEST_STEP_S, seconds));
  };

  #draw(now: number, seconds: number): void {
    const { canvas, camera, isDark } = this.#setting;
    const context = this.#context;
    if (!context) {
      this.clear();
      return;
    }
    const density = Math.min(devicePixelRatio, MAX_DENSITY);
    const width = Math.round(camera.width * density);
    const height = Math.round(camera.height * density);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.setTransform(density, 0, 0, density, 0, 0);
    context.clearRect(0, 0, camera.width, camera.height);

    const look = lookOf(this.#setting.occasion);
    // Nobody can look at all of them closely.
    const detail = this.#detail * Math.min(1, 6 / this.#fires.size);
    const easel = { context, view: camera, isDark, detail };
    for (const fire of this.#fires) {
      const moment = Math.max(0, now - fire.start) / BURN_MS;
      if (moment >= 1) {
        this.#fires.delete(fire);
        this.#pictures.remove(fire.item.id, fire.element);
        continue;
      }
      const hot = fire.flame(moment, easel);
      const wanted = Math.min(1, moment * 1.3) * fire.embers * this.#detail;
      for (; fire.given < wanted && hot.length > 0; fire.given += 1) {
        this.#give(look, 'deleted', fire.item, any(hot), UP);
      }
    }
    for (const one of this.#crumbling) {
      if (now < one.at) continue;
      this.#crumbling.delete(one);
      this.#pictures.remove(one.id, one.element);
    }
    this.#particles.step(seconds, camera.zoom);
    this.#particles.draw(context, camera);
    if (this.#isBusy()) this.#frame = requestAnimationFrame(this.#tick);
    else this.#rest();
  }

  /** A canvas of this size takes a lot of memory, so there is none while nothing moves. */
  #rest(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    const { canvas } = this.#setting;
    canvas.width = 0;
    canvas.height = 0;
  }

  #elementsOf(items: Item[]): Map<string, HTMLElement[]> {
    const found = new Map<string, HTMLElement[]>(items.map(({ id }) => [id, []]));
    if (items.length === 0) return found;
    for (const element of this.#stage.querySelectorAll<HTMLElement>('[data-item]')) {
      found.get(element.dataset.item!)?.push(element);
    }
    return found;
  }
}

const ANIMATION = 'item-motion';
const FADING_IN: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];
/** Without an end, which is whatever the trim does by itself. */
const TRIM_LATER: Keyframe[] = [{ opacity: 0 }, { opacity: 0, offset: 0.6 }];
const FADING_OUT: Keyframe[] = [{ opacity: 1 }, { opacity: 0 }];

type Move = [part: Element, frames: Keyframe[], options?: KeyframeAnimationOptions];

/** Holiday trim is drawn before and after what is in a card (components/trim/trim.css). */
function trimIn(element: Element, frames: (pseudo: string) => Keyframe[]): Move[] {
  if (!element.closest('[data-trim]')) return [];
  return ['::before', '::after'].map((pseudoElement) => [
    element,
    frames(pseudoElement),
    { pseudoElement },
  ]);
}

function play(
  element: Element,
  frames: Keyframe[],
  duration: number,
  options: KeyframeAnimationOptions = {},
): Animation {
  return element.animate(frames, {
    id: ANIMATION,
    easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)',
    fill: 'backwards',
    duration,
    ...options,
  });
}

/** The middle of the item, as seen from one of its parts. */
function middleIn(part: Element, item: Rect): string {
  const [left, top] = part instanceof HTMLElement ? [part.offsetLeft, part.offsetTop] : [0, 0];
  return `${item.w / 2 - left}px ${item.h / 2 - top}px`;
}

/** Lines hold on to other items, and areas have other items in them, that all stay where they are. */
function staysPut(item: Item): boolean {
  return isLine(item) || item.type === 'stroke' || item.type === 'area';
}

/** Those that are looked at the most come first: large ones, and what is on top. */
const largest = (items: readonly Item[]) =>
  [...items].sort((a, b) => b.w * b.h - a.w * a.h || b.z - a.z);

const any = <T>(of: readonly T[]): T => of[Math.floor(Math.random() * of.length)]!;
