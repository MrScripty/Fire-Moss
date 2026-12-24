<script lang="ts">
  import type { ModelItem } from '../../lib/board/items';
  import { getWorkspace } from '../../lib/context';
  import type { ModelScene } from '../../lib/models/viewer';
  import { sideName, type Side } from './side';

  /** One 3D model, or two that are turned together and drawn to the same scale. */
  const { sides, item }: { sides: Side[]; item: ModelItem } = $props();
  const { assets } = getWorkspace();

  // Starts from what everyone sees, and goes its own way from there.
  // svelte-ignore state_referenced_locally
  const { yaw, pitch, distance } = item;
  let view = $state({ yaw, pitch, distance });
  let scenes = $state.raw<ModelScene[] | null>(null);
  let failed = $state(false);
  let size = $state({ w: 0, h: 0 });
  const canvases: HTMLCanvasElement[] = $state([]);
  let last: { x: number; y: number } | null = null;

  $effect(() => {
    let current = true;
    const loaded: ModelScene[] = [];
    void (async () => {
      const { ModelScene } = await import('../../lib/models/viewer');
      for (const { version } of sides) {
        const data = await assets.load(version.asset, version.name);
        if (!version.format) throw new Error('a 3D model without a format');
        const scene = await ModelScene.load(await data.arrayBuffer(), version.format);
        // It may have been closed while this was loading.
        if (current) loaded.push(scene);
        else return scene.dispose();
      }
      scenes = loaded;
    })().catch((error: unknown) => {
      console.warn('Could not show the 3D models', error);
      if (current) failed = true;
    });
    return () => {
      current = false;
      for (const scene of loaded) scene.dispose();
    };
  });

  $effect(() => {
    if (!scenes || size.w === 0) return;
    const [shown, { w, h }, from] = [scenes, size, { ...view }];
    const largest = Math.max(...shown.map(({ radius }) => radius));
    const frame = requestAnimationFrame(() =>
      shown.forEach((scene, index) => {
        const canvas = canvases[index];
        const away = from.distance * (largest / scene.radius);
        const scale = devicePixelRatio;
        if (canvas) scene.render(canvas, w * scale, h * scale, { ...from, distance: away });
      }),
    );
    return () => cancelAnimationFrame(frame);
  });

  function look(dx: number, dy: number, zoom = 1) {
    view = {
      yaw: view.yaw + dx,
      pitch: Math.min(1.5, Math.max(-1.5, view.pitch + dy)),
      distance: Math.min(10, Math.max(0.1, view.distance * zoom)),
    };
  }

  function onpointerdown(event: PointerEvent) {
    if (event.button !== 0) return;
    last = { x: event.clientX, y: event.clientY };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function onpointermove(event: PointerEvent) {
    if (!last) return;
    look((last.x - event.clientX) * 0.01, (event.clientY - last.y) * 0.01);
    last = { x: event.clientX, y: event.clientY };
  }

  function onkeydown(event: KeyboardEvent) {
    const step = 0.12;
    const moves: Record<string, [number, number, number]> = {
      ArrowLeft: [-step, 0, 1],
      ArrowRight: [step, 0, 1],
      ArrowUp: [0, step, 1],
      ArrowDown: [0, -step, 1],
      '+': [0, 0, 0.9],
      '=': [0, 0, 0.9],
      '-': [0, 0, 1.1],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    look(...move);
  }

  function wheel(element: HTMLElement) {
    const onwheel = (event: WheelEvent) => {
      event.preventDefault();
      look(0, 0, Math.exp(event.deltaY * 0.001));
    };
    element.addEventListener('wheel', onwheel, { passive: false });
    return () => element.removeEventListener('wheel', onwheel);
  }

  function measure(element: HTMLElement) {
    const observer = new ResizeObserver(
      () => (size = { w: element.clientWidth, h: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }
</script>

{#if failed}
  <p role="status">
    This could not be shown. A file may be damaged or use compression this viewer does not support.
  </p>
{:else}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="models"
    role="application"
    aria-label="3D models. Arrow keys turn them, plus and minus zoom."
    tabindex="0"
    {onpointerdown}
    {onpointermove}
    onpointerup={() => (last = null)}
    onpointercancel={() => (last = null)}
    {onkeydown}
    {@attach wheel}
  >
    {#each sides as side, index (side.letter)}
      <div
        class="pane"
        role="img"
        aria-label="{sideName(side, sides.length > 1)}, {side.version.name}"
        {@attach index === 0 && measure}
      >
        <canvas bind:this={canvases[index]}></canvas>
        {#if sides.length > 1}<span class="label">{sideName(side, true)}</span>{/if}
      </div>
    {/each}
    <span class="hint">
      Drag to turn, scroll to zoom{sides.length > 1 ? '. Both are drawn to the same scale' : ''}
    </span>
  </div>
{/if}

<style>
  .models {
    position: relative;
    display: flex;
    gap: 2px;
    height: 100%;
    background: var(--line);
    cursor: grab;
    touch-action: none;
    user-select: none;
  }

  .models:focus-visible {
    outline-offset: -3px;
  }

  .pane {
    position: relative;
    flex: 1;
    min-width: 0;
    background: radial-gradient(circle at 50% 40%, var(--surface), var(--sunken));
  }

  canvas {
    display: block;
    position: absolute;
    width: 100%;
    height: 100%;
  }

  .label {
    position: absolute;
    left: 10px;
    top: 10px;
    padding: 3px 9px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--surface);
    font-size: 13px;
    font-weight: 550;
  }

  .hint {
    position: absolute;
    left: 14px;
    bottom: 10px;
    font-size: 12.5px;
    color: var(--text-soft);
    pointer-events: none;
  }

  p {
    margin: 0;
    padding: 24px;
  }
</style>
