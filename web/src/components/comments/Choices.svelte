<script lang="ts">
  import type { Point } from '../../lib/canvas/geometry';
  import type { Thread } from '../../lib/comments/thread';
  import { getWorkspace } from '../../lib/context';
  import Bubble from './Bubble.svelte';
  import Entry from './Entry.svelte';

  /** For pins that are too close to click one of them. */
  const { threads, at }: { threads: Thread[]; at: Point } = $props();
  const { comments } = getWorkspace();
</script>

<Bubble label="{threads.length} comments" {at} onClose={() => comments.close()}>
  <ul>
    {#each threads as thread (thread.id)}
      <li><Entry {thread} /></li>
    {/each}
  </ul>
</Bubble>

<style>
  ul {
    margin: -6px;
    padding: 0;
    list-style: none;
  }
</style>
