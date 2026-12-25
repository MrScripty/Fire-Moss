<script lang="ts">
  import { onMount } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { getWorkspace } from '../lib/context';
  import { effects } from '../lib/effects/effects.svelte';
  import { ItemMotion } from '../lib/effects/item-motion';
  import { theme } from '../lib/theme.svelte';

  /** What items give off when they come and go, above everything on the board. */
  const workspace = getWorkspace();
  const { camera, announcer, people } = workspace;
  const systemDark = new MediaQuery('prefers-color-scheme: dark');

  let canvas: HTMLCanvasElement;
  let motion: ItemMotion | undefined;

  onMount(() => {
    const current = new ItemMotion({
      canvas,
      camera,
      get occasion() {
        return workspace.occasion;
      },
      get isDark() {
        return theme.current === 'system' ? systemDark.current : theme.current === 'dark';
      },
      get active() {
        return workspace.active;
      },
      get pointer() {
        return people.awareness.getLocalState()?.pointer ?? null;
      },
    });
    motion = current;
    announcer.show = (comings, by) => current.show(comings, by === 'me');
    announcer.forget = (items) => current.forget(items);
    return () => {
      announcer.show = null;
      announcer.forget = null;
      current.clear();
    };
  });

  // Whoever turns them off does not want to see the last ones end.
  $effect(() => {
    if (!effects.animations) motion?.clear();
  });
</script>

<canvas bind:this={canvas} width="0" height="0" aria-hidden="true"></canvas>

<style>
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
</style>
