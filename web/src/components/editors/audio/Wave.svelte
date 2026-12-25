<script lang="ts" module>
  /**
   * In pixels. Tiles are laid out along the sound and not along the clip, so
   * that moving, trimming and scrolling only move what is drawn already.
   */
  const TILE = 512;
  /** With fewer samples to a pixel than this, a line shows more than bars do. */
  const LINE_BELOW = 6;
</script>

<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity';
  import { columns, type Peaks } from '../../../lib/editors/audio/peaks';
  import { theme } from '../../../lib/theme.svelte';

  interface Props {
    peaks: Peaks;
    /** Where in the sound the clip begins. */
    from: number;
    /** Samples per pixel. */
    scale: number;
    /** The part of the clip that is on screen, in pixels. */
    left: number;
    right: number;
    height: number;
    gain: number;
    /** Changes when the colour does. */
    look: string;
  }
  const { peaks, from, scale, left, right, height, gain, look }: Props = $props();

  const dark = new MediaQuery('prefers-color-scheme: dark');
  const start = $derived(Math.round(from / scale));
  const tiles = $derived.by(() => {
    const first = Math.floor((start + Math.max(0, left)) / TILE);
    const last = Math.floor((start + Math.max(0, right)) / TILE);
    return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
  });

  function draw(tile: number) {
    return (canvas: HTMLCanvasElement) => {
      void [look, theme.current, dark.current];
      const ratio = Math.min(3, window.devicePixelRatio || 1);
      const [w, h] = [Math.round(TILE * ratio), Math.round(height * ratio)];
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d')!;
      context.fillStyle = context.strokeStyle = getComputedStyle(canvas).color;
      const step = (TILE * scale) / w;
      const middle = h / 2;
      const y = (value: number) => middle - Math.max(-1, Math.min(1, value * gain)) * (middle - 1);
      const shown = columns(peaks, tile * TILE * scale, step, w + 1);
      if (step < LINE_BELOW) {
        context.lineWidth = ratio * 1.25;
        context.lineJoin = 'round';
        context.beginPath();
        for (const [x, { low, high }] of shown.entries()) context.lineTo(x, y((low + high) / 2));
        context.stroke();
        return;
      }
      // The highest and lowest values lie behind what is heard as loudness.
      context.globalAlpha = 0.42;
      for (const [x, { low, high }] of shown.entries()) {
        const [top, bottom] = [y(high), y(low)];
        context.fillRect(x, top, 1, Math.max(ratio, bottom - top));
      }
      context.globalAlpha = 1;
      for (const [x, { low, high, body }] of shown.entries()) {
        const [top, bottom] = [y(Math.min(high, body)), y(Math.max(low, -body))];
        if (bottom - top > 1) context.fillRect(x, top, 1, bottom - top);
      }
    };
  }
</script>

{#each tiles as tile (tile)}
  <canvas
    {@attach draw(tile)}
    style:left="{tile * TILE - start}px"
    style:width="{TILE}px"
    style:height="{height}px"
  ></canvas>
{/each}

<style>
  canvas {
    position: absolute;
    bottom: 0;
    pointer-events: none;
  }
</style>
