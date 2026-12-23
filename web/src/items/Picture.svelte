<script lang="ts">
  import type { ImageItem } from '../lib/board/items';
  import { getWorkspace } from '../lib/context';
  import AssetGate from './AssetGate.svelte';

  const { item }: { item: ImageItem } = $props();
  const { assets } = getWorkspace();
</script>

<AssetGate asset={item.asset} bytes={item.bytes} name={item.name}>
  {#snippet children()}
    <img src={assets.url(item.asset, item.mime)} alt={item.name} draggable="false" />
  {/snippet}
</AssetGate>

<style>
  img {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: 3px;
  }
</style>
