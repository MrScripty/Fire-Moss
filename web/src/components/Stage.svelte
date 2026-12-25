<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { getWorkspace } from '../lib/context';
  import {
    addNote,
    asOneStep,
    boxGesture,
    branchGesture,
    eraseGesture,
    holderAt,
    lineEndGesture,
    lineGesture,
    marqueeGesture,
    moveGesture,
    noteGesture,
    panGesture,
    resizeGesture,
    strokeGesture,
    type Draft,
    type Gesture,
    type PointerInfo,
  } from '../lib/canvas/gestures';
  import { areaAroundSelection, areaGesture } from '../lib/canvas/area-gestures';
  import { isBox, isLine } from '../lib/board/items';
  import { Move } from '../lib/board/move';
  import { dropChoice, type DropChoice } from '../lib/versions/drop';
  import type { Presenting } from '../lib/board/presence.svelte';
  import { fly } from '../lib/canvas/flight';
  import { betweenPanels, PRESENTED_ZOOM } from '../lib/presenting/fit';
  import { presentGesture } from '../lib/presenting/gesture';
  import { overlaps, strokePath, type Corner } from '../lib/canvas/geometry';
  import { commentGesture } from '../lib/comments/gesture';
  import { trimDetail } from '../lib/effects/trim';
  import { motion } from '../lib/motion.svelte';
  import { inkColor } from './ink';
  import Drawing from '../items/Drawing.svelte';
  import AreaTitles from './AreaTitles.svelte';
  import Backdrop from './Backdrop.svelte';
  import CommentLayer from './comments/CommentLayer.svelte';
  import Cursors from './Cursors.svelte';
  import ItemEffects from './ItemEffects.svelte';
  import ItemView from './ItemView.svelte';
  import SelectionFrame from './SelectionFrame.svelte';
  import DropHalves from './versions/DropHalves.svelte';
  import './trim/trim.css';

  const workspace = getWorkspace();
  const { camera, people, items, selection } = workspace;

  const DOUBLE_CLICK_MS = 350;
  const DOUBLE_CLICK_PX = 6;
  const NUDGE = 8;
  /** How soon after a middle click a paste must be the one that Linux adds to it. */
  const MIDDLE_PASTE_MS = 500;
  /** What a shape has once it is on the board. */
  const FINISHED = { type: 'shape', id: 'draft', z: 0, text: '', from: null, to: null } as const;

  let stage: HTMLElement;
  let draft = $state.raw<Draft | null>(null);
  let spaceHeld = $state(false);
  let panning = $state(false);
  let dropping = $state(false);
  /** What a file from the computer can become on the one it is held over. */
  let choice = $state.raw<DropChoice | null>(null);

  let gesture: Gesture | null = null;
  const pointers = new Map<number, PointerInfo>();
  let lastClick = { time: 0, px: 0, py: 0 };
  let middleClicked = -Infinity;

  const setDraft = (next: Draft | null) => (draft = next);

  /**
   * Items off screen are left out, except what can be heard, which must keep
   * playing, and whatever is being edited.
   */
  const shown = $derived.by(() => {
    const { x, y, w, h } = camera.visible;
    const near = { x: x - w / 2, y: y - h / 2, w: w * 2, h: h * 2 };
    return workspace.layers.filter(
      (item) =>
        item.type === 'audio' ||
        item.type === 'video' ||
        item.type === 'screen' ||
        (item.type === 'gallery' && (item.kind === 'audio' || item.kind === 'video')) ||
        item.id === workspace.active ||
        overlaps(item, near),
    );
  });

  const trim = $derived(trimDetail(camera.zoom, shown.length));

  const cursor = $derived.by(() => {
    if (panning) return 'grabbing';
    if (spaceHeld || workspace.tool === 'hand') return 'grab';
    return workspace.tool === 'select' ? 'default' : 'crosshair';
  });

  // Follow someone, or tell others where we are looking.
  $effect(() => {
    const target = workspace.following ? people.others.get(workspace.following) : undefined;
    if (target?.presenting) followPresenter(target.presenting);
    else if (target) camera.centerOn(target.view, target.view.zoom);
  });
  /** Shows what is presented as large as this window allows, between the toolbars. */
  function followPresenter({ area, closeUp }: Presenting) {
    const rect = closeUp ?? items.get(area);
    if (!rect) return;
    const view = camera.viewOf(
      rect,
      betweenPanels(camera, workspace.comments.besides),
      PRESENTED_ZOOM,
    );
    untrack(() => fly(camera, view));
  }
  $effect(() => {
    people.set('view', { ...camera.center, zoom: camera.zoom });
  });

  function at(event: PointerEvent | MouseEvent): { px: number; py: number } {
    const box = stage.getBoundingClientRect();
    return { px: event.clientX - box.left, py: event.clientY - box.top };
  }

  function info(event: PointerEvent): PointerInfo {
    // Mice report a constant 0.5, which `strokePath` reads as "no pressure".
    const pressure = event.pointerType === 'pen' ? event.pressure : 0.5;
    return { ...at(event), shift: event.shiftKey, alt: event.altKey, pressure };
  }

  function itemAt(px: number, py: number): string | null {
    const box = stage.getBoundingClientRect();
    const element = document.elementFromPoint(px + box.left, py + box.top);
    return element?.closest<HTMLElement>('[data-item]')?.dataset.item ?? null;
  }

  function onpointerdown(event: PointerEvent) {
    const target = event.target as Element;
    // The middle button moves the board from anywhere, except out of text that
    // is being edited, where Linux pastes with it.
    const middle = event.button === 1;
    if (middle ? isTyping(target) : target.closest('[data-interactive]')) return;
    const pointer = info(event);
    pointers.set(event.pointerId, pointer);
    stage.setPointerCapture(event.pointerId);

    if (pointers.size === 2) {
      // A second finger turns whatever was happening into a pinch.
      gesture?.cancel();
      gesture = null;
      workspace.following = null;
      return;
    }
    if (pointers.size > 2) return;
    if (!middle && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    // The last one never heard that its pointer went up.
    gesture?.cancel();
    gesture = asOneStep(workspace.board.undo, () => begin(event, target, pointer));
  }

  function begin(event: PointerEvent, target: Element, pointer: PointerInfo): Gesture | null {
    if (event.button === 1 || spaceHeld || workspace.tool === 'hand') {
      panning = true;
      workspace.following = null;
      return panGesture(workspace, pointer);
    }
    if (event.button !== 0) return null;
    if (workspace.presenting.active) {
      return presentGesture(workspace, pointer, event.pointerType === 'touch');
    }
    if (!workspace.canEdit) return lookGesture(target, pointer);

    const { tool } = workspace;
    if (tool !== 'select') workspace.select([]);
    switch (tool) {
      case 'comment':
        return commentGesture(workspace.comments, pointer);
      case 'pen':
        return strokeGesture(workspace, pointer, setDraft);
      case 'eraser':
        return eraseGesture(workspace, pointer, itemAt);
      case 'note':
        return noteGesture(workspace, 'text', pointer);
      case 'sheet':
        return noteGesture(workspace, 'sheet', pointer);
      case 'area':
        return areaGesture(workspace, pointer, setDraft);
      case 'line':
      case 'arrow':
        return lineGesture(workspace, tool, pointer, setDraft);
      case 'select':
        break;
      default:
        return boxGesture(workspace, tool, pointer, setDraft);
    }

    const handle = target.closest<HTMLElement>('[data-corner], [data-end], [data-branch]')?.dataset;
    const [first] = selection;
    const only = first ? items.get(first) : undefined;
    if (handle && only) {
      if (handle.corner) return resizeGesture(workspace, only.id, handle.corner as Corner, pointer);
      if (!handle.end) return branchGesture(workspace, only, pointer, setDraft);
      if (isLine(only)) {
        return lineEndGesture(workspace, only, handle.end as 'from' | 'to', setDraft);
      }
    }

    const id = target.closest<HTMLElement>('[data-item]')?.dataset.item;
    if (!id) workspace.comments.leave();
    if (!id) return withDoubleClick(pointer, null, marqueeGesture(workspace, pointer, setDraft));
    const wasSelected = selection.has(id);
    if (pointer.shift) {
      const next = new Set(selection);
      if (wasSelected) next.delete(id);
      else next.add(id);
      workspace.select(next);
    } else if (!wasSelected) {
      workspace.select([id]);
    }
    const onClick = () => {
      if (wasSelected && !pointer.shift) workspace.select([id]);
    };
    return withDoubleClick(pointer, id, moveGesture(workspace, pointer, onClick));
  }

  /** For those who may only look: dragging moves around, clicking selects. */
  function lookGesture(target: Element, start: PointerInfo): Gesture {
    const pan = panGesture(workspace, start);
    let moved = false;
    return {
      move(pointer) {
        moved ||= Math.hypot(pointer.px - start.px, pointer.py - start.py) > DOUBLE_CLICK_PX;
        if (!moved) return;
        panning = true;
        workspace.following = null;
        pan.move(pointer);
      },
      end() {
        pan.end();
        if (moved) return;
        const id = target.closest<HTMLElement>('[data-item]')?.dataset.item;
        if (!id) workspace.comments.leave();
        workspace.select(id ? [id] : []);
      },
      cancel: () => pan.cancel(),
    };
  }

  /** Browsers aim `dblclick` at whatever captured the pointer, so detect it here. */
  function withDoubleClick(start: PointerInfo, id: string | null, inner: Gesture): Gesture {
    let moved = false;
    return {
      move(pointer) {
        moved ||= Math.hypot(pointer.px - start.px, pointer.py - start.py) > DOUBLE_CLICK_PX;
        if (moved) inner.move(pointer);
      },
      end() {
        inner.end();
        if (moved) return;
        const now = performance.now();
        const near = Math.hypot(start.px - lastClick.px, start.py - lastClick.py) < DOUBLE_CLICK_PX;
        const isDouble = near && now - lastClick.time < DOUBLE_CLICK_MS;
        lastClick = isDouble
          ? { time: 0, px: 0, py: 0 }
          : { time: now, px: start.px, py: start.py };
        if (!isDouble) return;
        const point = camera.toBoard(start.px, start.py);
        // The middle of a shape without a background belongs to it as well.
        const around = id ? null : holderAt(workspace, point);
        if (id) open(id);
        else if (around && isBox(around)) open(around.id);
        else addNote(workspace, point);
      },
      cancel: () => inner.cancel(),
    };
  }

  /** Hands input to an item's content, for items that have something to use. */
  function open(id: string) {
    const item = items.get(id);
    if (!item || !workspace.canEdit) return;
    if (workspace.edit(item)) return;
    const { type } = item;
    const models = type === 'gallery' && item.kind === 'model';
    if (type === 'note' || type === 'model' || type === 'shape' || type === 'area' || models) {
      if (type === 'shape') workspace.board.ensureText(id);
      workspace.select([id]);
      workspace.activate(id);
    }
  }

  function onpointermove(event: PointerEvent) {
    const position = at(event);
    if (event.pointerType !== 'touch' || pointers.size === 1) {
      people.set('pointer', camera.toBoard(position.px, position.py));
    }
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    if (event.buttons === 0) {
      // It went up where the browser could not see it.
      finish(event, 'cancel');
      return;
    }
    if (pointers.size === 2) {
      pinch(event.pointerId, position);
      return;
    }
    if (!gesture) return;
    // Browsers batch fast movement; the pen needs every sample.
    const samples = workspace.tool === 'pen' ? (event.getCoalescedEvents?.() ?? []) : [];
    for (const sample of samples.length > 0 ? samples : [event]) gesture.move(info(sample));
  }

  function pinch(id: number, position: { px: number; py: number }) {
    const other = [...pointers].find(([key]) => key !== id)?.[1];
    const mine = pointers.get(id);
    if (!other || !mine) return;
    const before = Math.hypot(mine.px - other.px, mine.py - other.py);
    const after = Math.hypot(position.px - other.px, position.py - other.py);
    camera.pan((position.px - mine.px) / 2, (position.py - mine.py) / 2);
    if (before > 0 && after > 0) {
      camera.zoomBy(after / before, (position.px + other.px) / 2, (position.py + other.py) / 2);
    }
    Object.assign(mine, position);
  }

  function finish(event: PointerEvent, how: 'end' | 'cancel') {
    if (!pointers.delete(event.pointerId) || pointers.size > 0) return;
    panning = false;
    const current = gesture;
    gesture = null;
    workspace.announcer.draft = draft;
    current?.[how]();
    workspace.announcer.draft = null;
  }

  function onwheel(event: WheelEvent) {
    event.preventDefault();
    workspace.following = null;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    if (event.ctrlKey || event.metaKey) {
      const { px, py } = at(event);
      const step = Math.min(60, Math.max(-60, event.deltaY * unit));
      camera.zoomBy(Math.exp(-step * 0.01), px, py);
    } else if (event.shiftKey && event.deltaX === 0) {
      camera.pan(-event.deltaY * unit, 0);
    } else {
      camera.pan(-event.deltaX * unit, -event.deltaY * unit);
    }
  }

  function dropPoint(event: DragEvent) {
    const { px, py } = at(event);
    return camera.toBoard(px, py);
  }

  function ondrop(event: DragEvent) {
    event.preventDefault();
    dropping = false;
    const { x, y } = dropPoint(event);
    const files = [...(event.dataTransfer?.files ?? [])];
    const chosen = dropChoice(event, stage, items, choice);
    choice = null;
    if (chosen?.half === 'version' && files[0]) {
      void workspace.tryVersion(chosen.file.id, files[0]);
    } else {
      void workspace.addFiles(files, x, y, chosen?.beside.id);
    }
  }

  function isTyping(target: EventTarget | null): boolean {
    return (
      target instanceof HTMLElement &&
      (target.isContentEditable || target.matches('input:not([type=range]), textarea, select'))
    );
  }

  function isElsewhere(target: EventTarget | null): boolean {
    return isTyping(target) || document.querySelector('dialog[open]') !== null;
  }

  /** Keeps the middle button from scrolling what is under it or taking the focus. */
  function onmousedown(event: MouseEvent) {
    if (event.button === 1 && !isTyping(event.target)) event.preventDefault();
  }

  function onpaste(event: ClipboardEvent) {
    if (isElsewhere(event.target) || workspace.presenting.active) return;
    // Linux pastes the selected text when the middle button is released.
    if (performance.now() - middleClicked < MIDDLE_PASTE_MS) return;
    const { x, y } = people.awareness.getLocalState()?.pointer ?? camera.center;
    const files = [...(event.clipboardData?.files ?? [])];
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (files.length > 0) {
      event.preventDefault();
      void workspace.addFiles(files, x, y);
    } else if (text.trim()) {
      event.preventDefault();
      if (!workspace.mayEdit()) return;
      workspace.board.checkpoint();
      const id = workspace.board.add({
        type: 'note',
        tone: 'paper',
        text,
        x: x - 140,
        y: y - 90,
        w: 280,
        h: 180,
      });
      workspace.select([id]);
    }
  }

  const TOOL_KEYS = {
    v: 'select',
    h: 'hand',
    c: 'comment',
    n: 'note',
    s: 'sheet',
    p: 'pen',
    e: 'eraser',
    r: 'rectangle',
    o: 'ellipse',
    d: 'diamond',
    l: 'line',
    a: 'arrow',
    f: 'area',
  } as const;

  function onkeydown(event: KeyboardEvent) {
    // A paste from here on was asked for.
    middleClicked = -Infinity;
    if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
      if (workspace.active) {
        const id = workspace.active;
        workspace.activate(null);
        stage.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`)?.focus();
      } else if (workspace.comments.busy) {
        workspace.comments.close();
      } else {
        workspace.select([]);
        workspace.tool = 'select';
      }
      return;
    }
    // As in other programs. It works inside a spreadsheet, where C is a letter.
    if ((event.ctrlKey || event.metaKey) && event.altKey && event.code === 'KeyM') {
      if (!workspace.comments.canWrite) return;
      event.preventDefault();
      if (!document.querySelector('dialog[open]')) workspace.comments.startHere();
      return;
    }
    if (isElsewhere(event.target) || workspace.active) return;

    if (event.ctrlKey || event.metaKey) {
      if (!command(event.key.toLowerCase(), event.shiftKey)) return;
    } else if (event.altKey) {
      return;
    } else if (!plainKey(event)) {
      return;
    }
    event.preventDefault();
  }

  /** Returns whether the shortcut was used. */
  function command(key: string, shift: boolean): boolean {
    const { board } = workspace;
    if (key === 'a') workspace.select(items.keys());
    else if (!workspace.canEdit) return false;
    else if (key === 'z') shift ? board.undo.redo() : board.undo.undo();
    else if (key === 'y') board.undo.redo();
    else if (key === 'd') workspace.duplicateSelected();
    else if (key === 'g') areaAroundSelection(workspace);
    else return false;
    return true;
  }

  function plainKey(event: KeyboardEvent): boolean {
    const onControl = (event.target as Element).closest?.('button, a, input') !== null;
    const { key } = event;
    if (workspace.tool === 'comment' && workspace.comments.key(event)) return true;
    if (key === ' ') {
      if (onControl) return false;
      spaceHeld = true;
      return true;
    }
    if (key === 'Enter' && workspace.canEdit) {
      const [only] = selection;
      if (onControl || !only || selection.size !== 1) return false;
      open(only);
      return true;
    }
    if ((key === 'Delete' || key === 'Backspace') && selection.size > 0 && workspace.canEdit) {
      workspace.removeSelected(event.shiftKey);
      return true;
    }
    const nudges: Record<string, [number, number]> = {
      ArrowLeft: [-NUDGE, 0],
      ArrowRight: [NUDGE, 0],
      ArrowUp: [0, -NUDGE],
      ArrowDown: [0, NUDGE],
    };
    const nudge = nudges[key];
    if (nudge) {
      if (onControl) return false;
      const step = event.shiftKey ? 5 : 1;
      const [dx, dy] = [nudge[0] * step, nudge[1] * step];
      if (selection.size === 0 || !workspace.canEdit) camera.pan(-dx * 5, -dy * 5);
      else {
        // Keyboards wait for a moment before a key that is held repeats.
        if (event.repeat) workspace.board.undo.resume();
        new Move(workspace.board, items, selection).to(dx, dy);
      }
      return true;
    }
    if (key === '+' || key === '=') camera.zoomBy(1.25);
    else if (key === '-') camera.zoomBy(0.8);
    else if (key === '0') camera.zoomBy(1 / camera.zoom);
    else if (key === '1') workspace.fitAll();
    else {
      const tool = TOOL_KEYS[key.toLowerCase() as keyof typeof TOOL_KEYS];
      if (!tool || event.shiftKey || !workspace.canEdit) return false;
      workspace.tool = tool;
    }
    return true;
  }

  onMount(() => {
    const observer = new ResizeObserver(() => {
      camera.width = stage.clientWidth;
      camera.height = stage.clientHeight;
    });
    observer.observe(stage);
    camera.width = stage.clientWidth;
    camera.height = stage.clientHeight;
    workspace.fitAll();
    // Svelte's wheel listeners are passive, which would let the page zoom.
    stage.addEventListener('wheel', onwheel, { passive: false });
    return () => {
      observer.disconnect();
      stage.removeEventListener('wheel', onwheel);
      gesture?.cancel();
    };
  });
</script>

<svelte:window
  {onkeydown}
  {onpaste}
  onmouseupcapture={(event) => {
    if (event.button === 1) middleClicked = performance.now();
  }}
  onkeyup={(event) => {
    if (event.key === ' ') spaceHeld = false;
  }}
  onblur={() => (spaceHeld = false)}
/>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<main
  bind:this={stage}
  class={['stage', { dropping }]}
  style:cursor
  aria-label="Board"
  {onpointerdown}
  {onmousedown}
  {onpointermove}
  onpointerup={(event) => finish(event, 'end')}
  onpointercancel={(event) => finish(event, 'cancel')}
  onlostpointercapture={(event) => finish(event, 'cancel')}
  onpointerleave={() => people.set('pointer', null)}
  oncontextmenu={(event) => event.preventDefault()}
  ondragover={(event) => {
    event.preventDefault();
    dropping = workspace.canEdit;
    if (dropping) choice = dropChoice(event, stage, items, choice);
  }}
  ondragleave={(event) => {
    dropping = false;
    const to = event.relatedTarget;
    if (!(to instanceof Node && stage.contains(to))) choice = null;
  }}
  {ondrop}
>
  <Backdrop kind={workspace.scenery} x={camera.x} y={camera.y} zoom={camera.zoom} />

  <div
    class="world"
    style:transform="scale({camera.zoom}) translate({-camera.x}px, {-camera.y}px)"
    data-trim={trim === 'none' ? null : workspace.occasion}
    data-lively={trim === 'lively' && motion.allowed ? '' : null}
  >
    {#each shown as item (item.id)}
      <ItemView {item} />
    {/each}

    <svg class="overlay" aria-hidden="true">
      {#each workspace.liveStrokes as [id, stroke] (id)}
        <path d={strokePath(stroke.points, stroke.size)} fill={inkColor(stroke.color)} />
      {/each}
      {#if draft?.kind === 'stroke'}
        <path d={strokePath(draft.points, draft.size)} fill={inkColor(draft.color)} />
      {:else if draft?.kind === 'marquee'}
        <rect
          class="marquee"
          x={draft.rect.x}
          y={draft.rect.y}
          width={draft.rect.w}
          height={draft.rect.h}
        />
      {/if}
    </svg>
    {#if draft?.kind === 'shape'}
      <div
        class="draft"
        style:transform="translate({draft.rect.x}px, {draft.rect.y}px)"
        style:width="{draft.rect.w}px"
        style:height="{draft.rect.h}px"
      >
        <Drawing item={{ ...draft, ...draft.rect, ...FINISHED }} />
      </div>
    {/if}
  </div>

  <AreaTitles />
  <ItemEffects />
  <SelectionFrame target={draft?.kind === 'shape' ? draft.target : null} />
  {#if !workspace.presenting.active}
    <CommentLayer />
  {/if}
  <Cursors />
  {#if choice}<DropHalves {choice} />{/if}

  {#if items.size === 0 && !draft}
    <div class="empty">
      <p>This board is empty</p>
      <p>
        Double-click to write a note, or drop in pictures, 3D models, audio, video or other files.
      </p>
    </div>
  {/if}
</main>

<style>
  .stage {
    position: absolute;
    inset: 0;
    /* Unlike `hidden`, this cannot be scrolled when something inside gets focus. */
    overflow: clip;
    touch-action: none;
    user-select: none;
  }

  .dropping::after {
    content: '';
    position: absolute;
    inset: 8px;
    border: 2px dashed var(--accent);
    border-radius: 14px;
    pointer-events: none;
  }

  .world {
    position: absolute;
    left: 0;
    top: 0;
    width: 0;
    height: 0;
    transform-origin: 0 0;
  }

  .world :global([data-interactive]) {
    user-select: text;
  }

  .overlay {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: visible;
    pointer-events: none;
  }

  .marquee {
    fill: color-mix(in srgb, var(--accent) 10%, transparent);
    stroke: var(--accent);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }

  .draft {
    position: absolute;
    pointer-events: none;
  }

  .empty {
    position: absolute;
    left: 50%;
    top: 46%;
    width: min(420px, 80%);
    transform: translate(-50%, -50%);
    text-align: center;
    pointer-events: none;
  }

  .empty p {
    margin: 0;
    color: var(--text-soft);
  }

  .empty p:first-child {
    margin-bottom: 4px;
    font-size: 1.25rem;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--text);
  }
</style>
