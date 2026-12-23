<script lang="ts">
  import type { Snippet } from 'svelte';
  import { getWorkspace } from '../lib/context';
  import { formatBytes } from '../lib/format';

  const {
    asset,
    bytes,
    name,
    children,
  }: { asset: string; bytes: number; name: string; children: Snippet<[Blob]> } = $props();

  const { assets } = getWorkspace();
  const state = $derived(assets.states.get(asset));
  const received = $derived(state?.status === 'loading' ? state.received : 0);

  $effect(() => assets.want(asset));
</script>

{#if state?.status === 'ready'}
  {@render children(state.blob)}
{:else}
  <div class="waiting" role="status">
    <strong>{name}</strong>
    {#if state?.status === 'missing'}
      <span>Nobody here has this file yet. It loads when someone who does joins.</span>
    {:else}
      <progress value={received} max={Math.max(bytes, 1)} aria-label="Loading {name}"></progress>
      <span>{formatBytes(received)} of {formatBytes(bytes)}</span>
    {/if}
  </div>
{/if}

<style>
  .waiting {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 6px;
    width: 100%;
    height: 100%;
    padding: 12px;
    overflow: hidden;
    border: 1.5px dashed var(--stone-dot);
    border-radius: 8px;
    background: var(--lichen);
    font-size: 13px;
    color: var(--ink-soft);
  }

  strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ink);
  }

  progress {
    width: 100%;
    height: 6px;
    accent-color: var(--moss);
  }
</style>
