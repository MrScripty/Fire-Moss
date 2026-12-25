<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { heardTracks, RATE, type Clip } from '../../../lib/editors/audio/arrangement';
  import type { Deck } from '../../../lib/editors/audio/deck.svelte';
  import type { Desk } from '../../../lib/editors/audio/desk.svelte';
  import { startDrag, type Drag, type Grip, type Pointer } from '../../../lib/editors/audio/drag';
  import type { View } from '../../../lib/editors/audio/view.svelte';
  import { formatBytes } from '../../../lib/format';
  import Icon from '../../Icon.svelte';
  import ClipBox from './ClipBox.svelte';
  import Ruler from './Ruler.svelte';
  import TrackHead from './TrackHead.svelte';

  /** The tracks over time. Everything in it can be dragged. */
  interface Props {
    desk: Desk;
    deck: Deck;
    view: View;
    /** Whether dragged things meet others. Alt turns it around for a moment. */
    snapping: boolean;
    titleOf: (track: string) => string;
    onAdd: () => void;
    onDropFiles: (files: File[], at: number, track: string | null) => void;
  }
  const { desk, deck, view, snapping, titleOf, onAdd, onDropFiles }: Props = $props();

  const NARROW = 720;
  const RULER = 30;
  const HEAD = 212;
  /** On a phone, the name of a track lies above it. */
  const STRIP = 38;
  const LANE = 92;
  const NARROW_LANE = 78;
  const GAP = 8;
  const SNAP_PX = 8;
  const THRESHOLD_PX = 4;
  const SCROLL_EDGE_PX = 36;
  const MIN_PAGE_S = 1;

  let scroller: HTMLElement;
  let outer = $state(0);
  const narrow = $derived(outer > 0 && outer < NARROW);
  const head = $derived(narrow ? 0 : HEAD);
  const lane = $derived(narrow ? NARROW_LANE : LANE);
  const row = $derived(lane + GAP + (narrow ? STRIP : 0));
  const heard = $derived(new Set(heardTracks(desk.tracks).map(({ id }) => id)));
  /** Where something that is dragged meets something else. */
  let met = $state<number | null>(null);
  let marquee = $state.raw<{ x: number; y: number; w: number; h: number } | null>(null);
  let dropAt = $state.raw<{ at: number; row: number } | null>(null);

  const measure = {
    within: () => SNAP_PX * view.scale,
    grid: () => view.part * RATE,
  };

  onMount(() => {
    const detach = view.attach(scroller);
    const resized = new ResizeObserver(() => {
      outer = scroller.clientWidth;
      view.width = Math.max(1, outer - (outer < NARROW ? 0 : HEAD));
    });
    resized.observe(scroller);
    // Svelte's wheel listeners are passive, which would let the page zoom.
    scroller.addEventListener('wheel', onwheel, { passive: false });
    return () => {
      detach();
      resized.disconnect();
      scroller.removeEventListener('wheel', onwheel);
      stop('cancel');
    };
  });

  /** Keeps the playhead in sight, a page at a time. Close up, that would only flicker. */
  $effect(() => {
    const seconds = (view.width * view.scale) / RATE;
    if (deck.playing && !drag && seconds > MIN_PAGE_S) view.reveal(deck.position);
  });

  function onwheel(event: WheelEvent) {
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const step = Math.min(60, Math.max(-60, event.deltaY * unit));
      void view.zoomTo(view.scale * Math.exp(step * 0.01), lanePoint(event).x - view.left);
    } else if (!event.shiftKey && event.deltaX === 0 && !canScrollDown()) {
      event.preventDefault();
      scroller.scrollLeft += event.deltaY * unit;
    }
  }

  const canScrollDown = () => scroller.scrollHeight > scroller.clientHeight + 1;

  /** From the start of the lanes, in pixels, wherever they are scrolled to. */
  function lanePoint({ clientX, clientY }: { clientX: number; clientY: number }) {
    const box = scroller.getBoundingClientRect();
    return {
      x: clientX - box.left + scroller.scrollLeft - head,
      y: clientY - box.top + scroller.scrollTop - RULER,
    };
  }

  function place(event: PointerEvent | DragEvent): Pointer {
    const { x, y } = lanePoint(event);
    return {
      at: x * view.scale,
      row: Math.max(0, Math.min(desk.tracks.length, Math.floor(y / row))),
      snapping: snapping !== event.altKey,
    };
  }

  // One pointer at a time does something.
  let drag: Drag | null = null;
  let pressed: { id: number; x: number; y: number; begin: (() => void) | null } | null = null;
  let latest: PointerEvent | null = null;
  let scrolling = 0;
  /** What a click does, once it is clear that it is no drag. */
  let click: (() => void) | null = null;

  function onpointerdown(event: PointerEvent) {
    if (event.button !== 0 || pressed) return;
    const target = event.target as HTMLElement;
    if (target.closest('input, button, [role=slider]')) return;
    const headed = target.closest<HTMLElement>('[data-head]')?.dataset.head;
    if (headed) {
      desk.track = headed;
      desk.selection.clear();
      return;
    }
    const id = target.closest<HTMLElement>('[data-clip]')?.dataset.clip;
    const clip = desk.clips.find((one) => one.id === id);
    const several = event.shiftKey || event.ctrlKey || event.metaKey;
    const start = place(event);
    if (clip) onClip(event, clip, (target.dataset.grip ?? 'body') as Grip, several, start);
    else if (target.closest('.lane, .below')) onLane(event, several, start);
  }

  function onClip(event: PointerEvent, clip: Clip, grip: Grip, several: boolean, start: Pointer) {
    const { selection } = desk;
    const wasChosen = selection.has(clip.id);
    const choose = () => {
      if (!wasChosen) {
        if (!several) selection.clear();
        selection.add(clip.id);
      }
      desk.track = clip.track;
    };
    click = () => {
      if (several && wasChosen) selection.delete(clip.id);
      else if (several) selection.add(clip.id);
      else {
        selection.clear();
        selection.add(clip.id);
      }
      desk.track = clip.track;
    };
    // A finger on a clip that is not chosen scrolls the timeline.
    const scrolls = event.pointerType === 'touch' && !wasChosen;
    press(event, () => {
      if (scrolls) return;
      choose();
      drag = startDrag(desk, deck, grip, clip, start, measure);
    });
  }

  function onLane(event: PointerEvent, several: boolean, start: Pointer) {
    const from = lanePoint(event);
    const kept = several ? [...desk.selection] : [];
    click = () => {
      if (!several) desk.selection.clear();
      desk.track = desk.tracks[start.row]?.id ?? null;
      deck.seek(start.at);
    };
    press(event, () => {
      if (event.pointerType === 'touch') return;
      drag = {
        move() {
          const to = lanePoint(latest!);
          const [x, y] = [Math.min(from.x, to.x), Math.min(from.y, to.y)];
          marquee = { x, y, w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) };
          desk.selection.clear();
          for (const id of [...kept, ...inside(marquee)]) desk.selection.add(id);
          return null;
        },
        end: () => (marquee = null),
        cancel: () => (marquee = null),
      };
    });
  }

  function inside(area: { x: number; y: number; w: number; h: number }): string[] {
    const rows = new Map(desk.tracks.map(({ id }, index) => [id, index * row]));
    return desk.clips
      .filter(({ track, at, length }) => {
        const [top, left] = [rows.get(track)!, at / view.scale];
        return (
          top < area.y + area.h &&
          area.y < top + row - GAP &&
          left < area.x + area.w &&
          area.x < left + length / view.scale
        );
      })
      .map(({ id }) => id);
  }

  function press(event: PointerEvent, begin: () => void) {
    pressed = { id: event.pointerId, x: event.clientX, y: event.clientY, begin };
    latest = event;
  }

  function onpointermove(event: PointerEvent) {
    if (pressed?.id !== event.pointerId) return;
    latest = event;
    if (pressed.begin) {
      if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < THRESHOLD_PX) return;
      const { begin } = pressed;
      pressed.begin = null;
      click = null;
      begin();
      if (drag) {
        scroller.setPointerCapture(event.pointerId);
        scrolling = requestAnimationFrame(scrollAlong);
      }
    }
    follow();
  }

  function follow() {
    if (drag && latest) met = drag.move(place(latest));
  }

  /** Goes on while something is held at the edge. */
  function scrollAlong() {
    if (!drag || !latest) return;
    const box = scroller.getBoundingClientRect();
    const toLeft = Math.max(0, box.left + head + SCROLL_EDGE_PX - latest.clientX);
    const toRight = Math.max(0, latest.clientX - (box.right - SCROLL_EDGE_PX));
    if (toLeft + toRight > 0) {
      scroller.scrollLeft += (Math.min(60, toRight) - Math.min(60, toLeft)) * 0.35;
      follow();
    }
    scrolling = requestAnimationFrame(scrollAlong);
  }

  function stop(how: 'end' | 'cancel') {
    cancelAnimationFrame(scrolling);
    const [current, clicked] = [drag, click];
    drag = null;
    click = null;
    pressed = null;
    met = null;
    if (current) {
      current[how]();
      desk.track = desk.selected[0]?.track ?? desk.track;
    } else if (how === 'end') clicked?.();
  }

  /** Returns whether there was something to stop. */
  export function interrupt(): boolean {
    const busy = drag !== null;
    if (busy) stop('cancel');
    return busy;
  }

  function onfocus(clip: Clip, event: FocusEvent) {
    // Only keyboard focus selects; pointers are handled above.
    if (!(event.currentTarget as HTMLElement).matches(':focus-visible') || pressed) return;
    if (!desk.selection.has(clip.id) || desk.selection.size === 1) {
      const kept = [...desk.selection].filter((id) => gathered.has(id));
      desk.selection.clear();
      for (const id of [...kept, clip.id]) desk.selection.add(id);
    }
    desk.track = clip.track;
    view.reveal(clip.at);
  }

  /** Clips that stay chosen while the keyboard goes on to others. */
  const gathered = new Set<string>();

  export function gather(id: string): boolean {
    if (gathered.delete(id)) return false;
    gathered.add(id);
    desk.selection.add(id);
    return true;
  }

  export function letGo() {
    gathered.clear();
    desk.selection.clear();
  }

  function ondrop(event: DragEvent) {
    event.preventDefault();
    dropAt = null;
    const { at, row: number } = place(event);
    const files = [...(event.dataTransfer?.files ?? [])];
    onDropFiles(files, Math.max(0, at), desk.tracks[number]?.id ?? null);
  }

  // Shown whole when it is opened, and as people left it from then on.
  let fitted = false;
  $effect(() => {
    if (fitted || view.width < 2 || desk.clips.length === 0) return;
    fitted = true;
    untrack(() => void view.fit());
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={scroller}
  class={['timeline', { narrow }]}
  style:--head="{head}px"
  style:--lane="{lane}px"
  style:--ruler="{RULER}px"
  style:--strip="{STRIP}px"
  style:--gap="{GAP}px"
  style:--view="{outer}px"
  style:--grid="{(view.step * RATE) / view.scale}px"
  onscroll={() => (view.left = scroller.scrollLeft)}
  {onpointerdown}
  {onpointermove}
  onpointerup={(event) => pressed?.id === event.pointerId && stop('end')}
  onpointercancel={(event) => pressed?.id === event.pointerId && stop('cancel')}
  ondragover={(event) => {
    event.preventDefault();
    const { at, row: number } = place(event);
    dropAt = { at, row: number };
  }}
  ondragleave={() => (dropAt = null)}
  {ondrop}
>
  <div class="all" style:width="{head + view.total}px">
    <div class="top">
      <div class="corner">
        <button class="add" onclick={onAdd}><Icon name="plus" size={16} /> Add sound</button>
      </div>
      <div class="ruler-room"><Ruler {view} {deck} end={view.end} /></div>
    </div>

    {#each desk.tracks as track, index (track.id)}
      {const title = $derived(titleOf(track.id))}
      <section class={['track', { target: dropAt?.row === index }]} aria-label="Track {title}">
        <div class="side">
          <TrackHead {desk} {track} {title} chosen={desk.track === track.id} />
        </div>
        <div class={['lane', { chosen: desk.track === track.id }]}>
          {#each desk.clips.filter((clip) => clip.track === track.id) as clip (clip.id)}
            <ClipBox
              {clip}
              track={title}
              state={desk.sounds.stateOf(clip.sound.asset)}
              {view}
              height={lane}
              selected={desk.selection.has(clip.id)}
              heard={heard.has(track.id)}
              onfocus={(event) => onfocus(clip, event)}
            />
          {/each}
        </div>
      </section>
    {/each}

    <div class={['below', { target: dropAt !== null && dropAt.row >= desk.tracks.length }]}>
      <div class="side"></div>
      <div class="hint">
        {#each desk.expected.keys() as source (source)}
          {const state = $derived(desk.sounds.stateOf(source.asset))}
          <p role="status">
            {#if state.status === 'missing'}
              Nobody here has {source.name} yet. It is added when someone who does joins.
            {:else if state.status === 'loading'}
              Getting {source.name}: {formatBytes(state.received)} of {formatBytes(source.bytes)}
            {:else}
              Reading {source.name}
            {/if}
          </p>
        {:else}
          {#if !narrow}<p>Drop sound files here for another track</p>{/if}
        {/each}
        {#if narrow}
          <button class="button" onclick={onAdd}><Icon name="plus" size={18} /> Add sound</button>
        {/if}
      </div>
    </div>

    <div class="overlay" aria-hidden="true">
      {#if deck.loop}
        {const { from, to } = $derived(deck.loop)}
        <span class="loop" style:left="{view.x(from)}px" style:width="{view.x(to) - view.x(from)}px"
        ></span>
      {/if}
      {#if met !== null}<span class="met" style:left="{view.x(met)}px"></span>{/if}
      {#if dropAt}<span class="met" style:left="{view.x(dropAt.at)}px"></span>{/if}
      {#if marquee}
        <span
          class="marquee"
          style:left="{marquee.x}px"
          style:top="{marquee.y}px"
          style:width="{marquee.w}px"
          style:height="{marquee.h}px"
        ></span>
      {/if}
      <span class="playhead" style:transform="translateX({deck.position / view.scale}px)"></span>
    </div>
  </div>
</div>

<style>
  .timeline {
    position: relative;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    background: var(--canvas);
    scrollbar-width: thin;
    /* So that a clip that gets the focus is not left under the names of the tracks. */
    scroll-padding: calc(var(--ruler) + 6px) 24px 24px calc(var(--head) + 24px);
  }

  .all {
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 100%;
  }

  .top {
    position: sticky;
    top: 0;
    z-index: 4;
    display: flex;
    height: var(--ruler);
    flex: none;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }

  .corner {
    position: sticky;
    left: 0;
    z-index: 2;
    width: var(--head);
    flex: none;
    border-right: 1px solid var(--line);
    background: var(--surface);
  }

  .add {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    height: 100%;
    border: 0;
    padding: 0 12px;
    background: none;
    font-size: 13.5px;
    font-weight: 550;
    color: var(--accent);
  }

  .add:hover {
    background: var(--hover);
  }

  .add:focus-visible {
    outline-offset: -2px;
  }

  .ruler-room {
    flex: 1;
    min-width: 0;
  }

  .track {
    display: flex;
    flex: none;
    height: calc(var(--lane) + var(--gap));
    padding-bottom: var(--gap);
  }

  .track:first-of-type {
    margin-top: 0;
  }

  .side {
    position: sticky;
    left: 0;
    z-index: 3;
    width: var(--head);
    flex: none;
    margin-bottom: calc(-1 * var(--gap));
    border-right: 1px solid var(--line);
    background: var(--surface);
  }

  .lane {
    position: relative;
    flex: 1;
    background:
      repeating-linear-gradient(
        to right,
        color-mix(in oklab, var(--line) 80%, transparent) 0 1px,
        transparent 1px var(--grid)
      ),
      color-mix(in oklab, var(--sunken) 55%, var(--canvas));
    margin-top: calc(var(--gap) / 2);
    margin-bottom: calc(var(--gap) / -2);
    touch-action: pan-x pan-y;
  }

  .target .lane,
  .below.target {
    background-color: var(--accent-tint);
  }

  .below {
    display: flex;
    flex: 1;
    min-height: 76px;
  }

  .hint {
    position: sticky;
    left: calc(var(--head) + 16px);
    align-self: start;
    max-width: calc(var(--view) - var(--head) - 32px);
    margin-left: 16px;
    padding: 22px 0;
  }

  .hint p {
    margin: 0;
    font-size: 13px;
    color: var(--text-soft);
  }

  .overlay {
    position: absolute;
    inset: var(--ruler) 0 0 var(--head);
    z-index: 2;
    overflow: clip;
    pointer-events: none;
  }

  .overlay span {
    position: absolute;
    top: 0;
    bottom: 0;
  }

  .playhead {
    left: 0;
    width: 1.5px;
    margin-left: -0.75px;
    background: var(--text);
  }

  .loop {
    border: solid color-mix(in oklab, var(--accent) 55%, transparent);
    border-width: 0 1px;
    background: color-mix(in oklab, var(--accent) 4%, transparent);
  }

  .met {
    width: 1px;
    background: var(--accent);
    box-shadow: 0 0 0 1px color-mix(in oklab, var(--accent) 30%, transparent);
  }

  .overlay .marquee {
    bottom: auto;
    border: 1px solid var(--accent);
    border-radius: 3px;
    background: color-mix(in oklab, var(--accent) 12%, transparent);
  }

  .narrow .corner {
    display: none;
  }

  .narrow .track {
    flex-direction: column;
    height: calc(var(--strip) + var(--lane) + var(--gap));
  }

  .narrow .side {
    width: var(--view);
    height: var(--strip);
    margin: 0;
    border: 0;
    background: var(--canvas);
  }

  .narrow .below .side {
    display: none;
  }

  .narrow .lane {
    height: var(--lane);
    flex: none;
    margin: 0;
  }
</style>
