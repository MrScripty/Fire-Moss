<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity';
  import { devicePixelRatio } from 'svelte/reactivity/window';
  import { isMoving, isScene, type Backdrop } from '../lib/board/backdrop';
  import { drawBackdrop } from '../lib/canvas/pattern';
  import { motion } from '../lib/motion.svelte';
  import { theme } from '../lib/theme.svelte';

  /** What is behind the items. */
  const {
    kind,
    x,
    y,
    zoom,
    small = false,
  }: { kind: Backdrop; x: number; y: number; zoom: number; small?: boolean } = $props();

  /** Slow pictures look no better with more, and cost more battery. Just under
   *  two frames of a 60 Hz screen, so that it takes every second one. */
  const FRAME_MS = 30;

  const systemDark = new MediaQuery('prefers-color-scheme: dark');
  const reduced = new MediaQuery('prefers-reduced-motion: reduce');
  const dark = $derived(theme.current === 'system' ? systemDark.current : theme.current === 'dark');
  let canvas = $state<HTMLCanvasElement>();
  let width = $state(0);
  let height = $state(0);

  const seen = $derived(width > 0 && height > 0);

  /** Starts away from zero, where the waves are still too much in step. */
  let time = $state(40);

  $effect(() => {
    // Without a size it is in a dialog that is closed.
    if (!isMoving(kind) || !motion.allowed || !seen) return;
    let last = performance.now();
    // Browsers pause this while the page is hidden.
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < FRAME_MS) return;
      // After a pause it goes on from where it was, instead of jumping ahead.
      time += Math.min(now - last, 100) / 1000;
      last = now;
    };
    let frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  });

  $effect(() => {
    if (!canvas || kind === 'mist' || kind === 'plain') return;
    // The colour is read from the page, which does not say when it changes.
    void dark;
    const context = canvas.getContext('2d');
    if (!context) return;
    const density = devicePixelRatio.current ?? 1;
    const { color } = getComputedStyle(canvas);
    const flashes = motion.allowed && !reduced.current;
    const view = { x, y, zoom, width, height, density, color, time, small, dark, flashes };
    drawBackdrop(context, kind, view);
  });

  /** Mist is far away, so it follows the board only a little, and never leaves. */
  const sway = (at: number, by: number) => Math.sin((at * zoom) / 1400 + by) * 7;
</script>

<div class={['backdrop', kind, { scene: isScene(kind) }]} aria-hidden="true">
  {#if kind === 'mist'}
    {#each ['green', 'blue', 'red'] as color, index (color)}
      <div
        class="cloud {color}"
        style:transform="translate({sway(-x, index * 2)}%, {sway(-y, index * 3 + 1)}%)"
      ></div>
    {/each}
    <div class="grain"></div>
  {:else if kind !== 'plain'}
    <canvas bind:this={canvas} bind:clientWidth={width} bind:clientHeight={height}></canvas>
    {#if kind === 'aurora' || isScene(kind)}<div class="grain"></div>{/if}
  {/if}
</div>

<style>
  .backdrop {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: var(--canvas);
    pointer-events: none;
  }

  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    color: var(--canvas-dot);
  }

  .embers canvas {
    color: light-dark(rgb(214 84 52), rgb(255 138 84));
  }

  /* Skies: from the top, over the middle, to the horizon. */
  .scene {
    background: linear-gradient(var(--top), var(--middle) 58%, var(--low) 88%);
  }

  .clear {
    --top: light-dark(#cfe2ec, #0f1722);
    --middle: light-dark(#e3eeee, #152230);
    --low: light-dark(#f2f4e9, #20333a);
  }

  .rain {
    --top: light-dark(#c3cfd4, #12191d);
    --middle: light-dark(#d5dee0, #192328);
    --low: light-dark(#dfe6e6, #223036);
  }

  .storm {
    --top: light-dark(#a7b4bb, #0f1418);
    --middle: light-dark(#bcc8cc, #161e23);
    --low: light-dark(#ccd5d6, #212c31);
  }

  .snow {
    --top: light-dark(#d6dfe5, #141b20);
    --middle: light-dark(#e4eaed, #1b252b);
    --low: light-dark(#eef1f1, #26343b);
  }

  .fog {
    --top: light-dark(#dde5e5, #141b1c);
    --middle: light-dark(#e6ecec, #1c2526);
    --low: light-dark(#e9eeed, #253031);
  }

  .christmas {
    --top: light-dark(#d3e0e7, #101a22);
    --middle: light-dark(#e6eef0, #17252c);
    --low: light-dark(#f1f2ee, #22333a);
  }

  .lunar-new-year {
    --top: light-dark(#f3ddd9, #16121b);
    --middle: light-dark(#f8ebe2, #241822);
    --low: light-dark(#f8ecd6, #45292a);
  }

  .halloween {
    --top: light-dark(#d5cfde, #100e18);
    --middle: light-dark(#e6dbe0, #1d1724);
    --low: light-dark(#f2dcc6, #43291f);
  }

  .cloud {
    position: absolute;
    width: 95%;
    height: 120%;
    background: radial-gradient(closest-side, var(--color), transparent);
    will-change: transform;
  }

  .green {
    --color: light-dark(rgb(96 176 128 / 24%), rgb(74 146 106 / 24%));
    left: -28%;
    top: 12%;
  }

  .blue {
    --color: light-dark(rgb(110 164 208 / 22%), rgb(66 118 158 / 22%));
    left: 42%;
    top: -52%;
  }

  .red {
    --color: light-dark(rgb(222 130 130 / 16%), rgb(166 74 88 / 17%));
    left: 46%;
    top: 34%;
  }

  /* Hides the steps between shades that smooth gradients show on most screens. */
  .grain {
    position: absolute;
    inset: 0;
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 1.4 -.4'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)'/%3E%3C/svg%3E");
    opacity: 0.08;
  }
</style>
