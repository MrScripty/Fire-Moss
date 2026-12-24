<script lang="ts">
  import type { FileItem } from '../lib/board/items';
  import { formatBytes } from '../lib/format';
  import Icon from '../components/Icon.svelte';
  import AssetGate from './AssetGate.svelte';
  import SaveButton from './SaveButton.svelte';

  const { item }: { item: FileItem } = $props();
  const extension = $derived(/\.([a-z0-9]{1,4})$/i.exec(item.name)?.[1]?.toUpperCase());
</script>

<AssetGate asset={item.asset} bytes={item.bytes} name={item.name}>
  {#snippet children()}
    <div class="card file">
      <span class="kind" aria-hidden="true">
        {#if extension}{extension}{:else}<Icon name="page" size={18} />{/if}
      </span>
      <div class="about">
        <strong>{item.name}</strong>
        <span class="size">{formatBytes(item.bytes)}</span>
      </div>
      <SaveButton {item} />
    </div>
  {/snippet}
</AssetGate>

<style>
  .file {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 10px 0 14px;
  }

  .kind {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    flex: none;
    border-radius: 9px;
    background: var(--accent-tint);
    font-size: 11.5px;
    font-weight: 650;
    color: var(--accent);
  }

  .about {
    flex: 1;
    min-width: 0;
    display: grid;
  }

  strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14.5px;
    font-weight: 550;
  }

  .size {
    font-size: 13px;
    color: var(--text-soft);
  }
</style>
