<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import type { ModelItem } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';
  import type { ModelScene } from '../lib/models/viewer';
  import AssetGate from './AssetGate.svelte';

  /** Everyone sees the model from the same angle. */
  const { item }: { item: ModelItem } = $props();
  const workspace = getWorkspace();

  let canvas: HTMLCanvasElement | undefined = $state();
  let scene = $state.raw<ModelScene | null>(null);
  let failed = $state(false);
  const active = $derived(
    workspace.active !== null &&
      (workspace.active === item.id || workspace.active === item.gallery),
  );
  const file = $derived.by(() => {
    const state = workspace.assets.states.get(item.asset);
    return state?.status === 'ready' ? state.blob : null;
  });
  const format = $derived(item.format);

  $effect(() => {
    if (!file) return;
    const [blob, kind] = [file, format];
    let current = true;
    let loaded: ModelScene | null = null;
    failed = false;
    void (async () => {
      const { ModelScene } = await import('../lib/models/viewer');
      loaded = await ModelScene.load(await blob.arrayBuffer(), kind);
      if (current) scene = loaded;
      else loaded.dispose();
    })().catch((error: unknown) => {
      console.warn(`Could not show ${item.name}`, error);
      if (current) failed = true;
    });
    return () => {
      current = false;
      scene = null;
      loaded?.dispose();
    };
  });

  $effect(() => {
    if (!scene || !canvas) return;
    // Sharp at the current zoom, without redrawing on every zoom step.
    const zoomStep = 2 ** Math.ceil(Math.log2(Math.max(0.25, workspace.camera.zoom)));
    const scale = zoomStep * devicePixelRatio;
    const [target, current] = [canvas, scene];
    const { w, h, yaw, pitch, distance } = item;
    const frame = requestAnimationFrame(() =>
      current.render(target, w * scale, h * scale, { yaw, pitch, distance }),
    );
    return () => cancelAnimationFrame(frame);
  });

  function look(dx: number, dy: number, zoom = 1) {
    workspace.board.setModelView(item.id, {
      yaw: item.yaw + dx,
      pitch: Math.min(1.5, Math.max(-1.5, item.pitch + dy)),
      distance: Math.min(10, Math.max(0.2, item.distance * zoom)),
    });
  }

  let last: { x: number; y: number } | null = null;

  function onpointerdown(event: PointerEvent) {
    last = { x: event.clientX, y: event.clientY };
    canvas?.setPointerCapture(event.pointerId);
  }

  function onpointermove(event: PointerEvent) {
    if (!last) return;
    look((last.x - event.clientX) * 0.01, (event.clientY - last.y) * 0.01);
    last = { x: event.clientX, y: event.clientY };
  }

  function onpointerup() {
    last = null;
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
    event.stopPropagation();
    look(...move);
  }

  $effect(() => {
    if (!active || !canvas) return;
    const element = canvas;
    element.focus({ preventScroll: true });
    // Added by hand because Svelte's wheel listeners are passive.
    const onwheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      look(0, 0, Math.exp(event.deltaY * 0.001));
    };
    element.addEventListener('wheel', onwheel, { passive: false });
    return () => element.removeEventListener('wheel', onwheel);
  });
</script>

<div class={['model', { active }]}>
  <AssetGate asset={item.asset} bytes={item.bytes} name={item.name}>
    {#snippet children()}
      {#if failed}
        <p role="status">
          {item.name} could not be shown. It may be damaged or use compression this viewer does not support.
        </p>
      {:else}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
        <canvas
          bind:this={canvas}
          role={active ? 'application' : 'img'}
          aria-label={active
            ? `${item.name}. Arrow keys turn it, plus and minus zoom.`
            : `3D model ${item.name}`}
          tabindex={active ? 0 : undefined}
          data-interactive={active ? '' : undefined}
          onpointerdown={active ? onpointerdown : undefined}
          onpointermove={active ? onpointermove : undefined}
          onpointerup={active ? onpointerup : undefined}
          onpointercancel={active ? onpointerup : undefined}
          onkeydown={active ? onkeydown : undefined}
        ></canvas>
        <span class="hint">
          <Icon name="cube" size={14} />
          {active ? 'Drag to turn, scroll to zoom' : 'Double-click to turn'}
        </span>
      {/if}
    {/snippet}
  </AssetGate>
</div>

<style>
  .model {
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: 10px;
    background: radial-gradient(circle at 50% 40%, #eef3ea, #c6d1c2);
    overflow: hidden;
  }

  .model.active {
    box-shadow: inset 0 0 0 2px var(--seta);
  }

  canvas {
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
  }

  canvas:focus-visible {
    outline: none;
  }

  .active canvas {
    cursor: grab;
  }

  p {
    padding: 16px;
    margin: 0;
  }

  .hint {
    position: absolute;
    left: 10px;
    bottom: 8px;
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--ink-soft);
    pointer-events: none;
  }
</style>
