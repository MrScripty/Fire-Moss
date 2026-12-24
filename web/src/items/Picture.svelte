<script lang="ts">
  import type { ImageItem } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';
  import AssetGate from './AssetGate.svelte';

  /** In a gallery the picture keeps its shape; by itself, the item decides. */
  const { item, whole = false }: { item: ImageItem; whole?: boolean } = $props();
  const { assets, comments } = getWorkspace();
  let aspect = $state(0);
  $effect(() => (aspect ? comments.describe(item.id, { aspect }) : undefined));
</script>

<AssetGate asset={item.asset} bytes={item.bytes} name={item.name}>
  {#snippet children()}
    <img
      class={{ whole }}
      src={assets.url(item.asset, item.mime)}
      alt={item.name}
      draggable="false"
      onload={({ currentTarget }) => {
        const { naturalWidth: w, naturalHeight: h } = currentTarget as HTMLImageElement;
        aspect = h > 0 ? w / h : 0;
      }}
    />
  {/snippet}
</AssetGate>

<style>
  img {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: 8px;
  }

  .whole {
    border-radius: 0;
    object-fit: contain;
  }
</style>
